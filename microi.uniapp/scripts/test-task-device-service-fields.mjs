import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { CUSTOMER_DEVICE_SELECT_FIELDS } from '../src/tenants/xjy/task-device-reference.mjs'

const pageSource = fs.readFileSync(new URL('../src/pages/task/device.vue', import.meta.url), 'utf8')
const taskSource = fs.readFileSync(new URL('../src/utils/xjy-task.js', import.meta.url), 'utf8')
const functionSource = (name, next) => taskSource.slice(taskSource.indexOf(`export async function ${name}`), taskSource.indexOf(`export async function ${next}`)).replace('export ', '')
const completedReceipt = { Id: 'task-device', ShouhouDDID: 'task', FuwuZT: '已完成', FuwuZTZ: '1' }
const taskScope = { taskId: 'task', sysMenuId: 'child-menu', tableChildAuth: { ParentRowId: 'task' } }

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
    TASK_PHOTO_FIELDS: [{ name: 'JieguoTP' }],
    formatFieldValue: (value, field, options) => value == null ? options?.empty || '' : String(value),
    resolveCustomerDevice: async () => null,
    removeCachePrefix() {},
    callApiEngine: async () => ({ Code: 1, Data: {} }),
    V8: { FormEngine: { GetFormData: async () => ({ Code: 2 }) } },
    ...overrides
  }
}

test('安装任务在验收照片前显示共用的结果照片，处理结果文字仅用于其他服务类型', () => {
  const parsed = parse(pageSource)
  assert.deepEqual(parsed.errors, [])
  assert.deepEqual(compileTemplate({ source: parsed.descriptor.template.content, filename: 'device.vue', id: 'device-service-fields' }).errors, [])
  const sections = parsed.descriptor.template.content.split(/(?=<view[^>]*class="section-band")/)
  const [, result, resultPhotos, acceptancePhotos] = sections
  assert.match(result, /^<view v-if="!isInstall" class="section-band">[\s\S]*v-model="form\.ChuliJG"/)
  assert.match(resultPhotos, /^<view class="section-band">[\s\S]*v-model="form\.JieguoTP"[^>]*:file-context="photoFileContext\('JieguoTP'\)"[^>]*:readonly="isCompleted"/)
  assert.match(resultPhotos, /openWatermark\('JieguoTP'\)/)
  assert.match(acceptancePhotos, /^<view v-if="isInstall" class="section-band">[\s\S]*安装验收照片/)
  assert.equal(parsed.descriptor.template.content.match(/v-model="form\.JieguoTP"/g)?.length, 1)
  const page = loadPage()
  assert.equal(page.computed.isInstall.call({ taskType: '', device: { FuwuLX: '安装' } }), true)
  assert.equal(page.computed.isInstall.call({ taskType: '维修', device: {} }), false)
  assert.equal(page.computed.isInstall.call({ taskType: '换芯保养', device: {} }), false)
})

