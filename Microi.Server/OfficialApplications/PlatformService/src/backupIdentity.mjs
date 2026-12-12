const clientKey = /^[A-Za-z0-9._-]{1,100}$/
const normal = value => typeof value === 'string' ? value.trim().toLowerCase() : ''

function tenantNames(record, catalog, runtime) {
  const names = new Map()
  const type = normal(runtime?.OsClientType)
  const network = normal(runtime?.OsClientNetwork)
  // 同一 OsClient 可能跨网络重名。旧记录缺运行坐标时保留键，不能借用别处的租户名。
  if (!type || !network || type !== normal(record?.RuntimeOsClientType) ||
      network !== normal(record?.RuntimeOsClientNetwork) || !Array.isArray(catalog)) return names
  for (const item of catalog) {
    if ((item?.OsClientType && normal(item.OsClientType) !== type) ||
        (item?.OsClientNetwork && normal(item.OsClientNetwork) !== network)) continue
    const key = normal(item?.OsClient)
    const name = typeof item?.Name === 'string' ? item.Name.trim() : ''
    if (!clientKey.test(key) || !name) continue
    names.set(key, names.has(key) && names.get(key) !== name ? '' : name)
  }
  return names
}

function selection(value, tenant) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return [] }
  }
  if (!Array.isArray(value)) return []
  const selected = new Map()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const key = item.trim()
    if (clientKey.test(key) && key !== '...' && !selected.has(normal(key))) selected.set(normal(key), tenant(key))
  }
  return [...selected.values()]
}

// DatabaseBackupService 的日志只在以下三类行提供实际库名。失败详情可能含连接信息，绝不作为名称返回。
function logIdentity(line) {
  const timestamp = /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] /.exec(line)
  if (!timestamp) return ''
  const text = line.slice(timestamp[0].length)
  return /^开始备份 (.+)（\d+\/\d+）。$/.exec(text)?.[1] ||
    /^完成 (.+)：\d+ 张表，\d+ 行。$/.exec(text)?.[1] ||
    /^(.+?\]) 备份失败：/.exec(text)?.[1] || ''
}

export function describeBackup(record, tenantCatalog, runtime) {
  const names = tenantNames(record, tenantCatalog, runtime)
  const tenant = osClient => ({ osClient, name: names.get(normal(osClient)) || '' })
  const selected = selection(record?.SelectedOsClients, tenant)
  const observed = new Map()
  const log = typeof record?.Log === 'string' ? record.Log : ''
  let incomplete = log.includes('[较早日志已截断]')

  function collect(text) {
    if (!text || typeof text !== 'string') return
    // 仅接受显示名格式。拒绝连接串、文件路径、任意提示和异常消息。
    const match = /^([\p{L}\p{M}\p{N} _.$-]{1,64}) \[([a-zA-Z0-9._,-]{1,508})\]$/u.exec(text)
    if (!match || !match[1].trim()) return
    const keys = match[2].split(',')
    const truncated = keys[keys.length - 1] === '...'
    if (truncated) keys.pop()
    if (!keys.length || keys.length > 5 || keys.some(key => key === '...' || !clientKey.test(key))) return
    // 实际去重由服务端按主机、端口和库名执行；不同租户可能各自使用同名数据库。
    const name = match[1].trim()
    const identity = `${name}[${keys.map(normal).join(',')}]`
    observed.set(identity, { name, tenants: keys.map(tenant), truncated })
    if (truncated) incomplete = true
  }

  for (const line of log.split(/\r?\n/)) collect(logIdentity(line))
  collect(record?.CurrentDatabase)
  const databases = [...observed.values()]
  // 指定的范围仅代表计划，不能据此推断导出结果，尤其是排队中、失败或截断的记录。
  if (!databases.length || Number(record?.TotalDatabases) > databases.length) incomplete = true
  return { databases, selected, incomplete }
}
