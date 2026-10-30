import { buildApplicationLaunchUrl } from './uniapp-preview-mode.js'
import { normalizeUploadPath, resolveOfficialPublicFileAlias } from './upload-resource-url.js'

// 新字段排在前面，后续字段仅用于兼容旧商城记录。版本、发布任务字段
// 故意不在候选集合中，避免首页、应用广场和详情页各自选中不同历史产物。
const experienceUrlFields = Object.freeze([
  'StablePreviewUrl',
  'StableUrl',
  'ExperienceUrl',
  'LaunchUrl',
  'PublicUrl',
  'PublicPublishPath',
  'PreviewUrl',
  'AppUrl',
  'H5Url',
  'Url'
])

const immutableReleasePath = /\/(?:releases?|requests?)(?:\/|$)/i
const immutableVersionPath = /\/versions?(?:\/|$)/i
const legacyVersionSegment = /\/versions\/v?\d+(?:\.\d+){0,3}(?=\/)/i

function publicApiBase(runtime) {
  try {
    const url = new URL(String(runtime?.apiBase || '').trim())
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null
    return url
  } catch { return null }
}

function isSignedResourceUrl(url) {
  return [...url.searchParams.keys()].some(key => /^(?:signature|expires|ossaccesskeyid|token|x-oss-.+|x-amz-.+)$/i.test(key))
}

function normalizeProjectedApplicationEntry(url, applicationKey, applicationType, runtime) {
  const fileServer = resolveOfficialPublicFileAlias(String(runtime?.fileServer || '').trim())
  let source
  try { source = new URL(fileServer) } catch { return null }
  const alias = new URL(resolveOfficialPublicFileAlias(url.href))
  if (alias.origin !== source.origin || url.username || url.password) return null
  const match = url.pathname.match(/^\/([^/]+)\/micro-app\/([^/]+)\/index\.html$/i)
  if (!match) return null
  let tenant, pathAppKey
  try { tenant = decodeURIComponent(match[1]); pathAppKey = decodeURIComponent(match[2]) } catch { return false }
  const expectedTenant = String(runtime?.osClient || '').trim()
  if (applicationKey && pathAppKey.toLowerCase() !== applicationKey) return false
  if (expectedTenant && tenant.toLowerCase() !== expectedTenant.toLowerCase()) return false
  const api = publicApiBase(runtime)
  if (!api || !expectedTenant || !applicationKey || !['web', 'uniapp', 'microservice'].includes(applicationType)) return null
  if (!/^[a-z0-9_-]+$/i.test(tenant) || !/^[a-z0-9_-]+$/i.test(pathAppKey)) return false
  // 只把同源、同租户、同应用的已声明公开永久入口交给原生解析器；
  // Ready/源权限/副本健康均由后端验证，官网不拼 NAS 前缀、不复制文件。
  url.protocol = api.protocol
  url.host = api.host
  url.pathname = `${api.pathname.replace(/\/+$/, '')}/micro-app/${encodeURIComponent(tenant)}/${encodeURIComponent(pathAppKey)}/index.html`
  return true
}

function applicationUrlCandidates(application) {
  const valuesByKey = new Map(
    Object.keys(application || {}).map(key => [String(key).toLowerCase(), application[key]])
  )
  return experienceUrlFields
    .map(field => ({ field, value: normalizeUploadPath(valuesByKey.get(field.toLowerCase())) }))
    .filter(candidate => candidate.value)
}

function candidateBaseUrl(candidate, baseUrl, runtime) {
  const fileServer = resolveOfficialPublicFileAlias(String(runtime?.fileServer || '').trim())
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(candidate.value)) return baseUrl
  // v3 StableResolverPath 是 API 路由，并不是对象存储中的文件键。
  if (/^\/?micro-app\/v3(?:\/|$)/i.test(candidate.value)) {
    return `${String(runtime?.apiBase || baseUrl).replace(/\/+$/, '')}/`
  }
  if (!fileServer) return baseUrl
  const isPublishedAsset = candidate.field === 'PublicPublishPath'
    || /(?:^|\/)(?:ai-app-publish|micro-app)(?:\/|$)/i.test(candidate.value)
  return isPublishedAsset ? `${fileServer.replace(/\/+$/, '')}/` : baseUrl
}

function normalizePublishedWebEntry(url, applicationKey, runtime) {
  const match = url.pathname.match(/^\/(?:([^/]+)\/)?ai-app-publish\/([^/]+)(?:\/index\.html|\/)?$/i)
  if (!match) return

  let [, tenant, pathAppKey] = match
  try {
    if (applicationKey && decodeURIComponent(pathAppKey).toLowerCase() !== applicationKey) return
  } catch (_) {
    return
  }

  // 早期发布记录可能省略 HDFS 租户目录，并只保存目录 URL；对象存储对
  // 目录 URL 返回的是默认彩蛋页而不是应用。官网已知当前来源租户，因此
  // 只对 ai-app-publish 的精确应用根补齐租户段和 index.html。
  tenant = tenant || String(runtime?.osClient || '').trim().toLowerCase()
  const tenantPrefix = tenant ? `${encodeURIComponent(tenant)}/` : ''
  url.pathname = `/${tenantPrefix}ai-app-publish/${pathAppKey}/index.html`
}

