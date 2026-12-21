import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/tenants/xjy/api-engines/xjy-task-device-consumables.js', import.meta.url), 'utf8')
const task = {
  ParentFieldId: '100f6020-9f93-4f54-aa01-e32837df149f',
  ParentTableId: '455f886c-9467-463e-8987-f6c3227bb37e',
  ParentSysMenuId: 'aab7df97-4009-4d9f-89f7-ed30e5eba3fb',
  ParentRowId: 'task-row', ParentValue: 'task-row', ParentFormMode: 'View'
}
const device = {
  ParentFieldId: '46ae28b7-ef48-4513-b289-1762445fbda3',
  ParentTableId: 'b98b7e58-80c3-422a-b712-dee7f68da3d8',
  ParentSysMenuId: 'bbaae65e-2628-4a7d-81d0-a0cfa36ebc72',
  ParentRowId: 'service-row', ParentValue: 'order-product', ParentFormMode: 'View', Parent: task
}
const saved = { Id: 'service-row', ShouhouDDID: 'task-row', DingdanSPID: 'order-product' }
const asset = {
  ParentFieldId: '1c22d256-0655-4b60-b142-aba7050b8898',
  ParentTableId: '5b8a8d3c-9417-4a97-b64a-53a95104b9e7',
  ParentSysMenuId: 'd89ca3bf-6f0a-4c9d-97f6-db1a115744f0',
  ParentRowId: 'customer-device', ParentValue: 'order-product', ParentFormMode: 'View'
}
const rows = [{ Id: 'filter-a', DingdanSPID: 'order-product' }]

function execute({ auth = device, record = { Code: 1, Data: saved }, request = {}, sessionUser = 'reader', visibleAsset = true,
  apiBase = 'https://api.jifulii.com' } = {}) {
  const requests = [], reads = []
  const result = runInNewContext(`(function () { ${source} })()`, { V8: {
    OsClient: 'xjy', CurrentUser: { Id: 'reader' }, SysConfig: { ApiBase: apiBase },
    Param: { _TableChildAuth: auth, ...request },
    Method: { GetCurrentToken: () => ({ OsClient: 'xjy', CurrentUser: { Id: sessionUser }, Token: 'fixture-session' }) },
    Http: { PostResponse: call => {
      const body = JSON.parse(call.PostParamString)
      requests.push({ url: call.Url, body })
      const response = body.ModuleEngineKey === asset.ParentSysMenuId
        ? { Code: 1, Data: visibleAsset ? [{ Id: asset.ParentRowId }] : [] }
        : record
      return { StatusCode: 200, Content: JSON.stringify(response) }
    } },
    FormEngine: { GetTableData: (table, query) => {
      reads.push({ table, query: JSON.parse(JSON.stringify(query)) })
      return { Code: 1, Data: rows, DataCount: 6 }
    } }
  } })
  return { result: JSON.parse(JSON.stringify(result)), requests, reads }
}

test('PC verifies the task device with the native client entry then pages its order product consumables', () => {
  const { result, requests, reads } = execute({ request: {
    _PageIndex: 2, _PageSize: 3, _Keyword: 'filter', _OrderBys: { LvxinXH: 'desc', KehuID: 'desc' },
    _Where: [{ Name: 'DingdanSPID', Type: '=', Value: 'different-product' }, { Name: 'Paixu', Type: '>=', Value: 2 }]
  } })
  assert.equal(requests[0].body.Id, saved.Id)
  assert.equal(requests[0].body._SysMenuId, device.ParentSysMenuId)
  assert.deepEqual(requests[0].body._TableChildAuth, task)
  assert.equal(reads[0].table, 'diy_dingdansphc')
  assert.deepEqual(reads[0].query._Where, [
    ['DingdanSPID', '=', 'order-product'], ['Paixu', '>=', 2],
    ['AND', '(', 'LvxinMC', 'Like', 'filter'], ['OR', 'LvxinXH', 'Like', 'filter', ')']
  ])
  assert.deepEqual(reads[0].query._OrderBys, { LvxinXH: 'desc', Id: 'asc' })
  assert.equal(reads[0].query._PageIndex, 2)
  assert.equal(reads[0].query._PageSize, 3)
  assert.deepEqual(result, { Code: 1, Data: rows, DataCount: 6 })
})

