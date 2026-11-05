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
const apiApplicationEntry = /^\/?micro-app\/(?:v3(?:\/|$)|[^/]+\/[^/]+\/index\.html(?:[?#]|$))/i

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

function hasExplicitHistoricalSelection(url) {
  // 历史选择是资源身份，不能当作缓存参数删除后悄悄打开当前版本。
  return [...url.searchParams].some(([key, value]) =>
    /^(?:version|versionno|versionid|appversion|buildversion|buildversionno|buildversionid|storeversionid|release|releaseid|request|requestid)$/i.test(key)
    || (/^v$/i.test(key) && /^v?\d+(?:\.\d+){1,3}$/i.test(value)))
}

function publicCurrentAuthority(application, runtime) {
  // 公开性和应用身份来自目录的权威投影，不凭 URL、AppId 或旧 AppType 猜公开入口。
  const api = publicApiBase(runtime)
  const tenant = String(runtime?.osClient || '').trim().toLowerCase()
  const appKey = String(application.AppKey || application.appKey || '').trim().toLowerCase()
  const type = String(application.ApplicationType || '').trim().toLowerCase()
  const isPublic = String(application.IsPublic ?? application.isPublic ?? '').trim().toLowerCase()
  if (!api || !/^[a-z0-9_-]+$/.test(tenant) || !/^[a-z][a-z0-9_-]{1,79}$/.test(appKey)
    || !['web', 'uniapp', 'microservice'].includes(type) || !['1', 'true'].includes(isPublic)) return null
  return { api, tenant, appKey }
}

function canonicalCurrentUrl(url, authority) {
  url.protocol = authority.api.protocol
  url.host = authority.api.host
  url.pathname = `${authority.api.pathname.replace(/\/+$/, '')}/micro-app/${encodeURIComponent(authority.tenant)}/${encodeURIComponent(authority.appKey)}/index.html`
}

function trustedApplicationRoute(url, runtime) {
  // 只识别当前 API/文件源自己的路径；外部来源不能借相同路径被提升为当前租户。
  const alias = new URL(resolveOfficialPublicFileAlias(url.href))
  for (const value of [runtime?.apiBase, resolveOfficialPublicFileAlias(String(runtime?.fileServer || '').trim())]) {
    let source
    try { source = new URL(value) } catch { continue }
    if (alias.origin !== source.origin || url.username || url.password) continue
    const prefix = source.pathname.replace(/\/+$/, '')
    return prefix && url.pathname.startsWith(prefix + '/') ? url.pathname.slice(prefix.length) : url.pathname
  }
  return null
}

function normalizeProjectedApplicationEntry(url, applicationKey, runtime, authority) {
  const fileServer = resolveOfficialPublicFileAlias(String(runtime?.fileServer || '').trim())
  let source
  try { source = new URL(fileServer) } catch { return null }
  const alias = new URL(resolveOfficialPublicFileAlias(url.href))
  if (alias.origin !== source.origin || url.username || url.password) return null
  const prefix = source.pathname.replace(/\/+$/, '')
  const objectPath = prefix && url.pathname.startsWith(prefix + '/') ? url.pathname.slice(prefix.length) : url.pathname
  const match = objectPath.match(/^\/([^/]+)\/micro-app\/([^/]+)\/index\.html$/i)
  if (!match) return null
  let tenant, pathAppKey
  try { tenant = decodeURIComponent(match[1]); pathAppKey = decodeURIComponent(match[2]) } catch { return false }
  const expectedTenant = String(runtime?.osClient || '').trim()
  if (applicationKey && pathAppKey.toLowerCase() !== applicationKey) return false
  if (expectedTenant && tenant.toLowerCase() !== expectedTenant.toLowerCase()) return false
  if (!authority) return null
  if (!/^[a-z0-9_-]+$/i.test(tenant) || !/^[a-z0-9_-]+$/i.test(pathAppKey)) return false
  // 只把同源、同租户、同应用的已声明公开永久入口交给原生解析器；
  // Ready/源权限/副本健康均由后端验证，官网不拼 NAS 前缀、不复制文件。
  canonicalCurrentUrl(url, authority)
  return true
}

function normalizeCurrentApiApplicationEntry(url, applicationKey, runtime, authority) {
  const route = trustedApplicationRoute(url, runtime)
  const match = route?.match(/^\/micro-app\/([^/]+)\/([^/]+)\/index\.html$/i)
  if (!match || !authority) return null
  let tenant, appKey
  try { tenant = decodeURIComponent(match[1]); appKey = decodeURIComponent(match[2]) } catch { return false }
  if (tenant.toLowerCase() !== authority.tenant || appKey.toLowerCase() !== applicationKey) return false
  canonicalCurrentUrl(url, authority)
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
  if (apiApplicationEntry.test(candidate.value)) {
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

function normalizeProtocolV3ApplicationEntry(url, applicationKey, runtime, authority) {
  const route = trustedApplicationRoute(url, runtime)
  const match = route?.match(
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

  // 只有当前公开目录回读的完整坐标才提升为 canonical；未知记录继续保留旧入口。
  if (authority) {
    canonicalCurrentUrl(url, authority)
    return true
  }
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
      url.pathname = `${apiUrl.pathname.replace(/\/+$/, '')}${url.pathname}`
    } catch (_) {
      return false
    }
  }
  return true
}

function canonicalStableUrl(candidate, baseUrl, runtime, applicationKey, authority) {
  const value = candidate.value
  let url
  try {
    // 平台相对 API 地址以 ApiBase 为根，不能让开头的 / 丢掉反向代理前缀。
    const relativeValue = apiApplicationEntry.test(value) ? value.replace(/^\/+/, '') : value
    url = new URL(relativeValue, candidateBaseUrl(candidate, baseUrl, runtime))
  } catch (_) {
    return ''
  }
  if (!['http:', 'https:'].includes(url.protocol)) return ''
  // 签名和明确旧版本属于原资源身份；不能删掉鉴权参数或换成 current。
  if (isSignedResourceUrl(url)) return url.href
  // release/request 地址没有通用的“当前版本”推导规则，只能跳过并继续尝试
  // 其它稳定或旧字段；禁止把一次发布任务产物暴露为官网长期入口。
  if (immutableReleasePath.test(url.pathname)) return ''
  if (legacyVersionSegment.test(url.pathname) || hasExplicitHistoricalSelection(url)) return url.href
  if (immutableVersionPath.test(url.pathname)) return ''
  // URL 解析会先折叠点段；这种输入不能再被提升为可信当前入口。
  if (/\\|%(?:2e|2f|5c)|\/\.{1,2}(?:\/|$)/i.test(value)) return url.href
  const projected = normalizeProjectedApplicationEntry(url, applicationKey, runtime, authority)
  if (projected === false) return ''
  const current = normalizeCurrentApiApplicationEntry(url, applicationKey, runtime, authority)
  if (current === false) return ''
  const protocolV3 = normalizeProtocolV3ApplicationEntry(url, applicationKey, runtime, authority)
  if (protocolV3 === false) return ''
  normalizePublishedWebEntry(url, applicationKey, runtime)
  for (const key of ['v', 'version', 'release', 'request', 'requestId', 'apiBase', 'OsClient', 'osClient']) {
    url.searchParams.delete(key)
  }
  return resolveOfficialPublicFileAlias(url.href)
}

export function resolveStableApplicationEntry(application = {}, baseUrl = 'https://microi.net', runtime = {}) {
  const applicationKey = String(
    application.AppKey || application.appKey || application.AppId || application.appId || application.Key || application.key || ''
  ).trim().toLowerCase()
  const tenant = String(runtime.osClient || '').trim().toLowerCase()
  // 官网公开目录已在服务端过滤私有项；旧目录不投影 IsPublic，仍按已声明
  // URL 兼容。若调用方明确带回私有或其它来源租户，绝不据 AppKey 构造公开入口。
  const isPublic = application.IsPublic ?? application.isPublic
  if (isPublic !== undefined && isPublic !== null && String(isPublic).trim() !== ''
    && !['1', 'true'].includes(String(isPublic).trim().toLowerCase())) return ''
  for (const source of [application.SourceTenant, application.OsClient]) {
    if (source && tenant && String(source).trim().toLowerCase() !== tenant) return ''
  }
  const authority = publicCurrentAuthority(application, runtime)
  for (const candidate of applicationUrlCandidates(application)) {
    const stableUrl = canonicalStableUrl(candidate, baseUrl, runtime, applicationKey, authority)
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
