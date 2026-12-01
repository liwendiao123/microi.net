import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { requiresAuthorizedMenuContext, selectAuthorizedMenu } from '../src/platform/menu-resolution.mjs'

const source = fs.readFileSync(new URL('../src/platform/business-runtime.js', import.meta.url), 'utf8')
  .replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?$/gm, '')
  .replace(/export default[\s\S]*$/, '').replace(/export /g, '')
function createRuntime({ menus = [], response = { Code: 1, Data: [], DataCount: 0 } } = {}) {
  const calls = []
  const context = {
    appConfig: {}, getUser: () => ({ Id: 'employee' }), tenantRuntime: {},
    resolveListReadApi: () => '', requiresAuthorizedMenuContext, selectAuthorizedMenu,
    uni: { getStorageSync: () => '', setStorageSync() {} },
    cachedRequest: async (_key, run) => ({ data: await run() }),
    post: async (url, body) => {
      if (url.startsWith('/apiengine/platform-sys-menu')) return { Code: 1, Data: menus }
      calls.push(body)
      return typeof response === 'function' ? response(body) : response
    }
  }
  vm.runInNewContext(source, context)
  return { context, calls }
}
async function request(config, setup = {}) {
  const { context, calls } = createRuntime(setup)
  await context.loadModuleRows(config, setup.options || {})
  return calls[0]
}
test('实际动态列表查询保留菜单 key，不能退回同名物理表', async () => {
  const payload = await request({ key: 'menu-id-26-chars', menuId: 'menu-id-26-chars', table: 'physical_fault_table' })
  assert.equal(payload.ModuleEngineKey, 'menu-id-26-chars')
  assert.equal(payload._SysMenuId, 'menu-id-26-chars')
})
test('未配置 key 时使用明确菜单 Id，显式模块 key 仍优先', async () => {
  assert.equal((await request({ menuId: 'authorized-menu', table: 'physical_table' })).ModuleEngineKey, 'authorized-menu')
  assert.equal((await request({ menuId: 'authorized-menu', key: 'dynamic-key', moduleEngineKey: 'explicit-key', table: 'physical_table' })).ModuleEngineKey, 'explicit-key')
})

test('跟进拜访对象使用已授权客户菜单 Id，不能把本地 customers 代号发给后端', async () => {
  const menuId = 'af4ee06b-0226-4472-bb43-c9c058225606'
  const payload = await request({
    key: 'customers', target: 'native-list', table: 'Diy_Kehu', menuAliases: ['客户管理'],
    selectFields: ['Id', 'KehuMC']
  }, {
    menus: [{ Id: menuId, Name: '客户管理', DiyTableId: 'customer-table' }],
    options: { keyword: '客户', pageSize: 20 }
  })
  assert.equal(payload.ModuleEngineKey, menuId)
  assert.equal(payload._SysMenuId, menuId)
  assert.equal(payload._Keyword, '客户')
  assert.deepEqual(Array.from(payload._SelectFields), ['Id', 'KehuMC'])
})

test('已传菜单 Id 的静态业务入口同样优先使用真实菜单', async () => {
  const payload = await request({ key: 'customers', menuId: 'customer-menu', table: 'Diy_Kehu' })
  assert.equal(payload.ModuleEngineKey, 'customer-menu')
  assert.equal(payload._SysMenuId, 'customer-menu')
})

test('授权菜单配置了 ModuleEngineKey 时保留显式模块标识', async () => {
  const payload = await request({
    key: 'customers', target: 'native-list', table: 'Diy_Kehu', menuAliases: ['客户管理']
  }, { menus: [{ Id: 'customer-menu', Name: '客户管理', DiyTableId: 'customer-table', ModuleEngineKey: 'customer-module' }] })
  assert.equal(payload.ModuleEngineKey, 'customer-module')
  assert.equal(payload._SysMenuId, 'customer-menu')
})

test('没有客户菜单权限时拒绝查询，不退回业务代号或物理表', async () => {
  await assert.rejects(request({
    key: 'customers', target: 'native-list', table: 'Diy_Kehu', menuAliases: ['客户管理']
  }), /当前账号无权查看该业务数据/)
})

test('后端权限拒绝原样保留，不切换查询路径', async () => {
  await assert.rejects(request({ key: 'customers', menuId: 'customer-menu', table: 'Diy_Kehu' }, {
    response: { Code: 0, Msg: '当前账号没有客户查看权限' }
  }), /当前账号没有客户查看权限/)
})

test('无菜单上下文的旧入口仍兼容原模块 key', async () => {
  assert.equal((await request({ key: 'legacy-module', table: 'physical_table' })).ModuleEngineKey, 'legacy-module')
})

test('业务列表复用当前日期总数，其他日期仍按原权限和筛选查询', async () => {
  const { context, calls } = createRuntime({ response: { Code: 1, Data: [], DataCount: 12 } })
  const config = { menuId: 'authorized-menu', table: 'physical_table', periodField: 'BusinessDate', statusField: 'State' }
  const counts = await context.loadModulePeriodCounts(config, { keyword: '测试', status: '进行中' },
    { knownCounts: { today: 0 } })
  assert.equal(counts.today, 0)
  assert.equal(counts.all, 12)
  assert.equal(calls.length, 6)
  assert.ok(calls.every(body => body._SysMenuId === 'authorized-menu' &&
    body._Keyword === '测试' && body._Where[0].Value === '进行中' && body._PageSize === 1))
})

