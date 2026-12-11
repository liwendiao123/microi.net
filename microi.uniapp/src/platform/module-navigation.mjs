function text(value) {
  return String(value || '').trim()
}

function decodeRouteText(value) {
  const raw = text(value)
  try {
    return text(decodeURIComponent(raw))
  } catch {
    return raw
  }
}

export function readModuleListEntry(options = {}) {
  return {
    menuId: decodeRouteText(options.menuId),
    title: decodeRouteText(options.title)
  }
}

export function moduleEntryUrl(item) {
  if (!item) return ''
  if (item.target === 'page-engine') {
    const menuId = text(item.menuId || item.key)
    return menuId ? `/pages/page-engine/index?menuId=${encodeURIComponent(menuId)}` : ''
  }
  if (item.target === 'api-report') {
    const key = text(item.key)
    return key ? `/pages/module/api-report?key=${encodeURIComponent(key)}` : ''
  }
  const menuId = text(item.menuId || item.key)
  if (!menuId) return ''
  const title = text(item.title)
  const titleQuery = title ? `&title=${encodeURIComponent(title)}` : ''
  return `/pages/module/list?menuId=${encodeURIComponent(menuId)}${titleQuery}`
}

export function openModuleEntry(item) {
  const url = moduleEntryUrl(item)
  if (!url) return false
  uni.navigateTo({ url })
  return true
}

export default { moduleEntryUrl, openModuleEntry }
