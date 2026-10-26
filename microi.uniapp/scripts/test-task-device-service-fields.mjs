import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { CUSTOMER_DEVICE_SELECT_FIELDS } from '../src/tenants/xjy/task-device-reference.mjs'

const pageSource = fs.readFileSync(new URL('../src/pages/task/device.vue', import.meta.url), 'utf8')
const taskSource = fs.readFileSync(new URL('../src/utils/xjy-task.js', import.meta.url), 'utf8')
const functionSource = (name, next) => taskSource.slice(taskSource.indexOf(`export async function ${name}`), taskSource.indexOf(`export async function ${next}`)).replace('export ', '')

function loadPage(deps = {}) {
  const script = parse(pageSource).descriptor.script.content
  return vm.runInNewContext(`(function () { ${script.slice(script.indexOf('const FORM_FIELDS')).replace('export default', 'return')} })()`, {
    themeMixin: {}, TASK_PHOTO_FIELDS: [], ...deps
  })
}

function taskRuntime(overrides = {}) {
  return {
    ensureSuccess(result, message) { if (result?.Code !== 1) throw new Error(result?.Msg || message); return result },
    validCoordinatePair: () => false,
    formatFieldValue: (value, field, options) => value == null ? options?.empty || '' : String(value),
    resolveCustomerDevice: async () => null,
    removeCachePrefix() {},
    callApiEngine: async () => ({ Code: 1, Data: {} }),
    V8: { FormEngine: { GetFormData: async () => ({ Code: 2 }), UptFormData: async () => ({ Code: 1 }) } },
    ...overrides
  }
}

test('安装任务隐藏重复处理区，维修和换芯保养保留处理区，模板可编译', () => {
  const parsed = parse(pageSource)
  assert.deepEqual(parsed.errors, [])
  assert.deepEqual(compileTemplate({ source: parsed.descriptor.template.content, filename: 'device.vue', id: 'device-service-fields' }).errors, [])
  const firstSections = [...pageSource.matchAll(/<view([^>]*)class="section-band"/g)].slice(0, 2)
  assert.equal(firstSections.length, 2)
  assert.ok(firstSections.every((section) => section[1].includes('v-if="!isInstall"')))
  const page = loadPage()
  assert.equal(page.computed.isInstall.call({ taskType: '', device: { FuwuLX: '安装' } }), true)
  assert.equal(page.computed.isInstall.call({ taskType: '维修', device: {} }), false)
  assert.equal(page.computed.isInstall.call({ taskType: '换芯保养', device: {} }), false)
})

test('安装任务提交不提示补结果照片，维修任务仍可取消无照片提交', async () => {
  for (const install of [true, false]) {
    let prompts = 0
    let saves = 0
    const page = loadPage({
      uni: { showModal(options) { prompts++; options.success({ confirm: false }) }, showLoading() {}, hideLoading() {}, showToast() {}, $emit() {} },
      saveTaskDevice: async () => { saves++ }, removeTaskDraft() {}, setTimeout() {}
    })
    await page.methods.submit.call({
      isInstall: install, isCompleted: false, submitting: false, locating: false,
      form: { JieguoTP: '[]', Beizhu: '安装完成' }, parseUpload: () => [], device: {},
      saveDraft() { throw new Error('不应保存失败草稿') }
    })
    assert.equal(prompts, install ? 0 : 1)
    assert.equal(saves, install ? 1 : 0)
  }
})

test('设备状态与备注从客户设备档案读取，档案状态覆盖历史快照', async () => {
  assert.ok(CUSTOMER_DEVICE_SELECT_FIELDS.includes('ShebeiZT'))
  assert.ok(CUSTOMER_DEVICE_SELECT_FIELDS.includes('Beizhu'))
  const context = taskRuntime({
    callApiEngine: async () => ({ Code: 1, Data: { Id: 'task-device', ShebeiZT: '旧状态' } }),
    resolveCustomerDevice: async () => ({ Id: 'device', ShebeiZT: '使用中', Beizhu: '检查进水阀' })
  })
  const load = vm.runInNewContext(`(function () { ${functionSource('loadTaskDeviceDetail', 'loadTaskEquipmentPackage')}; return loadTaskDeviceDetail })()`, context)
  const result = await load('task-device')
  assert.equal(result.ShebeiZT, '使用中')
  assert.equal(result.Beizhu, '检查进水阀')
})

