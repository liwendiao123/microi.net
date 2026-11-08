const BATCH_ENGINE = 'mci-module-presentation-stats'

function readObject(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch (error) { return {} }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function homeAppBadgeRequests(items) {
  const requests = new Map()
  for (const item of items) {
    const menu = item.menu || {}
    const config = readObject(menu.MenuBadgeConfig)
    const menuId = String(item.menuId || '').trim()
    const enabled = menu.MenuBadgeEnabled ?? config.Enabled ?? config.enabled
    const engineKey = String(menu.MenuBadgeApiEngineKey || config.ApiEngineKey || config.apiEngineKey || '').trim()
    if (!menuId || ![true, 1, '1', 'true'].includes(enabled) || !engineKey || requests.has(menuId)) continue
    requests.set(menuId, {
      menuId,
      engineKey,
      valuePath: String(config.ValuePath || config.valuePath || 'Data.Value'),
      params: readObject(config.ParamMap || config.paramMap || config.Params || config.params)
    })
  }
  return [...requests.values()]
}

function readCount(response, valuePath) {
  if (Number(response?.Code) !== 1 || response.Data?.Denied) return 0
  const value = valuePath.split('.').reduce((source, key) =>
    source && Object.prototype.hasOwnProperty.call(source, key) ? source[key] : undefined, response)
  const data = response.Data
  if (value === undefined && !['Data.Value', 'Data.Count'].includes(valuePath)) return 0
  const count = value === undefined ? data?.Count ?? data?.Value ?? data : value
  if (typeof count !== 'number' && typeof count !== 'string') return 0
  const number = Number(count)
  return Number.isInteger(number) && number > 0 ? number : 0
}

export async function loadHomeAppBadges(requests, osClient, run) {
  const badges = Object.create(null)
  const payload = (request) => ({
    ...request.params,
    _SysMenuId: request.menuId,
    SysMenuId: request.menuId,
    OsClient: osClient,
    ValueOnly: ['Data.Value', 'Data.Count'].includes(request.valuePath)
  })
  const setBadge = (request, response) => {
    const count = readCount(response, request.valuePath)
    if (count) badges[request.menuId] = count > 99 ? '99+' : String(count)
  }
  const query = async (key, params) => {
    try { return await run(key, params) } catch (error) { return null }
  }
  const loadOne = async (request) => {
    setBadge(request, await query(request.engineKey, payload(request)))
  }
  const batch = requests.filter(request => request.engineKey.toLowerCase() === BATCH_ENGINE)
  const jobs = requests.filter(request => !batch.includes(request)).map(request => () => loadOne(request))
  if (batch.length === 1) jobs.unshift(() => loadOne(batch[0]))
  if (batch.length > 1) {
    jobs.unshift(async () => {
      const result = await query(batch[0].engineKey, { OsClient: osClient, MenuRequests: batch.map(payload) })
      if (Number(result?.Code) !== 1) return
      const menus = result.Data?.Menus
      if (!menus || typeof menus !== 'object') {
        // 旧版本统计接口仍使用单菜单协议。
        for (const request of batch) await loadOne(request)
        return
      }
      for (const request of batch) {
        const data = menus[request.menuId] ?? menus[request.menuId.toLowerCase()]
        setBadge(request, { Code: 1, Data: data })
      }
    })
  }
  // 自定义接口按原有单菜单协议执行，限制同时在途的统计请求。
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, async () => {
    while (cursor < jobs.length) await jobs[cursor++]()
  }))
  return badges
}
