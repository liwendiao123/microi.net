import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createServiceNotificationClient, describeServiceNotificationState, isServiceNotificationAuthorizeUrl } from '../src/pages/native/utils/service-notifications.mjs'
const callback = 'https://api.jifulii.com/WeChat/UserInfoCallback?OsClient=xjy'
const url = `https://open.weixin.qq.com/connect/oauth2/authorize?appid=app&redirect_uri=${encodeURIComponent(callback)}&response_type=code&scope=snsapi_userinfo&state=${'a'.repeat(32)}#wechat_redirect`
function fixture(request, verifyFollow) {
  let identity = 'me'
  const calls = []
  const client = createServiceNotificationClient({ apiEngineKey: 'binding-api', apiBase: 'https://api.jifulii.com', osClient: 'xjy',
    getIdentity: () => identity, verifyFollow, request: async (path, p) => { calls.push({ path, ...p }); return request(p.Action) } })
  return { client, calls, identity(next) { identity = next } }
}
test('授权双击合并，先提交Prepare再Authorize；结果不含凭据和用户参数', async () => {
  const f = fixture(async () => ({ Code: 1, Data: { AuthorizeUrl: url } }))
  const [a, b] = await Promise.all([f.client.authorize(), f.client.authorize()])
  assert.equal(a, url); assert.equal(a, b)
  assert.deepEqual(f.calls.map(x => x.Action), ['Prepare', 'Authorize'])
  assert.deepEqual(Object.keys(f.calls[0]), ['path', 'Action'])
})
test('Prepare失败不取授权URL，失败后可重试', async () => {
  let failed = true
  const f = fixture(async () => failed ? { Code: 0, Msg: '身份刷新失败' } : { Code: 1, Data: { AuthorizeUrl: url } })
  await assert.rejects(f.client.authorize(), /身份刷新失败/)
  assert.equal(f.calls.length, 1); failed = false
  assert.equal(await f.client.authorize(), url)
})
test('换账号、退出和离页取消都会拒绝迟到响应，且不继续Authorize', async () => {
  for (const cancel of ['switch', 'logout', 'leave']) {
    let release
    const f = fixture(() => new Promise(resolve => { release = resolve }))
    const pending = f.client.authorize()
    if (cancel === 'leave') f.client.cancel()
    else f.identity(cancel === 'switch' ? 'other' : '')
    release({ Code: 1 }); await assert.rejects(pending, /已变化/)
    assert.equal(f.calls.length, 1)
  }
})
test('状态查询失败保留真实原因；未登录和未配置不发请求', async () => {
  const f = fixture(async () => ({ Code: 0, Msg: '网络状态异常' }))
  await assert.rejects(f.client.status(), /网络状态异常/)
  f.identity(''); await assert.rejects(f.client.status(), /已变化/)
  assert.equal(f.calls.length, 1)
})
test('仅指定HTTPS平台回调可打开，拒绝URL注入、重复参数、其它租户与缺少state', () => {
  assert.equal(isServiceNotificationAuthorizeUrl(url, 'https://api.jifulii.com', 'xjy'), true)
  for (const value of ['https://evil.test', url.replace('https:', 'http:'), url.replace(encodeURIComponent(callback), encodeURIComponent('https://evil.test')),
    url.replace('xjy', 'other'), url.replace('state=', 'invalid='), url.replace('&state=', '&appid=another&state=')]) {
    assert.equal(isServiceNotificationAuthorizeUrl(value, 'https://api.jifulii.com', 'xjy'), false)
  }
})
test('界面区分需要授权、未关注、未知、绑定就绪与业务规则停用', () => {
  assert.equal(describeServiceNotificationState({ BindingStatus: 'authorization_required' }).action, 'authorize')
  assert.equal(describeServiceNotificationState({ BindingStatus: 'conflict' }).action, 'blocked')
  assert.equal(describeServiceNotificationState({ BindingStatus: 'bound', FollowStatus: 'not_followed' }).action, 'follow')
  assert.equal(describeServiceNotificationState({ BindingStatus: 'bound', FollowStatus: 'unknown' }).action, 'retry')
  const ready = describeServiceNotificationState({ BindingStatus: 'bound', FollowStatus: 'followed', NotificationEnabled: false })
  assert.equal(ready.action, 'ready'); assert.match(ready.note, /暂未启用/)
})
const unboundStatus = { BindingStatus: 'authorization_required', FollowStatus: 'unknown', Username: 'gh_12345678', Ready: false }
const verifiedFollow = { Username: unboundStatus.Username, FollowStatus: 'followed', FollowStatusVerified: true }
test('未绑定账号在设置页核验到已关注时隐藏关注按钮，保留主动授权', async () => {
  const f = fixture(async () => ({ Code: 1, Data: unboundStatus }), async () => verifiedFollow)
  const status = await f.client.status()
  const presentation = describeServiceNotificationState(status)
  assert.match(presentation.title, /已关注/)
  assert.equal(presentation.followLabel, undefined)
  assert.equal(presentation.action, 'authorize')
  assert.equal(status.Ready, false)
  assert.deepEqual(f.calls.map(x => x.Action), ['Status'])
})
test('只有同一个服务号的已核验结果才能补充绑定页状态，查询异常保留未知', async () => {
  for (const verify of [async () => { throw Error('微信接口超时') },
    async () => ({ ...verifiedFollow, Username: 'gh_99999999' }), async () => ({ ...verifiedFollow, FollowStatusVerified: false }),
    async () => ({ ...unboundStatus, FollowStatusVerified: false, FollowPromptEligible: true })]) {
    const f = fixture(async () => ({ Code: 1, Data: unboundStatus }), verify)
    const status = await f.client.status()
    assert.deepEqual(status, unboundStatus)
    assert.equal(describeServiceNotificationState(status).followLabel, '打开通知服务号')
  }
  const f = fixture(async () => ({ Code: 1, Data: unboundStatus }), async () => ({ ...verifiedFollow, FollowStatus: 'not_followed' }))
  assert.equal(describeServiceNotificationState(await f.client.status()).followLabel, '关注通知服务号')
})
test('已绑定账号沿用原 Status；退出或切换账号时丢弃迟到的关注结果', async () => {
  let checked = 0
  const bound = fixture(async () => ({ Code: 1, Data: { BindingStatus: 'bound', FollowStatus: 'followed' } }), () => { checked++ })
  await bound.client.status()
  assert.equal(checked, 0)
  for (const cancel of [true, false]) {
    let release
    const f = fixture(async () => ({ Code: 1, Data: unboundStatus }), () => new Promise(resolve => { release = resolve }))
    const pending = f.client.status()
    await new Promise(resolve => setImmediate(resolve))
    if (cancel) f.client.cancel()
    else f.identity('other')
    assert.equal(typeof release, 'function')
    release(verifiedFollow)
    await assert.rejects(pending, /已变化/)
  }
})
test('小程序路由包含设置和原生返回授权页；分享不携带授权地址', () => {
  const root = new URL('../', import.meta.url)
  const profile = fs.readFileSync(new URL('src/pages/profile/index.vue', root), 'utf8')
  const pages = JSON.parse(fs.readFileSync(new URL('profiles/xjy/pages.json', root)))
  const native = pages.subPackages.find(x => x.root === 'pages/native').pages
  assert.match(profile, /开启服务号通知/)
  assert.ok(native.some(x => x.path === 'service-notifications'))
  const settings = fs.readFileSync(new URL('src/pages/native/service-notifications.vue', root), 'utf8')
  assert.match(settings, /<button v-if="!loading && !errorMessage && presentation\.followLabel"[^>]+@tap="follow"/)
  assert.equal(native.find(x => x.path === 'service-notification-auth').style.navigationStyle, 'default')
  const auth = fs.readFileSync(new URL('src/pages/native/service-notification-auth.vue', root), 'utf8')
  assert.match(auth, /getOpenerEventChannel/); assert.doesNotMatch(auth, /options\.(url|AuthorizeUrl)/)
  assert.match(auth, /buildFriendShare\(this, 'pages\/native\/service-notification-auth'\)/)
})

