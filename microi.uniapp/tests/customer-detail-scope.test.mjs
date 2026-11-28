import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { customerRelationQuery } from '../src/pages/business/utils/customer-relation-query.mjs'
import { customerRelationPermissions } from '../src/pages/business/utils/customer-detail-permissions.mjs'

const definition = { table: { Id: 'customers' }, childFields: ['orders', 'devices'].map(name => ({
  Id: name + '-field', Name: name === 'orders' ? 'DingdanLB' : 'Shebei', Config: JSON.stringify({ TableChildTableId: name, TableChildSysMenuId: name + '-menu', TableChildFkFieldName: 'KehuID' })
})) }
const auth = customerRelationQuery(definition, 'customer-menu', 'customer-1', 'orders').tableChildAuth

test('统计从实时元数据生成授权链，缺失、重复或错误外键失败关闭', () => {
  const query = customerRelationQuery(definition, 'customer-menu', 'customer-1', 'orders')
  assert.equal(query.moduleEngineKey, undefined)
  assert.equal(query.tableChildModuleQuery, undefined)
  assert.equal(query.tableChildAuth.ParentFieldId, 'orders-field')
  for (const d of [null, { ...definition, childFields: [] }, { ...definition, childFields: [...definition.childFields, definition.childFields[0]] }]) {
    assert.throws(() => customerRelationQuery(d, 'customer-menu', 'customer-1', 'orders'))
  }
  assert.throws(() => customerRelationQuery(definition, '', 'customer-1', 'orders'))
})

test('真实客户顶部统计携带客户授权链，设备和订单不依赖个人菜单', async () => {
  const source = fs.readFileSync(new URL('../src/pages/business/detail.vue', import.meta.url), 'utf8')
  const method = source.slice(source.indexOf('async loadCustomerRelationMetrics() {'), source.indexOf('// zhy：详情 Tab 直接复用')).replace(/,\s*$/, '')
  const calls = []
  const fn = vm.runInNewContext(`({${method}}).loadCustomerRelationMetrics`, {
    customerRelationQuery, customerRelationPermissions, findMenu: async () => null,
    getBusinessModule: key => ({ tableId: key, table: key }),
    loadModuleRows: async () => { throw new Error('模块入口会再次叠加个人范围') },
    V8: { FormEngine: { GetTableData: async (table, payload) => {
      calls.push(payload)
      assert.equal(payload._TableChildAuth.ParentRowId, 'customer-1')
      assert.equal(payload._SysMenuId, undefined)
      assert.equal(payload.ModuleEngineKey, undefined)
      assert.equal(payload._Where.at(-1).Value, 'customer-1')
      return { Code: 1, DataCount: table === 'devices' ? 1 : 2, DataAppend: { StatisticsFields: { DingdanJE: 3200 } } }
    } } }, statisticsFieldValue: () => 3200
  })
  const page = { detail: { Id: 'customer-1' }, menuId: 'customer-menu', definition, currentUser: { Level: 9999 }, metricValues: {}, loadCustomerContractAmounts: async () => {} }
  await fn.call(page)
  assert.equal(page.metricValues['customer-device-count'], 1)
  assert.equal(page.metricValues['customer-order-count'], 2)
  assert.equal(page.metricValues['customer-order-amount'], 3200)
  assert.equal(calls.length, 2)
})

