import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { buildTaskScopeWhere, normalizeTaskScope } from '../src/tenants/xjy/task-responsibility.mjs'

const source = fs.readFileSync(new URL('../src/utils/xjy-task.js', import.meta.url), 'utf8')
const listSource = fs.readFileSync(new URL('../src/pages/task/list.vue', import.meta.url), 'utf8')
const types = ['安装', '维修', '保养', '换芯+保养', '回访', '收款']
const expected = [8, 2, 37, 96, 29, 29]

function client({ failType = '' } = {}) {
  let active = 0, maximum = 0
  const requests = []
  const sandbox = {
    PERIOD_OPTIONS: [], buildTaskScopeWhere, normalizeTaskScope,
    getUser: () => ({ Id: 'ordinary-user', Level: 1 }), findMenu: async () => ({ Id: 'task-menu' }),
    buildPeriodRange: () => ['2026-10-01 00:00:00', '2026-10-31 23:59:59'],
    cachedRequest: async (_key, request) => ({ data: await request() }),
    // 复现客户端列表有数据、旧聚合入口全为零的实际故障。
    callApiEngine: async () => ({
      Code: 1,
      Data: [...types, '换芯'].map(Value => ({ Value, count: 0 })),
      DataAppend: { PeriodCounts: { month: 228 } }
    }),
    post: async (url, query) => {
      requests.push({ url, query }); maximum = Math.max(maximum, ++active)
      await new Promise(resolve => setTimeout(resolve, 1))
      active--
      const condition = query._Where.find(item => item.Name === 'Leixing')
      const type = condition.Type === 'In' ? condition.Value[1] : condition.Value
      return type === failType ? { Code: 0, Msg: '无权访问' } : { Code: 1, Data: [], DataCount: expected[types.indexOf(type)] }
    }
  }
  vm.runInNewContext(source.replace(/^import[\s\S]*?from ['"][^'"]+['"]\s*\r?\n/gm, '')
    .replace(/export default[\s\S]*$/, '').replace(/\bexport /g, ''), sandbox)
  return { sandbox, requests, maximum: () => maximum }
}

test('旧类型接口全零时，类型角标仍按列表授权计数显示真实数量', async () => {
  const { sandbox, requests, maximum } = client()
  const result = await sandbox.loadTaskSummaryCounts({ scope: 'all', type: '维修', state: '待服务', keyword: '学校',
    customerId: 'customer-1', extraWhere: [{ Name: 'TenantId', Type: '=', Value: 'authorized-tenant' }] })
  assert.deepEqual(types.map(type => result.typeCounts[type]), expected)
  assert.deepEqual(Object.keys(result.typeCounts), types, '并发完成顺序不能改变字典中的类型顺序')
  assert.equal(result.periodCounts.month, 228)
  assert.equal(requests.length, types.length)
  const combined = requests.flatMap(({ query }) => query._Where)
    .find(item => item.Name === 'Leixing' && item.Type === 'In')
  assert.deepEqual(Array.from(combined.Value), ['换芯', '换芯+保养'])
  assert.ok(maximum() <= 3)
  for (const { url, query } of requests) {
    assert.equal(url, '/apiengine/platform-module-data')
    assert.equal(query._SysMenuId, 'task-menu')
    assert.equal(query._PageSize, 1)
    assert.deepEqual(Array.from(query._SelectFields), ['Id'])
    assert.equal(query._Keyword, '学校')
    assert.equal(query._Where.filter(item => item.Name === 'Leixing').length, 1, '兄弟类型不叠加当前已选类型')
    assert.ok(query._Where.some(item => item.Name === 'KehuID' && item.Value === 'customer-1'))
    assert.ok(query._Where.some(item => item.Name === 'TenantId' && item.Value === 'authorized-tenant'))
    assert.ok(query._Where.some(item => item.Name === 'Zhuangtai' && item.Value === '待服务'))
    assert.ok(query._Where.some(item => item.Name === 'YujiSHSJ' && item.Value === '2026-10-01 00:00:00'))
    assert.equal(query._Where.some(item => item.Name === 'ShouhouRYID'), false)
  }
})

for (const scope of ['todo', 'participated']) test(`${scope}统计保留阶段责任范围`, async () => {
  const { sandbox, requests } = client()
  await sandbox.loadTaskSummaryCounts({ scope })
  for (const { query } of requests) {
    assert.ok(query._Where.some(item => item.Name === 'ShouhouRYID' && item.Value === 'ordinary-user'))
    assert.ok(query._Where.some(item => item.Name === 'HouxuFZRID' && item.Value === 'ordinary-user'))
    assert.equal(query._Where.some(item => item.Name === 'ZhuangtaiZ'), scope === 'todo')
  }
})

test('单个类型查询失败显示未知，其他类型继续显示，不伪装成零', async () => {
  const { sandbox } = client({ failType: '安装' })
  const result = await sandbox.loadTaskSummaryCounts({ scope: 'all' })
  assert.equal(result.typeCounts['安装'], null)
  assert.equal(result.typeCounts['维修'], 2)
  assert.match(listSource, /item\.count === null \? '—' : item\.count/)
})
