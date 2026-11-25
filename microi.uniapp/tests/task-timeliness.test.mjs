import assert from 'node:assert/strict'
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import vm from 'node:vm'
import { buildTaskScopeWhere, normalizeTaskScope } from '../src/tenants/xjy/task-responsibility.mjs'

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const engine = new Function('V8', 'Date', 'System', read('../src/tenants/xjy/api-engines/xjy-after-sales-timeliness.js'))
const menu = 'aab7df97-4009-4d9f-89f7-ed30e5eba3fb'
class FixedDate extends Date {
  static now() { return Date.parse('2026-11-20T09:00:32+08:00') }
}

function usingDatabase(rows, run) {
  const db = new DatabaseSync(':memory:')
  try {
    db.function('left_value', (value, length) => value == null ? null : value.slice(0, length))
    db.function('regexp', (pattern, value) => value == null ? null : Number(new RegExp(pattern).test(value)))
    db.function('last_day', (value) => new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)), 0)).toISOString().slice(0, 10))
    db.function('day', (value) => Number(value.slice(8, 10)))
    db.exec('CREATE TABLE tasks (Id TEXT, YujiSHSJ TEXT, FinishTime TEXT, ZhuangtaiZ INTEGER, Zhuangtai TEXT)')
    const insert = db.prepare('INSERT INTO tasks VALUES (?, ?, ?, ?, ?)')
    for (const row of rows) insert.run(...row)
    const query = (table, payload) => {
      assert.equal(table, 'Diy_ShouhouDD')
      assert.equal(payload._SysMenuId, menu)
      assert.equal(payload._CurrentUser.Id, 'employee')
      assert.equal(payload._InvokeType, 'Client')
      const projection = payload._AppendHavingSelect[0].replaceAll('LEFT(', 'left_value(')
      const authorized = `(SELECT A.*, ${projection} FROM tasks A WHERE A.Id <> 'hidden')`
      const filter = payload._AppendHaving[0]
      const count = db.prepare(`SELECT COUNT(*) AS total FROM ${authorized} WHERE 1=1 ${filter}`).get().total
      const data = db.prepare(`SELECT * FROM ${authorized} WHERE 1=1 ${filter}
        ORDER BY YujiSHSJ ${payload._OrderByType}, Id LIMIT ? OFFSET ?`)
        .all(payload._PageSize, (payload._PageIndex - 1) * payload._PageSize)
      return { Code: 1, Data: data, DataCount: count }
    }
    return run(query)
  } finally {
    db.close()
  }
}

function execute(query, overrides = {}, currentUser = { Id: 'employee' }) {
  return engine({
    CurrentUser: currentUser,
    Param: { _SysMenuId: menu, Timeliness: 'overdue', ...overrides },
    OsClient: 'xjy',
    FormEngine: { GetTableData: query }
  }, FixedDate)
}

test('时效先于分页和计数，并保留时间降序、稳定翻页和原模块授权', () => {
  const rows = Array.from({ length: 20 }, (_, i) => [
    String(i).padStart(2, '0'), `2026-11-20 08:${String(i).padStart(2, '0')}`, null,
    i % 2 === 0 ? 2 : 5, i % 2 === 0 ? '待服务' : '已取消'
  ])
  rows.push(['hidden', '2026-11-19 08:00', null, 1, '待接单'])
  usingDatabase(rows, (query) => {
    const filters = { _PageSize: 4, _OrderByType: 'DESC' }
    const pages = [1, 2, 3].map((_PageIndex) => execute(query, { ...filters, _PageIndex }))
    assert.deepEqual(pages.map((p) => p.DataCount), [10, 10, 10])
    assert.deepEqual(pages.flatMap((p) => p.Data.map((row) => row.Id)), ['18', '16', '14', '12', '10', '08', '06', '04', '02', '00'])
    assert.ok(!('XjyTaskTimelinessMatch' in pages[0].Data[0]))
    assert.deepEqual(execute(query, { ...filters, CountOnly: true }), { Code: 1, Data: [], DataCount: 10 })
  })
})

