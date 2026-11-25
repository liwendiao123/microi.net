import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { isFaultAssignment, faultAssignmentParams, saveFaultAssignment, FAULT_ASSIGNMENT_COMMAND } from '../src/tenants/xjy/fault-assignment.mjs'
import { collectModuleActions, isActionVisible } from '../src/platform/view-schema-core.mjs'

const source = fs.readFileSync(new URL('../src/tenants/xjy/form.js', import.meta.url), 'utf8')
  .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
  .replace(/export default/g, 'const exported =').replace(/export (?=(?:async )?function|const)/g, '')
// 加载原表单脚本时移除了import，须显式提供当前会话与表单补丁协议，才能验证真实初始化路径。
const hooks = vm.runInNewContext(`${source}; exported`, { isFaultAssignment, faultAssignmentParams, FAULT_ASSIGNMENT_COMMAND,
  getUser: () => ({ Id: 'operator', Name: '派单人员' }) })
const ctx = () => ({ tableName: 'diy_xjy_iot_fault', rowId: 'fault-1', menuId: 'menu-1',
  defaultValues: { FaultCommand: FAULT_ASSIGNMENT_COMMAND }, state: {},
  patchForm(values) { Object.assign(this.form, values) },
  form: { CanAssign: 1, AssignUserId: 'person-1', PlannedServiceAt: '2026-11-04 10:30', AssignmentReason: ' 上门维修 ' } })

test('原生表单选人、时间和说明通过指派接口提交，不信任能力和审计字段', async () => {
  const context = ctx()
  await hooks.initialize(context)
  assert.equal(context.form.AssignedBy, 'operator')
  assert.equal(context.form.AssignedName, '派单人员')
  assert.match(context.form.AssignedAt, /^\d{4}-\d{2}-\d{2} /)
  const values = await hooks.beforeSubmit(context)
  values.CanAssign = 1; values.AssignedBy = 'forged'; values.TenantId = 'other'
  const calls = []
  const result = await saveFaultAssignment({ ...context, values }, async (...args) => {
    calls.push(args); return { Code: 1, Data: { Id: context.rowId } }
  })
  assert.equal(result.Code, 1)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], ['xjy-iot-fault-action', {
    Action: 'Assign', Id: 'fault-1', AssignUserId: 'person-1', PlannedServiceAt: '2026-11-04 10:30',
    AssignmentReason: '上门维修', _SysMenuId: 'menu-1'
  }])
  assert.equal(hooks.getFieldPresentation(context, { Name: 'AssignUserPhone' }).readonly, true)
})

test('缺人、缺时间、权限撤销和服务端失败均阻止提交，普通编辑不被拦截', async () => {
  assert.throws(() => faultAssignmentParams('fault', {}), /请选择服务人员/)
  assert.throws(() => faultAssignmentParams('fault', { AssignUserId: 'person' }), /请选择计划服务时间/)
  const revoked = ctx(); revoked.form.CanAssign = 0
  await assert.rejects(() => hooks.initialize(revoked), /权限已撤销/)
  await assert.rejects(() => hooks.beforeSubmit(revoked), /权限已撤销/)
  const context = ctx()
  await assert.rejects(() => saveFaultAssignment({ ...context, values: { ...context.form, FaultCommand: FAULT_ASSIGNMENT_COMMAND } },
    async () => ({ Code: 0, Msg: '指派权限已撤销' })), /指派权限已撤销/)
  assert.equal(await saveFaultAssignment({ ...context, values: context.form }, () => { throw Error('不应调用') }), null)
  assert.equal(await saveFaultAssignment({ ...context, tableName: 'other', values: { FaultCommand: FAULT_ASSIGNMENT_COMMAND } }, () => { throw Error('不应调用') }), null)
})

test('列表和详情均识别指派入口并遵守服务端 CanAssign，取消打开不执行写入', () => {
  const action = { Key: 'assign', Label: '指派接单', ActionType: 'Navigate', ParamMap: { Target: '$form.AssignmentMobileUrl' },
    VisibleWhen: { Rules: [{ Field: 'CanAssign', Operator: '=', Value: 1 }] } }
  const menu = { MoreBtns: [{ Id: 'iotfault-assign', V8CodeShow: 'PC only', ActionSchema: action }] }
  for (const scene of ['Card', 'Detail']) {
    const actions = collectModuleActions(menu, scene)
    assert.equal(actions.length, 1)
    assert.equal(isActionVisible(actions[0], { CanAssign: 1 }), true)
    assert.equal(isActionVisible(actions[0], { CanAssign: 0 }), false)
  }
})

test('报警详情按已联系 ID 回显历史姓名，人员重新指派不会串名', () => {
  const field = { Name: 'AttemptedUserIds' }
  const context = { ...ctx(), mode: 'View', defaultValues: {}, form: {
    AttemptedUserIds: '|former|current|former|unknown|',
    RecipientId: 'current',
    RecipientName: '当前负责人',
    AttemptsJson: JSON.stringify([
      { UserId: 'former', Name: '历史姓名' },
      { UserId: 'removed', Name: '上轮负责人' },
      { UserId: 'former', Name: '' }
    ])
  } }
  assert.equal(hooks.getFieldPresentation(context, field).displayValue, '历史姓名、当前负责人、姓名未记录')
  assert.equal(context.form.AttemptedUserIds, '|former|current|former|unknown|')
  assert.equal(hooks.getFieldPresentation({ ...context, mode: 'Edit' }, field).displayValue, undefined)

  context.form.AttemptedUserIds = '|current|'
  context.form.AttemptsJson = 'invalid JSON'
  assert.equal(hooks.getFieldPresentation(context, field).displayValue, '当前负责人')
  context.form.AttemptedUserIds = '|'
  assert.equal(hooks.getFieldPresentation(context, field).displayValue, '')
})
