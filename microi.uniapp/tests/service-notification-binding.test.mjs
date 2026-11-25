import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const path = new URL('../src/tenants/xjy/api-engines/xjy-service-notification-binding.js', import.meta.url)
const source = fs.readFileSync(path, 'utf8')
function fixture(options = {}) {
  const user = { Id: 'me', State: 1, IsDeleted: 0, WxMpId: 'mp', WxOpenId: 'private-open-id', ...options.user }
  const calls = [], writes = []
  const callback = 'https://api.jifulii.com/WeChat/UserInfoCallback?OsClient=xjy'
  const oauthUrl = `https://open.weixin.qq.com/connect/oauth2/authorize?appid=app&redirect_uri=${encodeURIComponent(callback)}&response_type=code&scope=snsapi_userinfo&state=${'a'.repeat(32)}#wechat_redirect`
  const V8 = {
    Param: {}, OsClient: 'xjy', CurrentUser: options.anonymous ? null : { Id: 'me' },
    SysConfig: { ApiBase: 'https://api.jifulii.com' }, DbTrans: {},
    FormEngine: {
      GetFormData(table, query) {
        calls.push({ table, query })
        if (table === 'sys_user' && query._Where?.some(([field, operator]) => field === 'Id' && operator === '<>')) {
          return options.duplicate ? { Code: 1, Data: { Id: 'other' } } : { Code: 2 }
        }
        const row = table === 'sys_user' ? (user.State === 1 && !user.IsDeleted ? user : null) :
          table === 'mic_msgset' ? { WxTplMsgId: 'tpl', IsEnable: options.enabled ?? false, ...options.rule } :
            table === 'wx_tpl_msg' ? { WxMpId: 'mp', ...options.template } : table === 'wx_mp' ?
              { Id: 'mp', AppId: 'app', Name: '通知服务号', GongzhonghaoID: 'gh_12345678' } : null
        return options.readFailure ? { Code: 0, Msg: 'read failed' } : row ? { Code: 1, Data: row } : { Code: 2 }
      },
      UptFormDataByWhere(table, row) {
        writes.push({ table, row })
        if (!options.race) {
          user.WxMpId = row.WxMpId
          if ('WxOpenId' in row) user.WxOpenId = row.WxOpenId
        }
        return { Code: 1 }
      }
    },
    Method: { RefreshLoginUser(id) { calls.push({ refresh: id }); return { Code: options.refreshFailure ? 0 : 1 } } },
    ApiEngine: { Run(key, param) {
      calls.push({ key, param })
      if (key === 'get_weixin_access_token') return { Code: 1, Data: { access_token: 'private-access-token' } }
      if (key === 'xjy-service-account-followers') return options.verified || { Code: 1, Data: { WxMpId: 'mp', WxOpenId: 'verified-open-id' } }
      assert.equal(key, 'platform-wechat-oauth')
      return options.oauthFailure ? { Code: 0 } : { Code: 1, DataAppend: { HttpResponse: {
        StatusCode: 302, Headers: { Location: options.oauthUrl || oauthUrl }
      } } }
    } },
    Http: { Get() { if (options.networkFailure) throw Error('private-access-token'); return JSON.stringify(options.wechatResult || { subscribe: options.subscribe ?? 1 }) } }
  }
  return { user, calls, writes, run(action = 'Status', extra = {}) {
    V8.Param = { Action: action, ...extra }
    return new Function('V8', source)(V8)
  } }
}

