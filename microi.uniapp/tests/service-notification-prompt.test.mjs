import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { createServiceAccountFollowClient } from '../src/platform/service-account-follow-client.mjs'
import { canPromptServiceAccountFollow, createServiceNotificationPrompt,
  FOLLOW_PROMPT_COOLDOWN_MS, FOLLOW_STATUS_INTERVAL_MS } from '../src/platform/service-notification-prompt.mjs'

const unfollowed = { FollowStatusVerified: true, FollowStatus: 'not_followed', NotificationEnabled: true,
  Username: 'gh_account123', AccountName: '通知服务号' }
function fixture(options = {}) {
  let identity = options.identity ?? 'api|tenant|user|binding', clock = 1000000, blocked = false
  let value = options.value || unfollowed, shown = null, calls = 0
  const storage = options.storage || new Map()
  const controller = createServiceNotificationPrompt({ getIdentity: () => identity,
    getPreview: () => options.preview === true,
    status: async () => { calls++; if (options.request) return options.request(); return value },
    now: () => clock, isBlocked: () => blocked, onChange: value => { shown = value },
    readStorage: key => storage.get(key), writeStorage: (key, value) => {
      if (options.storageFailure) throw Error('storage unavailable')
      storage.set(key, value)
    } })
  return { controller, storage, get shown() { return shown }, get calls() { return calls },
    advance(ms) { clock += ms }, identity(value) { identity = value }, block(value) { blocked = value },
    value(next) { value = next } }
}

