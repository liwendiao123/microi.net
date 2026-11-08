import test from 'node:test'
import assert from 'node:assert/strict'
import { homeAppBadgeRequests, loadHomeAppBadges } from '../src/platform/home-app-badges.mjs'

const officialEngine = 'mci-module-presentation-stats'
const app = (menuId, engineKey = officialEngine, options = {}) => ({
  menuId,
  menu: { MenuBadgeEnabled: 1, MenuBadgeApiEngineKey: engineKey, ...options }
})

test('首页可见应用按菜单 ID 匹配数字，官方统计合并为一次请求', async () => {
  const requests = homeAppBadgeRequests([
    app('INBOX'), app('INBOX'), app('approval'), app('disabled', officialEngine, { MenuBadgeEnabled: 0 }),
    { menuId: 'unconfigured' }
  ])
  const calls = []
  const badges = await loadHomeAppBadges(requests, 'current-tenant', async (key, params) => {
    calls.push({ key, params })
    return { Code: 1, Data: { Menus: { inbox: { Value: 2 }, approval: { Value: 102 }, hidden: { Value: 3 } } } }
  })
  assert.deepEqual({ ...badges }, { INBOX: '2', approval: '99+' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].key, officialEngine)
  assert.deepEqual(calls[0].params.MenuRequests.map(item => item.SysMenuId), ['INBOX', 'approval'])
})

test('读完返回零条后角标消失，拒绝、失败和无效数字不产生角标', async () => {
  const requests = homeAppBadgeRequests([
    app('inbox', 'custom-inbox', { MenuBadgeConfig: JSON.stringify({
      ValuePath: 'Data.Unread',
      ParamMap: { Mode: 'unread', SysMenuId: 'incorrect-menu', OsClient: 'incorrect-tenant' }
    }) }),
    app('denied', 'custom-denied'), app('failed', 'custom-failed'), app('invalid', 'custom-invalid')
  ])
  let unread = 3
  const run = async (key, params) => {
    if (key === 'custom-failed') throw new Error('服务不可用')
    if (key === 'custom-denied') return { Code: 1, Data: { Denied: true, Value: 7 } }
    if (key === 'custom-invalid') return { Code: 1, Data: { Value: '3条' } }
    assert.equal(params.OsClient, 'current-tenant')
    assert.equal(params.SysMenuId, 'inbox')
    assert.equal(params._SysMenuId, 'inbox')
    assert.equal(params.Mode, 'unread')
    return { Code: 1, Data: { ...(unread === undefined ? {} : { Unread: unread }), Count: 12 } }
  }
  assert.deepEqual({ ...await loadHomeAppBadges(requests, 'current-tenant', run) }, { inbox: '3' })
  unread = 0
  assert.deepEqual({ ...await loadHomeAppBadges(requests, 'current-tenant', run) }, {})
  unread = undefined
  assert.deepEqual({ ...await loadHomeAppBadges(requests, 'current-tenant', run) }, {})
})

test('旧版官方统计没有批量结果时仍能读取每个菜单的未读数', async () => {
  const requests = homeAppBadgeRequests([app('inbox'), app('approval')])
  const badges = await loadHomeAppBadges(requests, 'current-tenant', async (key, params) =>
    ({ Code: 1, Data: { Count: params.SysMenuId === 'approval' ? 1 : 0 } }))
  assert.deepEqual({ ...badges }, { approval: '1' })
})
