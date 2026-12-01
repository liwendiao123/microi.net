export const FOLLOW_PROMPT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000
export const FOLLOW_STATUS_INTERVAL_MS = 60 * 1000

export function canPromptServiceAccountFollow(status) {
  if (status?.NotificationEnabled !== true || !/^gh_[a-zA-Z0-9]{6,40}$/.test(status.Username || '')) return false
  if (status.FollowStatusVerified === true) return status.FollowStatus === 'not_followed'
  // 服务端只在微信身份有效且没有服务号映射时允许引导，关注事实仍是未知。
  return status.FollowStatus === 'unknown' && status.FollowStatusVerified === false && status.FollowPromptEligible === true
}

export function createServiceNotificationPrompt({ getIdentity, status, readStorage, writeStorage,
  onChange, isBlocked = () => false, getPreview = () => false, now = Date.now }) {
  let revision = 0, pending = null, visible = null, lastAttempt = null
  const dismissed = new Map()
  const keyFor = (identity, username) => `mci:service-notification-prompt:v1:${encodeURIComponent(identity)}:${username}`
  const current = (identity, version) => identity && identity === getIdentity() && version === revision
  const hide = () => { visible = null; onChange(null) }
  return {
    async check({ refresh = false } = {}) {
      const identity = getIdentity(), version = revision
      const preview = getPreview() === true
      if (!identity || isBlocked() || visible) return false
      if (pending?.identity === identity && pending.revision === version) return pending.promise
      if (!refresh && !preview && lastAttempt?.identity === identity && now() - lastAttempt.at < FOLLOW_STATUS_INTERVAL_MS) return false
      if (!preview) lastAttempt = { identity, at: now() }
      const request = { identity, revision: version }
      request.promise = (async () => {
        try {
          const result = await status()
          if (!current(identity, version) || isBlocked() || preview !== (getPreview() === true)) return false
          // 临时预览仅放开显示条件，保留真实服务号与会话；不伪造绑定、关注或业务通知状态。
          if (preview ? !/^gh_[a-zA-Z0-9]{6,40}$/.test(result?.Username || '') : !canPromptServiceAccountFollow(result)) return false
          if (!preview) {
            const key = keyFor(identity, result.Username)
            let until = dismissed.get(key) || 0
            try { until = Math.max(until, Number(readStorage(key)) || 0) } catch { /* 存储故障不打断首页。 */ }
            if (until > now()) return false
          }
          visible = { identity, status: result }
          onChange(result)
          return true
        } catch { return false } // 自动引导查询失败静默跳过，不弹错误，更不能推导为未关注。
        finally { if (pending === request) pending = null }
      })()
      pending = request
      return request.promise
    },
    dismiss() {
      const prompt = visible
      hide()
      if (!prompt || prompt.identity !== getIdentity() || getPreview() === true) return
      const key = keyFor(prompt.identity, prompt.status.Username), until = now() + FOLLOW_PROMPT_COOLDOWN_MS
      dismissed.set(key, until)
      try { writeStorage(key, until) } catch { /* 关闭始终生效；本次运行使用内存兜底。 */ }
    },
    cancel() {
      // 离页、换账号或其它弹窗抢占后，迟到响应不能把旧弹窗重新打开。
      revision++
      pending = null
      hide()
    }
  }
}
