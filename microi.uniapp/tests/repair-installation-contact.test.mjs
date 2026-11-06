import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createHash } from 'node:crypto'

const source = readFileSync(new URL('../src/tenants/xjy/api-engines/shenqing-shouhou.js', import.meta.url), 'utf8')

// 执行真实接口正文，只替换持久化边界；不创建线上任务或修改设备状态。
export function submit(params = {}, overrides = {}) {
  const writes = []
  const device = { Id: 'device-1', KehuID: 'customer-1', TenantId: 'tenant-1', KehuZHID: 'user-1', DingdanID: 'order-1' }
  const customer = { Id: 'customer-1', LianxiR: '普通客户联系人', LianxiDH: '13800000000' }
  const V8 = {
    Param: { KehuSBID: device.Id, ...params },
    CurrentUser: { Id: 'user-1', Level: 1 },
    Method: { NewGuid: () => 'task-1' },
    EncryptHelper: { Sha256Hex: value => createHash('sha256').update(value).digest('hex') },
    DbTrans: { FromSql: sql => ({ AddInParameter() { return this }, First: () => sql.includes('FROM Diy_KehuSB') ? { Id: device.Id } : null }) },
    ApiEngine: { Run: () => ({ Code: 1, Data: { ShouhouRYID: 'service-1' } }) },
    FormEngine: {
      GetFormData(table) {
        const FormEngineKey = typeof table === 'string' ? table : table.FormEngineKey
        if (FormEngineKey === 'Diy_KehuSB') return { Code: 1, Data: device }
        if (FormEngineKey === 'Diy_Kehu') return { Code: 1, Data: customer }
        return { Code: 2 }
      },
      AddFormData(request,row) { writes.push(typeof request==='string'?{FormEngineKey:request,...row}:request); return { Code: 1 } },
      UptFormData() { return { Code: 1 } }
    },
    ...overrides
  }
  const result = new Function('V8', 'DateNow', 'DateAdd', source)(V8, () => '2026-11-05 12:00', () => '2026-11-05 16:00')
  return { result, writes, task: writes.find((row) => row.FormEngineKey === 'Diy_ShouhouDD')?._RowModel }
}

test('报修联系人写入安装字段，普通客户联系方式保持独立', () => {
  const { result, task, writes } = submit({ AnzhuangLXR: '本次安装联系人', AnzhuangLXRDH: '13900000000' })
  assert.equal(result.Code, 1)
  assert.equal(result.Data.TaskId, 'task-1')
  assert.equal(task.AnzhuangLXR, '本次安装联系人')
  assert.equal(task.AnzhuangLXRDH, '13900000000')
  assert.equal(task.KehuLXRR, '普通客户联系人')
  assert.equal(task.KehuDH, '13800000000')
  assert.equal(task.KehuSBID, 'device-1')
  assert.equal(task.DingdanID, 'order-1')
  assert.equal(task.ShouhouRYID, 'service-1')
  assert.equal(writes.length, 3)
  assert.equal(writes[2].TaskId, 'task-1')
  assert.equal(task.TaskSource, 'CustomerRepair')
})

test('旧版平铺与 _RowModel 联系参数均能生成安装联系快照', () => {
  for (const legacy of [{ KehuLXR: '旧版联系人', KehuDH: '13900000000' }, { KehuLXRR: '旧版联系人', KehuDH: '13900000000' }]) {
    for (const params of [legacy, { _RowModel: legacy }]) {
      const { task } = submit(params)
      assert.equal(task.AnzhuangLXR, '旧版联系人')
      assert.equal(task.AnzhuangLXRDH, '13900000000')
    }
  }
})

test('新安装字段优先于旧字段，显式空电话不会回退普通客户电话', () => {
  for (const params of [
    { AnzhuangLXR: '上门联系人', AnzhuangLXRDH: '', KehuLXR: '普通联系人', KehuDH: '13800000000' },
    { _RowModel: { AnzhuangLXR: '上门联系人', AnzhuangLXRDH: '', KehuLXRR: '普通联系人', KehuDH: '13800000000' } }
  ]) {
    const { task } = submit(params)
    assert.equal(task.AnzhuangLXR, '上门联系人')
    assert.equal(task.AnzhuangLXRDH, '')
    assert.equal(task.KehuLXRR, '普通联系人')
    assert.equal(task.KehuDH, '13800000000')
  }
})

test('未登录与无设备权限的请求仍拒绝且不写任务', () => {
  for (const CurrentUser of [null, { Id: 'other-user', Level: 1 }]) {
    const { result, writes } = submit({ AnzhuangLXR: '上门联系人' }, { CurrentUser })
    assert.equal(result.Code, 0)
    assert.equal(writes.length, 0)
  }
})

test('阶段负责人解析失败时保持失败，不写任务', () => {
  const { result, writes } = submit({}, { ApiEngine: { Run: () => ({ Code: 0, Msg: '负责人不可用' }) } })
  assert.equal(result.Code, 0)
  assert.equal(writes.length, 0)
})
