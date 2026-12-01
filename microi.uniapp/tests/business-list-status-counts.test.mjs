import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'

const source = fs.readFileSync(new URL('../src/pages/business/list.vue', import.meta.url), 'utf8')
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]

async function page(loadRows = async () => ({ rows: [], count: 0 })) {
  const helpers = await import('../src/pages/business/utils/list-status-counts.mjs')
  const sandbox = { console, setTimeout, clearTimeout, themeMixin: {}, listReturnMixin: {}, PERIOD_OPTIONS: [],
    ...helpers, loadModuleRows: loadRows,
    customerContractTotalsSupported: table => String(table).toLowerCase() === 'diy_kehu',
    orderContractTotalsSupported: table => String(table).toLowerCase() === 'diy_dingdan' }
  for (const statement of script.matchAll(/^[ \t]*import\s([\s\S]*?)from\s+['"][^'"]+['"]\s*;?\r?$/gm)) {
    for (const name of statement[1].replace(/[{}]/g, '').split(',').map(item => item.trim()).filter(Boolean)) {
      const local = name.split(/\s+as\s+/).at(-1)
      if (!(local in sandbox)) sandbox[local] = () => ({})
    }
  }
  vm.runInNewContext(script.replace(/^[ \t]*import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?$/gm, '')
    .replace('export default {', 'globalThis.component = {'), sandbox)
  const instance = { ...sandbox.component.data(), ...sandbox.component.methods }
  for (const [key, get] of Object.entries(sandbox.component.computed)) {
    Object.defineProperty(instance, key, { get: () => get.call(instance) })
  }
  instance.config = { table: 'Diy_KehuSB', menuId: 'authorized-menu', statusField: 'ShebeiZT',
    statusOptions: ['待安装', '使用中', '库存中'], fixedWhere: [{ Name: 'TenantId', Type: '=', Value: 'merchant' }] }
  instance.loadRequestId = 1
  return instance
}

test('仅设备和跟进列表用状态角标替代统计块，其它列表保留原展示', async () => {
  const instance = await page()
  for (const table of ['Diy_KehuSB', 'diy_genjinjl']) {
    instance.config.table = table
    assert.equal(instance.showStatusOnlySummary, true)
    assert.equal(instance.showStatusCounts, true)
  }
  for (const table of ['Diy_Kehu', 'Diy_Dingdan', 'Diy_XiansuoGJJL', 'Diy_LianxiR', '']) {
    instance.config.table = table
    assert.equal(instance.showStatusOnlySummary, false)
  }
  assert.match(source, /v-else-if="!hideListSummary" class="summary-strip"/)
  assert.equal((source.match(/v-if="showStatusCounts" class="status-item__badge"/g) || []).length, 2)
})

test('需求方案只移除统计块，不启用设备和跟进列表的状态统计；其它列表不变', async () => {
  const instance = await page()
  for (const table of ['Diy_KehuSB', 'Diy_GenjinJL', 'DIY_KEHUFAXX']) {
    instance.config.table = table
    assert.equal(instance.hideListSummary, true)
  }
  instance.config.table = 'Diy_kehufaxx'
  assert.equal(instance.showStatusOnlySummary, false)
  assert.equal(instance.showStatusCounts, false)
  await instance.loadPlatformStatistics({}, 1)
  assert.equal(instance.customerStatisticsRequestId, 0)
  for (const table of ['Diy_Kehu', 'Diy_Dingdan', 'Diy_LianxiR', '']) {
    instance.config.table = table
    assert.equal(instance.hideListSummary, false)
  }
})

test('角标取服务端总数，保留授权、日期、关键词和筛选且不受选中状态或当前页限制', async () => {
  const calls = []
  const instance = await page(async (config, options) => {
    calls.push({ config, options })
    return { rows: [{ Id: 'one-row' }], count: ({ '': 125, 待安装: 25, 使用中: 100, 库存中: 0 })[options.status] }
  })
  const options = { keyword: '学校', period: 'custom', customRange: ['2026-11-01', '2026-11-10'],
    status: '待安装', pageIndex: 8, refresh: true, extraWhere: [{ Name: 'CustomerId', Type: '=', Value: 'c1' }] }
  await instance.loadPlatformStatistics(options, 1)
  assert.equal(instance.customerStatusCount('All'), 125)
  assert.equal(instance.customerStatusCount('使用中'), 100)
  assert.equal(instance.customerStatusCount('库存中'), 0)
  assert.equal(calls.length, 4)
  for (const call of calls) {
    assert.equal(call.config.menuId, 'authorized-menu')
    assert.deepEqual(call.config.fixedWhere, instance.config.fixedWhere)
    assert.equal(call.options.keyword, options.keyword)
    assert.equal(call.options.period, options.period)
    assert.deepEqual(call.options.customRange, options.customRange)
    assert.deepEqual(call.options.extraWhere, options.extraWhere)
    assert.equal(call.options.refresh, true)
    assert.equal(call.options.pageIndex, 1)
    assert.equal(call.options.pageSize, 1)
  }
  assert.equal(options.status, '待安装')
  assert.equal(options.pageIndex, 8)
})

test('统计失败显示未知而非零，成功状态保留真实数量，重试可恢复', async () => {
  let fail = true
  const instance = await page(async (_config, options) => {
    if (fail && options.status === '使用中') throw new Error('无权查看')
    return { rows: [], count: 0 }
  })
  await instance.loadPlatformStatistics({}, 1)
  assert.equal(instance.customerStatusCount('使用中'), '-')
  assert.equal(instance.customerStatusCount('库存中'), 0)
  fail = false
  await instance.loadPlatformStatistics({}, 1)
  assert.equal(instance.customerStatusCount('使用中'), 0)
})

test('设备和跟进记录直接复用当前筛选的服务端总数，零值也无需重复查询', async () => {
  for (const table of ['Diy_KehuSB', 'Diy_GenjinJL']) {
    const calls = []
    const instance = await page(async (_config, options) => {
      calls.push(options.status)
      return { count: 12 }
    })
    instance.config.table = table
    instance.config.statusOptions = ['选中状态', '其它状态']
    const pending = instance.loadPlatformStatistics({ status: '选中状态' }, 1, 0)
    assert.equal(instance.customerStatusCount('选中状态'), 0)
    await pending
    assert.deepEqual(calls, ['', '其它状态'])
    assert.equal(instance.customerStatusCount('All'), 12)
    assert.equal(instance.customerStatusCount('选中状态'), 0)
  }
})

test('快速搜索拒绝旧统计迟到覆盖，翻页不丢失正在加载的状态统计', async () => {
  const pending = []
  const instance = await page((_config, options) => new Promise(resolve => pending.push({ options, resolve })))
  instance.config.statusOptions = ['使用中']
  const first = instance.loadPlatformStatistics({ keyword: '旧' }, 1)
  const second = instance.loadPlatformStatistics({ keyword: '新' }, 1)
  instance.loadRequestId += 1 // 列表翻页不会改变统计口径。
  for (const request of pending.filter(item => item.options.keyword === '新')) request.resolve({ count: 8 })
  await second
  for (const request of pending.filter(item => item.options.keyword === '旧')) request.resolve({ count: 100 })
  await first
  assert.equal(instance.customerStatusCount('All'), 8)
  assert.equal(instance.customerStatusCount('使用中'), 8)
  assert.equal(instance.getMciListSnapshot().customerStatusCounts.All, 8)
})
