import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { chooseUploadVideo } from '../src/platform/video-picker.mjs'

function component(relative, globals = {}) {
  const source = readFileSync(new URL(relative, import.meta.url), 'utf8')
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/import[\s\S]*?from ['"][^'"]+['"]/g, '')
    .replace('export default', 'result =')
  const context = { parseJson: (value, fallback) => { try { return JSON.parse(value) } catch { return value && typeof value === 'object' ? value : fallback } }, chooseUploadVideo, ...globals, result: null }
  vm.runInNewContext(script, context)
  return { options: context.result, source }
}

const nativePaths = [
  '../src/components/mci-native-field/mci-native-field.vue',
  '../profiles/microi/overrides/src/components/mci-native-field/mci-native-field.vue'
]
const uploaderPaths = [
  '../src/components/mci-media-uploader/mci-media-uploader.vue',
  '../profiles/microi/overrides/src/components/mci-media-uploader/mci-media-uploader.vue'
]

for (const path of nativePaths) {
  test(`${path}: 显式媒体配置决定选择器，旧字段和图片控件兼容`, () => {
    const { options, source } = component(path)
    const resolve = (type, isImage = false) => options.computed.mediaType.call({ isImage, field: { Label: '视频上传', config: { FileUpload: { MediaType: type } } } })
    for (const type of ['image', 'video', 'file']) assert.equal(resolve(type), type)
    assert.equal(resolve(' VIDEO '), 'video')
    for (const type of [undefined, null, '', 'audio', {}]) assert.equal(resolve(type), 'file')
    assert.equal(resolve('video', true), 'image')
    assert.match(source, /v-else-if="isFile && hasModelValue"[^>]*:media-type="mediaType"/)
    assert.match(source, /v-else-if="isFile"[\s\S]*?:media-type="mediaType"/)
  })

  test(`${path}: 媒体类型不改变字段权限、上传目录和单多文件数量`, () => {
    const { options } = component(path)
    const config = { FileUpload: { Multiple: false, MaxCount: 10, Limit: true } }
    const context = { isAvatar: false, isImage: false, field: { Id: 'video-field', Name: 'Evidence', config }, tableName: 'EvidenceForm', currentFormDataId: 'row', formDataId: 'row', menuId: 'menu', tableChildAuth: { ParentRowId: 'parent' }, modelValue: '', formData: {} }
    const countBefore = options.computed.mediaMaxCount.call(context)
    const accessBefore = options.computed.fileAccessContext.call(context)
    config.FileUpload.MediaType = 'video'
    assert.equal(options.computed.mediaMaxCount.call(context), countBefore)
    assert.equal(options.computed.uploadPath.call(context), 'file')
    const access = options.computed.fileAccessContext.call(context)
    assert.deepEqual(access, accessBefore)
    if (path.startsWith('../src/')) {
      assert.equal(countBefore, 1)
      config.FileUpload.Multiple = true
      assert.equal(options.computed.mediaMaxCount.call(context), 10)
      assert.equal(access.private, true)
    }
    assert.equal(access.fieldId, 'video-field')
    assert.equal(access.formDataId, 'row')
    assert.equal(access.tableChildAuth.ParentRowId, 'parent')
  })
}

for (const path of uploaderPaths) {
  test(`${path}: 微信开发者工具从电脑选择视频，绕开 chooseVideo 的媒体解析错误`, () => {
    const calls = [], selected = []
    const wx = { getDeviceInfo: () => ({ platform: 'devtools', model: 'iPhone 12/13 (Pro)' }) }
    const uni = {
      chooseMessageFile: options => calls.push(options),
      chooseVideo: () => assert.fail('开发者工具不能进入已知失败的视频解析入口')
    }
    const { options } = component(path, { uni, wx })
    options.methods.choose.call({ uploading: false, readonly: false, mediaType: 'video', maxCount: 3, items: [], uploadFiles: files => selected.push(files) })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].type, 'video')
    assert.equal(calls[0].count, 1)
    calls[0].success({ tempFiles: [{ path: 'http://tmp/clip.mp4', name: 'clip.mp4', size: 788493, type: 'video' }] })
    assert.equal(selected.length, 1)
    assert.equal(selected[0][0].tempFilePath, 'http://tmp/clip.mp4')
    assert.equal(selected[0][0].name, 'clip.mp4')
    assert.equal(selected[0][0].size, 788493)
  })

  test(`${path}: 图片、视频、普通文件分流且保留选择结果`, () => {
    const calls = []
    const uni = Object.fromEntries(['chooseMedia', 'chooseVideo', 'chooseMessageFile', 'chooseImage'].map(api => [api, options => calls.push({ api, options })]))
    const { options } = component(path, { uni })
    const selected = []
    const context = { uploading: false, readonly: false, maxCount: 3, items: [], uploadFiles: files => selected.push(files) }
    for (const mediaType of ['image', 'video', 'file']) options.methods.choose.call({ ...context, mediaType })
    assert.deepEqual(calls.map(call => call.api), ['chooseMedia', 'chooseVideo', 'chooseMessageFile'])
    assert.ok(calls[1].options.sourceType.includes('album'))
    calls[1].options.success({ tempFilePath: 'wxfile://clip.mp4', size: 32, name: 'clip.mp4' })
    assert.equal(selected[0][0].tempFilePath, 'wxfile://clip.mp4')
    assert.equal(selected[0][0].name, 'clip.mp4')
    assert.equal(calls[2].options.type, 'all')
  })

  test(`${path}: 视频取消、权限失败和能力缺失不转去聊天文件`, () => {
    const calls = [], messages = []
    const uni = { chooseVideo: value => calls.push(value), chooseMessageFile: () => assert.fail('视频不能回退聊天文件'), showToast: value => messages.push(value.title) }
    const { options } = component(path, { uni })
    const context = { uploading: false, readonly: false, mediaType: 'video', maxCount: 3, items: [], uploadFiles: () => assert.fail('选择失败不能上传') }
    options.methods.choose.call(context)
    calls[0].fail({ errMsg: 'chooseVideo:fail cancel' })
    assert.equal(messages.length, 0)
    calls[0].fail({ errMsg: 'chooseVideo:fail auth deny' })
    assert.equal(messages.length, 1)
    delete uni.chooseVideo
    options.methods.choose.call(context)
    assert.equal(messages.length, 2)
    options.methods.choose.call({ ...context, readonly: true })
    options.methods.choose.call({ ...context, items: [{}, {}, {}] })
    assert.equal(messages.length, 2)
  })

  test(`${path}: 视频保存仍为原对象/数组 JSON，并剔除临时地址`, () => {
    const { options } = component(path)
    for (const maxCount of [1, 3]) {
      const emitted = []
      const context = { maxCount, items: [{ Id: 'asset', Path: '/file/clip.mp4', Name: 'clip.mp4', Limit: true, VisibleRoleIds: ['role'], _UploadProof: 'proof', url: 'signed-url', localPath: 'wxfile://clip.mp4', uploadState: 'passed' }], $emit: (...args) => emitted.push(args) }
      options.methods.emitValue.call(context)
      const saved = JSON.parse(emitted[0][1])
      const item = maxCount === 1 ? saved : saved[0]
      assert.equal(Array.isArray(saved), maxCount > 1)
      assert.equal(item.Path, '/file/clip.mp4')
      assert.equal(item.Limit, true)
      assert.deepEqual(item.VisibleRoleIds, ['role'])
      assert.equal(item._UploadProof, 'proof')
      assert.equal(item.url, undefined)
      assert.equal(item.localPath, undefined)
    }
  })
}
