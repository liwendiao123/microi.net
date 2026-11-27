import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { nativeFormActions } from '../src/pages/native-form/utils/native-form-actions.mjs'

const menu = { Id: 'fault-menu', FormBtns: [
  { Id: 'assign-button', Name: '指派接单', ActionSchema: { Key: 'assign', Label: '指派接单', ActionType: 'Navigate',
    VisibleWhen: { Rules: [{ Field: 'CanAssign', Operator: '=', Value: 1 }] } } },
  { Id: 'ack-button', Name: '确认接单', ActionSchema: { Key: 'ack', Label: '确认接单', ActionType: 'ApiEngine', ApiEngineKey: 'fault-action',
    VisibleWhen: { Rules: [{ Field: 'CanAcknowledge', Operator: '=', Value: 1 }] } } },
  { Id: 'task-button', Name: '查看售后任务', ActionSchema: { Key: 'task', Label: '查看售后任务', ActionType: 'Navigate',
    VisibleWhen: { Rules: [{ Field: 'TaskId', Operator: 'IsNotEmpty' }] } } }
] }
const user = { _RoleLimits: [{ Type: 'Menu', FkId: menu.Id, Permission: ['assign-button', 'ack-button', 'task-button'] }] }
const form = { Id: 'fault-1', CanAssign: 1, CanAcknowledge: 1 }

test('无自定义视图时原生详情仍展示表单按钮，接单后更新为关联任务入口', () => {
  assert.deepEqual(nativeFormActions({ menu, form, user }).map(a => a.Key), ['assign', 'ack'])
  assert.deepEqual(nativeFormActions({ menu, form: { Id: form.Id, TaskId: 'task-1' }, user }).map(a => a.Key), ['task'])
})

test('跨入口去重；视图同名动作、其他菜单授权、撤权和无记录均不能放开按钮', () => {
  const repeatedMenu = { ...menu, MoreBtns: JSON.stringify(menu.FormBtns) }
  const manifest = { Actions: [menu.FormBtns[1].ActionSchema] }
  assert.equal(nativeFormActions({ menu: repeatedMenu, manifest, form, user }).length, 2)
  assert.equal(nativeFormActions({ menu, manifest, form, user: {} }).length, 0)
  assert.equal(nativeFormActions({ menu, form, user: { _RoleLimits: [{ FkId: 'another', Permission: ['ack-button'] }] } }).length, 0)
  assert.equal(nativeFormActions({ menu, form: { CanAssign: 1 }, user }).length, 0)
  assert.equal(nativeFormActions({ menu, form, user, mode: 'Edit' }).length, 0)
  assert.equal(nativeFormActions({ form, user }).length, 0)
  assert.equal(nativeFormActions({ menu, form, user: { Level: 9999 } }).length, 2)
})

const source = fs.readFileSync(new URL('../src/pages/native-form/index.vue', import.meta.url), 'utf8')
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '').replace('export default', 'const component =')

function pageFixture(execute = async () => ({ Code: 1 })) {
  const calls = []
  const component = vm.runInNewContext(`${script}; component`, {
    themeMixin: {}, MciBusinessRelatedList: {}, MciCustomerPicker: {}, MciPosterDetail: {}, MciVisitTargetFields: {},
    nativeFormActions, getUser: () => user, executeViewAction: execute,
    uni: { $emit: (...args) => calls.push(args) },
    showRowActionSheet: actions => calls.push({ itemList: actions.map(a => a.Label) })
  })
  const page = { ...component.methods, mode: 'View', actionMenu: menu, form, tableName: 'faults', rowId: form.Id,
    tenantFormPresentation: {}, moduleActionRunning: false, loadForm: async () => calls.push('refresh') }
  Object.defineProperty(page, 'moduleFormActions', { get: () => component.computed.moduleFormActions.call(page) })
  return { page, calls }
}

test('实际详情按钮调用携带原菜单和记录，刷新及列表通知正常；取消和失败不发成功通知', async () => {
  let contexts = []
  const f = pageFixture(async (action, context) => { contexts.push(context); await context.refresh(); return { Code: 1 } })
  await f.page.runModuleFormAction(f.page.moduleFormActions[1])
  assert.equal(contexts[0].form.Id, form.Id)
  assert.equal(contexts[0].menu.Id, menu.Id)
  assert.equal(f.calls[0], 'refresh')
  assert.equal(f.calls[1][0], 'microi:data-changed')
  assert.equal(f.page.moduleActionRunning, false)
  for (const result of [null, { Code: 0 }]) {
    const failed = pageFixture(async () => result)
    await failed.page.runModuleFormAction(failed.page.moduleFormActions[1])
    assert.equal(failed.calls.length, 0)
    assert.equal(failed.page.moduleActionRunning, false)
  }
})

test('实际页面拒绝重入、隐藏动作和编辑态操作，更多菜单保留剩余动作', async () => {
  let finish, count = 0
  const f = pageFixture(() => { count++; return new Promise(resolve => { finish = resolve }) })
  const pending = f.page.runModuleFormAction(f.page.moduleFormActions[1])
  await f.page.runModuleFormAction(f.page.moduleFormActions[1])
  assert.equal(count, 1)
  finish({ Code: 0 }); await pending
  f.page.openModuleFormActions()
  assert.deepEqual(Array.from(f.calls[0].itemList), ['确认接单'])
  await f.page.runModuleFormAction({ Key: 'unknown' })
  f.page.mode = 'Edit'
  await f.page.runModuleFormAction({ Key: 'ack' })
  assert.equal(count, 1)
  assert.match(source, /@tap="runModuleFormAction\(moduleFormActions\[0\]\)"/)
})
