import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

const engine = fs.readFileSync(new URL(
  '../../Microi-V8-Engine/集福鲤平台 (api.jifulii.com)/xjy.Product.Internal/接口引擎/未分类/移动端-选择方案提交(selectPlan).js',
  import.meta.url
), 'utf8')
const run = new Function('V8', engine)
const importPlan = new Function('V8', 'System', fs.readFileSync(new URL(
  '../../Microi-V8-Engine/集福鲤平台 (api.jifulii.com)/xjy.Product.Internal/接口引擎/未分类/订单商品选择方案(fangan_to_dingdansp).js',
  import.meta.url
), 'utf8'))

function fixture({
  plan = { Id: 'plan-1', KehuID: 'customer-1', TenantId: 'tenant-1', FanganMC: '测试方案', AnzhuangCS: '157 客户一楼', Renshu: 10, ChangsuoDWSL: 0 },
  addResult = { Code: 1 } } = {}) {
  const writes = []
  const positions = [{ Id: 'existing', ShangpinXH: 'MODEL', AnzhuangWZ: '旧点位' }]
  const v8 = {
    Param: { Id: 'product-1', PlanIds: ['plan-1'] },
    CurrentUser: { TenantId: 'tenant-1' },
    FormEngine: {
      GetFormData(table) {
        if (table === 'Diy_DingdanSP') return { Code: 1, Data: { Id: 'product-1', DingdanID: 'draft-order-1', KehuID: 'customer-1', ShangpinID: 'goods-1', ShebeiBH: 'MODEL', TenantId: 'tenant-1' } }
        if (table === 'Diy_Dingdan') throw new Error('订单尚未保存时不得查询订单主表')
        throw new Error(`unexpected table ${table}`)
      },
      GetTableData(query) {
        if (query.FormEngineKey === 'diy_kehufaxx') return { Code: 1, Data: [plan], DataCount: 1 }
        if (query.FormEngineKey === 'diy_anzhuang_dw') throw new Error('PC 选择位置不查询方案点位子表')
        if (query.FormEngineKey === 'diy_shebeiwz') return { Code: 1, Data: [...positions], DataCount: positions.length }
        throw new Error(`unexpected table ${query.FormEngineKey}`)
      },
      AddFormDataBatch(batch) {
        writes.push({ kind: 'add', batch })
        if (addResult.Code === 1) batch.forEach((item, index) => positions.push({ Id: `new-${index}`, ...item._RowModel }))
        return addResult
      },
      UptFormData(value) { writes.push({ kind: 'update', value }); return { Code: 1 } }
    },
    ApiEngine: { Run(key, param) {
      assert.equal(key, 'create_unique_value')
      return { Code: 1, Data: param.Batch === 1 ? 'code-0' : Array.from({ length: param.Batch }, (_, i) => `code-${i}`) }
    } }
  }
  return { v8, writes }
}

test('157 客户方案点位汇总为 0 且订单尚未保存时，按 PC 按钮从方案主表生成位置', () => {
  const { v8, writes } = fixture()
  const result = run(v8)
  assert.equal(result.Code, 1)
  assert.equal(result.Data.AddedCount, 1)
  assert.equal(writes[0].batch.length, 1)
  assert.equal(writes[0].batch[0]._RowModel.DingdanSPID, 'product-1')
  assert.equal(writes[0].batch[0]._RowModel.AnzhuangWZ, '157 客户一楼')
  assert.equal(writes[0].batch[0]._RowModel.Renshu, 10)
  assert.equal(writes[1].value._RowModel.Shuliang, 2)
  assert.equal(writes[1].value._RowModel.ShebeiAZWZ, 'MODEL/旧点位,MODEL/157 客户一楼')
  assert.equal(JSON.parse(writes[1].value._RowModel.ShebeiAZWZArr).length, 2)
})

test('方案主表没有设备型号时仍按 PC 按钮选择位置', () => {
  const { v8, writes } = fixture({
    plan: { Id: 'plan-1', KehuID: 'customer-1', TenantId: 'tenant-1', AnzhuangCS: '旧方案场所', ChangsuoDWSL: 0 }
  })
  const result = run(v8)
  assert.equal(result.Code, 1)
  assert.equal(writes[0].batch[0]._RowModel.AnzhuangWZ, '旧方案场所')
})

test('跨客户方案与批量写入失败均不会报告成功', () => {
  const wrongCustomer = fixture({ plan: { Id: 'plan-1', KehuID: 'another-customer', FanganMC: '其他客户方案' } })
  assert.equal(run(wrongCustomer.v8).Code, 0)
  assert.equal(wrongCustomer.writes.length, 0)

  const failed = fixture({ addResult: { Code: 0, Msg: '写入失败' } })
  assert.deepEqual(run(failed.v8), { Code: 0, Msg: '写入失败' })
  assert.equal(failed.writes.some((entry) => entry.kind === 'update'), false)
})

