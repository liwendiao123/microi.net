import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const source = readFileSync(new URL('../src/tenants/xjy/api-engines/after-sales-submit-before.js', import.meta.url), 'utf8')
const submitBefore = new Function('V8', source)

test('普通编辑不能单独更换商家或报修来源', () => {
  const old = { Id: 'task-1', TenantId: 'a', TaskSource: 'CustomerRepair' }
  for (const change of [{ TenantId: 'b' }, { TaskSource: 'Manual' }]) {
    const result = submitBefore({ FormSubmitAction: 'Upt', OldForm: old, Form: { Id: old.Id, ...change } })
    assert.equal(result?.Code, 0)
  }
})

test('服务人员快照以当前事务旧行的商家及账号为准，拒绝串行和错人', () => {
  const transaction = {}
  const task = { Id: 'task-1', TenantId: 'a', ShouhouRYID: 'service' }
  const user = { Id: 'service', State: 1, TenantId: 'a', Name: '服务员', Phone: '123' }
  const run = (stored, employee) => {
    const form = { Id: task.Id, ShouhouRY: '修改过的姓名' }
    const result = submitBefore({
      FormSubmitAction: 'Update', Form: form, OldForm: { Id: task.Id }, DbTrans: transaction,
      FormEngine: { GetFormData(table, query, scope) {
        assert.equal(scope, transaction)
        assert.equal(query.Id, table === 'Sys_User' ? user.Id : task.Id)
        return { Code: 1, Data: table === 'Sys_User' ? employee : stored }
      } }
    })
    return { result, form }
  }
  const valid = run(task, user)
  assert.equal(valid.result, undefined)
  assert.equal(valid.form.ShouhouRY, user.Name)
  assert.equal(valid.form.ShouhouRYDH, user.Phone)
  assert.equal(run({ ...task, Id: 'another' }, user).result?.Code, 0)
  for (const change of [{ Id: 'other' }, { State: 0 }, { TenantId: 'b' }, { IsDeleted: 1 }]) {
    assert.equal(run(task, { ...user, ...change }).result?.Code, 0)
  }
})

test('普通售后任务新增不占用返工来源唯一索引', () => {
  for (const sourceId of [undefined, '', '伪造来源任务']) {
    const form = { TenantId: 'tenant-a', ReworkSourceTaskId: sourceId }
    const result = submitBefore({ FormSubmitAction: 'Add', Form: form })
    assert.equal(result, undefined)
    assert.equal(form.ReworkSourceTaskId, null)
  }
})

test('普通售后任务新增不占用报修请求唯一索引，报修任务保留接口标识', () => {
  const normal = { TaskSource: 'Manual', RepairRequestKey: '', RepairRequestHash: '' }
  submitBefore({ FormSubmitAction: 'Add', Form: normal })
  assert.equal(normal.RepairRequestKey, null)
  assert.equal(normal.RepairRequestHash, null)

  const repair = { TaskSource: 'CustomerRepair', RepairRequestKey: 'request-1', RepairRequestHash: 'hash-1' }
  submitBefore({ FormSubmitAction: 'Insert', Form: repair })
  assert.equal(repair.RepairRequestKey, 'request-1')
  assert.equal(repair.RepairRequestHash, 'hash-1')
})

test('普通编辑保留既有返工关联，并把历史空值规范为 NULL', () => {
  for (const [oldValue, expected] of [['', null], [null, null], ['source-task', 'source-task']]) {
    const form = { ReworkSourceTaskId: '伪造来源任务' }
    const result = submitBefore({ FormSubmitAction: 'Upt', Form: form, OldForm: { ReworkSourceTaskId: oldValue } })
    assert.equal(result, undefined)
    assert.equal(form.ReworkSourceTaskId, expected)
  }
})

test('普通编辑将空报修关联规范为 NULL，报修编辑恢复旧标识且不接受客户端覆盖', () => {
  const normal = { Id: 'normal-1', RepairRequestKey: '', RepairRequestHash: '' }
  submitBefore({ FormSubmitAction: 'Update', Form: normal, OldForm: {
    Id: 'normal-1', TaskSource: 'Manual', RepairRequestKey: '', RepairRequestHash: ''
  } })
  assert.equal(normal.RepairRequestKey, null)
  assert.equal(normal.RepairRequestHash, null)

  const repair = { Id: 'repair-1', RepairRequestKey: '', RepairRequestHash: '' }
  submitBefore({ FormSubmitAction: 'Upt', Form: repair, OldForm: {
    Id: 'repair-1', TaskSource: 'CustomerRepair', RepairRequestKey: 'request-1', RepairRequestHash: 'hash-1'
  } })
  assert.equal(repair.RepairRequestKey, 'request-1')
  assert.equal(repair.RepairRequestHash, 'hash-1')
})

test('旧表单投影缺少关联字段时，在同一事务内按任务 Id 回读后恢复报修标识', () => {
  const transaction = {}
  const form = { Id: 'repair-2', RepairRequestKey: '', RepairRequestHash: '' }
  let readQuery
  const result = submitBefore({
    FormSubmitAction: 'Update', Form: form, OldForm: { Id: 'repair-2' }, DbTrans: transaction,
    FormEngine: {
      GetFormData(table, query, passedTransaction) {
        assert.equal(table, 'Diy_ShouhouDD')
        assert.equal(passedTransaction, transaction)
        readQuery = query
        return { Code: 1, Data: {
          Id: 'repair-2', TaskSource: 'CustomerRepair',
          RepairRequestKey: 'request-2', RepairRequestHash: 'hash-2', ReworkSourceTaskId: null
        } }
      }
    }
  })
  assert.equal(result, undefined)
  assert.equal(readQuery.Id, 'repair-2')
  assert.deepEqual(readQuery._SelectFields.slice(0, 5), ['Id', 'TaskSource', 'RepairRequestKey', 'RepairRequestHash', 'ReworkSourceTaskId'])
  assert.equal(form.RepairRequestKey, 'request-2')
  assert.equal(form.RepairRequestHash, 'hash-2')
})

test('PC 编辑投影缺少验收字段时回读旧值，不误报流程字段被修改', () => {
  const transaction = {}
  const form = { Id: 'task-3', ShangjiaYSZT: '待验收' }
  const result = submitBefore({
    FormSubmitAction: 'Update', Form: form, OldForm: { Id: 'task-3' }, DbTrans: transaction,
    FormEngine: {
      GetFormData(table, query, passedTransaction) {
        assert.equal(table, 'Diy_ShouhouDD')
        assert.equal(passedTransaction, transaction)
        return { Code: 1, Data: { Id: 'task-3', ShangjiaYSZT: '待验收' } }
      }
    }
  })
  assert.equal(result, undefined)
})

test('PC 控件将空流程字段投影为 0/[] 时按 NULL 处理，不误报验收字段修改', () => {
  const form = { Id: 'task-4', ShangjiaYSZT: 0, KehuYSZT: '', Pingjia: 0, PingjiaBQ: '[]', ZhuipingT: '[]' }
  const result = submitBefore({
    FormSubmitAction: 'Update', Form: form, OldForm: { Id: 'task-4' },
    FormEngine: { GetFormData: () => ({ Code: 1, Data: { Id: 'task-4' } }) }
  })
  assert.equal(result, undefined)
  assert.equal(form.ShangjiaYSZT, null)
  assert.equal(form.Pingjia, null)
})
