import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { buildListApiEnginePayload } from '../src/platform/list-api-engine.mjs'
import { tableChildRequiresModuleQuery } from './lib/related-list-test-functions.mjs'
import { resolveListReadApi, requestReadApi } from '../src/platform/configured-read-api.mjs'

test('TableChild 只在存在模块关联配置时切换到模块查询', () => {
  const tableId = 'service-goods-table'
  assert.equal(tableChildRequiresModuleQuery({}, tableId), false)
  assert.equal(tableChildRequiresModuleQuery({ JoinTables: '[{"TableId":"service-order-table"}]' }, tableId), true)
  assert.equal(tableChildRequiresModuleQuery({ SqlJoin: 'LEFT JOIN Diy_ShouhouDD B ON A.ShouhouDDID = B.Id' }, tableId), true)
  assert.equal(tableChildRequiresModuleQuery({
    SelectFields: [{ TableId: tableId, Name: 'ShebeiMC' }, { TableId: 'service-order-table', Name: 'Leixing' }]
  }, tableId), true)
  assert.equal(tableChildRequiresModuleQuery({ SelectFields: [{ TableId: tableId, Name: 'ShebeiMC' }] }, tableId), false)
  assert.equal(tableChildRequiresModuleQuery({ JoinTables: '{invalid-json' }, tableId), false)
})

test('TableChild 模块查询保留授权和外键条件但不附加子菜单上下文', () => {
  const auth = { ParentRowId: 'device-1', Parent: { ParentRowId: 'customer-1' } }
  const payload = buildListApiEnginePayload({
    menuId: 'service-goods-menu',
    configuredModuleEngineKey: 'service-goods-module',
    selectFields: ['Id', 'Leixing', 'FuwuZT']
  }, {
    pageIndex: 1,
    pageSize: 15,
    extraWhere: [{ Name: 'ShebeiBH', Type: '=', Value: 'device-1' }],
    tableChildAuth: auth,
    tableChildModuleQuery: true
  })

  assert.equal(payload.ModuleEngineKey, 'service-goods-module')
  assert.equal(payload._SysMenuId, undefined)
  assert.strictEqual(payload._TableChildAuth, auth)
  assert.deepEqual(payload._Where, [{ Name: 'ShebeiBH', Type: '=', Value: 'device-1' }])
  assert.deepEqual(payload._SelectFields, ['Id', 'Leixing', 'FuwuZT'])
})

test('普通模块查询继续携带真实菜单上下文', () => {
  const payload = buildListApiEnginePayload({ menuId: 'normal-menu' }, {})
  assert.equal(payload._SysMenuId, 'normal-menu')
  assert.equal(payload._TableChildAuth, undefined)
})

test('设备子表使用已下发的 SelectApi，并继续传父记录与外键', async () => {
  const menu = { Id: 'consumables-menu', SelectApi: '/apiengine/device-consumables' }
  const auth = { ParentTableId: 'devices', ParentFieldId: 'device-consumables', ParentSysMenuId: 'device-list', ParentRowId: 'device-1', ParentValue: 'item-1', ParentFormMode: 'View' }
  const condition = { Name: 'DingdanSPID', Type: '=', Value: 'item-1' }
  const payload = { ...buildListApiEnginePayload({ menu, menuId: menu.Id }, {
    pageIndex: 1, pageSize: 2, extraWhere: [condition], tableChildAuth: auth, tableChildModuleQuery: true
  }), FormEngineKey: 'diy_dingdansphc' }
  const requests = []
  const answer = await requestReadApi({ post: async (url, data) => {
    requests.push({ url, data })
    return { Code: 1, Data: [{ Id: 'filter-1' }, { Id: 'filter-2' }], DataCount: 5 }
  } }, resolveListReadApi({ menu }), payload)
  assert.equal(requests[0].url, '/apiengine/device-consumables')
  assert.strictEqual(requests[0].data._TableChildAuth, auth)
  assert.deepEqual(requests[0].data._Where, [condition])
  assert.equal(requests[0].data._PageSize, 2)
  assert.equal(answer.DataCount, 5)
})

test('模块关联请求保留授权链及展示 Key，最终范围由服务端核验', async () => {
  const source = readFileSync(new URL('../src/platform/business-runtime.js', import.meta.url), 'utf8')
    .replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?$/gm, '')
    .replace(/export default[\s\S]*$/, '')
    .replace(/export /g, '')
  const requests = []
  const sandbox = {
    resolveListReadApi, requestReadApi,
    getUser: () => ({ Id: 'user-1' }),
    requiresAuthorizedMenuContext: () => false,
    cachedRequest: async (key, task) => ({ data: await task(), stale: false }),
    post: async (url, body) => {
      requests.push({ url, body })
      return { Code: 1, Data: [], DataCount: 0 }
    },
    buildListApiEnginePayload() {}, listApiEnginePresentationKey() {}, normalizeListApiEngineResponse() {},
    appConfig: {}, tenantRuntime: {}, V8: {}, getToken() {}, getBusinessEntry() {}, getBusinessModule() {},
    getRoleProfile() {}, formatRegionValue() {}, formatStructuredValue() {}, selectAuthorizedMenu() {}
  }
  vm.runInNewContext(source, sandbox)
  const auth = { ParentRowId: 'device-1', Parent: { ParentRowId: 'customer-1' } }
  await sandbox.loadModuleRows({
    menuId: 'service-goods-menu', moduleEngineKey: 'service-goods-module', table: 'diy_shouhousp',
    selectFields: ['Id', 'Leixing', 'FuwuZT']
  }, {
    extraWhere: [{ Name: 'ShebeiBH', Type: '=', Value: 'device-1' }],
    tableChildAuth: auth,
    tableChildModuleQuery: true,
    refresh: true
  })

  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, '/apiengine/platform-module-data')
  assert.equal(requests[0].body.ModuleEngineKey, 'service-goods-module')
  assert.equal(requests[0].body._SysMenuId, undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0].body._TableChildAuth)), auth)
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0].body._Where)), [{ Name: 'ShebeiBH', Type: '=', Value: 'device-1' }])
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0].body._SelectFields)), ['Id', 'Leixing', 'FuwuZT'])
})
