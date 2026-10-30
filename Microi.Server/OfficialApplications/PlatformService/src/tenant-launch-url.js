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

export function buildTenantLaunchProjection({ apiBase, webBase, osClient, domainName }) {
  const normalizedApiBase = normalizeHttpRuntimeBase(apiBase, 'ApiBase')
  const normalizedWebBase = normalizeHttpRuntimeBase(webBase, 'WebBase')
  const normalizedOsClient = normalizeTenantKey(osClient)
  const normalizedDomainName = String(domainName || '').trim()
  const bareDomainUrl = normalizedDomainName && !validateTenantAccessAddress(normalizedDomainName)
    ? (/^https?:\/\//i.test(normalizedDomainName) ? normalizedDomainName : `${new URL(normalizedWebBase || 'https://localhost').protocol}//${normalizedDomainName}`)
    : ''
  let launchUrl = ''

  if (normalizedApiBase && normalizedWebBase) {
    const target = new URL(`${normalizedWebBase}/`)
    target.searchParams.set('ApiBase', normalizedApiBase)
    target.searchParams.set('OsClient', normalizedOsClient)
    launchUrl = target.toString()
  }

  return {
    LaunchUrl: launchUrl,
    Url: launchUrl,
    LaunchUrlAvailable: Boolean(launchUrl),
    LaunchApiBase: normalizedApiBase,
    LaunchWebBase: normalizedWebBase,
    BareDomainUrl: bareDomainUrl,
    BareDomainReady: false,
    DomainBindingRequired: true,
    DomainBindingStatus: PENDING_EXTERNAL_BINDING,
    DomainBindingMessage: '该访问地址目前仅完成租户登记；请另行配置对应域名或 IP、端口的 Web 网关，验证通过前使用安全启动地址。'
  }
}
