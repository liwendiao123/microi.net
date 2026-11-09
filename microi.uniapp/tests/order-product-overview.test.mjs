import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { loadOrderProductOverview } from '../src/tenants/xjy/order-product-overview.mjs'

const source = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/xjy-order-product-overview.js', import.meta.url), 'utf8')
const componentSource = fs.readFileSync(new URL('../src/tenants/xjy/components/order-product-overview.vue', import.meta.url), 'utf8')
const row = (Id, Shuliang = 1, fields = {}) => ({ Id, DingdanID: 'order-1', ShangpinID: 'product-1', ShangpinMC: '直饮机', ShebeiBH: '型号 A', Shuliang, ...fields })

function execute(rows = [], options = {}) {
  const requests = []
  const V8 = {
    Param: { OrderId: 'order-1', OrderSysMenuId: 'order-menu', ...options.params },
    OsClient: options.osClient || 'xjy', CurrentUser: options.anonymous ? null : { Id: 'user' },
    Method: { GetCurrentToken: () => ({ CurrentUser: { Id: options.otherUser ? 'other' : 'user' }, OsClient: 'xjy', Token: 'fixture' }) },
    Http: { PostResponse(request) {
      const body = JSON.parse(request.PostParamString)
      requests.push({ ...body, url: request.Url })
      if (options.denied) return { StatusCode: 200, Content: JSON.stringify({ Code: 0, Msg: '订单商品无权查看' }) }
      const offset = (body._PageIndex - 1) * body._PageSize
      const data = options.truncated ? [] : rows.slice(offset, offset + body._PageSize)
      return { StatusCode: options.httpError ? 503 : 200, Content: JSON.stringify({ Code: 1, Data: data,
        DataCount: options.changingCount && body._PageIndex > 1 ? rows.length + 1 : options.count ?? rows.length }) }
    } }
  }
  const result = vm.runInNewContext(`(function(){${source}\n})()`, { V8 })
  return { result: JSON.parse(JSON.stringify(result)), requests }
}

test('同商品同型号合并，异型号、异商品分开；设备数求和而非行数', () => {
  const { result, requests } = execute([row('a', 2), row('b', '3'), row('c', 4, { ShebeiBH: '型号 B' }),
    row('d', 1, { ShangpinID: 'product-2' }), row('e', 0)])
  assert.equal(result.Code, 1, result.Msg)
  assert.equal(result.Data.TotalQuantity, 10)
  assert.equal(result.Data.RowCount, 5)
  assert.deepEqual(result.Data.Items.map(item => item.Quantity), [5, 4, 1])
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0]._Where, [['DingdanID', '=', 'order-1']])
  assert.equal(requests[0]._TableChildAuth.ParentSysMenuId, 'order-menu')
  assert.equal(requests[0]._TableChildAuth.ParentRowId, 'order-1')
  assert.equal(requests[0]._TableChildAuth.ParentFieldId, '3fa956ab-f4a0-4ec2-baaa-c2c001e00fb9')
  assert.equal(requests[0]._SysMenuId, undefined)
})

test('超出一页完整统计，页面预览数量不影响总数', () => {
  const { result, requests } = execute(Array.from({ length: 1001 }, (_, i) => row(`row-${i}`, 2)))
  assert.equal(result.Code, 1, result.Msg)
  assert.equal(result.Data.TotalQuantity, 2002)
  assert.equal(result.Data.RowCount, 1001)
  assert.equal(requests.length, 2)
  assert.deepEqual(requests.map(item => item._PageIndex), [1, 2])
})

test('历史缺商品 Id 按名称型号合并，缺名称和型号有明确占位', () => {
  const { result } = execute([row('a', 2, { ShangpinID: null }), row('b', 1, { ShangpinID: null }),
    row('c', 1, { ShangpinID: null, ShangpinMC: null, ShebeiBH: null })])
  assert.equal(result.Data.Items[0].Quantity, 3)
  assert.equal(result.Data.Items[1].ProductName, '未填写商品名称')
  assert.equal(result.Data.Items[1].Model, '未填写设备型号')
})

