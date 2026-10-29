import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { createRequire } from 'node:module'
import { createMicroiV8 } from '../src/utils/microi.v8.js'

const { babelParse } = createRequire(import.meta.url)('@vue/compiler-sfc')

for (const [file, name, context] of [
  ['components/mci-business-related-list/mci-business-related-list.vue', 'proposalBatchHasPendingUploads', state => ({ proposalBatchUploadStates: { Photos: state } })],
  ['pages/native/service-record.vue', 'archivePhotoUploadBlocked', state => ({ archivePhotoUploadStates: { Photos: state } })],
  ['pages/complaint/index.vue', 'uploadPending', state => ({ imagesUploadState: state, filesUploadState: {} })]
]) {
  test(`${name}：审核等待和失败阻止保存，通过后解除`, () => {
    const script = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1]
    const component = babelParse(script, { sourceType: 'module' }).program.body.find(node => node.type === 'ExportDefaultDeclaration').declaration
    const method = component.properties.find(node => node.key.name === 'computed').value.properties.find(node => node.key.name === name)
    const computed = vm.runInNewContext(`({${script.slice(method.start, method.end)}}).${name}`)
    assert.equal(computed.call(context({ pendingCount: 1, uploadingCount: 0, failedCount: 0 })), true)
    assert.equal(computed.call(context({ pendingCount: 0, failedCount: 1 })), true)
    assert.equal(computed.call(context({ pendingCount: 0, failedCount: 0, passedCount: 1 })), false)
  })
}

const reviewId = 'a'.repeat(32)
const pendingItem = () => ({ Path: '/tenant/img/photo.jpg', ContentSecurityReviewId: reviewId,
  ContentSecurityRequired: true, ContentSecurityStatus: 'Pending', uploadState: 'checking', localPath: 'wxfile://photo.jpg' })
const options = { contentSecurityPollAttempts: 1, contentSecurityPollInterval: 300, contentSecurityTimeout: 3000 }
function client(status = 'Pending') {
  return createMicroiV8({ apiBase: 'https://api.example.test', osClient: 'tenant',
    requestAdapter: async request => ({ statusCode: 200, data: { Code: 1, Data: {
      Items: request.data.ReviewIds.map(id => ({ ReviewId: id, Status: status }))
    } } }) })
}
function uploader(V8 = {}) {
  const source = readFileSync(new URL('../src/components/mci-media-uploader/mci-media-uploader.vue', import.meta.url), 'utf8')
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .*$/gm, '').replace('export default', 'globalThis.component =')
  const scope = { V8, uni: { showToast() {} }, normalizeUploadItems: value => JSON.parse(value || '[]') }
  vm.runInNewContext(script, scope)
  const component = scope.component
  const emitted = []
  const instance = { ...component.data(), maxCount: 9, readonly: false, fileContext: {},
    $emit: (...args) => emitted.push(args) }
  for (const [key, method] of Object.entries(component.methods)) instance[key] = method.bind(instance)
  instance.items = [pendingItem()]
  return { instance, component, emitted }
}
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

test('异步审核的本地轮询预算耗尽后仍为 Pending，不能伪造后台 Timeout', async () => {
  const result = await client().waitForContentSecurityBatch([reviewId], { ...options, deferContentSecurityReview: true })
  assert.equal(result.Items[0].Status, 'Pending')
  assert.equal(result.PendingCount, 1)
})

test('等待审核后返回的旧调用仍在预算耗尽时报告 Timeout', async () => {
  const result = await client().waitForContentSecurityBatch([reviewId], options)
  assert.equal(result.Items[0].Status, 'Timeout')
  assert.equal(result.PendingCount, 0)
})

for (const status of ['Passed', 'Rejected', 'Error', 'Timeout']) {
  test(`异步模式保留服务端明确的 ${status} 终态`, async () => {
    const result = await client(status).waitForContentSecurityBatch([reviewId], { ...options, deferContentSecurityReview: true })
    assert.equal(result.Items[0].Status, status)
    assert.equal(result.PendingCount, 0)
  })
}

