import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseUploadVideo, isWeChatDevtools } from '../src/platform/video-picker.mjs'

function fixture(weixinRuntime) {
  const calls = [], selected = [], messages = []
  const runtime = {
    chooseVideo: options => calls.push({ api: 'video', options }),
    chooseMessageFile: options => calls.push({ api: 'file', options }),
    showToast: options => messages.push(options.title)
  }
  return { calls, selected, messages, runtime, choose: () => chooseUploadVideo(runtime, weixinRuntime, files => selected.push(files)) }
}

test('只按微信平台标识识别开发者工具，不按模拟手机型号或窗口大小识别', () => {
  assert.equal(isWeChatDevtools(null), false)
  assert.equal(isWeChatDevtools({}), false)
  assert.equal(isWeChatDevtools({ getDeviceInfo: () => ({ platform: 'devtools', model: 'iPhone' }) }), true)
  for (const platform of ['ios', 'android', 'windows', 'mac', 'web']) {
    assert.equal(isWeChatDevtools({ getDeviceInfo: () => ({ platform, model: 'devtools' }) }), false)
  }
  assert.equal(isWeChatDevtools({ getDeviceInfo: () => { throw new Error('unsupported') }, getSystemInfoSync: () => ({ platform: 'devtools' }) }), true)
  assert.equal(isWeChatDevtools({ getDeviceInfo: () => { throw new Error('unknown') } }), false)
})

test('开发者工具接受视频结果的路径、文件名和字节数，并拒绝图片和缺失文件', () => {
  const f = fixture({ getDeviceInfo: () => ({ platform: 'devtools' }) })
  f.choose()
  const { api, options } = f.calls[0]
  assert.equal(api, 'file')
  assert.equal(options.type, 'video')
  assert.equal(options.count, 1)
  for (const file of [
    { path: 'http://tmp/a.mp4', type: 'video', size: 788493, name: 'a.mp4' },
    { tempFilePath: 'http://tmp/b.mov', type: 'video/quicktime', size: 32, name: 'b.mov' },
    { path: 'http://tmp/c.mp4', name: 'c.MP4' }
  ]) options.success({ tempFiles: [file] })
  assert.equal(f.selected.length, 3)
  assert.equal(f.selected[0][0].size, 788493)
  assert.equal(f.selected[1][0].tempFilePath, 'http://tmp/b.mov')
  for (const file of [
    { path: 'http://tmp/a.png', type: 'image', name: 'a.png' },
    { path: 'http://tmp/fake.mp4', type: 'image', name: 'fake.mp4' },
    { path: 'http://tmp/a.pdf', type: 'file', name: 'a.pdf' }
  ]) options.success({ tempFiles: [file] })
  assert.deepEqual(f.messages, ['请选择视频文件', '请选择视频文件', '请选择视频文件'])
  options.success({ tempFiles: [{ name: 'a.mp4', error: 'copy failed' }] })
  options.success({ tempFiles: [] })
  assert.equal(f.selected.length, 3)
  assert.equal(f.messages.length, 5)
})

test('取消选择保持安静，开发者工具能力缺失不回到已知损坏的 chooseVideo', () => {
  const f = fixture({ getSystemInfoSync: () => ({ platform: 'devtools' }) })
  f.choose()
  f.calls[0].options.fail({ errMsg: 'chooseMessageFile:fail cancel' })
  assert.equal(f.messages.length, 0)
  assert.equal(f.calls.length, 1)
  delete f.runtime.chooseMessageFile
  f.choose()
  assert.equal(f.calls.length, 1)
  assert.match(f.messages[0], /开发者工具.*更新/)
})

test('真机与 H5 保留 chooseVideo，失败不切到聊天文件，H5 保留原始 File', () => {
  for (const platform of [null, 'ios', 'android']) {
    const f = fixture(platform && { getDeviceInfo: () => ({ platform }) })
    f.choose()
    const { api, options } = f.calls[0]
    assert.equal(api, 'video')
    assert.deepEqual(options.sourceType, ['album', 'camera'])
    assert.equal(options.compressed, true)
    const tempFile = { name: 'clip.mp4' }
    options.success({ tempFilePath: 'blob:clip', name: tempFile.name, size: 32, tempFile })
    assert.equal(f.selected[0][0].tempFile, tempFile)
    options.fail({ errMsg: 'chooseVideo:fail cancel' })
    assert.equal(f.messages.length, 0)
    options.fail({ errMsg: 'chooseVideo:fail [object Event]' })
    assert.equal(f.messages[0], '视频选择失败，请重试')
    options.fail({ errMsg: 'chooseVideo:fail auth deny' })
    assert.match(f.messages[1], /权限/)
    assert.equal(f.calls.length, 1)
  }
})
