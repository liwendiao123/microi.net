import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

const source = fs.readFileSync(process.env.DEVICE_PIC_SOURCE || new URL('../src/tenants/xjy/api-engines/DevicePic.js', import.meta.url), 'utf8')
const execute = new Function('V8', source)
const originalDevice = { Id: 'device', TenantId: 'merchant', KehuID: 'customer', ShebeiBH: 'SN-INSTALL-001', DingdanID: 'order', DingdanSPID: 'product', ShebeiWZID: 'position', ShebeiZT: '待安装' }
const originalPosition = { Id: 'position', DingdanSPID: 'product', ShangpinBH: originalDevice.ShebeiBH, Zhuangtai: '待安装' }

// 模拟接口引擎提交/回滚边界，验证失败时不能只留下某一张表的状态变化。
function run(options = {}) {
  const data = { device: { ...originalDevice, ...options.device }, position: { ...originalPosition, ...options.position } }
  const staged = structuredClone(data)
  const queries = []
  const writes = []
  const transaction = {}
  const v8 = {
    Param: { ShebeiBH: originalDevice.ShebeiBH, DingdanID: 'order', JieguoZP: '[]', ...options.params },
    CurrentUser: options.user ?? { Id: 'staff', TenantId: 'merchant', Level: 1 },
    DbTrans: transaction,
    FormEngine: {
      GetTableData(table, query, trans) {
        assert.equal(trans, transaction)
        queries.push({ table, query })
        const rows = table === 'Diy_KehuSB'
          ? [staged.device, ...(options.extraDevices || [])]
          : (options.missingPosition ? [] : [staged.position, ...(options.extraPositions || [])])
        const found = rows.filter(row => query._Where.every(([key, op, value]) => {
          assert.equal(op, '=')
          return row[key] === value
        }))
        return { Code: 1, Data: found.slice(0, query._PageSize), DataCount: found.length }
      },
      GetFormData(table, query, trans) {
        assert.equal(table, 'Diy_DingdanSP')
        assert.equal(trans, transaction)
        return { Code: 1, Data: { Id: 'product', DingdanID: 'order', TenantId: 'merchant', KehuID: 'customer', ...options.product } }
      },
      UptFormData(table, patch, trans) {
        assert.equal(trans, transaction)
        writes.push({ table, patch })
        if (options.failTable === table) return { Code: 0, Msg: '模拟写入失败' }
        Object.assign(table === 'Diy_KehuSB' ? staged.device : staged.position, patch)
        return { Code: 1 }
      },
      // 旧代码走此分支，保留它以证明旧实现只更新客户设备而漏掉安装位置。
      UptFormDataByWhere(query) { Object.assign(staged.device, query._RowModel); return { Code: 1 } }
    }
  }
  const result = execute(v8) || v8.Result
  return { result, data: Number(result?.Code) === 1 ? staged : data, queries, writes }
}

test('安装结果在同一事务中把客户设备及订单安装位置都改为使用中', () => {
  const { result, data } = run()
  assert.equal(result.Code, 1)
  assert.equal(data.device.ShebeiZT, '使用中')
  assert.equal(data.device.ShebeiZTZ, 3)
  assert.equal(data.position.Zhuangtai, '使用中')
})
test('旧数据缺少位置Id时按商品及完整编号唯一匹配并补齐关联', () => {
  const { result, data } = run({ device: { ShebeiWZID: '' } })
  assert.equal(result.Code, 1)
  assert.equal(data.device.ShebeiWZID, 'position')
  assert.equal(data.position.Zhuangtai, '使用中')
})
test('重复提交幂等且不重复写已使用的位置状态', () => {
  const { result, writes } = run({ device: { ShebeiZT: '使用中' }, position: { Zhuangtai: '使用中' } })
  assert.equal(result.Code, 1)
  assert.deepEqual(writes.map(row => row.table), ['Diy_KehuSB'])
})
for (const table of ['Diy_KehuSB', 'diy_shebeiwz']) {
  test(`${table}写入失败时两张表均保持原状态`, () => {
    const { result, data } = run({ failTable: table })
    assert.equal(result.Code, 0)
    assert.equal(data.device.ShebeiZT, '待安装')
    assert.equal(data.position.Zhuangtai, '待安装')
  })
}
for (const [name, options] of [
  ['空编号', { params: { ShebeiBH: '' } }],
  ['编号片段', { params: { ShebeiBH: 'SN-INSTALL-00' } }],
  ['缺失合同订单', { params: { DingdanID: '' } }],
  ['无登录身份', { user: {} }],
  ['跨商家请求', { user: { Id: 'other', TenantId: 'other' } }],
  ['商品跨订单', { product: { DingdanID: 'other' } }],
  ['商品跨客户', { product: { KehuID: 'other' } }],
  ['商品跨商家', { product: { TenantId: 'other' } }],
  ['位置关联失效', { device: { ShebeiWZID: 'missing' } }],
  ['位置不存在', { missingPosition: true }],
  ['重复设备', { extraDevices: [{ ...originalDevice, Id: 'duplicate' }] }],
  ['旧数据重复位置', { device: { ShebeiWZID: '' }, extraPositions: [{ ...originalPosition, Id: 'duplicate' }] }]
]) {
  test(`${name}时拒绝写入`, () => {
    const { result, writes } = run(options)
    assert.equal(result.Code, 0)
    assert.equal(writes.length, 0)
  })
}
test('无合同的独立设备保留结果保存能力且不改订单位置', () => {
  const { result, writes } = run({ params: { DingdanID: '' }, device: { DingdanID: '', DingdanSPID: '', ShebeiWZID: '' } })
  assert.equal(result.Code, 1)
  assert.deepEqual(writes.map(row => row.table), ['Diy_KehuSB'])
})
test('省略照片时保留原照片', () => {
  const { result, writes } = run({ params: { JieguoZP: undefined } })
  assert.equal(result.Code, 1)
  assert.equal(Object.hasOwn(writes[0].patch, 'JieguoZP'), false)
})