test('关联档案读取失败保留已有状态，真实空状态不伪造成使用中', async () => {
  for (const status of ['', '停用']) {
    const context = taskRuntime({
      callApiEngine: async () => ({ Code: 1, Data: { Id: 'task-device', ShebeiZT: status } }),
      resolveCustomerDevice: async () => { throw new Error('没有档案权限') }
    })
    const load = vm.runInNewContext(`(function () { ${functionSource('loadTaskDeviceDetail', 'loadTaskEquipmentPackage')}; return loadTaskDeviceDetail })()`, context)
    assert.equal((await load('task-device')).ShebeiZT, status)
  }
})

test('备注随草稿恢复，已完成任务只读并忽略未提交草稿', async () => {
  let draft = null
  let completed = false
  const page = loadPage({
    loadTaskDeviceDetail: async () => ({ Beizhu: '平台备注', FuwuZTZ: completed ? '1' : '0' }),
    writeTaskDraft: (key, value) => { draft = { ...value, savedAt: 1 } },
    readTaskDraft: () => draft, removeTaskDraft() {}
  })
  const state = { id: 'task-device', prepareFileContexts: async () => {}, isCompleted: false }
  page.methods.initializeForm.call(state)
  assert.equal(state.form.Beizhu, '')
  await page.methods.loadDevice.call(state)
  assert.equal(state.form.Beizhu, '平台备注')
  state.form.Beizhu = '工程师草稿'
  page.methods.saveDraft.call(state, false)
  await page.methods.loadDevice.call(state)
  assert.equal(state.form.Beizhu, '工程师草稿')
  completed = true
  await page.methods.loadDevice.call(state)
  assert.equal(state.form.Beizhu, '平台备注')
  assert.equal(state.draftRestored, false)
  assert.match(pageSource, /<text>服务类型<\/text>[\s\S]*?v-model="form\.Beizhu"[^>]*:disabled="isCompleted"/)
  assert.match(pageSource, /locating \? '定位中…' : '重新定位'/)
})

test('无法关联设备档案时备注不能静默丢失', async () => {
  const context = taskRuntime()
  const save = vm.runInNewContext(`(function () { ${functionSource('saveTaskDevice', 'addTaskDevices')}; return saveTaskDevice })()`, context)
  await assert.rejects(save('task-device', '维修', { Beizhu: '现场备注' }), /未找到对应的客户设备档案/)
})

for (const note of ['售后现场备注', '', undefined]) test(`备注只保存到现有客户设备字段，兼容清空及旧客户端：${JSON.stringify(note)}`, async () => {
  const writes = []
  const context = taskRuntime({
    resolveCustomerDevice: async () => ({ Id: 'device' }),
    V8: { FormEngine: { UptFormData: async (table, row) => { writes.push({ table, row }); return { Code: 1 } } } }
  })
  const save = vm.runInNewContext(`(function () { ${functionSource('saveTaskDevice', 'addTaskDevices')}; return saveTaskDevice })()`, context)
  const values = { AnzhuangWZ: '一楼' }
  if (note !== undefined) values.Beizhu = note
  await save('task-device', '维修', values)
  assert.equal(writes.length, 2)
  assert.equal(writes[0].table, 'Diy_KehuSB')
  assert.equal(writes[0].row.Beizhu, note)
  assert.equal(Object.hasOwn(writes[0].row, 'Beizhu'), note !== undefined)
  assert.equal(writes[1].table, 'diy_shouhousp')
  assert.equal(Object.hasOwn(writes[1].row, 'Beizhu'), false, '售后设备表没有备注列')
})

test('客户设备备注保存失败时不能完成任务', async () => {
  const writes = []
  const context = taskRuntime({
    resolveCustomerDevice: async () => ({ Id: 'device' }),
    V8: { FormEngine: { UptFormData: async (table) => { writes.push(table); return { Code: 0, Msg: '无编辑权限' } } } }
  })
  const save = vm.runInNewContext(`(function () { ${functionSource('saveTaskDevice', 'addTaskDevices')}; return saveTaskDevice })()`, context)
  await assert.rejects(save('task-device', '维修', { Beizhu: '备注' }), /无编辑权限/)
  assert.deepEqual(writes, ['Diy_KehuSB'])
})