test('安装任务提交不提示补结果照片，维修任务仍可取消无照片提交', async () => {
  for (const install of [true, false]) {
    let prompts = 0
    let saves = 0
    const feedback = []
    const page = loadPage({
      uni: {
        showModal(options) { prompts++; options.success({ confirm: false }) },
        showLoading() {}, hideLoading() { feedback.push('hide') },
        showToast({ title }) { feedback.push(title) }, $emit() {}
      },
      saveTaskDevice: async (id, values, scope) => { assert.equal(scope.taskId, 'task'); saves++ },
      removeTaskDraft() {}, setTimeout() {}
    })
    await page.methods.submit.call({
      isInstall: install, isCompleted: false, submitting: false, locating: false,
      form: { JieguoTP: '[]', Beizhu: '安装完成' }, parseUpload: () => [], device: { ShouhouDDID: 'task' },
      fileContexts: {}, mediaReady: () => true, removeDraftWithMedia() {},
      saveDraft() { throw new Error('不应保存失败草稿') }
    })
    assert.equal(prompts, install ? 0 : 1)
    assert.equal(saves, install ? 1 : 0)
    assert.deepEqual(feedback, install ? ['hide', '设备处理完成'] : [])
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

test('备注和结果照片随草稿恢复，已完成任务只读显示服务端记录', async () => {
  let draft = null
  let completed = false
  const savedPhoto = '[{"Path":"/device/result.jpg"}]'
  const draftPhoto = '[{"Path":"/device/draft.jpg"}]'
  const page = loadPage({
    loadTaskDeviceDetail: async () => ({ Beizhu: '平台备注', JieguoTP: savedPhoto, FuwuZTZ: completed ? '1' : '0' }),
    writeTaskDraft: (key, value) => { draft = { ...value, savedAt: 1 } },
    readTaskDraft: () => draft, removeTaskDraft() {}
  })
  const state = { ...page.data(), ...page.methods, id: 'task-device', prepareFileContexts: async () => {}, isCompleted: false }
  page.methods.initializeForm.call(state)
  assert.equal(state.form.Beizhu, '')
  await page.methods.loadDevice.call(state)
  assert.equal(state.form.Beizhu, '平台备注')
  state.form.Beizhu = '工程师草稿'
  state.form.JieguoTP = draftPhoto
  await page.methods.saveDraft.call(state, false)
  await page.methods.loadDevice.call(state)
  assert.equal(state.form.Beizhu, '工程师草稿')
  assert.equal(state.form.JieguoTP, draftPhoto)
  completed = true
  await page.methods.loadDevice.call(state)
  assert.equal(state.form.Beizhu, '平台备注')
  assert.equal(state.form.JieguoTP, savedPhoto)
  assert.equal(state.draftRestored, false)
  assert.match(pageSource, /<text>服务类型<\/text>[\s\S]*?v-model="form\.Beizhu"[^>]*:disabled="isCompleted"/)
  assert.match(pageSource, /locating \? '定位中…' : '重新定位'/)
})

test('没有服务端完成回执时保留草稿', async () => {
  for (const Data of [null, { ...completedReceipt, FuwuZTZ: '0' }, { ...completedReceipt, ShouhouDDID: 'different-task' }]) {
    const context = taskRuntime({ V8: { ApiEngine: { Run: async () => ({ Code: 1, Data }) } } })
    const save = vm.runInNewContext(`(function () { ${functionSource('saveTaskDevice', 'addTaskDevices')}; return saveTaskDevice })()`, context)
    await assert.rejects(save('task-device', { Beizhu: '现场备注' }, taskScope), /尚未确认设备完成/)
  }
})

for (const note of ['售后现场备注', '', undefined]) test(`一次提交保留备注的写入、清空及省略语义：${JSON.stringify(note)}`, async () => {
  const writes = []
  const context = taskRuntime({
    V8: { ApiEngine: { Run: async (key, request) => { writes.push({ key, request }); return { Code: 1, Data: completedReceipt } } } }
  })
  const save = vm.runInNewContext(`(function () { ${functionSource('saveTaskDevice', 'addTaskDevices')}; return saveTaskDevice })()`, context)
  const values = { AnzhuangWZ: '一楼', JieguoTP: '[{"Path":"/device/result.jpg"}]', DingdanID: 'ignored', FuwuZTZ: 'ignored' }
  if (note !== undefined) values.Beizhu = note
  await save('task-device', values, taskScope)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].key, 'DevicePic')
  assert.equal(writes[0].request.Action, 'CompleteTaskDevice')
  const details = writes[0].request.TaskDevice
  assert.equal(details.TaskId, 'task')
  assert.equal(details.SysMenuId, 'child-menu')
  assert.equal(details.TableChildAuth.ParentRowId, 'task')
  assert.equal(details.Remark, note)
  assert.equal(details.Values.JieguoTP, values.JieguoTP)
  assert.equal(Object.hasOwn(details, 'Remark'), note !== undefined)
  assert.equal(Object.hasOwn(details.Values, 'Beizhu'), false)
  assert.equal(Object.hasOwn(details.Values, 'DingdanID'), false)
  assert.equal(Object.hasOwn(details.Values, 'FuwuZTZ'), false)
})

test('客户设备备注保存失败时不能完成任务', async () => {
  const context = taskRuntime({ V8: { ApiEngine: { Run: async () => ({ Code: 0, Msg: '设备备注保存失败' }) } } })
  const save = vm.runInNewContext(`(function () { ${functionSource('saveTaskDevice', 'addTaskDevices')}; return saveTaskDevice })()`, context)
  await assert.rejects(save('task-device', { Beizhu: '备注' }, taskScope), /设备备注保存失败/)
})

test('已提交回执按成功处理且不再次写入', async () => {
  const context = taskRuntime({
    V8: { ApiEngine: { Run: async () => ({ Code: 1, Data: { ...completedReceipt, AlreadySubmitted: true } }) } }
  })
  const save = vm.runInNewContext(`(function () { ${functionSource('saveTaskDevice', 'addTaskDevices')}; return saveTaskDevice })()`, context)
  assert.equal((await save('task-device', { ChuliJG: '未写入的重试结果' }, taskScope)).alreadySubmitted, true)
})