// 执行页面原脚本，验证生命周期与请求协同，而非仅复述模板中的字符串。
function pageFixture(post, verifyFollow, login) {
  const source = fs.readFileSync(new URL('../src/pages/native/service-notifications.vue', import.meta.url), 'utf8')
  const script = source.split('<script>')[1].split('</script>')[0].replace(/^import .*\n/gm, '').replace('export default', 'return')
  const modals = [], navigations = []
  let token = 'session', user = { Id: 'me' }
  const config = { apiBase: 'https://api.jifulii.com', osClient: 'xjy', serviceNotificationApiEngineKey: 'binding-api',
    serviceAccountFollowApiEngineKey: verifyFollow ? 'follow-api' : '' }
  const uni = { showModal(p) { modals.push(p) }, navigateTo(p) { navigations.push(p) } }
  const options = new Function('appConfig', 'getToken', 'getUser', 'post', 'themeMixin', 'getProfileRoute',
    'createServiceNotificationClient', 'describeServiceNotificationState', 'uni', 'createServiceAccountFollowClient', 'wx', script)(config, () => token, () => user, post, {},
    (_name, fallback) => fallback, createServiceNotificationClient, describeServiceNotificationState, uni,
    () => ({ status: verifyFollow, cancel() {} }), { login })
  const page = options.data()
  for (const [key, method] of Object.entries(options.methods)) page[key] = method.bind(page)
  options.onLoad.call(page)
  return { page, options, modals, navigations, logout() { token = ''; user = {} } }
}
test('已关注后返回设置页时重新核验，并且不自动授权', async () => {
  let follow = 'not_followed', calls = []
  const f = pageFixture(async (_path, { Action }) => { calls.push(Action); return { Code: 1, Data: unboundStatus } },
    async () => ({ ...verifiedFollow, FollowStatus: follow }))
  await f.page.refresh()
  assert.equal(describeServiceNotificationState(f.page.status).followLabel, '关注通知服务号')
  f.options.onHide.call(f.page)
  follow = 'followed'
  f.options.onShow.call(f.page)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.page.status.FollowStatus, 'followed')
  assert.deepEqual(calls, ['Status', 'Status'])
  assert.equal(f.navigations.length, 0)
})
test('从授权页返回再次查询服务端状态，失败时清除先前就绪状态', async () => {
  let ready = false, failed = false
  const f = pageFixture(async () => failed ? { Code: 0, Msg: '暂时不可达' } : { Code: 1, Data: { Ready: ready } })
  await f.page.refresh(); assert.equal(f.page.status.Ready, false)
  ready = true; f.options.onShow.call(f.page); await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.page.status.Ready, true)
  failed = true; await f.page.refresh()
  assert.deepEqual(f.page.status, {}); assert.equal(f.page.errorMessage, '暂时不可达'); assert.equal(f.page.loading, false)
})
test('离开设置页后授权请求失败不能弹旧页面错误，也不能打开授权网页', async () => {
  let release
  const f = pageFixture(() => new Promise(resolve => { release = resolve }))
  const pending = f.page.authorize(); f.options.onHide.call(f.page)
  release({ Code: 0, Msg: '迟到的失败' }); await pending
  assert.equal(f.modals.length, 0); assert.equal(f.navigations.length, 0); assert.equal(f.page.busy, false)
})
test('未登录进入设置页保留可读提示并走既有登录路由', async () => {
  let requests = 0
  const f = pageFixture(async () => { requests++; return { Code: 1 } })
  f.logout(); await f.page.refresh()
  assert.equal(requests, 0); assert.match(f.page.errorMessage, /先登录/)
  assert.equal(f.navigations[0].url, '/pages/login/index')
})

