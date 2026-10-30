import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const read = file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const withoutExports = source => source.replace(/export default[\s\S]*$/, '').replace(/export /g, '')

function createCache(storage = new Map()) {
  let now = 1000000
  const sandbox = {
    Date: class extends Date { static now() { return now } },
    uni: {
      getStorageSync: key => storage.get(key),
      setStorageSync: (key, value) => storage.set(key, value),
      removeStorageSync: key => storage.delete(key),
      getStorageInfoSync: () => ({ keys: [...storage.keys()] })
    }
  }
  vm.runInNewContext(withoutExports(read('platform/cache.js')), sandbox)
  return { ...sandbox, storage, advance: ms => { now += ms } }
}

for (const maxAge of [0, '0', -1]) {
  for (const elapsed of [0, 60000]) {
    test(`maxAge=${JSON.stringify(maxAge)} skips completed cache even at age ${elapsed}ms`, async () => {
      const cache = createCache()
      cache.writeCache('rows', 'pending')
      cache.advance(elapsed)
      let calls = 0
      const result = await cache.cachedRequest('rows', async () => { calls++; return 'active' }, { maxAge })
      assert.equal(result.data, 'active')
      assert.equal(result.fromCache, false)
      assert.equal(calls, 1)
      assert.equal(cache.readCache('rows').data, 'active')
    })
  }
}

test('zero TTL bypasses persisted cache after component/runtime recreation', async () => {
  const original = createCache()
  original.writeCache('rows', 'pending')
  const recreated = createCache(original.storage)
  const result = await recreated.cachedRequest('rows', async () => 'active', { maxAge: 0 })
  assert.equal(result.data, 'active')
  assert.equal(result.fromCache, false)
})

test('zero TTL reports request failure instead of falling back to an old status, and can retry', async () => {
  const cache = createCache()
  cache.writeCache('rows', 'pending')
  const error = new Error('network unavailable')
  await assert.rejects(cache.cachedRequest('rows', async () => { throw error }, {
    maxAge: 0, allowStale: true
  }), value => value === error)
  const result = await cache.cachedRequest('rows', async () => 'active', { maxAge: 0 })
  assert.equal(result.data, 'active')
})

test('zero TTL still deduplicates simultaneous requests but fetches again after completion', async () => {
  const cache = createCache()
  cache.writeCache('rows', 'pending')
  let finish, calls = 0
  const loader = () => { calls++; return new Promise(resolve => { finish = resolve }) }
  const first = cache.cachedRequest('rows', loader, { maxAge: 0 })
  const second = cache.cachedRequest('rows', loader, { maxAge: 0 })
  await Promise.resolve()
  assert.equal(calls, 1)
  finish('active')
  assert.equal((await first).data, 'active')
  assert.equal((await second).data, 'active')
  const next = cache.cachedRequest('rows', loader, { maxAge: 0 })
  await Promise.resolve()
  assert.equal(calls, 2)
  finish('completed')
  assert.equal((await next).data, 'completed')
})

test('omitted TTL retains five-minute caching; positive TTL and explicit refresh remain supported', async () => {
  const cache = createCache()
  cache.writeCache('rows', 'cached')
  cache.advance(60000)
  let calls = 0
  const loader = async () => { calls++; return 'fresh' }
  assert.equal((await cache.cachedRequest('rows', loader)).data, 'cached')
  assert.equal((await cache.cachedRequest('rows', loader, { maxAge: 120000 })).fromCache, true)
  assert.equal(calls, 0)
  assert.equal((await cache.cachedRequest('rows', loader, { maxAge: 1000 })).data, 'fresh')
  assert.equal((await cache.cachedRequest('rows', loader, { refresh: true })).fromCache, false)
  assert.equal(calls, 2)
  cache.advance(300001)
  assert.equal((await cache.cachedRequest('rows', loader)).fromCache, false)
  assert.equal(calls, 3)
})

test('positive TTL retains opt-in stale fallback; force refresh and allowStale=false propagate errors', async () => {
  const cache = createCache()
  cache.writeCache('rows', 'cached')
  cache.advance(2000)
  const error = new Error('offline')
  const loader = async () => { throw error }
  const stale = await cache.cachedRequest('rows', loader, { maxAge: 1000, allowStale: true })
  assert.equal(stale.data, 'cached')
  assert.equal(stale.stale, true)
  await assert.rejects(cache.cachedRequest('rows', loader, { maxAge: 1000, allowStale: false }), value => value === error)
  await assert.rejects(cache.cachedRequest('rows', loader, { refresh: true }), value => value === error)
})

function componentMethod(source, start, end, scope) {
  const from = source.indexOf(start), to = source.indexOf(end, from)
  assert.ok(from >= 0 && to > from, `method not found: ${start}`)
  return Object.values(vm.runInNewContext(`({${source.slice(from, to).trim().replace(/,$/, '')}})`, scope))[0]
}

