import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import workspacePaths from '../scripts/lib/workspace-paths.js'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('..', import.meta.url))
const enginePath = workspacePaths.findSyncedXjyEngine(project, 'xjy-iot-fault-action')
const engine = fs.readFileSync(enginePath, 'utf8')
const tenant = path.resolve(path.dirname(enginePath), '../..')
const event = fs.readFileSync(path.join(tenant, '表单引擎/设备故障报警（diy_xjy_iot_fault）/表单V8事件/后端数据处理V8事件（ServerDataV8）.js'), 'utf8')
const roleId = '11111111-1111-1111-1111-111111111111'
const serviceRole = 'e0d8e90e-de93-4937-9988-176095377d32'

function fixture(options = {}) {
  const user = { Id: 'operator', State: 1, Level: 1, TenantId: 'merchant', RoleIds: JSON.stringify([roleId]), ...options.user }
  const row = { Id: 'fault-1', TenantId: 'merchant', Status: '待接单', RecipientId: 'someone', AttemptsJson: '[]', ...options.row }
  const recipient = { Id: 'service', State: 1, TenantId: 'merchant', Name: '服务人员', Phone: 'phone', RoleIds: JSON.stringify([serviceRole]), ...options.recipient }
  const writes = []
  const grants = options.grants ?? ['iotfault-assign']
  const V8 = {
    CurrentUser: { Id: user.Id, RoleIds: JSON.stringify(['forged']), Level: 9999 },
    Param: { Action: 'Assign', Id: row.Id, AssignUserId: recipient.Id, PlannedServiceAt: '2026-11-04 10:30', ...options.param },
    Form: row, CacheData: {},
    DbTrans: { FromSql(sql) {
      const parameters = {}
      const query = {
        AddInParameter(name, value) { parameters[name] = value; return query },
        ToArray() {
          if (sql.includes('FROM sys_role WHERE')) return options.deletedRole ? [] : [{ Id: roleId, Level: options.roleLevel || 1 }]
          if (sql.includes('FROM sys_rolelimit r')) return [{ Permission: options.malformedPermission ? '{' : JSON.stringify(grants) }]
          if (sql.includes('FROM Sys_User WHERE')) return [recipient]
          return []
        },
        First() {
          if (sql.includes('FROM diy_xjy_iot_fault')) {
            if (parameters['@id'] !== row.Id) return null
            if (!parameters['@admin'] && (parameters['@tenant'] !== row.TenantId ||
              !parameters['@tenant'] || (!parameters['@manager'] && row.RecipientId !== user.Id))) return null
            return { ...row }
          }
          return null
        }
      }
      return query
    } },
    FormEngine: {
      GetFormData(table, { Id }) { return { Code: 1, Data: Id === user.Id ? user : recipient } },
      UptFormData(table, values) { writes.push(values); return { Code: 1 } }
    }
  }
  return { V8, writes, row }
}
function run(options) {
  const f = fixture(options)
  const result = vm.runInNewContext(`(function(){${engine}\n})()`, { V8: f.V8, DateNow: () => '2026-11-03 17:00:00' })
  return { ...f, result }
}

test('后台新授权角色无需加入固定名单即可指派，并在行能力和表单地址上保持一致', () => {
  const f = run()
  assert.equal(f.result.Code, 1)
  assert.equal(f.writes[0].RecipientId, 'service')
  assert.equal(f.writes[0].AssignedBy, 'operator')
  assert.equal(f.writes[0].PlannedServiceAt, '2026-11-04 10:30:00')
  const context = fixture()
  vm.runInNewContext(event, { V8: context.V8 })
  assert.equal(context.row.CanAssign, 1)
  const url = new URL(context.row.AssignmentMobileUrl, 'https://example.invalid')
  assert.equal(url.pathname, '/pages/native-form/index')
  assert.equal(url.searchParams.get('id'), 'fault-1')
  assert.equal(JSON.parse(url.searchParams.get('defaults')).FaultCommand, 'xjy-iot-fault-assign')
  assert.deepEqual(JSON.parse(url.searchParams.get('fields')), ['AssignUserId', 'AssignUserPhone', 'PlannedServiceAt', 'AssignmentReason'])
})

for (const [name, options] of [
  ['未授权', { grants: [] }], ['撤销角色', { deletedRole: true }], ['损坏权限', { malformedPermission: true }],
  ['伪造高权限快照', { grants: [], user: { Level: 9998 } }],
  ['跨商家报警', { row: { TenantId: 'another' } }], ['跨商家人员', { recipient: { TenantId: 'another' } }],
  ['已生成任务', { row: { TaskId: 'task' } }], ['已完成', { row: { Status: '已完成' } }],
  ['已停用人员', { recipient: { State: 0 } }], ['无售后角色', { recipient: { RoleIds: JSON.stringify([roleId]) } }],
  ['无效日期', { param: { PlannedServiceAt: '2026-02-30 10:30' } }]
]) test(`${name}拒绝指派且没有写入`, () => {
  const f = run(options)
  assert.equal(f.result.Code, 0, f.result.Msg)
  assert.equal(f.writes.length, 0)
})

test('重复提交相同安排幂等，候选查询只读且无权限时拒绝', () => {
  const f = run({ row: { ManualRecipientId: 'service', RecipientId: 'service', PlannedServiceAt: '2026-11-04 10:30:00' } })
  assert.equal(f.result.Code, 1); assert.equal(f.writes.length, 0)
  const candidates = run({ param: { Action: 'Candidates' } })
  assert.equal(candidates.result.Code, 1); assert.equal(candidates.writes.length, 0)
  assert.equal(run({ grants: [], param: { Action: 'Candidates' } }).result.Code, 0)
})

test('未授权、已完成和有任务时行卡片不提供指派地址', () => {
  for (const options of [{ grants: [], row: { RecipientId: 'operator' } }, { row: { Status: '已完成' } }, { row: { TaskId: 'task' } }]) {
    const f = fixture(options)
    vm.runInNewContext(event, { V8: f.V8 })
    assert.equal(f.row.CanAssign, 0)
    assert.equal(f.row.AssignmentMobileUrl, '')
  }
})

test('没有写事务的列表和详情从主库读取角色授权', () => {
  const f = fixture()
  f.V8.Db = f.V8.DbTrans
  f.V8.DbTrans = null
  vm.runInNewContext(event, { V8: f.V8 })
  assert.equal(f.row.CanAssign, 1)
})
