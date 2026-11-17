import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { parse, compileTemplate } from '@vue/compiler-sfc'

const read = path => fs.readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const cacheSource = read('platform/cache.js').replace(/export default[\s\S]*$/, '').replace(/export /g, '')
const taskSource = read('utils/xjy-task.js')
const draftSource = taskSource.slice(taskSource.indexOf('export function readTaskDraft'), taskSource.indexOf('export default')).replace(/export /g, '')

function storageFixture() {
  const values = new Map()
  const state = { failWrite: false, failRemove: false }
  const uni = {
    getStorageSync: key => values.get(key),
    setStorageSync(key, value) { if (state.failWrite) throw new Error('storage full'); values.set(key, value) },
    removeStorageSync(key) { if (state.failRemove) throw new Error('storage unavailable'); values.delete(key) },
    getStorageInfoSync: () => ({ keys: [...values.keys()] })
  }
  const boot = () => vm.runInNewContext(`${cacheSource}\n${draftSource}\n({ readTaskDraft, writeTaskDraft, removeTaskDraft, readPageState })`, { uni })
  return { values, state, boot }
}

function pageFixture(kind = 'feedback', { failSubmit = false } = {}) {
  const storage = storageFixture()
  const drafts = storage.boot()
  const calls = { toasts: [], submitted: 0, loads: 0 }
  const source = read(kind === 'feedback' ? 'pages/native/task-feedback.vue' : 'pages/task/device.vue')
  const { descriptor } = parse(source)
  const script = descriptor.script.content.replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '').replace('export default', 'const component =')
  const uni = { showToast: value => calls.toasts.push(value), showLoading() {}, hideLoading() {}, $emit() {} }
  const submit = async () => { calls.submitted++; if (failSubmit) throw new Error('network failed') }
  const component = vm.runInNewContext(`${script}\ncomponent`, {
    ...drafts, uni, themeMixin: {}, V8: {}, XjyTaskPaymentOrder: {}, XjyTaskServiceDate: {}, TASK_PHOTO_FIELDS: [],
    loadTask: async () => { calls.loads++; return { task: { Id: 'task', type: '维修', ShouhouFY: 7465, result: '服务器记录', YujiSKSJ: '2026-11-20' } } },
    loadTaskDevices: async () => [], runTaskAction: submit, saveTaskDevice: submit,
    loadTaskDeviceDetail: async () => { calls.loads++; return { Id: 'device', FuwuZTZ: '0', ChuliJG: '服务器记录', Beizhu: '原备注', AnzhuangWZ: '原位置' } },
    setTimeout() {}
  })
  const page = { ...component.data(), taskId: 'task', taskType: kind === 'feedback' ? '维修' : '安装', id: 'device' }
  Object.entries(component.methods).forEach(([name, method]) => { page[name] = method.bind(page) })
  Object.entries(component.computed).forEach(([name, getter]) => Object.defineProperty(page, name, { get: () => getter.call(page) }))
  page.prepareTaskFileContexts = async () => {}
  page.prepareFileContexts = async () => {}
  return { page, calls, storage, drafts, descriptor, key: kind === 'feedback' ? 'finish:task' : 'device:device', load: () => kind === 'feedback' ? page.loadData() : page.loadDevice() }
}

test('放弃同时删除内存和持久草稿，重启也不会恢复，且不误删其他任务', () => {
  const storage = storageFixture(), drafts = storage.boot()
  drafts.writeTaskDraft('finish:one', { form: { result: 'one' } })
  drafts.writeTaskDraft('device:two', { form: { ChuliJG: 'two' } })
  storage.values.set('xjy_native_cache_v2:page:task-draft:finish:one', 'legacy')
  drafts.readTaskDraft('finish:one')
  drafts.removeTaskDraft('finish:one')
  assert.equal(drafts.readTaskDraft('finish:one').savedAt, undefined)
  assert.equal(storage.boot().readTaskDraft('finish:one').savedAt, undefined)
  assert.equal(drafts.readTaskDraft('device:two').form.ChuliJG, 'two')
  assert.equal(storage.values.has('xjy_native_cache_v2:page:task-draft:finish:one'), false)
})

