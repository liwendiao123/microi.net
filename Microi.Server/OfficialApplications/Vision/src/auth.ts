import { reactive } from 'vue'
import JSEncrypt from 'jsencrypt'
import { configureMicroiV8, microiV8 } from './microi'
import type { MicroiContext } from './microi'
// 平台存量登录兼容公钥；由服务端部署公钥优先覆盖。此处不是业务秘密。
const legacyPublicKey = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC7q21EG3HiSFNO9XFUJoMeyz2R
XaFX8UgCFE4d4pvK6IvQsWunm+WfYqgrSzBMS1LH1fstmZB0wnVUX1uGROaZTKGZ
1rS/MVn4i6CsPgP9Q7nFV6dZvbxro1byH/E3CV/Q1CgCDeue9FzQUlWQ+UZld8Jg
1DsI9VJ7gTHGL3R7sQIDAQAB
-----END PUBLIC KEY-----`

export function isEnabledFlag(value: unknown): boolean {
  if (value === true || value === 1) return true
  if (typeof value !== 'string') return false
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())
}

export function useMicroiAuthentication() {
  // SDK的存量兼容方法在运行时挂载；类型适配限于本应用，不改共享SDK契约。
  const sessionSdk = microiV8 as typeof microiV8 & {
    SetToken?: (token: string) => void
    SetCurrentUser?: (user: Record<string, unknown>) => void
    ApiEngine: { RunDirect: typeof microiV8.ApiEngine.Run }
  }
  let loginPublicKey = ''
  let loginConfigLoaded = false
  let epoch = 0
  let hostToken = ''
  let flight: { token: string; epoch: number; promise: Promise<void> } | null = null
  const rejected = new Set<string>()
  const state = reactive({
    account: '', password: '', captchaId: '', captchaValue: '', captchaImage: '',
    captchaEnabled: false, loading: false, authenticated: false, retryable: false, error: '',
  })

  function message(error: unknown, fallback: string): string {
    if (error && typeof error === 'object') {
      const value = error as Record<string, unknown>
      if (typeof value.Msg === 'string' && value.Msg) return value.Msg
      if (typeof value.message === 'string' && value.message) return value.message
    }
    return typeof error === 'string' && error ? error : fallback
  }

  function rememberRejected(token: string) {
    if (!token) return
    rejected.add(token)
    if (rejected.size > 8) rejected.delete(rejected.values().next().value!)
  }

  function clearRejectedSession(token: string) {
    const current = microiV8.getToken?.() || ''
    // SDK已按requestToken保护新会话；本应用只补清兼容别名，不能清掉后来登录的Token。
    if (current && current !== token) return false
    rememberRejected(token)
    if (hostToken) rememberRejected(hostToken)
    sessionSdk.SetToken?.('')
    microiV8.clearToken?.()
    return true
  }

  function revokeCaptcha() {
    if (state.captchaImage.startsWith('blob:')) URL.revokeObjectURL(state.captchaImage)
    state.captchaImage = ''
  }

  async function refreshCaptcha(context: MicroiContext) {
    revokeCaptcha()
    state.captchaId = ''
    state.captchaValue = ''
    if (!state.captchaEnabled) return
    const apiBase = String(context.apiBase || '').replace(/\/+$/, '')
    if (!apiBase || !context.osClient) throw new Error('独立运行缺少 apiBase 或 osClient')
    const url = new URL(apiBase + '/api/Captcha/GetCaptcha')
    url.searchParams.set('OsClient', context.osClient)
    const response = await fetch(url, { headers: { osclient: context.osClient } })
    if (!response.ok) throw new Error('验证码加载失败：HTTP ' + response.status)
    const captchaId = response.headers.get('captchaid') || ''
    if (!captchaId) throw new Error('验证码响应缺少 captchaid')
    state.captchaId = captchaId
    state.captchaImage = URL.createObjectURL(await response.blob())
  }

  function acceptHostContext(context: MicroiContext) {
    const embedded = Boolean(window.microApp)
    const changed = embedded && context.token !== hostToken
    if (changed) {
      hostToken = context.token || ''
      epoch++
      state.authenticated = false
      state.loading = false
      if (!hostToken) { sessionSdk.SetToken?.(''); microiV8.clearToken?.() }
    }
    // 相同的失效宿主快照只能等待宿主续签，不能再次把已拒绝Token写回SDK。
    configureMicroiV8({ ...context, token: rejected.has(context.token) ? '' : context.token })
    return changed
  }

  async function loadLoginConfig(context: MicroiContext, version: number) {
    const result = await sessionSdk.ApiEngine.RunDirect('platform-sys-config', {}, { auth: false, silentError: true, checkCode: false })
    if (version !== epoch) return
    if (result?.Code !== 1 || !result.Data || typeof result.Data !== 'object') throw result || new Error('无法读取当前租户系统配置')
    loginPublicKey = String(result.Data.LoginRsaPublicKey || '')
    state.captchaEnabled = isEnabledFlag(result.Data.EnableCaptcha)
    await refreshCaptcha(context)
    if (version === epoch) loginConfigLoaded = true
  }

  function initialize(context: MicroiContext): Promise<void> {
    acceptHostContext(context)
    const embedded = Boolean(window.microApp)
    const candidate = embedded ? hostToken : microiV8.getToken?.() || microiV8.GetToken?.() || ''
    const token = rejected.has(candidate) ? '' : candidate
    if (flight && flight.token === token && flight.epoch === epoch) return flight.promise
    const version = ++epoch
    state.loading = true
    state.authenticated = false
    state.retryable = false
    state.error = ''
    const promise = (async () => {
      try {
        if (!token) {
          if (embedded) { state.error = '等待宿主提供有效登录态，请在平台重新登录后重试'; return }
          await loadLoginConfig(context, version)
          return
        }
        // 旧别名只是待验证候选；先对齐本应用SDK请求头，再由平台当前用户接口确权。
        microiV8.setToken?.(token)
        const result = await sessionSdk.ApiEngine.RunDirect('platform-current-user', {}, { silentError: true, checkCode: false })
        if (version !== epoch) return
        if (result?.Code !== 1) throw result || new Error('无法验证当前登录状态')
        if (!result.Data || typeof result.Data.Id !== 'string' || !result.Data.Id.trim()) throw new Error('当前用户响应缺少有效身份')
        sessionSdk.SetCurrentUser?.(result.Data)
        state.authenticated = true
      } catch (error) {
        if (version !== epoch) return
        const code = Number((error as { Code?: unknown })?.Code)
        if ([1001, 1002, 401].includes(code)) {
          expire(context, error)
        } else {
          // 网络、角色和配置失败不等于会话失效；保留候选，显式重试而不反复登录。
          state.error = message(error, '无法验证当前平台，请重试')
          state.retryable = true
        }
      } finally {
        if (version === epoch) state.loading = false
      }
    })()
    flight = { token, epoch: version, promise }
    void promise.finally(() => { if (flight?.promise === promise) flight = null })
    return promise
  }

  async function login(context: MicroiContext) {
    if (!state.account.trim() || !state.password) { state.error = '请输入帐号和密码'; return false }
    const version = ++epoch
    state.loading = true
    state.authenticated = false
    state.retryable = false
    state.error = ''
    try {
      configureMicroiV8({ ...context, token: '' })
      if (!loginConfigLoaded) await loadLoginConfig(context, version)
      if (version !== epoch) return false
      if (state.captchaEnabled && (!state.captchaId || !state.captchaValue.trim())) throw new Error('请输入验证码')
      // 登录接口接收平台配置的RSA密文；原始密码仍只在本次表单内存中存在。
      if (!loginPublicKey) loginPublicKey = legacyPublicKey
      const encryptor = new JSEncrypt()
      encryptor.setPublicKey(loginPublicKey)
      const encrypted = encryptor.encrypt(state.password)
      if (!encrypted) throw new Error('登录密码加密失败')
      const payload: Record<string, unknown> = {
        Account: state.account.trim(), Pwd: encrypted, _ClientType: 'PC',
      }
      if (state.captchaEnabled) {
        payload._CaptchaId = state.captchaId
        payload._CaptchaValue = state.captchaValue.trim()
      }
      const result = await microiV8.Login?.(payload)
      if (version !== epoch) return false
      if (!result || result.Code !== 1) throw new Error(result?.Msg || '登录失败')
      if (!microiV8.GetToken?.()) throw new Error('登录成功响应缺少 Token')
      await initialize({ ...context, token: '' })
      if (!state.authenticated) return false
      state.password = ''
      revokeCaptcha()
      return true
    } catch (error) {
      if (version !== epoch) return false
      state.error = message(error, '登录失败')
      if (state.captchaEnabled) await refreshCaptcha(context).catch(() => undefined)
      return false
    } finally {
      if (version === epoch) state.loading = false
    }
  }

  function expire(_context: MicroiContext, reason?: unknown) {
    const candidate = flight?.token || microiV8.getToken?.() || microiV8.GetToken?.() || hostToken
    if (!clearRejectedSession(candidate)) return
    epoch++
    state.authenticated = false
    state.loading = false
    state.retryable = false
    state.error = message(reason, '登录已失效，请重新登录')
  }

  return { state, initialize, login, refreshCaptcha, acceptHostContext, expire, revokeCaptcha }
}