test('微信已核验为未关注时可提示，无需先绑定业务账号', () => {
  assert.equal(canPromptServiceAccountFollow(unfollowed), true)
  assert.equal(canPromptServiceAccountFollow({ ...unfollowed, BindingStatus: 'authorization_required' }), true)
  for (const value of [null, {}, { ...unfollowed, FollowStatusVerified: undefined },
    { ...unfollowed, FollowStatusVerified: false }, { ...unfollowed, FollowStatus: 'followed' },
    { ...unfollowed, FollowStatus: 'unknown' }, { ...unfollowed, NotificationEnabled: false },
    { ...unfollowed, Username: '' }]) assert.equal(canPromptServiceAccountFollow(value), false)
})
test('已关注或未取得提示资格时不弹，Ready=false 不触发提示', async () => {
  for (const value of [{ ...unfollowed, FollowStatus: 'followed', Ready: true },
    { ...unfollowed, FollowStatus: 'unknown', Ready: false },
    { ...unfollowed, FollowStatusVerified: false, Ready: false }]) {
    const f = fixture({ value }); assert.equal(await f.controller.check(), false); assert.equal(f.shown, null)
  }
})
test('服务端确认无映射时沿用去关注弹窗及免提醒，已关注或配置无效不触发', async () => {
  const value = { ...unfollowed, FollowStatus: 'unknown', FollowStatusVerified: false, FollowPromptEligible: true }
  const firstVisit = fixture({ value })
  assert.equal(await firstVisit.controller.check(), true)
  assert.equal(firstVisit.shown.FollowStatus, 'unknown')
  firstVisit.controller.dismiss()
  assert.equal(await fixture({ value, storage: firstVisit.storage }).controller.check(), false)
  assert.equal(canPromptServiceAccountFollow({ ...value, FollowStatus: 'followed', FollowStatusVerified: true }), false)
  assert.equal(canPromptServiceAccountFollow({ ...value, NotificationEnabled: false }), false)
  assert.equal(canPromptServiceAccountFollow({ ...value, Username: '' }), false)
})
test('关闭立即生效，持久化 7 天冷却，重新创建也不重复；到期后可提示', async () => {
  const f = fixture(); assert.equal(await f.controller.check(), true)
  f.controller.dismiss(); assert.equal(f.shown, null)
  assert.equal([...f.storage.values()][0], 1000000 + FOLLOW_PROMPT_COOLDOWN_MS)
  const reopened = fixture({ storage: f.storage })
  assert.equal(await reopened.controller.check(), false)
  reopened.advance(FOLLOW_PROMPT_COOLDOWN_MS)
  assert.equal(await reopened.controller.check(), true)
})
test('临时预览忽略关注状态、7 天记录和一分钟间隔，关闭不写新的免提醒', async () => {
  const normal = fixture(); await normal.controller.check(); normal.controller.dismiss()
  const before = [...normal.storage.entries()]
  const f = fixture({ preview: true, storage: normal.storage,
    value: { ...unfollowed, BindingStatus: 'authorization_required', FollowStatus: 'unknown' } })
  assert.equal(await f.controller.check(), true)
  assert.equal(f.shown.FollowStatus, 'unknown', '预览不伪造服务端关注状态')
  f.controller.dismiss(); assert.equal(f.shown, null)
  assert.deepEqual([...f.storage.entries()], before)
  f.controller.cancel(); assert.equal(await f.controller.check(), true, '重新进入无需等待一分钟或七天')
})
test('关闭预览开关立即恢复正常关注规则；预览仍拒绝无效服务号与未登录', async () => {
  const options = { preview: true, value: { ...unfollowed, FollowStatus: 'followed' } }
  const f = fixture(options); assert.equal(await f.controller.check(), true)
  f.controller.cancel(); options.preview = false
  assert.equal(await f.controller.check(), false)
  assert.equal(await fixture({ preview: true, value: { ...unfollowed, Username: '' } }).controller.check(), false)
  assert.equal(await fixture({ preview: true, identity: '' }).controller.check(), false)
})
test('冷却按租户账号与服务号隔离，关闭不影响其它账号', async () => {
  const f = fixture(); await f.controller.check(); f.controller.dismiss()
  f.identity('api|tenant|another-user|binding'); assert.equal(await f.controller.check(), true)
  f.controller.dismiss(); f.advance(FOLLOW_STATUS_INTERVAL_MS)
  f.value({ ...unfollowed, Username: 'gh_another123' }); assert.equal(await f.controller.check(), true)
})
test('存储不可写仍可关闭，并在本次运行保留免提醒', async () => {
  const f = fixture({ storageFailure: true }); await f.controller.check(); f.controller.dismiss()
  f.advance(FOLLOW_STATUS_INTERVAL_MS); assert.equal(await f.controller.check(), false)
  assert.equal(f.shown, null)
})
test('一分钟内不重复请求；网络失败静默跳过并允许稍后重试', async () => {
  const f = fixture({ request: () => { throw Error('network failure') } })
  assert.equal(await f.controller.check(), false); await f.controller.check(); assert.equal(f.calls, 1)
  f.advance(FOLLOW_STATUS_INTERVAL_MS); await f.controller.check(); assert.equal(f.calls, 2)
  assert.equal(f.shown, null)
})
test('并发检查只发一次；离页、退出、换账号后的迟到结果都不弹', async () => {
  for (const action of ['leave', 'logout', 'switch']) {
    let resolve
    const f = fixture({ request: () => new Promise(r => { resolve = r }) })
    const first = f.controller.check(), second = f.controller.check()
    assert.equal(f.calls, 1)
    if (action === 'leave') f.controller.cancel()
    else f.identity(action === 'logout' ? '' : 'another-user')
    resolve(unfollowed)
    assert.equal(await first, false); assert.equal(await second, false); assert.equal(f.shown, null)
  }
})
test('未登录和其它弹窗占用时不查询，响应期间被占用也不弹', async () => {
  const f = fixture({ identity: '' }); await f.controller.check(); assert.equal(f.calls, 0)
  f.identity('user'); f.block(true); await f.controller.check(); assert.equal(f.calls, 0)
  let resolve
  const pending = fixture({ request: () => new Promise(r => { resolve = r }) })
  const request = pending.controller.check(); pending.block(true); resolve(unfollowed)
  assert.equal(await request, false)
})