test('写入失败必须抛错，不能只在内存中伪装保存成功', () => {
  const storage = storageFixture(), drafts = storage.boot()
  drafts.writeTaskDraft('finish:one', { form: { result: 'old' } })
  storage.state.failWrite = true
  assert.throws(() => drafts.writeTaskDraft('finish:one', { form: { result: 'new' } }), /storage full/)
  assert.equal(drafts.readTaskDraft('finish:one').form.result, 'old')
  assert.equal(storage.boot().readTaskDraft('finish:one').form.result, 'old')
})

for (const kind of ['feedback', 'device']) {
  test(`${kind}：保存和恢复提示准确，放弃立即回到原值且下次不再恢复`, async () => {
    const f = pageFixture(kind)
    assert.deepEqual(compileTemplate({ source: f.descriptor.template.content, filename: `${kind}.vue`, id: kind }).errors, [])
    await f.load()
    const field = kind === 'feedback' ? 'result' : 'ChuliJG'
    f.page.form[field] = '本次填写'
    f.page.saveDraft(false)
    assert.equal(f.page.draftNotice, '已保存未提交草稿')
    await f.load()
    assert.equal(f.page.form[field], '本次填写')
    assert.equal(f.page.draftNotice, '已恢复未提交草稿')
    f.page.form[field] = '尚未保存的修改'
    await f.page.discardDraft()
    assert.equal(f.page.form[field], '服务器记录')
    assert.equal(f.page.draftRestored, false)
    assert.equal(f.page.draftSavedAt, 0)
    assert.equal(f.drafts.readTaskDraft(f.key).savedAt, undefined)
    await f.load()
    assert.equal(f.page.draftRestored, false)
    assert.equal(f.page.form[field], '服务器记录')
  })

  test(`${kind}：存储失败显示错误并保留表单，不能提示保存成功`, async () => {
    const f = pageFixture(kind)
    await f.load()
    f.storage.state.failWrite = true
    assert.equal(f.page.saveDraft(), false)
    assert.equal(f.page.draftRestored, false)
    assert.ok(f.calls.toasts.at(-1).title.includes('草稿保存失败'))
  })

  test(`${kind}：删除失败不清空表单或伪装放弃成功`, async () => {
    const f = pageFixture(kind)
    await f.load()
    f.page.saveDraft(false)
    f.storage.state.failRemove = true
    await f.page.discardDraft()
    assert.equal(f.page.draftRestored, true)
    assert.ok(f.calls.toasts.at(-1).title.includes('草稿删除失败'))
  })

  test(`${kind}：提交失败保留草稿，提交成功后内存与重启读取均无草稿`, async () => {
    const failed = pageFixture(kind, { failSubmit: true })
    await failed.load()
    await failed.page.submit()
    assert.ok(failed.storage.boot().readTaskDraft(failed.key).savedAt)
    const success = pageFixture(kind)
    await success.load()
    success.page.saveDraft(false)
    await success.page.submit()
    assert.equal(success.calls.submitted, 1)
    assert.equal(success.drafts.readTaskDraft(success.key).savedAt, undefined)
    assert.equal(success.storage.boot().readTaskDraft(success.key).savedAt, undefined)
    assert.equal(success.page.draftRestored, false)
  })

  test(`${kind}：服务器提交成功但本地清理失败，不得报告提交失败或重存草稿`, async () => {
    const f = pageFixture(kind)
    await f.load()
    f.page.saveDraft(false)
    f.storage.state.failRemove = true
    await f.page.submit()
    assert.equal(f.calls.submitted, 1)
    assert.ok(f.calls.toasts.at(-1).title.includes('已提交'))
    assert.ok(f.calls.toasts.at(-1).title.includes('草稿清理失败'))
  })

  test(`${kind}：提交和草稿保存同时失败时如实提示，不丢弃填写内容`, async () => {
    const f = pageFixture(kind, { failSubmit: true })
    await f.load()
    const before = JSON.stringify(f.page.form)
    f.storage.state.failWrite = true
    await f.page.submit()
    assert.ok(f.calls.toasts.at(-1).title.includes('草稿未保存'))
    assert.equal(JSON.stringify(f.page.form), before)
    assert.equal(f.page.submitting, false)
  })

  test(`${kind}：加载期间不允许保存或放弃草稿`, async () => {
    const f = pageFixture(kind)
    f.page.saveDraft()
    await f.page.discardDraft()
    assert.equal(f.storage.values.size, 0)
    assert.equal(f.calls.loads, 0)
  })
}
