import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { previewAttachment } from '../src/platform/attachment-preview.mjs'

function runtime() {
  const calls = []
  const api = Object.fromEntries(['previewImage', 'downloadFile', 'openDocument'].map(name => [name, options => {
    calls.push({ name, options })
    options.success?.(name === 'downloadFile' ? { statusCode: 200, tempFilePath: 'wxfile://download/no-extension' } : {})
  }]))
  api.showToast = options => calls.push({ name: 'toast', options })
  return { api, calls }
}

for (const [name, expected] of [['图片.JPG', 'previewImage'], ['视频.mp4', 'video'], ['合同.docx', 'openDocument'], ['合同.pdf', 'openDocument']]) {
  for (const saved of [false, true]) {
    test(`${saved ? '保存重开' : '尚未保存'}：${name} 按真实格式预览且不修改附件元数据`, async () => {
      const { api, calls } = runtime()
      const item = Object.freeze({ Name: name, Path: `/private/${name}`, Limit: true, _UploadProof: 'proof',
        url: saved ? 'https://api.test/OpenPrivateFile?t=short-lived' : 'http://tmp/no-extension',
        ...(saved ? {} : { localPath: 'http://tmp/no-extension', uploadState: 'passed' }) })
      const before = JSON.stringify(item)
      assert.equal(await previewAttachment(item, api, url => calls.push({ name: 'video', url })), true)
      assert.equal(calls.at(-1).name, expected)
      assert.equal(calls.filter(c => c.name === 'downloadFile').length, saved && expected === 'openDocument' ? 1 : 0)
      if (expected === 'video') assert.equal(calls[0].url, item.url)
      if (expected === 'previewImage') assert.equal(calls[0].options.urls[0], item.url)
      assert.equal(JSON.stringify(item), before)
    })
  }
}

test('失败、待审、不支持格式和空地址不会回退拼接私有 Path', async () => {
  for (const item of [null, undefined, {}]) {
    const { api, calls } = runtime()
    assert.equal(await previewAttachment(item, api), false)
    assert.deepEqual(calls.map(c => c.name), ['toast'])
  }
  for (const patch of [{ uploadState: 'uploading' }, { uploadState: 'checking' }, { uploadState: 'rejected' },
    { ContentSecurityRequired: true }, { ContentSecurityStatus: 'Rejected' }, { Name: 'archive.zip' }, { url: '' }]) {
    const { api, calls } = runtime()
    assert.equal(await previewAttachment({ Name: 'a.pdf', Path: '/private/a.pdf', url: 'https://api.test/signed', ...patch }, api), false)
    assert.deepEqual(calls.map(c => c.name), ['toast'])
  }
})

test('原生预览能力缺失、同步异常和异步失败都有可见提示', async () => {
  for (const previewImage of [undefined, () => { throw new Error('unavailable') }, o => o.fail({ errMsg: 'fail' })]) {
    const { api, calls } = runtime()
    api.previewImage = previewImage
    assert.equal(await previewAttachment({ Name: 'a.png', url: 'wxfile://image' }, api), false)
    assert.equal(calls.at(-1).name, 'toast')
  }
  const { api, calls } = runtime()
  assert.equal(await previewAttachment({ Name: 'a.mp4', url: 'wxfile://video' }, api), false)
  api.openDocument = () => { throw new Error('unsupported') }
  assert.equal(await previewAttachment({ Name: 'a.pdf', url: 'wxfile://document' }, api), false)
  api.downloadFile = o => o.fail({ errCode: 5 })
  assert.equal(await previewAttachment({ Name: 'a.pdf', url: 'https://api.test/file' }, api), false)
  assert.match(calls.at(-1).options.title, /5/)
})

for (const profile of ['src', 'profiles/microi/overrides/src']) {
  test(`${profile}：上传完成→保存前预览→保存 JSON→删除，不改变上传和保存契约`, async () => {
    const { api, calls } = runtime()
    const V8 = { uploadFiles: async (batch, options) => {
      assert.equal(options.resolveUrl, false)
      options.onItemChange({ Index: 0, Status: 'passed', Result: { Data: {
        Name: '证据.mp4', Path: '/private/evidence.mp4', Id: 'asset', Limit: true, _UploadProof: 'proof'
      } } })
      return [{ Code: 1 }]
    } }
    const source = readFileSync(new URL(`../${profile}/components/mci-media-uploader/mci-media-uploader.vue`, import.meta.url), 'utf8')
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
      .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '').replace('export default', 'globalThis.component =')
    const sandbox = { uni: api, V8, previewAttachment }
    vm.runInNewContext(script, sandbox)
    const emitted = []
    const instance = { ...sandbox.component.data(), ...sandbox.component.methods,
      maxCount: 3, mediaType: 'file', uploadPath: '', effectiveUploadContext: {}, $emit: (...args) => emitted.push(args) }
    await instance.uploadFiles([{ name: '证据.mp4', tempFilePath: 'http://tmp/clip.mp4' }])
    const item = instance.items[0]
    const valueBeforePreview = emitted.filter(e => e[0] === 'update:modelValue').at(-1)[1]
    assert.equal(await instance.previewFile(item), true)
    assert.equal(instance.previewVideoUrl, 'http://tmp/clip.mp4')
    assert.equal(calls.length, 0, '视频不能进入文档下载/预览')
    const saved = JSON.parse(valueBeforePreview)[0]
    assert.equal(saved.Path, '/private/evidence.mp4')
    assert.equal(saved.Limit, true)
    assert.equal(saved._UploadProof, 'proof')
    for (const key of ['url', 'Url', 'localPath', 'uploadState', 'previewVideoUrl']) assert.equal(saved[key], undefined)
    assert.equal(emitted.filter(e => e[0] === 'update:modelValue').at(-1)[1], valueBeforePreview)
    assert.match(source, /<video[^>]*:src="previewVideoUrl"[^>]*controls/)
    assert.match(source, /@tap.stop="previewVideoUrl = ''"/)
    instance.remove(0)
    assert.equal(instance.previewVideoUrl, '')
    assert.equal(instance.items.length, 0)
    assert.equal(emitted.filter(e => e[0] === 'update:modelValue').at(-1)[1], '[]')
    await instance.previewFile(item)
    instance.previewVideoError()
    assert.equal(instance.previewVideoUrl, '')
    assert.match(calls.at(-1).options.title, /视频播放失败/)
  })
}