test('上传组件短轮询结束仍保留图片和审核编号，随后可刷新到 Passed', async () => {
  let status = 'Pending'
  const { instance, emitted } = uploader({
    resolveFileUrl: async () => 'https://files.example.test/photo.jpg',
    waitForContentSecurityBatch: (ids, config) => client(status).waitForContentSecurityBatch(ids, { ...config, ...options })
  })
  await instance.monitorPendingReviews(instance.uploadGeneration)
  assert.equal(instance.items[0].ContentSecurityStatus, 'Pending')
  assert.equal(instance.items[0].uploadState, 'checking')
  assert.equal(instance.currentUploadState().failedCount, 0)
  const saved = JSON.parse(emitted.findLast(event => event[0] === 'update:modelValue')[1])
  assert.deepEqual(saved, [], '简单审核不能把待审图片写入表单')
  status = 'Passed'
  await instance.monitorPendingReviews(instance.uploadGeneration)
  assert.equal(instance.items[0].uploadState, 'passed')
  assert.equal(instance.currentUploadState().passedCount, 1)
  const passed = JSON.parse(emitted.findLast(event => event[0] === 'update:modelValue')[1])
  assert.equal(passed[0].ContentSecurityReviewId, reviewId)
  assert.equal(passed[0].ContentSecurityStatus, 'Passed')
  assert.equal(passed[0].localPath, undefined)
})

test('审核通过但预览取址失败时仍回传通过结果并解除保存拦截', async () => {
  const { instance, emitted } = uploader({
    resolveFileUrl: async () => { throw new Error('preview unavailable') },
    waitForContentSecurityBatch: async () => ({ Items: [{ ReviewId: reviewId, Status: 'Passed' }] })
  })
  await instance.monitorPendingReviews(instance.uploadGeneration)
  const saved = JSON.parse(emitted.findLast(event => event[0] === 'update:modelValue')[1])
  assert.equal(saved[0].ContentSecurityStatus, 'Passed')
  assert.equal(emitted.findLast(event => event[0] === 'upload-state')[1].pendingCount, 0)
})

test('简单审核只保存通过图片，普通上传和历史图片仍可保存', () => {
  const { instance, component, emitted } = uploader()
  assert.match(component.computed.uploadSummary.call(instance), /审核通过后才能提交/)
  instance.items = [pendingItem(),
    { Path: '/plain.jpg', uploadState: 'passed', ContentSecurityEnabled: false },
    { Path: '/legacy.jpg' },
    { ...pendingItem(), Path: '/rejected.jpg', uploadState: 'rejected', ContentSecurityStatus: 'Rejected' },
    { ...pendingItem(), Path: '/inconsistent.jpg', uploadState: 'passed' }]
  instance.emitValue()
  const saved = JSON.parse(emitted.findLast(event => event[0] === 'update:modelValue')[1])
  assert.deepEqual(saved.map(item => item.Path), ['/plain.jpg', '/legacy.jpg'])
})

test('重复刷新同一批次不叠加轮询', async () => {
  const request = deferred()
  let calls = 0
  const { instance } = uploader({ waitForContentSecurityBatch: () => { calls++; return request.promise } })
  const first = instance.monitorPendingReviews(instance.uploadGeneration)
  const second = instance.monitorPendingReviews(instance.uploadGeneration)
  request.resolve({ Items: [{ ReviewId: reviewId, Status: 'Passed' }] })
  await Promise.all([first, second])
  assert.equal(calls, 1)
})

test('删除图片后，迟到的审核结果不能再更新该图片或重新保存', async () => {
  const request = deferred()
  const { instance, emitted } = uploader({ waitForContentSecurityBatch: () => request.promise })
  const original = instance.items[0]
  const monitor = instance.monitorPendingReviews(instance.uploadGeneration)
  instance.remove(0)
  request.resolve({ Items: [{ ReviewId: reviewId, Status: 'Passed' }] })
  await monitor
  assert.equal(original.ContentSecurityStatus, 'Pending')
  assert.equal(instance.items.length, 0)
  assert.equal(emitted.filter(event => event[0] === 'update:modelValue').every(event => event[1] === '[]'), true)
})