const componentUrl = new URL('../src/components/mci-service-notification-prompt/mci-service-notification-prompt.vue', import.meta.url)
const source = fs.readFileSync(componentUrl, 'utf8')
function componentFixture({ enabled = true, state = unfollowed, unsupported = false, openError = null, preview = false,
  respond, loginWith = options => options.success({ code: 'fresh-login-code' }) } = {}) {
  let identity = 'me', nextTimer = 0, update = { status: 'current' }
  const timers = new Map(), events = new Map(), interceptors = new Map(), storage = new Map(), requests = [], navigations = []
  const officialAccountCalls = [], modals = []
  const wx = { login: loginWith, openOfficialAccountProfile: unsupported ? undefined : (options) => {
    officialAccountCalls.push(options)
    if (openError) throw openError
  } }
  const uni = { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value),
    request(options) { requests.push(options); if (respond) respond(options); else options.success({ statusCode: 200, data: { Code: 1, Data: state } }) },
    $on: (key, cb) => events.set(key, cb), $off: key => events.delete(key),
    addInterceptor: (key, hooks) => interceptors.set(key, hooks), removeInterceptor: key => interceptors.delete(key),
    navigateTo: options => navigations.push(options), showToast() {}, showModal: options => modals.push(options) }
  const config = { apiBase: 'https://example.test', osClient: 'tenant', serviceNotificationApiEngineKey: 'binding-api',
    serviceAccountFollowApiEngineKey: 'follow-api' }
  const script = source.split('<script>')[1].split('</script>')[0].replace(/^import .*\n/gm, '').replace('export default', 'return')
  const options = new Function('appConfig', 'getToken', 'getUser', 'V8', 'themeMixin', 'hasFeature', 'getProfileRoute',
    'MciSymbol', 'createServiceAccountFollowClient', 'createServiceNotificationPrompt', 'getMiniProgramUpdateState',
    'subscribeMiniProgramUpdate', 'uni', 'setTimeout', 'clearTimeout', 'wx', script)(
    config, () => identity ? 'token' : '', () => ({ Id: identity }),
    { getDid: () => 'test-device', request: () => assert.fail('首页核验不能经过会话中间件') }, {}, () => enabled,
    (_name, fallback) => fallback, {}, createServiceAccountFollowClient, createServiceNotificationPrompt,
    () => update, cb => { cb(update); return () => events.delete('update') }, uni,
    cb => { timers.set(++nextTimer, cb); return nextTimer }, id => timers.delete(id), wx)
  const component = { ...options.data(), active: true, preview }
  for (const [key, method] of Object.entries(options.methods)) component[key] = method.bind(component)
  options.mounted.call(component)
  return { component, options, timers, requests, navigations, events, interceptors, storage, officialAccountCalls, modals,
    async tick() { const callbacks = [...timers.values()]; timers.clear(); for (const cb of callbacks) await cb() },
    update(value) { update = value }, switchUser() { identity = 'another-user' },
    logout() { identity = ''; events.get('mci:auth-changed')?.() } }
}
test('点击去关注同步打开微信原生确认，不跳设置页、不发授权或绑定', async () => {
  const f = componentFixture(); assert.equal(f.requests.length, 0)
  await f.tick(); assert.ok(f.component.prompt)
  assert.deepEqual(f.requests.map(p => p.data), [{ LoginCode: 'fresh-login-code' }])
  assert.equal(f.requests[0].url, 'https://example.test/apiengine/follow-api')
  assert.equal(f.requests[0].header.Authorization, 'Bearer token')
  f.component.openServiceAccount(); assert.equal(f.component.prompt, null)
  assert.equal(f.officialAccountCalls.length, 1)
  assert.equal(f.officialAccountCalls[0].username, unfollowed.Username)
  assert.equal(f.navigations.length, 0)
  assert.equal(f.requests.length, 1)
  assert.equal(f.storage.size, 1)
  f.component.openServiceAccount(); assert.equal(f.officialAccountCalls.length, 1)
  f.options.beforeUnmount.call(f.component)
})
test('首页临时预览支持未知状态反复展示，真实公众号可打开且不写免提醒', async () => {
  const f = componentFixture({ preview: true, state: { ...unfollowed, BindingStatus: 'authorization_required', FollowStatus: 'unknown' } })
  await f.tick(); assert.ok(f.component.prompt)
  f.component.openServiceAccount(); assert.equal(f.officialAccountCalls[0].username, unfollowed.Username)
  assert.equal(f.storage.size, 0)
  f.component.active = false; f.options.watch.active.call(f.component)
  f.component.active = true; f.options.watch.active.call(f.component)
  await f.tick(); assert.ok(f.component.prompt)
  f.component.preview = false; f.options.watch.preview.call(f.component)
  await f.tick(); assert.equal(f.component.prompt, null)
  f.options.beforeUnmount.call(f.component)
})
test('首页核验接口缺失、401、微信登录失败或网络超时均静默降级', async () => {
  for (const options of [
    { respond: request => request.success({ statusCode: 401, data: { Code: 1001 }, header: { Authorization: 'old-token' } }) },
    { respond: request => request.success({ statusCode: 404, header: { Authorization: 'old-token' } }) },
    { respond: request => request.fail({ errMsg: 'timeout' }) },
    { loginWith: request => request.fail({ errMsg: 'wx.login failed' }) }
  ]) {
    const f = componentFixture(options); await f.tick()
    assert.equal(f.component.prompt, null)
    assert.ok(f.component.identity())
    assert.equal(f.navigations.length + f.modals.length + f.storage.size, 0)
    f.options.beforeUnmount.call(f.component)
  }
})
test('换号后的迟到微信码不会拿去查询，下一个账号仍可核验', async () => {
  let finishLogin
  const f = componentFixture({ loginWith: options => { finishLogin = options.success } })
  const pending = f.tick(); f.switchUser()
  finishLogin({ code: 'old-login-code' }); await pending
  assert.equal(f.requests.length, 0)
  f.events.get('mci:auth-changed')()
  const next = f.tick(); finishLogin({ code: 'new-login-code' }); await next
  assert.deepEqual(f.requests.map(p => p.data), [{ LoginCode: 'new-login-code' }])
  assert.ok(f.component.prompt)
  f.options.beforeUnmount.call(f.component)
})
test('从服务号返回可以提前重新核验，免提醒期内不重复弹窗', async () => {
  const f = componentFixture()
  await f.tick(); f.component.openServiceAccount()
  f.component.active = false; f.options.watch.active.call(f.component)
  f.component.active = true; f.options.watch.active.call(f.component)
  await f.tick()
  assert.equal(f.requests.length, 2)
  assert.equal(f.component.prompt, null)
  assert.equal(f.storage.size, 1)
  f.options.beforeUnmount.call(f.component)
})
test('微信原生确认取消静默退出，打开失败给出手动搜索提示', async () => {
  for (const errMsg of ['openOfficialAccountProfile:fail cancel', 'openOfficialAccountProfile:fail auth deny']) {
    const f = componentFixture(); await f.tick(); f.component.openServiceAccount()
    f.officialAccountCalls[0].fail({ errMsg }); assert.equal(f.modals.length, 0)
    f.options.beforeUnmount.call(f.component)
  }
  const f = componentFixture(); await f.tick(); f.component.openServiceAccount()
  f.officialAccountCalls[0].fail({ errMsg: 'openOfficialAccountProfile:fail system error' })
  assert.equal(f.modals.length, 1); assert.match(f.modals[0].content, /通知服务号/)
  assert.equal(f.navigations.length, 0); f.options.beforeUnmount.call(f.component)
})
test('不支持 API 或同步异常可恢复，不自动跳转设置页', async () => {
  for (const option of [{ unsupported: true }, { openError: Error('native error') }]) {
    const f = componentFixture(option); await f.tick(); f.component.openServiceAccount()
    assert.equal(f.modals.length, 1); assert.equal(f.navigations.length, 0)
    assert.equal(f.component.prompt, null); f.options.beforeUnmount.call(f.component)
  }
})
test('切换账号阻止旧弹窗打开服务号；离页、换账号及卸载后的失败不弹旧错误', async () => {
  const changed = componentFixture(); await changed.tick(); changed.switchUser(); changed.component.openServiceAccount()
  assert.equal(changed.officialAccountCalls.length, 0); changed.options.beforeUnmount.call(changed.component)
  for (const state of ['hide', 'switch', 'unmount']) {
    const f = componentFixture(); await f.tick(); f.component.openServiceAccount()
    if (state === 'hide') f.component.active = false
    if (state === 'switch') f.switchUser()
    if (state === 'unmount') f.options.beforeUnmount.call(f.component)
    f.officialAccountCalls[0].fail({ errMsg: 'late system error' })
    assert.equal(f.modals.length, 0)
    if (state !== 'unmount') f.options.beforeUnmount.call(f.component)
  }
})
test('功能未启用不注册监听和查询；首页隐藏及卸载清理计时器与监听', async () => {
  const disabled = componentFixture({ enabled: false }); await disabled.tick(); assert.equal(disabled.requests.length, 0)
  assert.equal(disabled.events.size, 0)
  const f = componentFixture(); f.component.active = false; f.options.watch.active.call(f.component)
  await f.tick(); assert.equal(f.requests.length, 0)
  f.options.beforeUnmount.call(f.component)
  assert.equal(f.timers.size, 0); assert.equal(f.events.size, 0); assert.equal(f.interceptors.size, 0)
})
test('原生弹窗抢占时收起；版本更新待处理不弹；退出登录立即收起', async () => {
  const f = componentFixture(); await f.tick(); assert.ok(f.component.prompt)
  f.interceptors.get('showModal').invoke(); assert.equal(f.component.prompt, null)
  assert.equal(f.storage.size, 0)
  f.interceptors.get('showModal').complete(); f.update({ status: 'ready', updateReady: true })
  f.component.scheduleCheck(); await f.tick(); assert.equal(f.component.prompt, null)
  f.options.beforeUnmount.call(f.component)
  const loggedOut = componentFixture(); await loggedOut.tick(); loggedOut.logout()
  assert.equal(loggedOut.component.prompt, null); loggedOut.options.beforeUnmount.call(loggedOut.component)
})
test('真实首页接入在小程序首屏就绪后，模板与样式可编译', () => {
  const require = createRequire(import.meta.url)
  const { parse, compileTemplate, compileStyle } = require('@vue/compiler-sfc')
  const { descriptor, errors } = parse(source)
  assert.deepEqual(errors, [])
  assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: 'FollowPrompt.vue', id: 'follow-prompt' }).errors, [])
  assert.deepEqual(compileStyle({ source: descriptor.styles[0].content, filename: 'FollowPrompt.vue', id: 'follow-prompt', scoped: true }).errors, [])
  const home = fs.readFileSync(new URL('../src/pages/workspace/index.vue', import.meta.url), 'utf8')
  assert.match(home, /mci-service-notification-prompt :active="homeVisible && isLoggedIn && !homeMenuLoading && !summaryLoading && !refreshing"/)
  assert.match(source, /关闭关注提醒/); assert.match(source, /暂不关注/)
  const css = require('postcss').parse(descriptor.styles[0].content)
  const declarations = selector => Object.fromEntries(css.nodes.find(node => node.type === 'rule' && node.selector === selector)
    .nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value]))
  const overlay = declarations('.mci-follow-prompt'), actions = declarations('.mci-follow-prompt__actions')
  assert.equal(overlay['align-items'], 'center'); assert.equal(overlay['justify-content'], 'center')
  assert.ok(Number(overlay['z-index']) > 1000, '浮层应高于现有底部导航')
  assert.equal(actions.display, 'flex'); assert.notEqual(actions['flex-direction'], 'column')
  assert.equal(declarations('.mci-follow-prompt__button').flex, '1')
})
