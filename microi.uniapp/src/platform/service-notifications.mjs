// 此模块只处理标准绑定协议，发送服务号与业务规则由租户后端决定。
export function isServiceNotificationAuthorizeUrl(value, apiBase, osClient) {
  const url = String(value || '')
  if (!/^https:\/\/open\.weixin\.qq\.com\/connect\/oauth2\/authorize\?[^#]+#wechat_redirect$/.test(url)) return false
  const values = {}
  try {
    for (const part of url.split('?')[1].split('#')[0].split('&')) {
      const [name, ...rest] = part.split('=')
      const key = decodeURIComponent(name)
      if (Object.prototype.hasOwnProperty.call(values, key)) return false
      values[key] = decodeURIComponent(rest.join('='))
    }
  } catch { return false }
  return values.redirect_uri === `${String(apiBase).replace(/\/$/, '')}/WeChat/UserInfoCallback?OsClient=${encodeURIComponent(osClient)}`
    && values.response_type === 'code' && values.scope === 'snsapi_userinfo'
    && /^[a-f0-9]{32}$/i.test(values.state || '') && Boolean(values.appid)
}

export function describeServiceNotificationState(status) {
  if (status?.BindingStatus === 'conflict') return { title: '已有服务号绑定需要核对', note: '为保护原绑定，请联系管理员核对后再开启。', action: 'blocked' }
  if (status?.BindingStatus === 'authorization_required') {
    const verified = status.FollowStatusVerified === true
    if (verified && status.FollowStatus === 'followed') {
      return { title: '已关注服务号', note: '如需接收当前业务账号的服务提醒，可授权绑定通知。', action: 'authorize' }
    }
    if (verified && status.FollowStatus === 'not_followed') {
      return { title: '待开启服务号通知', note: '当前微信尚未关注服务号，业务账号也待授权绑定。',
        action: 'authorize', followLabel: '关注通知服务号' }
    }
    return { title: '待绑定服务号通知', note: '业务账号尚未关联通知身份，当前微信的关注状态暂未核验。',
      action: 'authorize', followLabel: '打开通知服务号' }
  }
  if (status?.BindingStatus !== 'bound') return { title: '绑定状态暂不可用', note: '请重新核验后再开启。', action: 'retry' }
  if (status.FollowStatus === 'not_followed') return { title: '请关注通知服务号', note: '账号已绑定，关注服务号后返回此页核验。',
    action: 'follow', followLabel: '关注通知服务号' }
  if (status.FollowStatus !== 'followed') return { title: '关注状态待核验', note: '账号已绑定，暂时无法确认关注状态，请稍后重新核验。', action: 'retry' }
  return { title: '通知绑定已就绪', note: status.NotificationEnabled
    ? '将按账号已有权限接收服务提醒，实际送达以通知结果为准。'
    : '绑定和关注均已确认；当前业务通知暂未启用，请等待管理员开启。', action: 'ready' }
}

export function createServiceNotificationClient({ request, getIdentity, apiEngineKey, apiBase, osClient, verifyFollow }) {
  let generation = 0, authorizing = null
  const check = (identity, revision) => {
    if (!identity || getIdentity() !== identity || generation !== revision) throw new Error('账号或页面已变化，请重新进入后操作。')
  }
  async function call(action, identity, revision, parameters = {}) {
    check(identity, revision)
    if (!/^[a-z0-9-]{3,100}$/.test(apiEngineKey || '')) throw new Error('当前应用尚未配置服务号通知。')
    const result = await request(`/apiengine/${apiEngineKey}`, { Action: action, ...parameters })
    check(identity, revision)
    if (Number(result?.Code) !== 1) throw new Error(result?.Msg || '服务号绑定请求失败，请稍后重试。')
    return result.Data || {}
  }
  return {
    async bindMiniProgram(getLoginCode) {
      const identity = getIdentity(), revision = generation
      check(identity, revision)
      const code = await getLoginCode()
      check(identity, revision)
      if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{8,512}$/.test(code)) throw new Error('未取得微信身份，请重新确认绑定。')
      const result = await call('BindMiniProgram', identity, revision, { LoginCode: code })
      if (result.BindingStatus !== 'bound') throw new Error('服务端暂未确认绑定结果，请重新核验。')
      return result
    },
    async status() {
      const identity = getIdentity(), revision = generation
      const binding = await call('Status', identity, revision)
      if (binding.BindingStatus !== 'authorization_required' || typeof verifyFollow !== 'function'
          || !/^gh_[a-zA-Z0-9]{6,40}$/.test(binding.Username || '')) return binding
      // 首页的微信关注核验只补充关注事实，账号绑定和通知就绪仍以原接口为准。
      let follow
      try { follow = await verifyFollow() } catch { /* 微信核验暂不可用，保留业务账号的绑定状态。 */ }
      check(identity, revision)
      if (follow?.Username !== binding.Username || follow?.FollowStatusVerified !== true
          || !['followed', 'not_followed'].includes(follow.FollowStatus)) return binding
      return { ...binding, FollowStatus: follow.FollowStatus, FollowStatusVerified: true }
    },
    authorize() {
      if (authorizing) return authorizing
      const identity = getIdentity(), revision = generation
      // Prepare独立提交后再取OAuth地址；页面离开或换账号时不能继续发起下一步。
      const pending = (async () => {
        await call('Prepare', identity, revision)
        const result = await call('Authorize', identity, revision)
        if (!isServiceNotificationAuthorizeUrl(result.AuthorizeUrl, apiBase, osClient)) throw new Error('授权地址校验失败，请联系管理员。')
        return result.AuthorizeUrl
      })()
      authorizing = pending
      pending.finally(() => { if (authorizing === pending) authorizing = null }).catch(() => {})
      return pending
    },
    cancel() { generation++; authorizing = null }
  }
}