function createRelatedListFixture() {
  const cache = createCache()
  const requests = []
  let status = 'pending', failure = null, userId = 'user-1'
  const runtime = {
    cachedRequest: cache.cachedRequest,
    appConfig: { apiBase: 'https://example.invalid', osClient: 'test' },
    getUser: () => ({ Id: userId }), resolveListReadApi: () => '',
    requiresAuthorizedMenuContext: () => false,
    post: async (url, body) => {
      requests.push({ url, body })
      if (failure) throw failure
      return { Code: 1, Data: [{ Id: 'order-1', Status: status }], DataCount: 1 }
    }
  }
  // 执行真实列表和缓存代码，仅替换网络与元数据，避免把缓存桩永远返回新数据而漏掉回归。
  const runtimeSource = read('platform/business-runtime.js')
    .replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?$/gm, '')
  vm.runInNewContext(withoutExports(runtimeSource), runtime)
  const related = read('components/mci-business-related-list/mci-business-related-list.vue')
  const load = componentMethod(related, 'async loadData(reset = false', '    monthRange(', {
    loadTenantRelatedRows: async () => null,
    resolveListReadApi: () => '', loadModuleRows: runtime.loadModuleRows,
    uniqueRowsById: rows => [...new Map(rows.map(row => [row.Id, row])).values()]
  })
  const refresh = componentMethod(related, 'refreshData() {', '    async hydrateProposalInstallationPointRows(', {})
  const makeList = () => {
    const state = {
      relationValue: 'parent-1', childFkField: 'ParentId', keyword: '', relatedStatus: '',
      filterValues: {}, queryMonth: '', rows: [], loadRequestId: 0, appliedRequestId: 0,
      config: { table: 'test_orders', moduleEngineKey: 'test-orders', statusField: 'Status' },
      tableChildAuth: { ParentRowId: 'parent-1' },
      relatedFormContext: () => ({}), buildKeywordFilterWhere: () => [], buildFilterWhere: () => [],
      requiresModuleAssociationQuery: () => true, relatedSelectFields: () => ['Id', 'Status', 'ParentId'],
      hydrateProposalInstallationPointRows: async rows => rows, hydrateCollectionRows: async rows => rows,
      preserveUnsavedParentRows: () => false, loadLatestRecordSummary: async () => {},
      loadRelatedMetrics: async () => {}
    }
    state.loadData = load.bind(state)
    state.refreshData = refresh.bind(state)
    return state
  }
  return { cache, requests, makeList, approve: () => { status = 'active' }, fail: value => { failure = value },
    setUser: value => { userId = value } }
}

test('related list first open, tab reentry and return refresh all read the approved status', async () => {
  const fixture = createRelatedListFixture()
  await fixture.makeList().loadData(true, false)
  fixture.approve()
  fixture.cache.advance(60000)
  // 客户主列表刷新使用其它 key，不能依赖它清除订单关联列表的缓存。
  await fixture.cache.cachedRequest('customer-list', async () => [], { refresh: true })
  const firstOpen = fixture.makeList()
  await firstOpen.loadData(true, false)
  assert.equal(firstOpen.rows[0].Status, 'active')
  const tabReentry = fixture.makeList()
  await tabReentry.loadData(true, false)
  assert.equal(tabReentry.rows[0].Status, 'active')
  await tabReentry.refreshData()
  assert.equal(tabReentry.rows[0].Status, 'active')
  assert.equal(fixture.requests.length, 4)
  for (const { body } of fixture.requests) {
    assert.equal(body._TableChildAuth.ParentRowId, 'parent-1')
    assert.equal(body._Where[0].Name, 'ParentId')
    assert.equal(body._Where[0].Value, 'parent-1')
    assert.equal(body._SysMenuId, undefined)
  }
})

test('related list with old persisted rows shows a query error rather than a stale successful response', async () => {
  const fixture = createRelatedListFixture()
  await fixture.makeList().loadData(true, false)
  fixture.fail(new Error('permission denied'))
  const reopened = fixture.makeList()
  await reopened.loadData(true, false)
  assert.equal(reopened.error, 'permission denied')
  assert.equal(reopened.rows.length, 0)
  assert.equal(reopened.loading, false)
  fixture.fail(null)
  fixture.approve()
  await reopened.refreshData()
  assert.equal(reopened.rows[0].Status, 'active')
  assert.equal(reopened.error, '')
})

test('cache repair preserves module identity isolation between users', async () => {
  const fixture = createRelatedListFixture()
  await fixture.makeList().loadData(true, false)
  fixture.setUser('user-2')
  fixture.approve()
  const nextUser = fixture.makeList()
  await nextUser.loadData(true, false)
  assert.equal(nextUser.rows[0].Status, 'active')
  assert.equal(fixture.cache.storage.size, 2)
})
