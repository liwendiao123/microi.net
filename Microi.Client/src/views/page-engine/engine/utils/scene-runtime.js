// 场景仅解释声明式节点与数据路径；不执行表达式、HTML、脚本或调用方事件处理器。
const forbiddenPaths = new Set(['__proto__', 'prototype', 'constructor'])
const allowedStyles = new Set(('display position inset top right bottom left zIndex width minWidth maxWidth height minHeight maxHeight aspectRatio boxSizing overflow overflowX overflowY isolation opacity color background backgroundColor backgroundImage backgroundSize backgroundPosition backgroundRepeat border borderTop borderRight borderBottom borderLeft borderColor borderWidth borderStyle borderRadius boxShadow padding paddingTop paddingRight paddingBottom paddingLeft margin marginTop marginRight marginBottom marginLeft gap rowGap columnGap gridTemplateColumns gridTemplateRows gridColumn gridRow gridAutoFlow alignItems alignContent alignSelf justifyItems justifyContent justifySelf flex flexGrow flexShrink flexBasis flexDirection flexWrap order fontFamily fontSize fontWeight fontStyle lineHeight letterSpacing textAlign textTransform textDecoration textOverflow whiteSpace wordBreak overflowWrap objectFit objectPosition filter backdropFilter transform transformOrigin verticalAlign fill stroke strokeWidth').split(' '))
for (const key of ['backgroundClip', 'WebkitBackgroundClip', 'WebkitTextFillColor', 'maskImage', 'clipPath', 'fontVariantNumeric', 'textShadow', 'WebkitLineClamp', 'WebkitBoxOrient', 'pointerEvents', 'animationDelay', 'animationDuration']) allowedStyles.add(key)

export function scenePath(scope, path) {
  if (typeof path !== 'string' || !/^\$?[\w]+(?:\.[\w]+)*$/.test(path)) return undefined
  let value = scope
  for (const key of path.split('.')) {
    if (forbiddenPaths.has(key) || value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined
    value = value[key]
  }
  return value
}

export function sceneValue(value, scope) {
  if (typeof value !== 'string') return value
  const exact = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(value)
  if (exact) return scenePath(scope, exact[1].trim()) ?? ''
  return value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, path) => {
    const result = scenePath(scope, path.trim())
    return result === null || result === undefined || typeof result === 'object' ? '' : String(result)
  })
}

export function sceneResolve(value, scope, depth = 0) {
  if (depth > 20) return undefined
  if (Array.isArray(value)) return value.slice(0, 5000).map(item => sceneResolve(item, scope, depth + 1))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !forbiddenPaths.has(key))
    .map(([key, item]) => [key, sceneResolve(item, scope, depth + 1)]))
  return sceneValue(value, scope)
}

export function sceneStyle(node, scope, width, dark) {
  const responsive = (Array.isArray(node?.responsive) ? node.responsive : []).filter(rule => Number.isFinite(Number(rule.maxWidth)) && width <= Number(rule.maxWidth)).sort((a, b) => Number(b.maxWidth) - Number(a.maxWidth)).reduce((styles, rule) => ({ ...styles, ...rule.style }), {})
  const source = { ...node?.style, ...(dark ? node?.darkStyle : {}), ...responsive, ...(width < 1100 ? node?.tabletStyle : {}), ...(width < 768 ? node?.mobileStyle : {}) }
  const result = {}
  for (const [key, original] of Object.entries(source)) {
    const camel = key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
    if (!allowedStyles.has(camel) && !/^--(?:mci|pe)-[\w-]+$/.test(key)) continue
    const value = sceneValue(original, scope)
    // 保留渐变/透明/玻璃材质；拒绝可发起隐式请求和旧式可执行 CSS 的值。
    if (typeof value !== 'number' && typeof value !== 'string') continue
    if (typeof value === 'string' && /url\s*\(|expression\s*\(|javascript:|@import|[<>;{}]/i.test(value)) continue
    result[key.startsWith('--') ? key : camel] = value
  }
  return result
}

export function sceneLink(value) {
  if (typeof value !== 'string') return ''
  const link = value.trim()
  if (/^[\u0000-\u0020]|[\u0000-\u001f]/.test(link) || link.startsWith('//')) return ''
  if (/^\/(?!\/)|^#\//.test(link)) return link
  try {
    const url = new URL(link)
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : ''
  } catch { return '' }
}

export function sceneInstances(node, scope) {
  if (!node?.repeat) return [{ node, scope }]
  const list = scenePath(scope, node.repeat)
  if (!Array.isArray(list)) return []
  const occurrences = new Map()
  return list.slice(0, 500).map(($item, $index) => {
    const itemScope = { ...scope, $item, $index }
    const declared = typeof node.repeatKey === 'string'
      ? node.repeatKey.startsWith('$item.') ? scenePath(itemScope, node.repeatKey) : scenePath($item, node.repeatKey)
      : undefined
    const validIdentity = value => typeof value === 'string' && value !== '' || typeof value === 'number' && Number.isFinite(value)
    const stable = [declared, scenePath($item, 'Id'), scenePath($item, 'id'), scenePath($item, 'key')].find(validIdentity) ?? $index
    // 重排必须跟随业务条目身份移动 DOM，不能让所有重复节点沿用同一个设计节点 Id。
    // 数据本身包含重复 Id 时，以发生序号消歧；无稳定身份时才回退索引。
    const prefix = JSON.stringify([node.id || node.type || 'node', typeof stable, stable])
    const occurrence = occurrences.get(prefix) || 0
    occurrences.set(prefix, occurrence + 1)
    return { node: { ...node, repeat: undefined }, scope: itemScope, key: `${prefix}:${occurrence}` }
  })
}

export const sceneNodeTypes = ['block', 'grid', 'flex', 'text', 'icon', 'image', 'link', 'button', 'badge', 'metric', 'progress', 'chart', 'table', 'sparkline', 'divider']

export function sceneProgress(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : 0
}

export function sceneDockStyle(rect, viewport, height, paused = false) {
  const left = Math.max(0, rect.left), right = Math.min(viewport.width, rect.right)
  const bottom = Math.min(viewport.height, rect.bottom), top = Math.max(0, rect.top)
  const hidden = paused || right <= left || bottom <= top
  return { position: 'fixed', left: `${left}px`, width: `${Math.max(0, right-left)}px`, top: `${Math.max(top, bottom-height)}px`, bottom: 'auto', zIndex: '20', visibility: hidden ? 'hidden' : 'visible' }
}

export function sceneResponsiveViewport(root, reference = 'content', readStyle = element => getComputedStyle(element)) {
  if (!root) return { element: null, width: 0 }
  if (reference === 'scrollport') {
    let ancestor = root.parentElement
    while (ancestor) {
      // 部分卡片只声明 auto，却随内容无限撑高；它没有真实滚动范围，不能充当断点视口。
      const hasVerticalRange = ancestor.clientHeight > 0 && ancestor.scrollHeight > ancestor.clientHeight
      if (hasVerticalRange && /^(auto|scroll|overlay)$/.test(readStyle(ancestor).overflowY || '')) {
        return { element: ancestor, width: ancestor.getBoundingClientRect().width }
      }
      ancestor = ancestor.parentElement
    }
    const viewport = root.ownerDocument?.defaultView?.innerWidth
    if (Number.isFinite(viewport) && viewport > 0) return { element: root.ownerDocument.documentElement, width: viewport }
  }
  return { element: root, width: root.clientWidth || root.getBoundingClientRect().width }
}