test('按北京时间比较到分钟，验收等待、返工、暂停和历史完成状态各自按有效节点判断', () => {
  usingDatabase([
    ['past', '2026-11-20 08:59', null, 1, '待接单'],
    ['equal', '2026-11-20 09:00', null, 2, '待服务'],
    ['future', '2026-11-20 09:01', null, 10, '暂停'],
    ['paused', '2026-11-20 08:58', null, 10, '暂停'],
    ['accepted', '2026-11-19 23:59', '2026-11-19 23:59:59', 11, '待客服验收'],
    ['late', '2026-11-19 23:59:00', '2026-11-20 00:00:00', 9, '已结束'],
    ['legacy', '2026-11-19 23:59', '2026-11-19T23:59:02.125', null, '已完成'],
    ['lower-case', '2026-11-19t23:59', '2026-11-19 23:59', 3, '待评价'],
    ['rework', '2026-11-19 23:59', '2026-11-19 23:50:00', 2, '待服务'],
    ['cancelled', '2026-11-19 23:59', '2026-11-19 23:58:00', 5, '已取消'],
    ['no-plan', null, null, 1, '待接单'],
    ['no-finish', '2026-11-19 23:59', '', 9, '已结束'],
    ['bad-day', '2026-02-29 23:59', null, 1, '待接单'],
    ['bad-hour', '2026-11-20 24:00', null, 1, '待接单'],
    ['bad-finish', '2026-11-19 23:59', '2026-04-31 00:00', 12, '待客户验收']
  ], (query) => {
    const ids = (mode) => execute(query, { Timeliness: mode }).Data.map((row) => row.Id).sort()
    assert.deepEqual(ids('overdue'), ['late', 'past', 'paused', 'rework'])
    assert.deepEqual(ids('onTime'), ['accepted', 'equal', 'future', 'legacy', 'lower-case'])
  })
})

test('非法模式、菜单、排序和未登录失败关闭，客户端 SQL 与身份不进入原模块', () => {
  const unexpected = () => assert.fail('不应执行查询')
  for (const overrides of [
    { Timeliness: 'all' }, { _SysMenuId: 'other' },
    { _OrderBy: 'FinishTime DESC' }, { _PageSize: 501 }
  ]) assert.equal(execute(unexpected, overrides).Code, 0)
  assert.equal(execute(unexpected, {}, null).Code, 0)
  const denial = execute((table, params) => {
    assert.equal(table, 'Diy_ShouhouDD')
    assert.equal(params._PageSize, 1)
    assert.equal(params._OnlyDataCount, true)
    assert.deepEqual(params._SelectFields, ['Id'])
    assert.deepEqual(params._AppendHaving, ['AND XjyTaskTimelinessMatch = 1'])
    assert.equal(params._IsAdmin, undefined)
    assert.equal(params._CurrentUser.Id, 'employee')
    assert.equal(params.OsClient, 'xjy')
    return { Code: 0, Msg: '无售后任务读取权限' }
  }, { CountOnly: true, _AppendHaving: ['OR 1=1'], _IsAdmin: true, _CurrentUser: { Id: 'admin' } })
  assert.equal(denial.Code, 0)
})

test('PC 计算筛选合并原有文本、时间、周期 Tab 和多列排序，继续返回真实总数', () => {
  const server = execute((table, query) => {
    assert.equal(table, 'Diy_ShouhouDD')
    assert.equal(query._OrderBy, undefined)
    assert.deepEqual(query._OrderBys, { CreateTime: 'DESC' })
    assert.deepEqual(query._SearchDateTime, { YujiSHSJ: ['2026-11-01 00:00', '2026-11-30 23:59'] })
    assert.deepEqual(query._Search, { KehuMC: '测试' })
    assert.deepEqual(query._Where, [{ Name: 'ShifouZQXSH', Type: '=', Value: 1 }])
    assert.match(query._AppendHavingSelect[0], / <= /)
    return { Code: 1, Data: [], DataCount: 16 }
  }, {
    Timeliness: undefined,
    ListQueryOption: 'onTime',
    _Search: { KehuMC: '测试' },
    _SearchDateTime: { YujiSHSJ: ['2026-11-01 00:00', '2026-11-30 23:59'] },
    _Where: [{ Name: 'ShifouZQXSH', Type: '=', Value: 1 }],
    _OrderBys: { CreateTime: 'DESC' }
  })
  assert.equal(server.DataCount, 16)
})