function normalizeProtocolV3ApplicationEntry(url, applicationKey, runtime) {
  const match = url.pathname.match(
    /^\/micro-app\/v3\/tenants\/([^/]+)\/kinds\/([^/]+)\/apps\/([^/]+)\/assets\/index\.html$/i
  )
  if (!match) return null

  let pathAppKey
  try {
    pathAppKey = decodeURIComponent(match[3]).trim().toLowerCase()
  } catch (_) {
    return false
  }
  if (applicationKey && pathAppKey !== applicationKey) return false

  let tenant
  try {
    tenant = decodeURIComponent(match[1]).trim().toLowerCase()
    const expectedTenant = String(runtime?.osClient || '').trim().toLowerCase()
    if (expectedTenant && expectedTenant !== tenant) return false
  } catch (_) {
    return false
  }
  if (!tenant || !pathAppKey) return false

  url.pathname = `/micro-app/v3/tenants/${encodeURIComponent(tenant)}/kinds/runtime/apps/${encodeURIComponent(pathAppKey)}/assets/index.html`
  const apiBase = String(runtime?.apiBase || '').trim()
  if (apiBase) {
    try {
      const apiUrl = new URL(apiBase)
      if (apiUrl.protocol !== 'https:' || apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash) return false
      url.protocol = apiUrl.protocol
      url.host = apiUrl.host
      url.username = apiUrl.username
      url.password = apiUrl.password
    } catch (_) {
      return false
    }
  }
  return true
}

function canonicalStableUrl(candidate, baseUrl, runtime, applicationKey, applicationType) {
  const value = candidate.value
  let url
  try {
    url = new URL(value, candidateBaseUrl(candidate, baseUrl, runtime))
  } catch (_) {
    return ''
  }
  if (!['http:', 'https:'].includes(url.protocol)) return ''
  // 签名和明确旧版本属于原资源身份；不能删掉鉴权参数或换成 current。
  if (isSignedResourceUrl(url) || legacyVersionSegment.test(url.pathname)) return url.href
  // release/request 地址没有通用的“当前版本”推导规则，只能跳过并继续尝试
  // 其它稳定或旧字段；禁止把一次发布任务产物暴露为官网长期入口。
  if (immutableReleasePath.test(url.pathname)) return ''
  if (immutableVersionPath.test(url.pathname)) return ''
  const projected = normalizeProjectedApplicationEntry(url, applicationKey, applicationType, runtime)
  if (projected === false) return ''
  const protocolV3 = normalizeProtocolV3ApplicationEntry(url, applicationKey, runtime)
  if (protocolV3 === false) return ''
  normalizePublishedWebEntry(url, applicationKey, runtime)
  for (const key of ['v', 'version', 'release', 'request', 'requestId', 'apiBase', 'OsClient', 'osClient']) {
    url.searchParams.delete(key)
  }
  return resolveOfficialPublicFileAlias(url.href)
}

export function resolveStableApplicationEntry(application = {}, baseUrl = 'https://microi.net', runtime = {}) {
  const applicationKey = String(
    application.AppKey || application.AppId || application.appKey || application.appId || application.Key || application.key || ''
  ).trim().toLowerCase()
  const applicationType = String(application.ApplicationType || application.AppType || '').trim().toLowerCase()
  const tenant = String(runtime.osClient || '').trim().toLowerCase()
  // 官网公开目录已在服务端过滤私有项；旧目录不投影 IsPublic，仍按已声明
  // URL 兼容。若调用方明确带回私有或其它来源租户，绝不据 AppKey 构造公开入口。
  const isPublic = application.IsPublic ?? application.isPublic
  if (isPublic !== undefined && isPublic !== null && String(isPublic).trim() !== ''
    && !['1', 'true'].includes(String(isPublic).trim().toLowerCase())) return ''
  for (const source of [application.SourceTenant, application.OsClient]) {
    if (source && tenant && String(source).trim().toLowerCase() !== tenant) return ''
  }
  for (const candidate of applicationUrlCandidates(application)) {
    const stableUrl = canonicalStableUrl(candidate, baseUrl, runtime, applicationKey, applicationType)
    if (stableUrl) return stableUrl
  }
  return ''
}

export function resolveApplicationExperienceUrl(application = {}, windowLike, runtime = {}) {
  const baseUrl = String(runtime.baseUrl || windowLike?.location?.origin || 'https://microi.net')
  const stableUrl = resolveStableApplicationEntry(application, baseUrl, runtime)
  if (!stableUrl) return ''
  return buildApplicationLaunchUrl({
    ...application,
    AppKey: application.AppKey || application.AppId || application.appKey || application.key || '',
    ApplicationType: application.ApplicationType || application.AppType || '',
    Name: application.Name || application.AppName || ''
  }, stableUrl, windowLike)
}

// 保留旧导出，供既有调用方逐步迁移；行为已统一委托给稳定入口解析器。
export function withPreviewVersion(previewUrl, application = {}, baseUrl = 'https://microi.net', runtime = {}) {
  return resolveStableApplicationEntry({ ...application, PreviewUrl: previewUrl }, baseUrl, runtime)
}
