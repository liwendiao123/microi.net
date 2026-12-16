import defaultTest from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { resolveStatusOptions, reconcileStatusSelection } from '../src/pages/business/utils/status-filter-options.mjs'
import { buildCustomerContractCardLines } from '../src/tenants/xjy/customer-contract-totals.mjs'
import { moduleEntryUrl, readModuleListEntry } from '../src/platform/module-navigation.mjs'
import { canAddMenuRecord } from '../src/platform/menu-permission.js'
import { buildListFilterWhere, compileModuleFilterFields, hasListFilterValue, validateListFilters } from '../src/platform/list-filter-fields.mjs'

// 用真实页面方法配合可控慢请求复现空态闪烁；不依赖网络速度或线上数据。
function page(file, overrides = {}) {
  const source = process.env.MICROI_LOADING_BASELINE === '1'
    ? execFileSync('git', ['show', `HEAD:microi.uniapp/src/${file}`], { encoding: 'utf8' })
    : fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
  const original = source.match(/<script>([\s\S]*?)<\/script>/)[1]
  const sandbox = { console: { log() {}, warn() {}, error() {} }, clearTimeout, setTimeout,
    uni: { showToast() {}, $on() {}, $off() {} },
    themeMixin: {}, listReturnMixin: {}, getUser: () => ({}), getToken: () => 'token',
    PERIOD_OPTIONS: [], TASK_PERIODS: [], TASK_TYPES: [], TASK_STATES: [],
    resolveStatusOptions, reconcileStatusSelection, buildListFilterWhere, hasListFilterValue, validateListFilters,
    loadModulePeriodCounts: () => Promise.resolve({}),
    hydrateCustomerContractTotals: async (rows) => rows,
    appConfig: { features: {}, osClient: 'test' },
    ...overrides }
  for (const statement of original.matchAll(/^[ \t]*import\s([\s\S]*?)from\s+['"][^'"]+['"]\s*;?\r?$/gm)) {
    for (const name of statement[1].replace(/[{}]/g, '').split(',').map((item) => item.trim()).filter(Boolean)) {
      const local = name.split(/\s+as\s+/).at(-1)
      if (!(local in sandbox)) sandbox[local] = () => ({})
    }
  }
  const script = original.replace(/^[ \t]*import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?$/gm, '')
    .replace('export default {', 'globalThis.component = {')
  vm.runInNewContext(script, sandbox)
  const component = sandbox.component
  const context = { ...component.data(), ...component.methods }
  return { context, component, source }
}
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }

