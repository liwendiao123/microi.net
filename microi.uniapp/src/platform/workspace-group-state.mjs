function keyOf(value) {
  return String(value || '').trim()
}

export function workspaceGroupKeys(groups = []) {
  return [...new Set((Array.isArray(groups) ? groups : [])
    .map((group) => keyOf(group && group.key))
    .filter(Boolean))]
}

export function normalizeExpandedWorkspaceGroups(expandedKeys = [], groups = []) {
  const available = new Set(workspaceGroupKeys(groups))
  return [...new Set((Array.isArray(expandedKeys) ? expandedKeys : [])
    .map(keyOf)
    .filter((key) => key && available.has(key)))]
}

export function initialExpandedWorkspaceGroups(groups = []) {
  return workspaceGroupKeys(groups)
}

export function toggleWorkspaceCategoryFilters(expanded = false) {
  return !Boolean(expanded)
}

export function toggleWorkspaceGroup(expandedKeys = [], groups = [], groupKey = '') {
  const key = keyOf(groupKey)
  const expanded = normalizeExpandedWorkspaceGroups(expandedKeys, groups)
  if (!key || !workspaceGroupKeys(groups).includes(key)) return expanded
  return expanded.includes(key)
    ? expanded.filter((item) => item !== key)
    : [...expanded, key]
}

export function expandWorkspaceGroup(expandedKeys = [], groups = [], groupKey = '') {
  const key = keyOf(groupKey)
  const expanded = normalizeExpandedWorkspaceGroups(expandedKeys, groups)
  if (!key || !workspaceGroupKeys(groups).includes(key) || expanded.includes(key)) return expanded
  return [...expanded, key]
}

export function resolveWorkspaceMenuSections(menuTree, sections) {
  const visibleMenus = new Map()
  const isVisible = (menu) => menu && Number(menu.Display ?? 1) !== 0 && Number(menu.AppDisplay ?? 1) !== 0
  const childrenOf = (menu) => {
    const children = menu._Child || menu.children
    return Array.isArray(children) ? children : []
  }
  const visit = (menus) => {
    if (!Array.isArray(menus)) return
    for (const menu of menus.filter(isVisible)) {
      visibleMenus.set(keyOf(menu.Id), menu)
      visit(childrenOf(menu))
    }
  }
  visit(menuTree)

  return Object.fromEntries(sections.flatMap(({ menuId, symbol }) => {
    const parent = visibleMenus.get(menuId)
    if (!parent || keyOf(parent.OpenType).toLowerCase() !== 'secondmenu') return []
    const items = childrenOf(parent)
      .filter((menu) => isVisible(menu) && keyOf(menu.Id) && keyOf(menu.DiyTableId) &&
        ['diy', 'workflow'].includes(keyOf(menu.OpenType).toLowerCase()))
      .sort((left, right) => Number(left.Sort || 0) - Number(right.Sort || 0))
      .map((menu) => ({ menuId: keyOf(menu.Id), title: keyOf(menu.Name) }))
    return items.length ? [[menuId, { key: menuId, menuId, symbol, title: keyOf(parent.Name), items }]] : []
  }))
}

export function positionWorkspaceMenu(anchor, viewport, dockHeight, itemCount) {
  if (!anchor?.width || !anchor.height || !viewport?.width || !itemCount) return null

  const margin = 10
  const gap = 8
  const controlsHeight = 28
  const rowHeight = 34
  const bottomPadding = 6
  const width = Math.min(itemCount === 1 ? 108 : 200, viewport.width - 2 * margin)
  const topEdge = viewport.top + margin
  const bottomEdge = viewport.bottom - dockHeight - margin
  const visibleRows = Math.min(5, Math.ceil(itemCount / 2))
  const idealHeight = controlsHeight + visibleRows * rowHeight + bottomPadding
  const below = bottomEdge - anchor.bottom - gap
  const above = anchor.top - topEdge - gap
  const opensAbove = below < idealHeight && above > below
  const height = Math.min(idealHeight, opensAbove ? above : below)
  const contentHeight = height - controlsHeight
  if (width < 1 || contentHeight < rowHeight) return null

  const center = anchor.left + anchor.width / 2
  const left = Math.max(viewport.left + margin, Math.min(center - width / 2, viewport.right - margin - width))
  const top = opensAbove ? anchor.top - gap - height : anchor.bottom + gap
  return {
    left, top, width, height, controlsHeight, contentHeight, rowHeight, bottomPadding, opensAbove,
    pointerLeft: Math.max(16, Math.min(center - left, width - 16))
  }
}

export default {
  workspaceGroupKeys,
  normalizeExpandedWorkspaceGroups,
  initialExpandedWorkspaceGroups,
  toggleWorkspaceCategoryFilters,
  toggleWorkspaceGroup,
  expandWorkspaceGroup
}
