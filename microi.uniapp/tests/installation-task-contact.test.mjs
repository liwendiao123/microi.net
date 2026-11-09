import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import paths from '../scripts/lib/workspace-paths.js'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import vm from 'node:vm'

const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const source = readFileSync(paths.findSyncedXjyEngine(projectRoot, 'dingdan_shenpi'), 'utf8')

// 执行完整审批脚本并捕获实际批量写入参数；数据库和下游引擎使用内存替身，不审批真实订单。
function approve(patch = {}, currentUser = { Id: 'approver', Name: '审批人' }, params = {}) {
  const order = { Id: 'order', KehuID: 'customer', KehuMC: '客户', TenantId: 'merchant',
    DingdanBH: 'ORDER-1', DingdanZTZ: 1, ShifouXYAZ: true, LianxiR: '订单联系人',
    LianxiDH: 'order-phone', AnzhuangR: '安装人员', AnzhuangRID: 'installer',
    AnzhuangSJ: '2026-10-24 00:00', AnzhuangLXR: '订单安装联系人',
    AnzhuangLXRDH: 'installation-phone', ...patch }
  const batches = [], updates = [], logs = []
  const positions = [{ Id: 'position', DingdanSPID: 'product', ShangpinBH: 'DEVICE-1' }]
  const transaction = { FromSql: (sql) => ({ AddInParameter() { return this },
    First: () => order, ToArray: () => sql.includes('FROM diy_shebeiwz') ? positions : [] }) }
  const V8 = { CurrentUser: currentUser, Param: { Id: order.Id, KehuLXRR: '客户端伪造联系人',
    AnzhuangLXR: '客户端伪造安装联系人', AnzhuangLXRDH: 'forged-phone', ...params }, DbTrans: transaction,
    FormEngine: {
      GetFormData: (query) => {
        const table = String(query.FormEngineKey || query.TableName).toLowerCase()
        return { Code: 1, Data: table === 'diy_kehu' ? { Id: 'customer', LianxiR: '客户当前联系人',
          AnzhuangLXR: '客户当前安装联系人', AnzhuangLXRDH: 'customer-installation-phone' } : order, DataCount: 1 }
      },
      GetTableData: (query) => {
        const table = String(query.FormEngineKey || query.ModuleEngineKey).toLowerCase()
        return { Code: 1, Data: table === 'diy_dingdansp'
          ? [{ Id: 'product', HezuoFS: '买断', ShangpinLXZ: 1, Shuliang: 1 }]
          : table === 'diy_shebeiwz' ? positions : [] }
      },
      AddFormDataBatch: (rows, trans) => { assert.equal(trans, transaction); batches.push(...rows); return { Code: 1 } },
      AddFormData: (query) => { logs.push(query); return { Code: 1 } },
      UptFormData: (query, trans) => { assert.equal(trans, transaction); updates.push(query); return { Code: 1 } },
      UptFormDataByWhere: () => ({ Code: 1 })
    },
    ApiEngine: { Run: (key, params, trans) => {
      assert.equal(trans, transaction)
      return { Code: 1, Data: key === 'xjy-order-status-policy' ? { DingdanZT: '进行中', DingdanZTZ: 2 }
        : key === 'shouhoudd_resolve_stage_owners' ? { HouxuFZRID: 'support-user' } : {} }
    } }
  }
  let n = 0
  const result = vm.runInNewContext(`(function(){${source}\n})()`, { V8,
    System: { Guid: { NewGuid: () => `generated-${++n}` } }, DateNow: () => '2026-10-23 15:00:00' })
  return { result: result || V8.Result, tasks: batches.filter((r) => r.FormEngineKey === 'Diy_ShouhouDD').map((r) => r._RowModel), batches, updates, logs }
}

test('审批同意将意见和状态同事务写入对应订单，日志保留同一意见', () => {
  for (const params of [{formData:{ShenpiYJ:'  非常好，同意  '}},{ShenpiYJ:'  非常好，同意  '}]) {
    const result = approve({}, undefined, params)
    assert.equal(result.result.Code, 1)
    const orderUpdate = result.updates.find(row => row.FormEngineKey === 'Diy_Dingdan')
    assert.equal(orderUpdate.Id, 'order')
    assert.equal(orderUpdate._RowModel.ApprovalInformation, '非常好，同意')
    assert.equal(orderUpdate._RowModel.DingdanZTZ, 2)
    assert.match(result.logs.find(row => row.FormEngineKey === 'microi_datalog')._RowModel.Title, /审批意见：非常好，同意！/)
  }
})

test('新审批未填写意见时保存空值，超过2000字时不发生业务写入', () => {
  const empty = approve({ApprovalInformation:'旧意见'})
  assert.equal(empty.updates.find(row => row.FormEngineKey === 'Diy_Dingdan')._RowModel.ApprovalInformation, '')
  const invalid = approve({}, undefined, {ShenpiYJ:'长'.repeat(2001)})
  assert.equal(invalid.result.Code, 0)
  assert.equal(invalid.updates.length, 0)
  assert.equal(invalid.batches.length, 0)
})

test('安装任务真实联系人字段读取订单 LianxiR，并保留电话、安装人与后续客服', () => {
  const r = approve({ KehuLXRR: '旧错误属性' })
  assert.equal(r.result.Code, 1)
  assert.equal(r.tasks.length, 1)
  const task = r.tasks[0]
  assert.equal(task.KehuLXRR, '订单联系人')
  assert.equal(task.KehuDH, 'order-phone')
  assert.equal(task.ShouhouRYID, 'installer')
  assert.equal(task.HouxuFZRID, 'support-user')
  assert.equal(task.ShifouZQXSH, 0)
  assert.equal(task.Leixing, '安装')
  assert.equal(task.DingdanID, 'order')
  assert.equal('KehuLXR' in task, false)
})
test('缺少订单联系人时保存空值，不写 undefined 或信任客户端伪造值', () => {
  for (const LianxiR of [null, undefined, '']) assert.equal(approve({ LianxiR }).tasks[0].KehuLXRR, '')
})
test('安装任务保存订单安装联系人快照，区别于普通联系人、安装人员和客户端输入', () => {
  const r = approve()
  assert.equal(r.result.Code, 1)
  assert.equal(r.tasks.length, 1)
  assert.equal(r.tasks[0].AnzhuangLXR, '订单安装联系人')
  assert.equal(r.tasks[0].AnzhuangLXRDH, 'installation-phone')
  assert.equal(r.tasks[0].KehuLXRR, '订单联系人')
  assert.equal(r.tasks[0].ShouhouRY, '安装人员')
})
test('订单未填写安装联系人或电话时保持空值，不从其他身份或客户现值拼接', () => {
  for (const value of [null, undefined, '']) {
    const noName = approve({ AnzhuangLXR: value }).tasks[0]
    assert.equal(noName.AnzhuangLXR, '')
    assert.equal(noName.AnzhuangLXRDH, 'installation-phone')
    const noPhone = approve({ AnzhuangLXRDH: value }).tasks[0]
    assert.equal(noPhone.AnzhuangLXR, '订单安装联系人')
    assert.equal(noPhone.AnzhuangLXRDH, '')
  }
})
test('不需要安装时不生成安装任务，拒绝重复审批和未登录调用', () => {
  assert.equal(approve({ ShifouXYAZ: false }).tasks.length, 0)
  for (const state of [2, 3, 7]) {
    const r = approve({ DingdanZTZ: state })
    assert.equal(r.result.Code, 0)
    assert.equal(r.batches.length, 0)
  }
  assert.equal(approve({}, null).result.Code, 0)
})
