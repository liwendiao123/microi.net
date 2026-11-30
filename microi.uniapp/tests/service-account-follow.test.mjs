import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import deployment from '../resources/xjy/service-account-follow/build-package.cjs'
import { canPromptServiceAccountFollow } from '../src/platform/service-notification-prompt.mjs'

function engine(name) {
  const source = fs.readFileSync(new URL(`../src/tenants/xjy/api-engines/${name}.js`, import.meta.url), 'utf8')
  return new Function('V8', source)
}

const statusEngine = engine('xjy-service-account-follow-status')
const followersEngine = engine('xjy-service-account-followers')
const mini = 'wx1234567890abcdef', mp = 'wxabcdef1234567890'
const miniOpenId = 'mini-user-a', unionId = 'union-user-a', openId = 'service-user-a'
const prefix = `ServiceAccountFollow:v1:${mini}:${mp}:`

function fixture({ enabled = true, active = true, templateAppId = mini, osClient = 'xjy', bound = null } = {}) {
  const update = { session: { openid: miniOpenId, unionid: unionId }, info: { openid: openId, unionid: unionId, subscribe: 1 },
    ids: [openId], beforeBatch: () => {}, makeUser: id => ({ openid: id, unionid: unionId, subscribe: 1 }) }
  const cache = new Map(), upstream = [], tokenCalls = [], forwarded = [], bindingCalls = []
  const V8 = {
    OsClient: osClient, CurrentUser: { Id: 'business-user' },
    SysConfig: { MiniProgramAppId: mini, MiniProgramSec: 'test-secret' },
    Cache: {
      Get: key => cache.get(key), Set(key, value, ttl) { assert.ok(ttl > 0); cache.set(key, value); return true },
      SetIfNotExists(key) { if (cache.has(key)) return false; cache.set(key, true); return true }
    },
    FormEngine: { GetFormData(table, query) {
      assert.ok(query._Where.some(([name, op, value]) => name === 'IsDeleted' && op === '=' && value === 0))
      const row = {
        sys_user: active ? { Id: 'business-user', ...(bound || {}) } : null,
        mic_msgset: { WxTplMsgId: 'template', IsEnable: enabled },
        wx_tpl_msg: { WxMpId: 'target-account', MiniProgramAppId: templateAppId },
        wx_mp: { Id: 'target-account', AppId: mp, Name: '集福鲤', GongzhonghaoID: 'gh_12345678' }
      }[table]
      if (table === 'sys_user') assert.deepEqual(query._Where[0], ['Id', '=', 'business-user'])
      return row ? { Code: 1, Data: row } : { Code: 2 }
    } },
    ApiEngine: {
      Run(key, payload) {
        if (key === 'xjy-service-account-followers') {
          forwarded.push(payload)
          return followersEngine({ ...V8, Param: payload })
        }
        if (key === 'xjy-service-notification-binding') {
          bindingCalls.push(payload)
          return update.bindingResult
        }
        assert.equal(key, 'get_weixin_access_token')
        tokenCalls.push(payload)
        return { Code: 1, Data: { access_token: 'test-service-token' } }
      }
    },
    Http: {
      Get(options) {
        upstream.push(options)
        switch (options.Url) {
          case 'https://api.weixin.qq.com/sns/jscode2session': return JSON.stringify(update.session)
          case 'https://api.weixin.qq.com/cgi-bin/user/info':
            if (update.info instanceof Error) throw update.info
            return JSON.stringify(update.info)
          case 'https://api.weixin.qq.com/cgi-bin/user/get':
            return JSON.stringify({ count: update.ids.length, data: { openid: update.ids }, next_openid: update.next })
          default: assert.fail('意外微信 GET 接口')
        }
      },
      Post(options) {
        upstream.push(options)
        assert.equal(options.Url, 'https://api.weixin.qq.com/cgi-bin/user/info/batchget')
        update.beforeBatch(options)
        return JSON.stringify({ user_info_list: options.PostParam.user_list.map(({ openid }) => update.makeUser(openid)) })
      }
    }
  }
  return { V8, update, cache, upstream, tokenCalls, forwarded, bindingCalls,
    status(input = {}) { return statusEngine({ ...V8, Param: { LoginCode: 'wx-code-123', ...input } }) },
    sync() { return followersEngine({ ...V8, CurrentUser: null, InvokeType: 'Server', Param: { JobName: 'xjy-service-account-followers-sync' } }) },
    expireLease() { cache.delete(prefix + 'SyncLease') }
  }
}

test('从服务号粉丝回填到同一微信身份实时核验，再次关注和取关均以微信为准', () => {
  const f = fixture()
  assert.equal(f.sync().Data.Mapped, 1)
  const first = f.status()
  assert.deepEqual(first, { Code: 1, Data: { FollowStatus: 'followed', FollowStatusVerified: true,
    NotificationEnabled: true, AccountName: '集福鲤', Username: 'gh_12345678' } })
  assert.equal(f.upstream.at(-1).GetParam.openid, openId)
  assert.equal(f.upstream.find(x => x.GetParam.js_code)?.GetParam.appid, mini)
  assert.ok(f.tokenCalls.every(p => p.WxMpId === 'target-account'))
  f.update.session = { openid: miniOpenId }
  f.update.info = { openid: openId, subscribe: 0 }
  assert.equal(f.status().Data.FollowStatus, 'not_followed')
  f.update.info = { openid: openId, unionid: unionId, subscribe: 1 }
  assert.equal(f.status().Data.FollowStatus, 'followed')
})

