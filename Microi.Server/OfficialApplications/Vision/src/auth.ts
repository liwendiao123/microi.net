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
  let loginPublicKey = ''
  const state = reactive({
    account: '', password: '', captchaId: '', captchaValue: '', captchaImage: '',
    captchaEnabled: false, loading: true, authenticated: false, error: '',
  })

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
    configureMicroiV8(context)
    if (context.token) state.authenticated = true
  }

  async function initialize(context: MicroiContext) {
    state.loading = true
    state.error = ''
    try {
      acceptHostContext(context)
      if (context.token || microiV8.GetToken?.()) {
        state.authenticated = true
        return
      }
      const sysConfig = await microiV8.GetSysConfig?.(true)
      if (!sysConfig || typeof sysConfig !== 'object') throw new Error('无法读取当前租户系统配置')
      loginPublicKey = String((sysConfig as Record<string, unknown>).LoginRsaPublicKey || '')
      state.captchaEnabled = isEnabledFlag((sysConfig as Record<string, unknown>).EnableCaptcha)
      await refreshCaptcha(context)
      state.authenticated = false
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error || '初始化登录失败')
      state.authenticated = false
    } finally {
      state.loading = false
    }
  }

  async function login(context: MicroiContext) {
    if (!state.account.trim() || !state.password) { state.error = '请输入帐号和密码'; return false }
    if (state.captchaEnabled && (!state.captchaId || !state.captchaValue.trim())) { state.error = '请输入验证码'; return false }
    state.loading = true
    state.error = ''
    try {
      configureMicroiV8(context)
      // 登录接口接收平台配置的RSA密文；原始密码仍只在本次表单内存中存在。
      if (!loginPublicKey) {
        const config = await microiV8.GetSysConfig?.(true)
        loginPublicKey = String(config?.LoginRsaPublicKey || '')
      }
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
      if (!result || result.Code !== 1) throw new Error(result?.Msg || '登录失败')
      if (!microiV8.GetToken?.()) throw new Error('登录成功响应缺少 Token')
      state.authenticated = true
      state.password = ''
      revokeCaptcha()
      return true
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error || '登录失败')
      if (state.captchaEnabled) await refreshCaptcha(context).catch(() => undefined)
      return false
    } finally {
      state.loading = false
    }
  }

  async function expire(context: MicroiContext) {
    state.authenticated = false
    state.error = '登录已失效，请重新登录'
    await initialize(context)
  }

  return { state, initialize, login, refreshCaptcha, acceptHostContext, expire, revokeCaptcha }
}
