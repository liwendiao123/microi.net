import V8 from './utils/microi.v8.js'

let appliedHostToken = ''
let iframeMaterialBackground
let materialMedia
let lastHostMaterial = 'solid'

function syncIframeMaterialBackground() {
  // micro-app iframe的body由本应用拥有；非iframe兼容模式绝不改宿主真实body。
  if (!globalThis.window || window.self === window.top || !globalThis.document?.body) return
  const body = document.body
  const support = globalThis.CSS?.supports?.('backdrop-filter', 'blur(1px)') || globalThis.CSS?.supports?.('-webkit-backdrop-filter', 'blur(1px)')
  const transparent = lastHostMaterial !== 'solid' && support && !materialMedia?.matches
  if (transparent) {
    if (!iframeMaterialBackground) iframeMaterialBackground = ['background-color','background-image'].map(property => ({property,value:body.style.getPropertyValue(property),priority:body.style.getPropertyPriority(property)}))
    body.style.setProperty('background-color','transparent','important')
    body.style.setProperty('background-image','none','important')
  } else if (iframeMaterialBackground) {
    for (const {property,value,priority} of iframeMaterialBackground) {
      if (value) body.style.setProperty(property,value,priority)
      else body.style.removeProperty(property)
    }
    iframeMaterialBackground = undefined
  }
}

export function releaseHostMaterial() {
  lastHostMaterial = 'solid'
  syncIframeMaterialBackground()
  materialMedia?.removeEventListener?.('change',syncIframeMaterialBackground)
  materialMedia = undefined
}

// 材质只消费宿主固定枚举和语义令牌；不读取父DOM，也不把宿主外观写入个人偏好。
export function applyHostMaterial(context, root = globalThis.document?.querySelector('[data-mci-ui-root="microi-platform-service"]')) {
  if (!root) return
  const tokens = context.themeTokens || {}
  const material = ['glass','frosted','liquid'].includes(tokens.material) ? tokens.material : 'solid'
  lastHostMaterial = material
  if (!materialMedia && typeof globalThis.matchMedia === 'function') {
    materialMedia = matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)')
    materialMedia.addEventListener?.('change',syncIframeMaterialBackground)
  }
  syncIframeMaterialBackground()
  root.setAttribute('data-mci-material', material)
  for (const [property,key] of [['--mci-host-material-surface','materialSurface'],['--mci-host-material-overlay','materialOverlay'],['--mci-host-material-border','materialBorder'],['--mci-host-material-blur','materialBlur'],['--mci-host-material-saturate','materialSaturate']]) {
    // Solid必须清掉上一次玻璃值，避免keep-alive页面残留半透明表面。
    if (material !== 'solid' && typeof tokens[key] === 'string' && tokens[key]) root.style.setProperty(property,tokens[key])
    else root.style.removeProperty(property)
  }
}

function normalizeToken(value) {
  return String(value || '').replace(/^Bearer\s+/i, '').trim()
}

function notifyHostTokenChanged(token, requestToken) {
  const nextToken = normalizeToken(token)
  if (!nextToken) return
  dispatch('micro-app:token', {
    token: nextToken,
    requestToken: normalizeToken(requestToken)
  })
}

export function getContext(hostData) {
  const data = hostData || window.microApp?.getData?.() || {}
  return {
    webBase: data.webBase || data.WebBase || '',
    apiBase: data.apiBase || '',
    osClient: data.osClient || '',
    token: data.token || '',
    appKey: data.appKey || '',
    version: data.version || '',
    themeColor: data.themeColor || '#409eff',
    themeMode: data.themeMode || 'light',
    themePalette: data.themePalette || data.themeTokens?.palette || 'custom',
    themeOnPrimary: data.themeOnPrimary || data.themeTokens?.onPrimary || '#ffffff',
    themePrimaryText: data.themePrimaryText || data.themeTokens?.primaryText || data.themeColor || '#409eff',
    themeColorStrong: data.themeColorStrong || data.themeTokens?.primaryStrong || data.themeColor || '#337ecc',
    themeTokens: data.themeTokens || {},
    uiDensity: data.uiDensity || data.themeTokens?.uiDensity || { scale: 100, variables: {} },
    systemStyle: data.systemStyle || 'Classic',
    systemTitle: data.systemTitle || data.systemShortTitle || data.osClient || '当前系统',
    systemShortTitle: data.systemShortTitle || '',
    fileServer: data.fileServer || '',
    isOfficialPlatform: data.isOfficialPlatform === true || Number(data.isOfficialPlatform || 0) === 1,
    disableFormMaskBlur: data.disableFormMaskBlur === true || Number(data.disableFormMaskBlur || 0) === 1,
    currentUser: data.currentUser || {},
    microRoute: data.microRoute || data.MicroRoute || data.routePath || data.RoutePath || data.route || '',
    route: data.route || {},
    dialogData: data.dialogData || data.DialogData || {},
    componentData: data.componentData || data.ComponentData || {},
    componentMode: data.componentMode || data.ComponentMode || '',
    hostViewport: data.hostViewport || data.HostViewport || { width: 0, height: 0, safeAreaBottom: 0 },
    hostCapabilities: data.hostCapabilities || data.HostCapabilities || {}
  }
}

export function subscribeContext(listener, immediate = true) {
  if (typeof listener !== 'function') return () => {}
  const microApp = window.microApp
  // 宿主可能只推送增量外观；保留完整坐标和身份，不能被 theme 事件重置为空。
  let latest = microApp?.getData?.() || {}
  const handleData = (data) => { latest = { ...latest, ...data }; const context = getContext(latest); applyHostMaterial(context); listener(context) }
  const afterShow = (event) => { if (event.detail?.appState === 'aftershow') handleData(microApp?.getData?.() || {}) }
  if (typeof microApp?.addDataListener === 'function') microApp.addDataListener(handleData)
  window.addEventListener('appstate-change', afterShow)
  if (immediate) handleData(microApp?.getData?.() || {})
  return () => { microApp?.removeDataListener?.(handleData); window.removeEventListener('appstate-change', afterShow) }
}

export function configureV8() {
  const context = getContext()
  applyHostMaterial(context)
  const contextToken = normalizeToken(context.token)
  V8.configure?.({
    apiBase: context.apiBase,
    osClient: context.osClient,
    fileServer: context.fileServer,
    appendOsClientQuery: false,
    onTokenChanged: notifyHostTokenChanged
  })
  // getData() 中的 Token 是宿主打开弹窗时的快照。只在宿主真正给出新值时
  // 覆盖一次；子应用从响应头接收的轮换 Token 必须继续作为后续请求事实源。
  if (contextToken && contextToken !== appliedHostToken) {
    appliedHostToken = contextToken
    if (normalizeToken(V8.getToken?.()) !== contextToken) V8.setToken?.(contextToken)
  }
  return V8
}

export function dispatch(type, data = {}, options = {}) {
  const payload = { type, data }
  const microApp = window.microApp
  if (options.force === true && typeof microApp?.forceDispatch === 'function') {
    microApp.forceDispatch(payload)
    return true
  }
  if (typeof microApp?.dispatch === 'function') {
    microApp.dispatch(payload)
    return true
  }
  return false
}