test('已绑定同一服务号的业务账号复用设置页的真实关注状态，微信码或粉丝缓存缺失也能核验', () => {
  const f = fixture({ bound: { WxMpId: 'target-account', WxOpenId: openId } })
  for (const follow of ['followed', 'not_followed']) {
    f.update.bindingResult = { Code: 1, Data: { BindingStatus: 'bound', FollowStatus: follow, Username: 'gh_12345678' } }
    const result = f.status({ LoginCode: '', UserId: 'spoofed' })
    assert.equal(result.Data.FollowStatus, follow)
    assert.equal(result.Data.FollowStatusVerified, true)
    assert.equal(JSON.stringify(result).includes(openId), false)
  }
  assert.deepEqual(f.bindingCalls, [{ Action: 'Status' }, { Action: 'Status' }])
  assert.equal(f.upstream.length, 0)
})

test('设置页核验未知或服务号不匹配不推断出已关注或未关注', () => {
  const f = fixture({ bound: { WxMpId: 'target-account', WxOpenId: openId } })
  for (const result of [{ Code: 0 },
    { Code: 1, Data: { BindingStatus: 'authorization_required', FollowStatus: 'unknown', Username: 'gh_12345678' } },
    { Code: 1, Data: { BindingStatus: 'bound', FollowStatus: 'not_followed', Username: 'gh_other123' } }]) {
    f.update.bindingResult = result
    assert.equal(f.status().Data.FollowStatus, 'unknown')
    assert.equal(f.status().Data.FollowStatusVerified, false)
  }
  const another = fixture({ bound: { WxMpId: 'another-account', WxOpenId: openId } })
  another.sync()
  assert.equal(another.status().Data.FollowStatus, 'followed')
  assert.equal(another.bindingCalls.length, 0)
})

test('微信身份有效但没有服务号映射时提示关注，关注状态仍为未知', () => {
  const f = fixture()
  f.sync(); f.status()
  for (const session of [{ openid: 'another-mini-user' }, { openid: 'another-mini-user', unionid: 'other-union-user' }]) {
    f.update.session = session
    const previousRequests = f.upstream.length
    const result = f.status()
    assert.equal(result.Data.FollowStatus, 'unknown')
    assert.equal(result.Data.FollowStatusVerified, false)
    assert.equal(canPromptServiceAccountFollow(result.Data), true)
    assert.deepEqual(f.upstream.slice(previousRequests).map(request => request.Url),
      ['https://api.weixin.qq.com/sns/jscode2session'])
    assert.equal(JSON.stringify(result).includes(session.openid), false)
  }
})

test('缺少微信身份、配置停用、映射冲突、缓存异常或绑定核验时不发关注提示', () => {
  for (const failure of [{ openid: 'invalid' }, { openid: miniOpenId, unionid: '!' }, { errcode: 40163 }]) {
    const f = fixture()
    f.update.session = failure
    assert.equal(canPromptServiceAccountFollow(f.status().Data), false)
  }
  for (const value of ['!', 'invalid']) {
    const f = fixture()
    f.cache.set(prefix + 'Union:' + unionId, value)
    assert.equal(canPromptServiceAccountFollow(f.status().Data), false)
  }
  const cacheFailure = fixture()
  cacheFailure.V8.Cache.Get = () => { throw Error('redis unavailable') }
  assert.equal(canPromptServiceAccountFollow(cacheFailure.status().Data), false)
  assert.equal(canPromptServiceAccountFollow(fixture({ enabled: false }).status().Data), false)
  assert.equal(canPromptServiceAccountFollow(fixture({ bound: { WxMpId: 'other-account', WxOpenId: openId } }).status().Data), false)
  const unbound = fixture()
  const verify = followersEngine({ ...unbound.V8, Param: { Action: 'VerifyBinding', LoginCode: 'wx-code-123' } })
  assert.equal(verify.Data.FollowPromptEligible, undefined)
  assert.equal(verify.Data.WxOpenId, undefined)
})

test('微信拒绝、缺少 subscribe 或返回其它身份都不会误报未关注', () => {
  const f = fixture(); f.sync()
  for (const info of [Error('network timeout'), { errcode: 40003 }, { openid: openId },
    { openid: 'other-service-user', subscribe: 0 }, { openid: openId, subscribe: 0, unionid: 'other-union-user' }]) {
    f.update.info = info
    assert.equal(f.status().Data.FollowStatus, 'unknown')
    assert.equal(f.status().Data.FollowStatusVerified, false)
  }
  f.update.session = { errcode: 40163 }
  assert.equal(f.status().Data.FollowStatus, 'unknown')
})