test('小程序订单商品选择器调用专用接口并刷新安装位置', () => {
  const source = fs.readFileSync(new URL('../src/tenants/xjy/native-table.js', import.meta.url), 'utf8')
  assert.match(source, /parentTable === 'diy_dingdansp' && fieldName === 'XuanzeFA'/)
  assert.match(source, /callApiEngine\('selectPlan'/)
  assert.match(source, /table: 'diy_shebeiwz', parentId/)
})

function importFixture({ contact, saved, legacy = false, denied = false } = {}) {
  const plan = { Id: 'plan-1', ShebeiXHID: 'goods-1', ChangsuoDWSL: 2, AnzhuangCS: '一楼' }
  const calls = { orders: 0, batches: [] }
  const V8 = {
    Param: { DingdanID: 'order-1', KehuID: 'customer-1', FangAnList: [plan], InstallationContact: contact },
    CurrentUser: { TenantId: 'tenant-1' },
    DbTrans: {},
    ApiEngine: { Run(key, params) {
      if (key === 'xjy-order-draft-context') {
        return denied ? { Code: 0, Msg: '订单无权修改' } : { Code: 1, Data: { Status: saved ? 'Committed' : 'Active' } }
      }
      assert.equal(key, 'create_unique_value')
      assert.equal(params.Batch, 2)
      return { Code: 1, Data: ['device-1', 'device-2'] }
    } },
    FormEngine: {
      GetFormData(table, params, transaction) {
        assert.equal(table, 'Diy_Dingdan')
        assert.equal(params.Id, 'order-1')
        assert.equal(transaction, V8.DbTrans)
        calls.orders++
        return { Code: 1, Data: saved }
      },
      GetTableData({ FormEngineKey }) {
        const tables = {
          diy_anzhuang_dw: legacy ? [] : [{ ...plan, AnzhuangdianweiId: plan.Id, ShebeiSL: 2 }],
          diy_shangpin: [{ Id: 'goods-1', ShangpinBH: 'MODEL' }],
          Diy_ShangpinLx: []
        }
        return { Code: 1, Data: tables[FormEngineKey] }
      },
      AddFormDataBatch(batch, transaction) {
        assert.equal(transaction, V8.DbTrans)
        calls.batches.push(batch)
        return { Code: 1 }
      }
    }
  }
  const result = importPlan(V8, { Guid: { NewGuid: () => ({ ToString: () => 'product-1' }) } })
  const positions = calls.batches.flat().filter(row => row.FormEngineKey === 'diy_shebeiwz').map(row => row._RowModel)
  return { result: result || V8.Result, positions, calls }
}

test('合同从方案生成的每台设备都保存当前表单的安装联系人和电话，草稿无需查询主表', () => {
  const { result, positions, calls } = importFixture({
    contact: { AnzhuangLXR: '本单联系人', AnzhuangLXRDH: '0571-12345678' }
  })
  assert.equal(result.Code, 1)
  assert.equal(calls.orders, 0)
  assert.deepEqual(positions.map(row => [row.ShangpinBH, row.LianxiR, row.Dianhua]), [
    ['device-1', '本单联系人', '0571-12345678'], ['device-2', '本单联系人', '0571-12345678']
  ])
})

test('合同选方案入口提交当前表单值，包括已清空的电话', async () => {
  const source = fs.readFileSync(new URL('../src/tenants/xjy/native-table.js', import.meta.url), 'utf8')
  const handler = source.slice(source.indexOf('export async function submitTenantOpenTableSelection'), source.indexOf('export default'))
  const requests = []
  const submit = new Function('requireParentId', 'callApiEngine', 'uni',
    `${handler.replace('export ', '')}\nreturn submitTenantOpenTableSelection`
  )(Boolean, async (key, params) => { requests.push({ key, params }); return { Code: 1 } }, { $emit() {} })
  await submit({
    tableName: 'Diy_Dingdan', field: { Name: 'XuanzeFAXX' }, parentId: 'order-1', rows: [{ Id: 'plan-1' }],
    form: { KehuID: 'customer-1', AnzhuangLXR: '手动修改的安装联系人', AnzhuangLXRDH: '' }
  })
  assert.equal(requests[0].key, 'fangan_to_dingdansp')
  assert.deepEqual(requests[0].params.InstallationContact, { AnzhuangLXR: '手动修改的安装联系人', AnzhuangLXRDH: '' })
})

test('旧版选择方案由已保存合同提供默认值，当前表单明确清空的电话继续为空', () => {
  const saved = { AnzhuangLXR: '已保存安装联系人', AnzhuangLXRDH: '0571-87654321' }
  for (const [contact, phone] of [[undefined, saved.AnzhuangLXRDH], [{ AnzhuangLXRDH: '' }, '']]) {
    const { result, positions, calls } = importFixture({ contact, saved, legacy: true })
    assert.equal(result.Code, 1)
    assert.equal(calls.orders, 1)
    assert.deepEqual(positions.map(row => [row.LianxiR, row.Dianhua]), Array(2).fill([saved.AnzhuangLXR, phone]))
  }
})

test('合同无权修改或联系人资料无效时不写任何点位', () => {
  for (const fixture of [{ denied: true }, { contact: { AnzhuangLXRDH: { phone: '12345' } } }]) {
    const { result, positions, calls } = importFixture(fixture)
    assert.equal(result.Code, 0)
    assert.equal(calls.orders, 0)
    assert.equal(positions.length, 0)
    assert.equal(calls.batches.length, 0)
  }
})
