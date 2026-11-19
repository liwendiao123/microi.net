import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { contractExpiryLabel } from '../src/tenants/xjy/contract-expiry.mjs'

test('合同卡片根据服务端结果展示今天到期及剩余一至三天', () => {
  for (const Days of [0, 1, 2, 3]) {
    const row = { ContractExpiryAlert: { Days, EndDate: '2026-11-19', Label: '<script>untrusted</script>' } }
    assert.equal(contractExpiryLabel('Diy_Dingdan', row), Days === 0 ? '今天到期' : `剩余 ${Days} 天`)
  }
})

test('普通、其它业务与非法临期标记不展示提示', () => {
  assert.equal(contractExpiryLabel('Diy_Dingdan', {}), '')
  assert.equal(contractExpiryLabel('Diy_Kehu', { ContractExpiryAlert: { Days: 1, EndDate: '2026-11-19' } }), '')
  for (const Days of [-1, 4, null, '', '1', {}, NaN]) {
    assert.equal(contractExpiryLabel('Diy_Dingdan', { ContractExpiryAlert: { Days, EndDate: '2026-11-19' } }), '')
  }
  for (const EndDate of ['2026-02-30', '2026-11-19T00:00:00', 'bad', undefined]) {
    assert.equal(contractExpiryLabel('Diy_Dingdan', { ContractExpiryAlert: { Days: 1, EndDate } }), '')
  }
})

test('客户详情关联订单卡片通过租户桥复用主列表提醒，普通订单不残留提示', () => {
  const read = (name) => fs.readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
  const evaluate = (source, dependencies = {}, sfc = false) => {
    const script = sfc ? source.match(/<script>([\s\S]*?)<\/script>/)[1] : source
    const code = script.replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?$/gm, '')
      .replace(/export default /, 'globalThis.exports = ')
      .replace(/export (?=(?:async )?function )/g, '')
    const scope = { ...dependencies }
    vm.runInNewContext(code, scope)
    return scope.exports
  }
  const tenant = evaluate(read('tenants/xjy/native-table.js'), { contractExpiryLabel })
  const bridge = evaluate(read('platform/native-table.js'), { tenantNativeTable: tenant })
  const source = read('components/mci-business-related-list/mci-business-related-list.vue')
  const related = evaluate(source, {
    getTenantRelatedCardNotice: bridge.getTenantRelatedCardNotice,
    MciBusinessCard: {}, MciTaskCard: {}, MciNativeField: {}, MciListFilterField: {}
  }, true)
  assert.match(source, /:notice="cardNotice\(row\)"/)
  const context = { config: { table: 'Diy_Dingdan' } }
  const urgent = { Id: 'order-1', ContractExpiryAlert: { Days: 1, EndDate: '2026-11-19' } }
  assert.equal(related.methods.cardNotice.call(context, urgent), '剩余 1 天')
  urgent.ContractExpiryAlert.Days = 0
  assert.equal(related.methods.cardNotice.call(context, urgent), '今天到期')
  assert.equal(related.methods.cardNotice.call(context, { Id: 'expired' }), '')
  assert.equal(related.methods.cardNotice.call({ config: { table: 'Diy_Kehu' } }, urgent), '')
  const standard = evaluate(read('platform/native-table.js'), { tenantNativeTable: {} })
  assert.equal(standard.getTenantRelatedCardNotice({ tableName: 'Other', row: urgent }), '')
})