test('空商品为真实零；缺数量、负数和小数标待核对，不输出虚假合计', () => {
  assert.equal(execute().result.Data.TotalQuantity, 0)
  const { result } = execute([row('a', null), row('b', -1), row('c', '2.5'), row('d', 3)])
  assert.equal(result.Code, 1, result.Msg)
  assert.equal(result.Data.TotalQuantity, null)
  assert.equal(result.Data.MissingQuantityCount, 3)
  assert.equal(result.Data.Items[0].Quantity, null)
})

test('无权限、非活动身份、错误租户、空参数失败关闭', () => {
  for (const options of [{ denied: true }, { anonymous: true }, { otherUser: true }, { osClient: 'other' },
    { params: { OrderId: '' } }, { params: { OrderSysMenuId: '' } }, { httpError: true }]) {
    assert.equal(execute([row('a')], options).result.Code, 0)
  }
})

test('截断、重复、越订单数据、分页范围变化和超限均拒绝局部合计', () => {
  for (const [rows, options] of [
    [[row('a')], { truncated: true }], [[row('a'), row('a')], {}],
    [[row('a', 1, { DingdanID: 'other-order' })], {}],
    [Array.from({ length: 1001 }, (_, i) => row(`row-${i}`)), { changingCount: true }],
    [[row('a')], { count: 10001 }]
  ]) assert.equal(execute(rows, options).result.Code, 0)
})

test('客户端校验完整性、合计和订单身份；已授权服务器结果可展示', async () => {
  const data = execute([row('a', 5)]).result.Data
  const load = Data => loadOrderProductOverview({ orderId: 'order-1', menuId: 'order-menu', run: async () => ({ Code: 1, Data }) })
  assert.deepEqual(await load(data), { status: 'ready', items: [{ key: data.Items[0].Key, name: '直饮机', model: '型号 A', quantity: 5 }], total: 5, missing: 0 })
  for (const patch of [{ Complete: false }, { TotalQuantity: 9 }, { RowCount: 2 }, { OrderId: 'other' }, { Items: [...data.Items, ...data.Items] }]) {
    await assert.rejects(load({ ...data, ...patch }), /不完整|不一致/)
  }
  const partial = await load(execute([row('a', null)]).result.Data)
  assert.equal(partial.total, null)
  assert.equal(partial.missing, 1)
  await assert.rejects(loadOrderProductOverview({ orderId: 'order-1', menuId: '' }), /授权/)
})

function component(run) {
  const script = componentSource.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .*$/gm, '').replace('export default', 'globalThis.options =')
  const sandbox = { V8: { ApiEngine: { Run: run } }, loadOrderProductOverview }
  vm.runInNewContext(script, sandbox)
  const options = sandbox.options
  const state = { ...options.data(), orderId: 'order-1', menuId: 'order-menu', revision: 0 }
  for (const [key, method] of Object.entries(options.methods)) state[key] = method.bind(state)
  for (const [key, getter] of Object.entries(options.computed)) Object.defineProperty(state, key, { get: () => getter.call(state) })
  return state
}

test('默认三项，原地展开可读全部；重试从失败恢复', async () => {
  let failed = true
  const result = execute(Array.from({ length: 4 }, (_, i) => row(`row-${i}`, 1, { ShebeiBH: `型号 ${i}` }))).result
  const state = component(async () => failed ? { Code: 0, Msg: '请重试' } : result)
  await state.load()
  assert.equal(state.state.status, 'error')
  failed = false
  await state.load()
  assert.equal(state.visibleItems.length, 3)
  state.expanded = true
  assert.equal(state.visibleItems.length, 4)
})

test('迟到响应不能覆盖新订单汇总，销毁后不能回写', async () => {
  const pending = []
  const state = component(() => new Promise(resolve => pending.push(resolve)))
  const old = state.load()
  state.orderId = 'order-2'
  const current = state.load()
  const result = execute([row('a', 2)]).result
  pending[1]({ ...result, Data: { ...result.Data, OrderId: 'order-2' } })
  await current
  pending[0](result)
  await old
  assert.equal(state.state.total, 2)
  const third = state.load()
  state.disposed = true
  pending[2]({ ...result, Data: { ...result.Data, OrderId: 'order-2' } })
  await third
  assert.equal(state.state.status, 'loading')
})
