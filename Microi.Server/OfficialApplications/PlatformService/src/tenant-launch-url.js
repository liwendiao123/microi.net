import { getDomain } from 'tldts'

export const PENDING_EXTERNAL_BINDING = 'PendingExternalBinding'

export function buildTenantAccessDefault(tenantKey, webBase) {
  if (!webBase) return ''
  try {
    const host = new URL(webBase).hostname.replace(/\.$/, '')
    // 局域网共享 IP 的租户需要独立端口，不能继承当前主租户端口。
    if (/^\d+(?:\.\d+){3}$/.test(host) || host.startsWith('[') || !host.includes('.')) {
      return `${host}:手动指定端口号`
    }
    // 使用公共后缀表识别 com.cn/co.uk 等注册域，避免把公共后缀当成客户一级域名。
    const root = getDomain(host, { allowPrivateDomains: true }) || host
    return tenantKey ? `${tenantKey}.${root}` : ''
  } catch { return '' }
}

export function validateTenantAccessAddress(value) {
  const raw = String(value || '')
  if (!raw) return ''
  if (raw.includes('手动指定端口号')) return '请将“手动指定端口号”修改为实际端口号（1–65535）'
  const invalid = '请输入有效的域名、IP:端口或 http://、https:// URL（端口 1–65535）'
  if (raw.length > 500 || /[\s\\;]/.test(raw)) return invalid
  const match = raw.match(/^(?:(https?):\/\/)?(\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?(\/[^?#]*)?$/i)
  if (!match || (match[3] && (Number(match[3]) < 1 || Number(match[3]) > 65535))) return invalid
  const host = match[2]
  if (host.includes('..')) return invalid
  if (/^\d+(?:\.\d+){3}$/.test(host) && host.split('.').some(n => Number(n) > 255 || String(Number(n)) !== n)) return invalid
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`)
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return invalid
    if (!host.startsWith('[') && !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return invalid
    return ''
  } catch { return invalid }
}

export function normalizeHttpRuntimeBase(value, label = '运行地址') {
  const raw = String(value || '').trim()
  if (!raw) return ''

  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`${label}必须是完整的 http:// 或 https:// 地址`)
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`${label}只允许 http:// 或 https:// 地址`)
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label}禁止包含用户名或密码`)
  }
  if (parsed.search || parsed.hash) {
    throw new Error(`${label}不能包含 query 或 hash`)
  }

  const pathname = parsed.pathname.replace(/\/+$/, '')
  return parsed.origin + (pathname && pathname !== '/' ? pathname : '')
}

export function normalizeTenantKey(value) {
  const tenantKey = String(value || '').trim()
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(tenantKey)) {
    throw new Error('OsClient 格式不正确，无法生成安全启动地址')
  }
  return tenantKey
}

// 只读取宿主现有健康协议的实际程序集版本，不把数据库迁移游标或微应用版本当平台版本。
export function readBackendRuntimeVersion(result) {
  const data = result?.Data
  if (result?.Code !== 1 || data?.Status !== 'Healthy'
    || !['microi-api-host/health-v1', 'platform-service-health/v1'].includes(data.HealthContract)) return ''
  const version = String(data.BackendVersion || '').trim()
  return /^\d+\.\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?$/.test(version) ? version : ''
}

export function buildTenantLaunchProjection({ apiBase, webBase, osClient, domainName, binding = {} }) {
  const normalizedApiBase = normalizeHttpRuntimeBase(apiBase, 'ApiBase')
  const normalizedWebBase = normalizeHttpRuntimeBase(webBase, 'WebBase')
  const normalizedOsClient = normalizeTenantKey(osClient)
  const normalizedDomainName = String(domainName || '').trim()
  const bareDomainUrl = normalizedDomainName && !validateTenantAccessAddress(normalizedDomainName)
    ? normalizeHttpRuntimeBase(/^https?:\/\//i.test(normalizedDomainName) ? normalizedDomainName : `${new URL(normalizedWebBase || 'https://localhost').protocol}//${normalizedDomainName}`, '租户访问地址')
    : ''
  let launchUrl = ''

  if (normalizedApiBase && normalizedWebBase) {
    const target = new URL(`${normalizedWebBase}/`)
    target.searchParams.set('ApiBase', normalizedApiBase)
    target.searchParams.set('OsClient', normalizedOsClient)
    launchUrl = target.toString()
  }

  const primaryUrl = bareDomainUrl || launchUrl
  const domainBindingStatus = String(binding?.DomainBindingStatus || '').trim() || 'NotVerified'
  // 语法合法只决定可导航地址；是否绑定/可达仍以服务端实际验证结果为准。
  const bareDomainReady = Boolean(bareDomainUrl && binding?.BareDomainReady === true && domainBindingStatus === 'Verified')
  const domainBindingRequired = typeof binding?.DomainBindingRequired === 'boolean' ? binding.DomainBindingRequired : null
  const bindingKnown = !['NotVerified', PENDING_EXTERNAL_BINDING].includes(domainBindingStatus)
  const domainBindingMessage = !bareDomainUrl
    ? '未填写独立租户访问地址，使用当前 Web/API 运行地址进入新租户。'
    : bindingKnown && binding?.DomainBindingMessage
      ? String(binding.DomainBindingMessage)
      : bareDomainReady
        ? '租户访问地址已通过服务端访问验证。'
        : '租户已创建。此结果尚未确认访问地址的绑定状态，可直接打开该地址确认。'

  return {
    LaunchUrl: launchUrl,
    Url: primaryUrl,
    PrimaryUrl: primaryUrl,
    PrimaryUrlAvailable: Boolean(primaryUrl),
    PrimaryUrlLabel: bareDomainUrl ? '租户访问地址' : '安全启动地址',
    LaunchUrlAvailable: Boolean(launchUrl),
    LaunchApiBase: normalizedApiBase,
    LaunchWebBase: normalizedWebBase,
    BareDomainUrl: bareDomainUrl,
    BareDomainReady: bareDomainReady,
    DomainBindingRequired: domainBindingRequired,
    DomainBindingStatus: domainBindingStatus,
    DomainBindingStateText: bareDomainReady ? '访问验证已通过' : bindingKnown ? '访问验证未通过' : '访问尚未验证',
    DomainBindingMessage: domainBindingMessage
  }
}