test('离开页面或切换批次后忽略迟到结果', async () => {
  const request = deferred()
  const { instance, component, emitted } = uploader({ waitForContentSecurityBatch: () => request.promise })
  const monitor = instance.monitorPendingReviews(instance.uploadGeneration)
  component.beforeUnmount.call(instance)
  request.resolve({ Items: [{ ReviewId: reviewId, Status: 'Rejected' }] })
  await monitor
  assert.equal(instance.items[0].ContentSecurityStatus, 'Pending')
  assert.equal(emitted.some(event => event[0] === 'update:modelValue'), false)
})

test('重新进入表单后继续查询已有待审图片', async () => {
  let monitorCalls = 0
  const { instance } = uploader({
    getContentSecurityStatuses: async () => ({ Items: [{ ReviewId: reviewId, Status: 'Pending' }] }),
    waitForContentSecurityBatch: async () => { monitorCalls++; return { Items: [{ ReviewId: reviewId, Status: 'Passed' }] } }
  })
  instance.modelValue = JSON.stringify([pendingItem()])
  await instance.syncItems()
  await Promise.resolve()
  assert.equal(monitorCalls, 1)
  assert.equal(instance.items[0].ContentSecurityStatus, 'Passed')
})

for (const previewAvailable of [true, false]) test(`历史待审图片首次查询期间即拦截保存，通过后更新表单状态（预览可用=${previewAvailable}）`, async () => {
  const request = deferred()
  const { instance, emitted } = uploader({
    getContentSecurityStatuses: () => request.promise,
    resolveFileUrl: async () => {
      if (!previewAvailable) throw new Error('preview unavailable')
      return 'https://files.example.test/photo.jpg'
    }
  })
  instance.modelValue = JSON.stringify([pendingItem()])
  const syncing = instance.syncItems()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(emitted.findLast(event => event[0] === 'upload-state')[1].pendingCount, 1)
  request.resolve({ Items: [{ ReviewId: reviewId, Status: 'Passed' }] })
  await syncing
  const saved = JSON.parse(emitted.findLast(event => event[0] === 'update:modelValue')[1])
  assert.equal(saved[0].ContentSecurityStatus, 'Passed')
  assert.equal(emitted.findLast(event => event[0] === 'upload-state')[1].pendingCount, 0)
})

test('已保存图片通过后按原字段上下文解析预览，只读页面不回写业务值', async () => {
  const calls = []
  const { instance, emitted } = uploader({
    waitForContentSecurityBatch: async () => ({ Items: [{ ReviewId: reviewId, Status: 'Passed' }] }),
    resolveFileUrl: async (item, context) => { calls.push(context); return 'https://files.example.test/signed' }
  })
  instance.readonly = true
  instance.fileContext = { fieldId: 'field', formDataId: 'record', private: true }
  instance.items[0].localPath = ''
  await instance.monitorPendingReviews(instance.uploadGeneration)
  assert.equal(calls[0], instance.fileContext)
  assert.equal(instance.items[0].url, 'https://files.example.test/signed')
  assert.equal(emitted.some(event => event[0] === 'update:modelValue'), false)
})

test('状态查询网络失败保留待审图片且允许再次刷新', async () => {
  const { instance } = uploader({ waitForContentSecurityBatch: async () => { throw new Error('offline') } })
  await instance.monitorPendingReviews(instance.uploadGeneration)
  assert.equal(instance.items[0].ContentSecurityStatus, 'Pending')
  assert.equal(instance.currentUploadState().failedCount, 0)
  assert.equal(instance.reviewPollingGeneration, -1)
})

test('外部表单值替换时废弃旧上传批次并释放上传锁', async () => {
  const { instance } = uploader()
  instance.modelValue = '[]'
  instance.uploading = true
  const oldGeneration = instance.uploadGeneration
  await instance.syncItems()
  assert.ok(instance.uploadGeneration > oldGeneration)
  assert.equal(instance.uploading, false)
  assert.equal(instance.items.length, 0)
})