test('公网查询忽略伪造身份、服务号或同步操作，匿名、停用或跨租户无法取状态', () => {
  const f = fixture()
  f.status({ Action: 'Sync', UserId: 'spoofed', OpenId: 'spoofed', WxMpId: 'spoofed' })
  assert.deepEqual(f.forwarded, [{ Action: 'Status', LoginCode: 'wx-code-123' }])
  assert.equal(f.cache.size, 0)
  f.V8.CurrentUser = null
  assert.equal(f.status().Code, 0)
  assert.equal(fixture({ active: false }).status().Code, 0)
  assert.equal(fixture({ osClient: 'other' }).status().Code, 0)
  assert.equal(fixture({ templateAppId: mp }).status().Code, 0)
  const disabled = fixture({ enabled: false })
  assert.equal(disabled.status().Data.NotificationEnabled, false)
  assert.equal(disabled.upstream.length, 0)
  assert.equal(followersEngine({ ...disabled.V8, InvokeType: 'Client',
    Param: { Action: 'Sync', JobName: 'xjy-service-account-followers-sync' } }).Code, 0)
})

test('同步限制批次并可续跑，失败不跳页，重复任务不会同时拉取', () => {
  const f = fixture()
  f.update.ids = Array.from({ length: 305 }, (_, i) => `service-user-${i}`)
  f.update.makeUser = id => ({ openid: id, unionid: `union-${id}`, subscribe: 1 })
  f.update.next = f.update.ids.at(-1)
  let failSecond = true
  f.update.beforeBatch = options => {
    assert.equal(options.GetParam.access_token, 'test-service-token')
    if (failSecond && options.PostParam.user_list[0].openid === 'service-user-100') throw Error('network failed')
  }
  assert.equal(f.sync().Code, 0)
  assert.equal(JSON.parse(f.cache.get(prefix + 'SyncCursor')).offset, 100)
  assert.equal(f.sync().Data.Skipped, true)
  failSecond = false; f.expireLease()
  assert.deepEqual(f.sync().Data, { Mapped: 205, PageComplete: true, CycleComplete: false })
  assert.equal(f.upstream.filter(x => x.Url.endsWith('/user/get')).length, 1)
  assert.equal(JSON.parse(f.cache.get(prefix + 'SyncCursor')).cursor, f.update.next)
})

test('粉丝资料缺少 UnionID 或同一 UnionID 对应不同 OpenID 时不进入核验', () => {
  const incomplete = fixture(); incomplete.update.makeUser = id => ({ openid: id, subscribe: 1 })
  assert.equal(incomplete.sync().Data.Mapped, 0)
  assert.equal(incomplete.status().Data.FollowStatus, 'unknown')
  const conflict = fixture(); conflict.update.ids.push('other-service-user'); conflict.sync()
  assert.equal(conflict.cache.get(prefix + 'Union:' + unionId), '!')
  assert.equal(conflict.status().Data.FollowStatus, 'unknown')
})

test('仅内部绑定核验能取得匹配的服务号身份，必须实时验证 UnionID 和关注', () => {
  const f = fixture()
  f.sync()
  const verify = () => followersEngine({ ...f.V8, Param: { Action: 'VerifyBinding', LoginCode: 'wx-code-123' } })
  assert.deepEqual(verify(), { Code: 1, Data: { WxMpId: 'target-account', WxOpenId: openId } })
  assert.equal(f.status({ Action: 'VerifyBinding' }).Data.WxOpenId, undefined)
  for (const identity of [{ openid: openId, subscribe: 1 }, { openid: openId, unionid: 'wrong-union', subscribe: 1 },
    { openid: openId, unionid: unionId, subscribe: 0 }]) {
    f.update.info = identity
    assert.equal(verify().Data.WxOpenId, undefined)
  }
})

test('集福鲤交付包锁定内部引擎和定时入口，首页接口不记录登录码', () => {
  const resource = deployment.buildPackage()
  assert.equal(resource.PackageInfo.OsClient, 'xjy')
  const [worker, entry] = resource.SysApiEngines
  assert.equal(worker.StopHttp, 1)
  assert.equal(entry.StopHttp, 0)
  assert.deepEqual(JSON.parse(entry.ApiRole), ['$authenticated'])
  for (const engine of [worker, entry]) {
    assert.equal(engine.AllowAnonymous, 0)
    assert.equal(engine.EnableLog, 0)
    assert.equal(engine.LogParam, 0)
    assert.equal(engine.LogResult, 0)
    assert.equal(resource.ResourcePolicies.ApiEngines[engine.ApiEngineKey].UpgradePolicy, 'Managed')
  }
  const job = resource.ScheduleJobs[0]
  assert.equal(job.ApiEngineKey, worker.ApiEngineKey)
  const f = fixture()
  assert.equal(followersEngine({ ...f.V8, InvokeType: 'Server', Param: { JobName: job.JobName, JobParam: job.JobParam } }).Data.Mapped, 1)
})