test('订单 Tab 保留原个人菜单范围，列表合计不借用顶部完整客户统计', () => {
  const source = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/xjy-order-expiry-list.js', import.meta.url), 'utf8')
  for (const denied of [false, true]) {
    const calls = []
    const V8 = { OsClient: 'xjy', CurrentUser: { Id: 'staff' }, Param: { _TableChildAuth: auth },
      Method: { GetCurrentToken: () => ({ CurrentUser: { Id: 'staff' }, OsClient: 'xjy', Token: 'fixture' }) },
      Http: { PostResponse: request => {
        const p = JSON.parse(request.PostParamString); calls.push(p)
        if (p._Where?.[0]?.[0] === 'Id' && p._Where[0][2] === null) {
          assert.equal(p._SysMenuId, 'fc56123e-cfa1-4690-a6a4-929f202a817b')
          assert.equal(p._TableChildAuth, undefined)
          return { StatusCode: 200, Content: JSON.stringify(denied ? { Code: 0, Msg: '表单无读取权限' } : { Code: 1, Data: [], DataCount: 0 }) }
        }
        assert.equal(request.Url, 'https://api.jifulii.com/apiengine/platform-module-data')
        assert.equal(p._SysMenuId, undefined)
        assert.deepEqual(p._TableChildAuth, auth)
        assert.equal(p.ModuleEngineKey, 'fc56123e-cfa1-4690-a6a4-929f202a817b')
        assert.equal(p.Action, 'GetTableData')
        const rows = [{ Id: 'expired', DingdanJE: 1600 }]
        const urgent = p._Where.some(c => c.Name === 'HetongJSSJ' && c.Type === 'In')
        const selected = urgent ? [] : rows
        return { StatusCode: 200, Content: JSON.stringify(denied ? { Code: 0, Msg: '父客户无权限' } : {
          Code: 1, Data: selected.slice(0, p._PageSize), DataCount: selected.length, DataAppend: { StatisticsFields: { DingdanJE: 1600 } }
        }) }
      } }
    }
    class Clock extends Date { static now() { return Date.parse('2026-11-18T04:00:00Z') } }
    const result = vm.runInNewContext(`(function(){${source}\n})()`, { V8, Date: Clock })
    assert.equal(result.Code, denied ? 0 : 1, result.Msg)
    if (!denied) {
      assert.equal(result.DataCount, 1)
      assert.equal(result.Data[0].Id, 'expired')
      assert.equal(result.Data[0].ContractExpiryAlert, undefined)
      assert.equal(result.DataAppend.StatisticsFields.DingdanJE, 1600)
    }
    assert.ok(calls.length)
  }
})

test('客户设备 Tab 列表及 Tab 指标恢复原模块范围', async () => {
  const source = fs.readFileSync(new URL('../src/components/mci-business-related-list/mci-business-related-list.vue', import.meta.url), 'utf8')
  const load = source.slice(source.indexOf('async loadData(reset'), source.indexOf('    monthRange()')).replace(/,\s*$/, '')
  const metrics = source.slice(source.indexOf('async loadRelatedMetrics('), source.indexOf('    search()')).replace(/,\s*$/, '')
  for (const preview of [true, false]) {
    let physicalCalls = 0, moduleCalls = 0
    const sandbox = {
      resolveListReadApi: () => '', loadTenantRelatedRows: async () => null,
      loadModuleRows: async () => { moduleCalls++; return { rows: [], count: 0 } },
      uniqueRowsById: rows => rows,
      V8: { FormEngine: { GetTableData: async (table, payload) => {
        physicalCalls++
        assert.equal(payload._SysMenuId, undefined)
        assert.equal(payload.ModuleEngineKey, undefined)
        assert.equal(payload._TableChildAuth.ParentRowId, 'customer-1')
        assert.equal(payload._Where[0].Value, 'customer-1')
        return { Code: 1, Data: [{ Id: 'device-1' }], DataCount: 1 }
      } } }
    }
    const methods = vm.runInNewContext(`({${load},${metrics}})`, sandbox)
    const context = {
      isPreview: preview, previewLimit: 1, moduleKey: 'devices',
      relationValue: 'customer-1', childFkField: 'KehuID', tableChildAuth: auth,
      config: { table: 'Diy_KehuSB' }, keyword: '', filterValues: {}, relatedStatus: '', relatedValidOnly: true,
      rows: [], pageIndex: 1, loadRequestId: 0, appliedRequestId: 0, metricRequestId: 0,
      buildKeywordFilterWhere: () => [], buildFilterWhere: () => [], relatedFormContext: () => ({}),
      requiresModuleAssociationQuery: () => true, relatedSelectFields: () => ['Id'],
      hydrateProposalInstallationPointRows: async rows => rows, hydrateCollectionRows: async rows => rows,
      relatedMetricDefinitions: [{ key: 'total' }], monthRange: () => ({})
    }
    await methods.loadData.call(context, true)
    assert.equal(context.error, '')
    assert.equal(context.count, 0)
    await methods.loadRelatedMetrics.call(context)
    assert.equal(context.metricValues.total, 0)
    assert.equal(physicalCalls, 0)
    assert.equal(moduleCalls, 2)
  }
})