test('筛选变化后，尚未发出的旧日期统计无需继续查询', async () => {
  let current = true
  const { context, calls } = createRuntime({ response: () => {
    current = false
    return { Code: 1, Data: [], DataCount: 12 }
  } })
  await context.loadModulePeriodCounts({ menuId: 'authorized-menu', table: 'physical_table' }, {},
    { isCurrent: () => current, concurrency: 1 })
  assert.equal(calls.length, 1)
})

test('当前业务菜单仅查询本表定义，关联字段并行加载，并复用旧菜单补查到的表模型', async () => {
  const registry = fs.readFileSync(new URL('../src/platform/module-registry.js', import.meta.url), 'utf8')
    .replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?$/gm, '')
    .replace(/export default[\s\S]*$/, '').replace(/export /g, '')
  const calls = []
  const tableModel = { Id: 'device-table', Name: 'Diy_KehuSB', Description: '设备' }
  let resolveDefinition
  const definitionReady = new Promise(resolve => { resolveDefinition = resolve })
  const context = {
    loadMenuTree: () => assert.fail('当前菜单已有授权快照，无需加载模块目录'),
    V8: { FormEngine: { GetDiyTableModel: async (params) => {
      calls.push(['table', params.Name, params._SysMenuId])
      return { Code: 1, Data: tableModel }
    } } },
    loadNativeFormDefinition: (table, refresh, options) => {
      calls.push(['definition', table, refresh, options.menuId, options.moduleEngineKey, options.tableModel])
      return definitionReady
    },
    loadNativeModuleFields: async (menu, options) => {
      calls.push(['joined', menu.Id, options.moduleEngineKey])
      throw new Error('关联字段接口不可用')
    },
    parseJson: (_value, fallback) => fallback,
    normalizeStringList: () => [],
    moduleProjectionFields: () => [],
    appendSystemAuditFields: fields => fields,
    resolveConfiguredFields: () => [],
    resolveConfiguredFieldNames: () => [],
    compileModuleFilterFields: () => []
  }
  vm.runInNewContext(registry, context)
  const pending = context.loadModuleDefinition('device-menu', true, {
    authorizedMenu: { Id: 'device-menu', DiyTableId: 'device-table', ModuleEngineKey: 'device-module' }
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [
    ['table', 'device-table', 'device-menu'],
    ['definition', 'Diy_KehuSB', true, 'device-menu', 'device-module', tableModel],
    ['joined', 'device-menu', 'device-module']
  ])
  resolveDefinition({ fields: [] })
  const config = await pending
  assert.equal(config.menuId, 'device-menu')
  assert.equal(config.table, 'Diy_KehuSB')
})

test('实际拜访对象组件查询客户、显示选项并回填名称和真实 Id', async () => {
  const menuId = 'customer-menu'
  const row = { Id: 'customer-1', KehuMC: '已有客户' }
  const { context, calls } = createRuntime({
    menus: [{ Id: menuId, Name: '客户管理', DiyTableId: 'customer-table' }],
    response: body => body.ModuleEngineKey === menuId
      ? { Code: 1, Data: [row], DataCount: 1 }
      : { Code: 0, Msg: '不存在的数据：sys_menu' }
  })
  const pickerSource = fs.readFileSync(new URL('../src/components/mci-visit-target-combobox/mci-visit-target-combobox.vue', import.meta.url), 'utf8')
    .match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?$/gm, '')
    .replace('export default', 'globalThis.component =')
  const sandbox = {
    getBusinessModule: () => ({ key: 'customers', target: 'native-list', table: 'Diy_Kehu',
      menuAliases: ['客户管理'], titleField: 'KehuMC' }),
    findMenu: context.findMenu, loadModuleRows: context.loadModuleRows,
    formatFieldValue: value => value, V8: {}, clearTimeout
  }
  vm.runInNewContext(pickerSource, sandbox)
  const emitted = []
  const picker = { ...sandbox.component.data(), moduleKey: 'customers', targetType: '客户',
    queryScope: 'module', modelValue: '', selectedId: '', readonly: false,
    $emit: (...args) => emitted.push(args) }
  for (const [name, method] of Object.entries(sandbox.component.methods)) picker[name] = method.bind(picker)
  await picker.loadRows(true)
  assert.equal(picker.error, '')
  assert.equal(picker.loading, false)
  assert.equal(picker.rows[0].Id, row.Id)
  assert.equal(picker.targetName(picker.rows[0]), row.KehuMC)
  assert.equal(calls[0].ModuleEngineKey, menuId)
  assert.equal(calls[0]._SysMenuId, menuId)
  picker.select(picker.rows[0])
  assert.equal(emitted[0][0], 'update:modelValue')
  assert.equal(emitted[0][1], row.KehuMC)
  assert.equal(emitted[1][0], 'select')
  assert.equal(emitted[1][1].id, row.Id)
})