test('导出把同一时效和其它筛选交给标准导出校验权限，移除分页且拒绝非工作簿响应', () => {
  const actor = { Id: 'employee' }
  const criteria = {
    ListQueryOption: 'onTime',
    ListQueryDownload: true,
    _SysMenuId: menu,
    _PageIndex: 3,
    _PageSize: 15,
    _Where: [{ Name: 'Leixing', Type: '=', Value: '维修' }],
    _SearchDateTime: { YujiSHSJ: ['2026-11-01', '2026-11-30'] },
    _AppendHaving: ['OR 1=1'],
    authorization: 'untrusted',
    _CurrentUser: { Id: 'different-user' }
  }
  function run(session, response) {
    return engine({
      CurrentUser: actor, OsClient: 'xjy', Param: criteria,
      Method: { GetCurrentToken: () => session },
      Http: { PostResponse: (request) => {
        assert.equal(request.Url, 'https://api.jifulii.com/api/DiyTable/ExportDiyTableRowFromBody')
        assert.equal(request.Headers.Authorization, 'Bearer actual-session')
        const payload = JSON.parse(request.PostParamString)
        assert.equal(payload.authorization, 'Bearer actual-session')
        assert.equal(payload.TableId, '455f886c-9467-463e-8987-f6c3227bb37e')
        assert.equal(payload._SysMenuId, menu)
        assert.deepEqual(payload._Where, criteria._Where)
        assert.deepEqual(payload._SearchDateTime, criteria._SearchDateTime)
        assert.deepEqual(payload._AppendHaving, ['AND XjyTaskTimelinessMatch = 1'])
        assert.match(payload._AppendHavingSelect[0], / <= /)
        for (const field of ['_PageIndex', '_PageSize', '_OnlyDataCount', '_SelectFields', '_CurrentUser']) {
          assert.equal(payload[field], undefined)
        }
        return response
      } }
    }, FixedDate, { Convert: { ToBase64String: (value) => Buffer.from(value).toString('base64') } })
  }
  const session = { CurrentUser: actor, OsClient: 'xjy', Token: 'actual-session' }
  const authorizedFile = run(session, { StatusCode: 200, RawBytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0]) })
  assert.equal(authorizedFile.Code, 1)
  assert.match(authorizedFile.Data.FileName, /^售后任务-未超时-.*\.xlsx$/)
  assert.equal(run(session, { StatusCode: 200, RawBytes: Buffer.from('无导出权限') }).Code, 0)
  assert.equal(run({ ...session, CurrentUser: { Id: 'other' } }, null).Code, 0)
})

function stripImports(source) {
  return source.replace(/^import[\s\S]*?from ['"][^'"]+['"]\s*\r?\n/gm, '')
}