test('当前服务号绑定和实时关注均匹配才就绪；停用规则单独显示', () => {
  const f = fixture(), r = f.run()
  assert.equal(r.Code, 1); assert.equal(r.Data.Ready, true)
  assert.equal(r.Data.NotificationEnabled, false)
  assert.equal(r.Data.FollowStatus, 'followed'); assert.equal(f.writes.length, 0)
  assert.ok(!JSON.stringify(r).includes('private-'))
})
test('没有绑定时引导授权，不用小程序OpenId或昵称猜服务号身份', () => {
  const f = fixture({ user: { WxOpenId: '', MiniProgramOpenId: 'mini' } }), r = f.run()
  assert.equal(r.Data.BindingStatus, 'authorization_required'); assert.equal(r.Data.Ready, false)
  assert.equal(f.writes.length, 0); assert.equal(f.calls.filter(x => x.key).length, 0)
})
test('用户主动准备授权只补本人空绑定，重复准备不覆盖OpenId', () => {
  const f = fixture({ user: { WxMpId: '', WxOpenId: '' } })
  assert.equal(f.run('Prepare', { UserId: 'other', WxMpId: 'other', WxOpenId: 'forged' }).Code, 1)
  assert.equal(f.writes[0].row._Where[0][2], 'me')
  assert.equal(f.writes[0].row.WxMpId, 'mp'); assert.equal('WxOpenId' in f.writes[0].row, false)
  assert.equal(f.run('Prepare').Code, 1); assert.equal(f.writes.length, 1)
})
test('旧OpenId归属不明或属于其它服务号时保留绑定并提示冲突', () => {
  for (const WxMpId of ['', 'another-mp']) {
    const f = fixture({ user: { WxMpId } })
    assert.equal(f.run().Data.BindingStatus, 'conflict')
    assert.equal(f.run('Prepare').Code, 0); assert.equal(f.run('Authorize').Code, 0)
    assert.equal(f.writes.length, 0)
  }
})
test('授权入口复用平台一次性state与固定回调，不转发客户端ReturnUrl或身份', () => {
  const f = fixture({ user: { WxOpenId: '' } }), r = f.run('Authorize', { ReturnUrl: 'https://evil.test', UserId: 'other' })
  assert.equal(r.Code, 1); assert.match(r.Data.AuthorizeUrl, /^https:\/\/open.weixin.qq.com\//)
  const call = f.calls.find(x => x.key === 'platform-wechat-oauth')
  assert.deepEqual(call.param, { Action: 'BindSysUser', OsClient: 'xjy', ReturnUrl: '' })
  assert.equal(f.writes.length, 0)
})
test('拒绝伪造授权域名、回调、AppId和不含state的结果', () => {
  for (const oauthUrl of ['https://evil.test', 'javascript:alert(1)',
    'https://open.weixin.qq.com/connect/oauth2/authorize?appid=app&redirect_uri=https%3A%2F%2Fevil.test',
    'https://open.weixin.qq.com/connect/oauth2/authorize?appid=other']) {
    const f = fixture({ oauthUrl }); assert.equal(f.run('Authorize').Code, 0)
  }
})
test('未关注和查询失败分别保留状态，不能伪装通知已开启', () => {
  const unfollowed = fixture({ subscribe: 0 }).run()
  assert.equal(unfollowed.Data.FollowStatus, 'not_followed'); assert.equal(unfollowed.Data.Ready, false)
  const unknown = fixture({ networkFailure: true }).run()
  assert.equal(unknown.Data.FollowStatus, 'unknown'); assert.equal(unknown.Data.Ready, false)
})
test('匿名、停用、已删除用户和未知动作失败关闭', () => {
  for (const options of [{ anonymous: true }, { user: { State: 2 } }, { user: { IsDeleted: 1 } }]) {
    const f = fixture(options); assert.notEqual(f.run('Prepare').Code, 1); assert.equal(f.writes.length, 0)
  }
  assert.equal(fixture().run('UserInfoCallback').Code, 0)
})
test('配置读取、身份刷新和OAuth失败不给出可用授权链接', () => {
  for (const options of [{ readFailure: true }, { refreshFailure: true }, { oauthFailure: true }]) {
    assert.notEqual(fixture(options).run('Authorize').Code, 1)
  }
})
test('准备与授权分两次请求，避免事务未提交时读到旧的登录投影', () => {
  const f = fixture({ user: { WxMpId: '', WxOpenId: '' } })
  assert.equal(f.run('Authorize').Code, 0)
  assert.equal(f.run('Prepare').Code, 1)
  assert.equal(f.run('Authorize').Code, 1)
  assert.equal(f.calls.filter(x => x.key === 'platform-wechat-oauth').length, 1)
})
test('并发绑定变化导致准备失败，不继续发起授权', () => {
  const f = fixture({ user: { WxMpId: '', WxOpenId: '' }, race: true })
  assert.equal(f.run('Prepare').Code, 0)
  assert.equal(f.calls.filter(x => x.key === 'platform-wechat-oauth').length, 0)
})
test('微信明确报告旧OpenId无效时引导重新授权，令牌错误只允许重试核验', () => {
  assert.equal(fixture({ wechatResult: { errcode: 40003 } }).run().Data.BindingStatus, 'authorization_required')
  const invalidToken = fixture({ wechatResult: { errcode: 40001 } }).run()
  assert.equal(invalidToken.Data.BindingStatus, 'bound'); assert.equal(invalidToken.Data.FollowStatus, 'unknown')
})
test('规则缺模板或模板缺发送主体时失败，不能用无Id查询选中第一条记录', () => {
  for (const options of [{ rule: { WxTplMsgId: '' } }, { template: { WxMpId: '' } }]) {
    const f = fixture(options)
    assert.equal(f.run().Code, 0)
    assert.equal(f.calls.some(x => x.key), false)
  }
})

test('原生确认只采用微信服务端核验结果，重复确认不写两次', () => {
  const f = fixture({ user: { WxMpId: '', WxOpenId: '' } })
  const args = { LoginCode: 'login-code-123', WxOpenId: 'forged', WxMpId: 'different', UserId: 'other' }
  assert.deepEqual(f.run('BindMiniProgram', args), { Code: 1, Data: { BindingStatus: 'bound' } })
  assert.equal(f.user.WxOpenId, 'verified-open-id')
  assert.equal(f.user.WxMpId, 'mp')
  assert.deepEqual(f.calls.find(call => call.key === 'xjy-service-account-followers').param,
    { Action: 'VerifyBinding', LoginCode: args.LoginCode })
  assert.equal(f.run('BindMiniProgram', { LoginCode: 'login-code-456' }).Code, 1)
  assert.equal(f.writes.length, 1)
  assert.ok(!f.calls.some(call => call.key === 'platform-wechat-oauth'))
})

test('原生绑定拒绝缺少微信码、公众号不匹配、微信占用和已有不同绑定', () => {
  const unbound = { WxMpId: 'mp', WxOpenId: '' }
  assert.equal(fixture({ user: unbound }).run('BindMiniProgram').Code, 0)
  for (const options of [
    { user: unbound, verified: { Code: 1, Data: { WxMpId: 'other', WxOpenId: 'verified-open-id' } } },
    { user: unbound, verified: { Code: 1, Data: { FollowStatus: 'unknown' } } },
    { user: unbound, duplicate: true },
    { user: unbound, race: true },
    { user: { WxMpId: 'mp', WxOpenId: 'another-open-id' } }
  ]) {
    const f = fixture(options)
    assert.equal(f.run('BindMiniProgram', { LoginCode: 'login-code-123' }).Code, 0)
    assert.equal(f.user.WxOpenId, options.user.WxOpenId)
    assert.equal(f.writes.length, options.race ? 1 : 0)
  }
})
