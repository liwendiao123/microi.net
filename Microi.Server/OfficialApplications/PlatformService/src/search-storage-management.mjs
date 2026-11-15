// 页面只消费固定管理协议；索引和连接均由当前租户后端决定，不接受浏览器选择器。
export const MANAGEMENT_PROTOCOL = 'MicroiSearchManagement/1'

export function consoleUrl(value) {
  if (!value) return ''
  const url = new URL(String(value))
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) throw Error('InvalidConsoleUrl')
  return url.href
}

export function readManagementResult(result) {
  if (Number(result?.Code) !== 1) throw Error('ManagementUnavailable')
  const data = result.Data
  if (data?.Protocol !== MANAGEMENT_PROTOCOL || typeof data.Configured !== 'boolean' || typeof data.Reachable !== 'boolean') throw Error('ManagementUpgradeRequired')
  return { ...data, ConsoleUrls: {
    SearchEngine: consoleUrl(data.ConsoleUrls?.SearchEngine),
    MinIO: consoleUrl(data.ConsoleUrls?.MinIO)
  } }
}

export function readIndexResult(result, tableId) {
  const data = result?.Data
  if (Number(result?.Code) !== 1 || data?.Protocol !== MANAGEMENT_PROTOCOL || data.TableId !== tableId ||
      typeof data.IndexName !== 'string' || ![true, false, null].includes(data.Exists) ||
      !(data.DocumentCount === null || Number.isSafeInteger(data.DocumentCount) && data.DocumentCount >= 0)) throw Error('IndexReadFailed')
  return data
}

export function managementReason(reason) {
  return ({ Ready: '连接正常', NotConfigured: '尚未配置搜索服务', ConfigurationInvalid: '搜索服务配置不完整',
    ConfigurationUnavailable: '暂时无法读取租户配置', ServiceUnavailable: '搜索服务暂不可用',
    IndexMissing: '尚未创建索引', IndexNotFound: '尚未创建索引', InvalidConsoleUrl: '控制台地址格式不正确' })[reason] || '状态暂不可用'
}

// 超时只结束本页等待，不宣称后台操作已取消。写请求结果未知时必须先回读再决定是否重试。
export function boundedRequest(promise, milliseconds = 15000) {
  let timer
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('RequestOutcomeUnknown')), milliseconds) })])
    .finally(() => clearTimeout(timer))
}