test('小程序点击立即弹出绑定确认，取消不取微信码，确认后原页回读', async () => {
  let logins = 0
  const actions = []
  const f = pageFixture(async (_path, input) => {
    actions.push(input)
    return { Code: 1, Data: { BindingStatus: 'bound', FollowStatus: 'followed' } }
  }, async () => null, ({ success }) => { logins++; success({ code: 'wx-login-code' }) })
  const canceled = f.page.authorize()
  assert.equal(f.modals[0].confirmText, '确认绑定')
  f.modals[0].success({ confirm: false })
  await canceled
  assert.equal(logins, 0)
  assert.deepEqual(actions, [])

  const confirmed = f.page.authorize()
  f.modals[1].success({ confirm: true })
  await confirmed
  assert.equal(logins, 1)
  assert.deepEqual(actions, [{ Action: 'BindMiniProgram', LoginCode: 'wx-login-code' }, { Action: 'Status' }])
  assert.equal(f.page.status.BindingStatus, 'bound')
  assert.deepEqual(f.navigations, [])
})

function authPageFixture(post) {
  const source = fs.readFileSync(new URL('../src/pages/native/service-notification-auth.vue', import.meta.url), 'utf8')
  const script = source.split('<script>')[1].split('</script>')[0].replace(/^import .*\n/gm, '').replace('export default', 'return')
  const appConfig = { apiBase: 'https://api.jifulii.com', osClient: 'xjy', serviceNotificationApiEngineKey: 'binding-api' }
  const timers = new Set(), calls = []
  let clock = 1000, userId = 'me', openAuthorize, navigations = 0
  const options = new Function('appConfig', 'getToken', 'getUser', 'post', 'themeMixin', 'isServiceNotificationAuthorizeUrl',
    'createServiceNotificationClient', 'uni', 'Date', 'setInterval', 'clearInterval', script)(
    appConfig, () => 'session', () => ({ Id: userId }), (path, payload) => {
      calls.push({ path, payload })
      return post()
    }, {}, isServiceNotificationAuthorizeUrl, createServiceNotificationClient, { navigateBack() { navigations++ } },
    { now: () => clock }, callback => { timers.add(callback); return callback }, callback => timers.delete(callback))
  const page = options.data()
  for (const [key, method] of Object.entries(options.methods)) page[key] = method.bind(page)
  page.getOpenerEventChannel = () => ({ once(_event, listener) { openAuthorize = listener } })
  options.onLoad.call(page)
  options.onShow?.call(page)
  return {
    page, calls, timers, get navigations() { return navigations },
    open(identity = `${appConfig.apiBase}|${appConfig.osClient}|me`) { openAuthorize({ url, identity }) },
    hide() { options.onHide?.call(page) },
    show() { options.onShow?.call(page) },
    unload() { options.onUnload.call(page) },
    switchUser() { userId = 'other' },
    tick(milliseconds = 2500) {
      clock += milliseconds
      for (const callback of [...timers]) callback()
      return new Promise(resolve => setImmediate(resolve))
    }
  }
}