export function registerListLoadingTests(test = defaultTest) {
test('业务列表首进和授权菜单等待期间保持骨架态', async () => {
  const gate = deferred()
  const { context } = page('pages/business/list.vue', { findMenu: () => gate.promise, requiresAuthorizedMenuContext: () => false })
  assert.equal(context.loading, true)
  context.baseConfig = { table: 'Business' }
  context.loadViewConfig = async () => {}
  context.loadData = async () => { context.loading = false }
  const pending = context.initializeList()
  assert.equal(context.loading, true)
  gate.resolve({ Id: 'menu' }); await pending
  assert.equal(context.loading, false)
})

test('从宫格进入动态列表时首帧显示菜单名，后台配置返回后接管标题', async () => {
  const definition = deferred()
  const { context, component } = page('pages/module/list.vue', {
    readModuleListEntry,
    loadModuleDefinition: (menuId) => {
      assert.equal(menuId, 'personality-menu')
      return definition.promise
    }
  })
  const initialize = context.initialize.bind(context)
  let pending
  context.initialize = () => { pending = initialize() }
  context.loadView = async () => {}
  context.loadData = async () => { context.loading = false }
  const url = moduleEntryUrl({ menuId: 'personality-menu', title: '性格测试' })
  const options = Object.fromEntries(url.split('?')[1].split('&').map((param) => param.split('=')))
  component.onLoad.call(context, options)

  assert.equal(context.loading, true)
  assert.equal(component.computed.moduleTitle.call(context), '性格测试')
  assert.equal(context.config.table, undefined)
  definition.resolve({ title: '性格测试（后台名称）', table: 'personality' })
  await pending
  assert.equal(component.computed.moduleTitle.call(context), '性格测试（后台名称）')
  assert.equal(readModuleListEntry({ menuId: 'personality-menu' }).title, '')
})

test('通用模块的右下角新增只使用当前子菜单的授权，并打开对应新增表单', () => {
  const opened = []
  const tips = []
  let user = { Level: 9999 }
  const { context, component, source } = page('pages/module/list.vue', {
    canAddMenuRecord,
    getUser: () => user,
    openForm: (options) => opened.push(options),
    uni: { showToast: (options) => tips.push(options.title) }
  })
  Object.defineProperty(context, 'canAddRecord', { get: () => component.computed.canAddRecord.call(context) })
  context.mciMarkDetailReturn = () => {}
  assert.match(source, /<mci-list-add v-if="canAddRecord" @add="openAdd"/)
  component.onShow.call(context)
  assert.equal(context.canAddRecord, false)

  context.config = { menuId: 'payment-menu', table: 'payment', title: '付款申请' }
  assert.equal(context.canAddRecord, true)
  context.openAdd()

  user = { Level: 9998, _RoleLimits: [
    { FkId: 'approval-menu', Type: 'Menu', Permission: ['Add'] },
    { FkId: 'payment-menu', Type: 'Menu', Permission: ['Read', 'Edit'] }
  ] }
  component.onShow.call(context)
  assert.equal(context.canAddRecord, false)
  context.openAdd()
  assert.equal(opened.length, 1)
  assert.deepEqual(tips, ['当前账号没有新增权限'])

  user._RoleLimits[1].Permission.push('Add')
  component.onShow.call(context)
  assert.equal(context.canAddRecord, true)
  context.openAdd()
  assert.deepEqual(opened.map(({ table, mode, menuId }) => [table, mode, menuId]), [
    ['payment', 'Add', 'payment-menu'],
    ['payment', 'Add', 'payment-menu']
  ])
})

test('通用模块将后台配置的筛选条件用于列表、分页与周期计数，主栏重置恢复默认', async () => {
  const queries = []
  const counts = []
  const resultRows = [{ Id: 'payment-record' }]
  const { context, component, source } = page('pages/module/list.vue', {
    loadModuleRows: async (config, options) => {
      queries.push({ menuId: config.menuId, ...options })
      return { rows: resultRows, count: options.extraWhere.length ? 3 : 8, append: {} }
    },
    loadModulePeriodCounts: async (config, filters, settings) => {
      counts.push({ menuId: config.menuId, filters, settings })
      return settings.knownCounts
    }
  })
  const filterFields = compileModuleFilterFields(
    [{ Id: 'amount-field', DisplayType: 'In' }, { Id: 'hidden-field', Hide: true }],
    [{ Id: 'amount-field', Name: 'FukuanZE', Label: '付款总额', Type: 'decimal' },
      { Id: 'hidden-field', Name: 'HiddenField', Label: '隐藏字段' }]
  )
  assert.match(source, /v-if="filterFields.length" class="filter-button"/)
  assert.match(source, /<mci-filter-sheet[^>]+:fields="filterFields"[^>]+@apply="applyAdvancedFilters"/s)
  context.config = { menuId: 'payment-menu', filterFields, pageSize: 1 }
  context.keyword = '申请'
  context.period = 'year'
  context.status = 'Running'
  context.filterVisible = true
  await context.applyAdvancedFilters({ FukuanZE: { min: '0', max: '5000' } })
  const extraWhere = [
    { Name: 'FukuanZE', Type: '>=', Value: 0 },
    { Name: 'FukuanZE', Type: '<=', Value: 5000 }
  ]
  assert.equal(context.filterVisible, false)
  assert.equal(component.computed.activeFilterCount.call({ ...context, filterFields }), 1)
  assert.deepEqual(queries[0], {
    menuId: 'payment-menu', keyword: '申请', status: 'Running', extraWhere, refresh: true, pageIndex: 1, period: 'year'
  })
  assert.equal(counts[0].menuId, 'payment-menu')
  assert.deepEqual(counts[0].filters.extraWhere, extraWhere)
  assert.equal(counts[0].settings.knownCounts.year, 3)
  await context.loadData()
  assert.equal(queries[1].pageIndex, 2)
  assert.deepEqual(queries[1].extraWhere, extraWhere)
  await context.resetSearch()
  assert.equal(context.count, 8)
  assert.equal(counts[0].settings.isCurrent(), false)
  assert.deepEqual(queries[2], {
    menuId: 'payment-menu', keyword: '', status: '', extraWhere: [], refresh: true, pageIndex: 1, period: 'all'
  })
})

test('通用筛选弹层关闭放弃草稿，清空后确认生效，倒序金额不提交', () => {
  const emitted = []
  const tips = []
  const values = { Amount: { min: '10' } }
  const { context, component } = page('components/mci-filter-sheet/mci-filter-sheet.vue', {
    uni: { showToast: ({ title }) => tips.push(title) }
  })
  context.values = values
  context.fields = [{ key: 'Amount', label: '付款总额', type: 'range' }]
  context.$emit = (event, value) => emitted.push({ event, value })
  component.watch.visible.call(context, true)
  context.setValue('Amount', { min: '100', max: '10' })
  context.apply()
  assert.equal(tips.length, 1)
  assert.deepEqual(emitted, [])
  context.close()
  component.watch.visible.call(context, true)
  assert.equal(context.draft.Amount.min, '10')
  context.reset()
  assert.deepEqual(emitted.map(({ event }) => event), ['close', 'reset'])
  context.apply()
  assert.deepEqual(emitted.map(({ event }) => event), ['close', 'reset', 'apply'])
  assert.deepEqual(Object.keys(emitted[2].value), [])
  assert.equal(values.Amount.min, '10')
})

test('业务列表菜单拒绝显示失败并结束骨架，不冒充空数据', async () => {
  const { context } = page('pages/business/list.vue', { findMenu: async () => null, requiresAuthorizedMenuContext: () => true })
  context.baseConfig = { table: 'Protected' }
  await context.initializeList()
  assert.equal(context.loading, false)
  assert.match(context.metadataError, /无权/)
})

test('设备、订单、跟进和方案初始加载只读取当前菜单，列表先于辅助统计就绪', async () => {
  for (const [key, table] of [
    ['devices', 'Diy_KehuSB'], ['orders', 'Diy_Dingdan'],
    ['visits', 'Diy_GenjinJL'], ['proposals', 'Diy_kehufaxx']
  ]) {
    const menu = { Id: `${key}-menu`, DiyTableId: `${key}-table`, DiyTableName: table }
    const metadata = deferred()
    const dates = deferred()
    const calls = []
    const { context } = page('pages/business/list.vue', {
      findMenu: async () => menu,
      requiresAuthorizedMenuContext: () => true,
      loadModuleDefinition: (menuId, _refresh, options) => {
        assert.equal(menuId, menu.Id)
        assert.equal(options.authorizedMenu, menu)
        return metadata.promise
      },
      loadModuleViewManifest: async () => null,
      compileListConfig: () => null,
      mergeModuleFilterFields: () => [],
      customerContractTotalsSupported: () => false,
      loadModuleRows: async (config, options) => {
        calls.push(options.status)
        assert.equal(config.menuId, menu.Id)
        return { rows: [{ Id: `${key}-row` }], count: 7, append: {} }
      },
      loadModulePeriodCounts: (_config, _options, settings) => {
        assert.equal(settings.knownCounts.all, 7)
        assert.equal(settings.concurrency, key === 'devices' || key === 'visits' ? 1 : 3)
        return dates.promise
      }
    })
    context.key = key
    context.baseConfig = { table, statusOptions: ['选中状态'] }
    context.status = '选中状态'
    context.showStatusOnlySummary = key === 'devices' || key === 'visits'
    context.buildCurrentListOptions = () => ({ period: 'all', status: context.status })
    context.loadPlatformStatistics = () => {}
    const pending = context.initializeList()
    await context.loadData(true)
    assert.deepEqual(calls, [])
    metadata.resolve({ menuId: menu.Id, table, statusOptions: ['选中状态'] })
    await pending
    assert.deepEqual(calls, ['选中状态'])
    assert.equal(context.loading, false)
    assert.equal(context.rows[0].Id, `${key}-row`)
    assert.equal(context.periodCounts.all, 7)
    dates.resolve({ today: 2 })
    await dates.promise
    assert.equal(context.periodCounts.today, 2)
  }
})

test('需求方案的首屏请求从授权表模型开始，与字段配置并行，角标在卡片显示后单独计数', async () => {
  const metadata = deferred()
  const dates = deferred()
  const rows = deferred()
  const menu = { Id: 'proposal-menu', DiyTableId: 'proposal-table' }
  const prefetchedPage = { pending: rows.promise }
  const calls = []
  const { context } = page('pages/business/list.vue', {
    findMenu: async () => menu,
    requiresAuthorizedMenuContext: () => true,
    loadModuleDefinition: (_menuId, _refresh, { onTableModel }) => {
      onTableModel({ menuId: menu.Id, tableModel: { Id: menu.DiyTableId } })
      return metadata.promise
    },
    loadModuleViewManifest: async () => null,
    compileListConfig: () => null,
    mergeModuleFilterFields: () => [],
    prefetchFirstModulePage: config => {
      assert.equal(config.menuId, menu.Id)
      assert.equal(config.tableModel.Id, menu.DiyTableId)
      calls.push('prefetch')
      return prefetchedPage
    },
    loadModuleRows: async (_config, options) => {
      assert.equal(options.prefetchedPage, prefetchedPage)
      calls.push('consume')
      return options.prefetchedPage.pending
    },
    customerContractTotalsSupported: () => false,
    loadModulePeriodCounts: (_config, _options, settings) => {
      assert.equal(context.loading, false)
      assert.equal(context.rows[0].Id, 'proposal')
      assert.equal(settings.countOnly, true)
      assert.equal(settings.concurrency, 1)
      assert.equal(settings.knownCounts.all, 16)
      calls.push('counts')
      settings.onCount('week', 0)
      return dates.promise
    }
  })
  context.key = 'proposals'
  context.baseConfig = { table: 'proposal', prioritizeListRows: true }
  context.buildCurrentListOptions = () => ({ period: 'all' })
  context.loadPlatformStatistics = () => {}
  const pending = context.initializeList()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(context.loading, true)
  assert.deepEqual(calls, ['prefetch'])
  rows.resolve({ rows: Array.from({ length: 15 }, () => ({ Id: 'proposal' })), count: 16, append: {} })
  metadata.resolve({ menuId: menu.Id, table: 'proposal', pageSize: 15 })
  await pending
  assert.deepEqual(calls, ['prefetch', 'consume', 'counts'])
  assert.equal(context.pageIndex, 2)
  assert.equal(context.finished, false)
  assert.equal(context.periodCounts.week, 0)
  dates.resolve({ today: 3 })
  await dates.promise
  assert.equal(context.periodCounts.today, 3)
})

test('重新初始化后的菜单授权拒绝不能被旧页面配置覆盖', async () => {
  const firstMenu = deferred()
  let lookups = 0
  const { context } = page('pages/business/list.vue', {
    findMenu: () => ++lookups === 1 ? firstMenu.promise : Promise.resolve(null),
    requiresAuthorizedMenuContext: () => true
  })
  context.baseConfig = { table: 'Diy_KehuSB' }
  context.menuId = 'previous-account-menu'
  context.rows = [{ Id: 'previous-account-row' }]
  const previous = context.initializeList(true)
  await context.initializeList(false, true)
  firstMenu.resolve({ Id: 'old-menu' })
  await previous
  assert.equal(context.menuId, '')
  assert.equal(context.rows.length, 0)
  assert.match(context.metadataError, /无权/)
  assert.equal(context.loading, false)
})

test('业务列表恢复有效缓存不被骨架覆盖，初始化仍正确结束', async () => {
  const { context } = page('pages/business/list.vue', { requiresAuthorizedMenuContext: () => false })
  context.baseConfig = { skipModuleMetadata: true }
  context.rows = [{ Id: 'cached' }]
  context.statusOptionsFingerprint = '[]'
  context.rowsContainConfiguredCardFields = () => true
  context.loadViewConfig = async () => {}
  context.loadPlatformStatistics = async () => {}
  context.buildCurrentListOptions = () => ({})
  await context.initializeList(true)
  assert.equal(context.loading, false)
  assert.equal(context.rows[0].Id, 'cached')
})

test('客户基础卡片先显示，合同金额返回后再更新卡片', async () => {
  const gate = deferred()
  const { context } = page('pages/business/list.vue', {
    customerContractTotalsSupported: (table) => table === 'Diy_Kehu',
    loadModuleRows: async () => ({ rows: [{ Id: 'a', Zhuangtai: '合作客户' }], count: 1, append: {} }),
    hydrateCustomerContractTotals: () => gate.promise
  })
  context.config = { table: 'Diy_Kehu', pageSize: 15 }
  context.menuId = 'customer-menu'
  context.buildCurrentListOptions = () => ({})
  context.loadPlatformStatistics = () => {}
  await context.loadData(true)
  assert.equal(context.loading, false)
  assert.equal(context.rows[0].Id, 'a')
  assert.equal(context.rows[0].__xjyContractTotals.status, 'loading')
  gate.resolve([{ Id: 'a', __xjyContractTotals: { status: 'ready', values: { total: 42 } } }])
  await gate.promise
  await Promise.resolve()
  assert.equal(context.rows[0].__xjyContractTotals.values.total, 42)
})

test('合同金额加载中和缺失值使用不同提示', () => {
  const loading = buildCustomerContractCardLines('Diy_Kehu', {
    Zhuangtai: '合作客户', __xjyContractTotals: { status: 'loading' }
  })
  const missing = buildCustomerContractCardLines('Diy_Kehu', { Zhuangtai: '合作客户' })
  assert.ok(loading.every((line) => line.value.includes('加载中') && !line.value.includes('未获取')))
  assert.ok(missing.every((line) => line.value.includes('未获取') && !line.value.includes('¥0.00')))
})

test('客户金额分页并发各自回填，旧筛选和卸载后的结果不回写', async () => {
  const first = deferred(), second = deferred(), oldFilter = deferred(), unmounted = deferred()
  const gates = [first, second, oldFilter, unmounted]
  let pageNumber = 0
  const { context, component } = page('pages/business/list.vue', {
    customerContractTotalsSupported: (table) => table === 'Diy_Kehu',
    loadModuleRows: async () => ({ rows: [{ Id: `row-${++pageNumber}` }], count: 10, append: {} }),
    hydrateCustomerContractTotals: () => gates.shift().promise
  })
  context.config = { table: 'Diy_Kehu', pageSize: 1 }
  context.buildCurrentListOptions = () => ({})
  context.loadPlatformStatistics = () => {}
  await context.loadData(true)
  await context.loadData(false)
  second.resolve([{ Id: 'row-2', __xjyContractTotals: { status: 'ready', value: 2 } }])
  await second.promise; await Promise.resolve()
  first.resolve([{ Id: 'row-1', __xjyContractTotals: { status: 'ready', value: 1 } }])
  await first.promise; await Promise.resolve()
  assert.deepEqual(Array.from(context.rows, (row) => row.__xjyContractTotals.value), [1, 2])
  await context.loadData(true)
  await context.loadData(true)
  oldFilter.resolve([{ Id: 'row-3', __xjyContractTotals: { status: 'ready', value: 3 } }])
  await oldFilter.promise; await Promise.resolve()
  assert.equal(context.rows[0].Id, 'row-4')
  assert.equal(context.rows[0].__xjyContractTotals.status, 'loading')
  context.clearRestrictedLookup = () => {}
  component.onUnload.call(context)
  unmounted.resolve([{ Id: 'row-4', __xjyContractTotals: { status: 'ready', value: 4 } }])
  await unmounted.promise; await Promise.resolve()
  assert.equal(context.rows[0].__xjyContractTotals.status, 'loading')
})

test('客户金额失败保留基础卡片并显示可重试状态', async () => {
  const gate = deferred()
  const { context } = page('pages/business/list.vue', {
    customerContractTotalsSupported: (table) => table === 'Diy_Kehu',
    loadModuleRows: async () => ({ rows: [{ Id: 'a' }], count: 1, append: {} }),
    hydrateCustomerContractTotals: () => gate.promise
  })
  context.config = { table: 'Diy_Kehu', pageSize: 15 }
  context.buildCurrentListOptions = () => ({})
  context.loadPlatformStatistics = () => {}
  await context.loadData(true)
  gate.reject(Error('amount unavailable'))
  await gate.promise.catch(() => {}); await Promise.resolve()
  assert.equal(context.rows[0].Id, 'a')
  assert.equal(context.rows[0].__xjyContractTotals.status, 'unavailable')
  assert.match(context.rows[0].__xjyContractTotals.message, /amount unavailable/)
})

test('客户统计加载期间翻页不会丢弃统计结果', async () => {
  const gate = deferred()
  const { context } = page('pages/business/list.vue', {
    CUSTOMER_CONTRACT_TOTALS_ENGINE: 'customer-totals',
    buildModuleFilterPayload: () => ({}),
    loadCustomerListSummary: () => gate.promise
  })
  context.config = { statisticsMetrics: [{ apiEngineKey: 'customer-totals' }] }
  context.showCustomerContractTotals = true
  context.loadRequestId = 1
  const pending = context.loadPlatformStatistics({}, context.loadRequestId)
  context.loadRequestId += 1
  gate.resolve({ metrics: { rental: 123 }, statusCounts: { All: 1 }, warning: '' })
  await pending
  assert.equal(context.metricValues.rental, 123)
  assert.equal(context.customerStatusCounts.All, 1)
  assert.equal(context.metricLoading, false)
})

test('客户时间范围统计加载期间翻页仍会回填', async () => {
  const gate = deferred()
  let sequence = 0
  const { context } = page('pages/business/list.vue', {
    customerContractTotalsSupported: (table) => table === 'Diy_Kehu',
    loadModuleRows: async () => ({ rows: [{ Id: `row-${++sequence}` }], count: 2, append: {} }),
    loadModulePeriodCounts: () => gate.promise
  })
  context.config = { table: 'Diy_Kehu', pageSize: 1 }
  context.buildCurrentListOptions = () => ({})
  context.loadPlatformStatistics = () => {}
  await context.loadData(true)
  await context.loadData(false)
  gate.resolve({ all: 2 })
  await gate.promise; await Promise.resolve()
  assert.equal(context.periodCounts.all, 2)
})

for (const [file, method, rows, loader, response] of [
  ['pages/business/list.vue', 'loadData', 'rows', 'loadModuleRows', { rows: [], count: 0, append: {} }],
  ['pages/module/list.vue', 'loadData', 'rows', 'loadModuleRows', { rows: [], count: 0, append: {} }],
  ['pages/task/list.vue', 'loadData', 'rows', 'loadTasks', { rows: [], count: 0 }]
]) {
  test(`${file}: 首次慢请求成功为空后才结束骨架`, async () => {
    const gate = deferred()
    const { context } = page(file, { [loader]: () => gate.promise })
    context.config = { pageSize: 15 }; context.buildCurrentListOptions = () => ({}); context.taskFilters = () => ({}); context.mciRestoreListPosition = () => {}
    context.loadAuxiliaryCounts = () => {}; context.loadPlatformStatistics = () => {}; context.loadModulePeriodCounts = () => Promise.resolve({})
    const pending = context[method](true)
    assert.equal(context.loading, true); assert.equal(context[rows].length, 0)
    gate.resolve(response); await pending
    assert.equal(context.loading, false); assert.equal(context[rows].length, 0)
  })
  test(`${file}: 网络失败有独立错误状态，重试清除错误并保留已读数据`, async () => {
    let fail = true
    const { context } = page(file, { [loader]: async () => { if (fail) throw Error('network unavailable'); return { rows: [{ Id: 'fresh' }], count: 1, append: {} } } })
    context.config = { pageSize: 15 }; context.buildCurrentListOptions = () => ({}); context.taskFilters = () => ({}); context.mciRestoreListPosition = () => {}
    context.loadAuxiliaryCounts = () => {}; context.loadPlatformStatistics = () => {}; context.loadModulePeriodCounts = () => Promise.resolve({})
    context[rows] = [{ Id: 'cached' }]
    await context[method](true)
    assert.equal(context.loading, false); assert.match(context.error, /network unavailable/); assert.equal(context[rows][0].Id, 'cached')
    fail = false; await context[method](true)
    assert.equal(context.error, ''); assert.equal(context[rows][0].Id, 'fresh')
  })
}

for (const [file, key, snapshot] of [
  ['pages/mall/index.vue', 'products', { products: [], categories: [], types: [] }],
  ['pages/news/index.vue', 'newsList', { news: [], banners: [] }]
]) {
  test(`${file}: 未完成请求的空缓存不能提前关闭骨架`, () => {
    const { context } = page(file)
    context.applyInitialSnapshot(snapshot, false)
    assert.equal(context.loading, true)
    context.applyInitialSnapshot(snapshot, true)
    assert.equal(context.loading, false)
  })
  test(`${file}: 首屏快照失败关闭骨架并允许重试，缓存数据仍可阅读`, async () => {
    const loader = key === 'products' ? 'loadMallSnapshot' : 'loadNewsSnapshot'
    const { context } = page(file, { [loader]: async () => { throw Error('snapshot unavailable') } })
    await context.loadInitialSnapshot()
    assert.equal(context.loading, false); assert.match(context.error, /snapshot unavailable/)
    assert.equal(typeof context.retryList, 'function')
  })
}

test('投诉公示列表切换时骨架优先于空态，列表失败可重试', async () => {
  const gate = deferred()
  const { context, source } = page('pages/complaint/index.vue', { getPublicComplaints: () => gate.promise, newIdempotencyKey: () => 'key' })
  context.activeTab = 'public'
  const pending = context.reloadList()
  assert.equal(context.listLoading, true)
  assert.match(source, /mci-skeleton v-if="listLoading && !list.length"/)
  gate.reject(Error('public unavailable')); await pending
  assert.equal(context.listLoading, false); assert.match(context.listError, /public unavailable/)
})

test('公共骨架支持紧凑分页和主题色，不使用固定浅色破坏暗色主题', () => {
  const source = fs.readFileSync(new URL('../src/components/mci-skeleton/mci-skeleton.vue', import.meta.url), 'utf8')
  assert.match(source, /compact:.*Boolean/)
  assert.match(source, /--mci-skeleton-base/)
  assert.match(source, /prefers-reduced-motion/)
})

for (const [file, loader, method, listKey] of [
  ['pages/mall/index.vue', 'getProductList', 'loadProducts', 'products'],
  ['pages/news/index.vue', 'getNewsList', 'loadNews', 'newsList']
]) {
  test(`${file}: 接口业务失败不能显示空态，重新查询继续可用`, async () => {
    let fail = true
    const { context } = page(file, { [loader]: async () => fail ? { Code: 0, Msg: 'service rejected' } : { Code: 1, Data: [{ Id: 'fresh' }] } })
    await context[method](false)
    assert.equal(context.loading, false); assert.match(context.error, /service rejected/)
    fail = false; await context.retryList()
    assert.equal(context.error, ''); assert.equal(context[listKey][0].Id, 'fresh')
  })
  test(`${file}: 迟到的旧筛选失败不能覆盖新数据或回滚新分页`, async () => {
    const gate = deferred(); let calls = 0
    const { context } = page(file, { [loader]: () => ++calls === 1 ? gate.promise : Promise.resolve({ Code: 1, Data: [{ Id: 'new' }] }) })
    context[listKey] = [{ Id: 'cached' }]; context.pageIndex = 2
    const older = context[method](true)
    await context[method](false)
    gate.reject(Error('old failed')); await older
    assert.equal(context[listKey][0].Id, 'new'); assert.equal(context.pageIndex, 1); assert.equal(context.error, '')
  })
}

for (const file of ['components/mci-child-table/mci-child-table.vue', 'components/mci-related-table/mci-related-table.vue']) {
  test(`${file}: 展开当帧进入骨架，失败结束骨架并保留可读缓存`, async () => {
    const gate = deferred()
    const { context } = page(file, { V8: { FormEngine: { GetTableData: () => gate.promise } } })
    context.relationValue = 'parent'; context.childFkField = 'Parent'; context.childTableName = 'Rows'; context.table = { Name: 'Rows' }
    context.resolveDefinition = async () => {}; context.resolveTable = async () => {}; context.buildWhere = () => []
    const pending = context.toggleExpanded()
    assert.equal(context.expanded, true); assert.equal(context.loading, true)
    gate.reject(Error('related unavailable')); await pending
    assert.equal(context.loading, false); assert.match(context.error, /related unavailable/)
    context.rows = [{ Id: 'cached' }]
    await context.loadRows()
    assert.equal(context.rows[0].Id, 'cached'); assert.equal(context.loading, false)
  })
}

test('客户选择组件初始即打开时也启动骨架加载', async () => {
  const { context, component } = page('components/mci-customer-picker/mci-customer-picker.vue')
  assert.equal(component.watch.visible.immediate, true)
  let started = false
  context.loadRows = () => { started = true; context.loading = true }
  component.watch.visible.handler.call(context, true)
  assert.equal(started, true); assert.equal(context.loading, true)
})

test('通讯录慢请求、失败和重试均保持确定状态，不把网络故障当成无联系人', async () => {
  const gate = deferred(); let next = gate.promise
  const { context } = page('pages/message/index.vue', {
    post: () => next, buildContactRequest: () => ({ url: '/contacts', data: {} }), normalizeContact: (row) => row
  })
  context.aiAssistantEnabled = false; context.persistMessageCache = () => {}
  const pending = context.loadContacts(false)
  assert.equal(context.contactLoading, true)
  gate.reject(Error('contacts unavailable')); await pending
  assert.equal(context.contactLoading, false); assert.match(context.contactError, /contacts unavailable/)
  next = Promise.resolve({ Code: 1, Data: [{ Id: 'person' }], DataCount: 1 })
  await context.retryContacts()
  assert.equal(context.contactError, ''); assert.equal(context.contactList[0].Id, 'person')
})

test('新聊天窗口打开立即加载联系人骨架，失败后出现明确重试错误', async () => {
  const gate = deferred()
  const { context } = page('pages/message/index.vue', { post: () => gate.promise })
  const pending = context.openNewChat()
  assert.equal(context.showNewChat, true); assert.equal(context.dialogLoading, true)
  gate.resolve({ Code: 0, Msg: 'directory denied' }); await pending
  assert.equal(context.dialogLoading, false); assert.match(context.dialogError, /directory denied/)
})

test('带设备参数冷开扫码任务是骨架态，无参数只显示扫码引导', () => {
  const { context, component } = page('pages/task/scan.vue')
  component.onLoad.call(context, { deviceId: 'device-id' }); assert.equal(context.loading, true)
  component.onLoad.call(context, {}); assert.equal(context.loading, false)
})

test('投诉列表搜索并发时旧响应不能关闭新骨架或写进新页签', async () => {
  const old = deferred(), fresh = deferred(); let calls = 0
  const { context } = page('pages/complaint/index.vue', { getPublicComplaints: () => ++calls === 1 ? old.promise : fresh.promise })
  context.activeTab = 'public'
  const older = context.reloadList(); const newer = context.reloadList()
  old.resolve({ Code: 1, Data: [{ Id: 'old' }] }); await older
  assert.equal(context.listLoading, true); assert.equal(context.list.length, 0)
  fresh.resolve({ Code: 1, Data: [{ Id: 'fresh' }] }); await newer
  assert.equal(context.listLoading, false); assert.equal(context.list[0].Id, 'fresh')
})

test('商城分类和类型成功不能掩盖首屏商品接口失败', async () => {
  const file = 'platform/preload.js'
  const original = process.env.MICROI_LOADING_BASELINE === '1'
    ? execFileSync('git', ['show', `HEAD:microi.uniapp/src/${file}`], { encoding: 'utf8' })
    : fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
  const sandbox = { console: { warn() {} }, appConfig: { features: { mall: true } },
    readCache: () => null, cachedRequest: async (_key, loader) => ({ data: await loader() }),
    getProductCategories: async () => ({ Code: 1, Data: [] }), getProductTypes: async () => ({ Code: 1, Data: [] }),
    getProductList: async () => ({ Code: 0, Msg: 'product denied' }) }
  vm.runInNewContext(original.replace(/^import.*$/gm, '').replace(/export default/, 'const preloadApi =').replace(/\bexport\s+/g, ''), sandbox)
  await assert.rejects(sandbox.loadMallSnapshot(), /product denied/)
})

for (const [file, method, pageKey, rowsKey, loadingKey, errorKey, api] of [
  ['pages/native/service-record.vue', 'loadCustomers', 'customerPage', 'customers', 'customerLoading', 'customerError', 'GetTableData'],
  ['pages/native/casebook.vue', 'loadCases', 'casePage', 'sourceCases', 'caseLoading', 'caseError', 'GetTableData']
]) {
  test(`${file}: 选择列表分页失败保留内容、回退失败页并显示重试`, async () => {
    const { context } = page(file, { V8: { FormEngine: { [api]: async () => { throw Error('picker unavailable') } } } })
    context[pageKey] = 2; context[rowsKey] = [{ Id: 'cached' }]
    await context[method]()
    assert.equal(context[loadingKey], false); assert.match(context[errorKey], /picker unavailable/)
    assert.equal(context[pageKey], 1); assert.equal(context[rowsKey][0].Id, 'cached')
  })
}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) registerListLoadingTests()