test('missing delegation, a different account, denied device access or mismatched records cannot read consumables', () => {
  for (const options of [
    { auth: { ...device, Parent: null } },
    { sessionUser: 'other-reader' },
    { record: { Code: 0, Data: saved } },
    { record: { Code: 1, Data: { ...saved, ShouhouDDID: 'other-task' } } },
    { record: { Code: 1, Data: { ...saved, Id: 'other-service-row' } } },
    { auth: { ...device, ParentValue: 'different-product' } }
  ]) {
    const { result, reads } = execute(options)
    assert.equal(result.Code, 0)
    assert.equal(reads.length, 0)
  }
})

test('only the intended menu and a real child relation can request the shared list', () => {
  for (const input of [
    { auth: null }, { auth: {} }, { request: { _SysMenuId: 'unrelated' } },
    { apiBase: 'https://another.example' }, { apiBase: '' },
    { request: { FormEngineKey: 'unrelated' } }, { request: { ModuleEngineKey: 'unrelated' } }
  ]) {
    const { result, requests, reads } = execute(input)
    assert.equal(result.Code, 0)
    assert.equal(requests.length, 0)
    assert.equal(reads.length, 0)
  }
})

test('an authorized task device with no linked order product returns an empty page without reading the table', () => {
  const { result, reads } = execute({ record: { Code: 1, Data: { ...saved, DingdanSPID: '' } } })
  assert.deepEqual(result, { Code: 1, Data: [], DataCount: 0 })
  assert.equal(reads.length, 0)
})

test('device inventory uses the unique customer asset record before fetching the shared consumables', () => {
  const record = { Code: 1, Data: { Id: 'customer-device', DingdanSPID: 'order-product' } }
  const { result, requests, reads } = execute({ auth: asset, record, request: { Keyword: 'name', _OrderBy: 'LvxinMC', _OrderByType: 'DESC' } })
  assert.equal(result.Code, 1)
  assert.equal(requests[0].body.ModuleEngineKey, asset.ParentSysMenuId)
  assert.deepEqual(requests[0].body._Where, [['Id', '=', 'customer-device']])
  assert.equal(requests[1].body.FormEngineKey, 'diy_kehusb')
  assert.equal(requests[1].body._SysMenuId, asset.ParentSysMenuId)
  assert.equal(requests[1].body.Id, 'customer-device')
  assert.equal(requests[1].body._TableChildAuth, undefined)
  assert.deepEqual(reads[0].query._Where, [['DingdanSPID', '=', 'order-product'], ['AND', '(', 'LvxinMC', 'Like', 'name'], ['OR', 'LvxinXH', 'Like', 'name', ')']])
  assert.deepEqual(reads[0].query._OrderBys, { LvxinMC: 'desc', Id: 'asc' })
  assert.equal(execute({ auth: asset, record, visibleAsset: false }).reads.length, 0)
  assert.equal(execute({ auth: { ...asset, ParentValue: 'unrelated-product' }, record }).reads.length, 0)
  assert.equal(execute({ auth: asset, record: { Code: 0, Data: record.Data } }).reads.length, 0)
})

test('the shared menu forwards a normal order-product relation to native client authorization', () => {
  const orderProductAuth = { ...task, ParentFieldId: 'order-product-filters' }
  const nativeResult = { Code: 1, Data: rows, DataCount: 1 }
  const { reads, requests, result } = execute({ auth: orderProductAuth, record: nativeResult, request: {
    FormEngineKey: 'diy_dingdansphc', _Where: [['DingdanSPID', '=', 'order-product']], _InvokeType: 'Server'
  } })
  assert.equal(reads.length, 0)
  assert.match(requests[0].url, /\/GetTableData$/)
  assert.deepEqual(requests[0].body._TableChildAuth, orderProductAuth)
  assert.equal(requests[0].body._InvokeType, undefined)
  assert.deepEqual(result, nativeResult)
  assert.equal(execute({ auth: orderProductAuth, request: { FormEngineKey: 'other_table' } }).requests.length, 0)
})
