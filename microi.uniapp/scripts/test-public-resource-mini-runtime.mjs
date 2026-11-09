import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'

const sdkSource = fs.readFileSync(new URL('../src/utils/microi.v8.js', import.meta.url), 'utf8')
  .replace(/^export default .*;?$/gm, '')
  .replace(/^export /gm, '') + '\nglobalThis.createClient = createMicroiV8;'

function clientInMiniRuntime(options = {}, globals = {}) {
  // 执行实际 SDK 的隔离副本，明确移除小程序没有的浏览器 API，不修改 Node 全局。
  const context = { setTimeout, clearTimeout, URL: undefined, AbortController: undefined, queueMicrotask: undefined, ...globals }
  vm.runInNewContext(sdkSource, context)
  return context.createClient({ osClient: 'demo', fileServer: 'https://cdn.example.test', ...options })
}

test('小程序无 URL 类时公有二维码路径仍能解析为图片地址', async () => {
  const client = clientInMiniRuntime()
  const path = '/demo/img/202611/device-qrcode.png'
  assert.equal(await client.resolveFileUrl({ Path: path, State: 1 }, { private: false }), `https://cdn.example.test${path}`)
})

test('设备单图上传展示分支直接消费缺少浏览器 API 的实际 SDK', async () => {
  const source = fs.readFileSync(new URL('../src/components/mci-media-uploader/mci-media-uploader.vue', import.meta.url), 'utf8')
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
    .replace('export default', 'globalThis.component =')
  const context = { V8: clientInMiniRuntime() }
  vm.runInNewContext(script, context)
  const path = '/demo/img/202611/device-qrcode.png'
  const item = await context.component.methods.resolveItem.call({ fileContext: { private: false } },
    { Path: path, State: 1 }, false, true)
  assert.equal(item.url, `https://cdn.example.test${path}`)
  assert.equal(item.Path, path)
  assert.equal(item.uploadState, 'passed')
})

test('小程序保留原 FileServer 的协议、端口、前缀及图片编码', async () => {
  const client = clientInMiniRuntime({ fileServer: 'http://cdn.example.test:8080/public/' })
  assert.equal(await client.resolveFileUrl('/demo/设备图.png', { private: false }),
    'http://cdn.example.test:8080/public/demo/%E8%AE%BE%E5%A4%87%E5%9B%BE.png')
  const signed = 'https://signed.example.test/demo/image.png?Signature=abc&Expires=123'
  assert.equal((await client.resolvePublicResource(signed, { private: false })).url, signed)
})

test('小程序缺少任一备份路由依赖时安全保留主地址且不调用备份接口', async () => {
  for (const globals of [{}, { URL }, { URL, AbortController }, { URL, queueMicrotask }]) {
    let calls = 0
    const client = clientInMiniRuntime({
      fileServerBak: 'https://backup.example.test',
      requestAdapter: async () => { calls++; throw Error('不应请求备份路由') }
    }, globals)
    assert.equal(await client.resolveFileUrl('/demo/img/code.png', { private: false }), 'https://cdn.example.test/demo/img/code.png')
    assert.equal(calls, 0)
  }
})

test('兼容分支保留私有鉴权与危险路径校验', async () => {
  const client = clientInMiniRuntime()
  assert.equal(await client.resolveFileUrl({ Path: '/demo/private/code.png', Limit: true }, { private: false }), '')
  for (const path of ['//evil.example/code.png', '../code.png', '/demo/%2e%2e/code.png',
    '/demo/private/code.png', 'javascript:alert(1)', 'https://user:password@cdn.example.test/code.png']) {
    assert.equal((await client.resolvePublicResource(path, { private: false })).url, '', path)
  }
  for (const fileServer of ['https://user@cdn.example.test', 'https://cdn.example.test:99999', 'https://cdn.example.test?target=evil', 'https://[::1]', 'https://例子.test']) {
    const invalid = clientInMiniRuntime({ fileServer })
    assert.equal(await invalid.resolveFileUrl('/demo/img/code.png', { private: false }), '', fileServer)
  }
})

test('切换租户后只使用当前租户的 FileServer', async () => {
  const client = clientInMiniRuntime()
  assert.equal(await client.resolveFileUrl('/demo/img/code.png', { private: false }), 'https://cdn.example.test/demo/img/code.png')
  client.configure({ osClient: 'next', fileServer: 'https://next.example.test' })
  assert.equal(await client.resolveFileUrl('/next/img/code.png', { private: false }), 'https://next.example.test/next/img/code.png')
})