test('客户端卡片、翻页及状态、类型、日期计数共用时效和其它筛选条件', async () => {
  const queries = []
  const sandbox = {
    PERIOD_OPTIONS: [{ value: 'month' }, { value: 'all' }],
    buildTaskScopeWhere, normalizeTaskScope,
    getUser: () => ({ Id: 'employee' }),
    findMenu: async () => ({ Id: menu }),
    buildPeriodRange: (period) => period === 'month' ? ['2026-11-01 00:00:00', '2026-11-30 23:59:59'] : null,
    cachedRequest: async (_key, invoke) => ({ data: await invoke() }),
    formatFieldValue: (value) => value || '',
    formatRegion: () => '',
    callApiEngine: async (key) => {
      assert.equal(key, 'type-tongji')
      return { Code: 1, Data: [{ Value: '维修' }], DataAppend: { PeriodCounts: { all: 99 } } }
    },
    post: async (url, payload) => {
      queries.push({ url, payload })
      return { Code: 1, DataCount: 6, Data: [{ Id: `task-p${payload._PageIndex}` }] }
    }
  }
  const source = stripImports(read('../src/utils/xjy-task.js')).replace(/export default[\s\S]*$/, '').replace(/\bexport /g, '')
  vm.runInNewContext(source, sandbox)
  const filters = { timeliness: 'overdue', period: 'month', scope: 'todo', keyword: '维修', customerId: 'customer' }
  const page = await sandbox.loadTasks({ ...filters, pageIndex: 2, includeCoordinates: true })
  assert.equal(page.rows[0].id, 'task-p2')
  assert.equal(page.count, 6)
  assert.equal((await sandbox.loadTaskStateCounts(filters)).pending, 6)
  const summary = await sandbox.loadTaskSummaryCounts(filters)
  assert.equal(summary.typeCounts['维修'], 6)
  assert.equal(summary.periodCounts.all, undefined)
  assert.equal((await sandbox.loadTaskPeriodCounts(filters)).all, 6)
  for (const { url, payload } of queries) {
    assert.equal(url, '/apiengine/xjy-after-sales-timeliness')
    assert.equal(payload.Timeliness, 'overdue')
    assert.equal(payload._SysMenuId, menu)
    assert.equal(payload._Keyword, '维修')
    assert.ok(payload._Where.some((item) => item.Name === 'KehuID' && item.Value === 'customer'))
    assert.ok(payload._Where.some((item) => item.Name === 'ShouhouRYID' && item.Value === 'employee'))
  }
  assert.ok(queries.slice(1).every(({ payload }) => payload.CountOnly === true))
  await sandbox.loadTasks({ ...filters, timeliness: '', includeCoordinates: true })
  assert.equal(queries.at(-1).url, '/apiengine/platform-module-data')
  assert.equal(queries.at(-1).payload.Timeliness, undefined)
})

test('点查看结果后替换卡片，翻页沿用时效，清除只重置该条件', async () => {
  const component = read('../src/pages/task/list.vue')
  assert.match(component, /@tap="draftTimeliness = option.value"/)
  assert.match(component, /@tap="applyFilters"/)
  assert.match(component, /timelinessLabel \+ ' · 共'/)
  const requests = []
  const sandbox = {
    themeMixin: {}, listReturnMixin: {}, MciListFilterField: {}, MciTaskCard: {}, taskStateClass: () => '',
    validateListFilters: () => '',
    loadTasks: async (filters) => {
      requests.push(filters)
      return {
        rows: [{ Id: `${filters.timeliness || 'all'}-${filters.pageIndex}` }],
        count: 2,
        stale: false
      }
    }
  }
  const script = stripImports(component.split('<script>')[1].split('</script>')[0]).replace('export default', 'component =')
  vm.runInNewContext(script, sandbox)
  const page = {
    ...sandbox.component.methods,
    draftTimeliness: 'overdue', timeliness: '', period: 'month', scope: 'todo', keyword: '',
    type: '维修', rows: [{ Id: 'old' }], taskFilterFields: [], filterValues: {},
    mciRestoreListPosition() {}, loadAuxiliaryCounts() {}, taskCityStatisticValue: () => '',
    isCustomerAccount: false, buildTaskFilterWhere: () => [],
    pageIndex: 9, pageSize: 1, loadRequestId: 0
  }
  await page.applyFilters()
  assert.equal(page.rows[0].Id, 'overdue-1')
  assert.equal(page.count, 2)
  await page.loadData()
  assert.deepEqual(Array.from(page.rows, (row) => row.Id), ['overdue-1', 'overdue-2'])
  page.draftTimeliness = 'onTime'
  await page.applyFilters()
  assert.deepEqual(Array.from(page.rows, (row) => row.Id), ['onTime-1'])
  await page.clearTimeliness()
  assert.deepEqual(Array.from(page.rows, (row) => row.Id), ['all-1'])
  assert.deepEqual(requests.map(({ timeliness, pageIndex }) => [timeliness, pageIndex]),
    [['overdue', 1], ['overdue', 2], ['onTime', 1], ['', 1]])
  assert.ok(requests.every((r) => r.scope === 'todo' && r.period === 'month' && r.type === '维修'))
})