test('授权网页没有成功回执时，以服务端绑定状态自动返回', async () => {
  let checks = 0
  const f = authPageFixture(async () => {
    checks++
    if (checks === 1) throw new Error('暂时无法核验')
    return { Code: 1, Data: checks === 2 ? unboundStatus : { BindingStatus: 'bound', Ready: false } }
  })
  f.open()
  await f.tick()
  await f.tick()
  assert.equal(f.navigations, 0)
  await f.tick()
  assert.equal(f.navigations, 1)
  assert.equal(f.page.authorizeUrl, '')
  assert.equal(f.timers.size, 0)
  assert.deepEqual(f.calls, Array.from({ length: 3 }, () => ({ path: '/apiengine/binding-api', payload: { Action: 'Status' } })))
})

test('网页加载失败后仍可核实已提交的绑定，核验超时则恢复返回入口', async () => {
  const completed = authPageFixture(async () => ({ Code: 1, Data: { BindingStatus: 'bound' } }))
  completed.open()
  completed.page.handleError()
  await completed.tick()
  assert.equal(completed.navigations, 1)
  const timeout = authPageFixture(() => new Promise(() => {}))
  timeout.open()
  await timeout.tick()
  await timeout.tick()
  assert.equal(timeout.calls.length, 1)
  await timeout.tick(90000)
  assert.equal(timeout.navigations, 0)
  assert.equal(timeout.page.authorizeUrl, '')
  assert.match(timeout.page.errorMessage, /暂未确认.*返回/)
  assert.equal(timeout.timers.size, 0)
})

test('授权页隐藏暂停核验，换号和卸载均丢弃迟到的绑定结果', async () => {
  for (const leave of ['hide', 'switchUser', 'unload']) {
    let release
    const f = authPageFixture(() => new Promise(resolve => { release = resolve }))
    f.open('other')
    assert.equal(f.timers.size, 0)
    f.open()
    await f.tick()
    assert.equal(f.calls.length, 1)
    f[leave]()
    release({ Code: 1, Data: { BindingStatus: 'bound' } })
    await f.tick()
    assert.equal(f.navigations, 0)
    assert.equal(f.timers.size, 0)
    if (leave === 'hide') {
      f.show()
      await f.tick()
      assert.equal(f.calls.length, 2)
      release({ Code: 1, Data: { BindingStatus: 'bound' } })
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(f.navigations, 1)
    }
  }
})
