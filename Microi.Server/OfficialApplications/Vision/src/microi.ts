import { createMicroiV8 } from './utils/microi.v8.js'
import deployment from '../.microi-micro-app.json'
import { resolveRuntimeEndpoint } from './runtime-endpoint.js'

const standaloneDefaults = {
  apiBase: import.meta.env.VITE_MICROI_API_BASE || deployment.apiBaseUrl,
  osClient: import.meta.env.VITE_MICROI_OSCLIENT || deployment.osClient,
} as const

export interface MicroiRouteContext {
  microRoute?: string
  microRoutePath?: string
  [key: string]: unknown
}

export type MicroiThemeMode = 'light' | 'dark'

export interface MicroiThemeTokens {
  palette: string
  onPrimary: string
  primaryText: string
  primaryStrong: string
  surface: string
  surfaceSoft: string
  textPrimary: string
  textSecondary: string
  border: string
}

export interface MicroiContext {
  apiBase: string
  osClient: string
  token: string
  menuId: string
  menuName: string
  moduleEngineKey: string
  diyTableId: string
  appKey: string
  version: string
  microRoute: string
  route: MicroiRouteContext
  themeColor: string
  themeMode: MicroiThemeMode
  themePalette: string
  themeOnPrimary: string
  themePrimaryText: string
  themeColorStrong: string
  themeTokens: MicroiThemeTokens
  systemStyle: string
  uiDensity?: { scale?: number; variables?: Record<string, string> }
}

type MicroiV8Runtime = ReturnType<typeof createMicroiV8> & {
  GetToken?: () => string
  GetSysConfig?: (refresh?: boolean) => Promise<Record<string, unknown> | null>
  Login?: (payload: Record<string, unknown>) => Promise<{ Code: number; Msg?: string; Data?: unknown }>
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function standaloneTheme() {
  const root = document.documentElement
  const styles = getComputedStyle(root)
  const mode = root.getAttribute('data-theme') === 'dark'
    || root.classList.contains('dark')
    || window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark' : 'light'
  const primary = styles.getPropertyValue('--mci-color-primary').trim()
    || styles.getPropertyValue('--el-color-primary').trim()
    || '#409eff'
  return {
    mode: mode as MicroiThemeMode,
    palette: root.getAttribute('data-mci-palette') || 'blue',
    primary,
    onPrimary: styles.getPropertyValue('--mci-text-on-primary').trim() || '#ffffff',
    primaryText: styles.getPropertyValue('--mci-color-primary-on-surface').trim() || primary,
    primaryStrong: styles.getPropertyValue('--mci-color-primary-strong').trim() || primary,
    surface: styles.getPropertyValue('--mci-bg-card').trim() || (mode === 'dark' ? '#18212b' : '#ffffff'),
    surfaceSoft: styles.getPropertyValue('--mci-bg-soft').trim() || (mode === 'dark' ? '#111820' : '#f5f7fa'),
    textPrimary: styles.getPropertyValue('--mci-text-primary').trim() || (mode === 'dark' ? '#edf2f7' : '#17202a'),
    textSecondary: styles.getPropertyValue('--mci-text-secondary').trim() || (mode === 'dark' ? '#aab5c0' : '#66727d'),
    border: styles.getPropertyValue('--mci-border-color').trim() || (mode === 'dark' ? '#34404b' : '#dce3e8'),
  }
}

function getLocalRoutePath(): string {
  const hashPath = String(window.location.hash || '').replace(/^#/, '').split('?')[0] || ''
  return hashPath.startsWith('/') ? hashPath : ''
}

export function getMicroiContext(): MicroiContext {
  const data = window.microApp?.getData?.() || {}
  const endpoint = resolveRuntimeEndpoint({host:data,runtime:window.__MICROI_RUNTIME_ENDPOINT__,injected:window.__MICROI_APP_CONTEXT__,defaults:standaloneDefaults})
  const route = data.route && typeof data.route === 'object' ? data.route as MicroiRouteContext : {}
  const permission = data.permissionContext && typeof data.permissionContext === 'object' ? data.permissionContext as Record<string, unknown> : {}
  const providedTokens = objectValue(data.themeTokens)
  const fallbackTheme = standaloneTheme()
  const themeColor = stringValue(data.themeColor) || fallbackTheme.primary
  const requestedThemeMode = stringValue(data.themeMode).toLowerCase()
  const themeMode: MicroiThemeMode = requestedThemeMode === 'dark'
    ? 'dark'
    : requestedThemeMode === 'light' ? 'light' : fallbackTheme.mode
  const themeTokens: MicroiThemeTokens = {
    palette: stringValue(providedTokens.palette) || stringValue(data.themePalette) || fallbackTheme.palette,
    onPrimary: stringValue(providedTokens.onPrimary) || stringValue(data.themeOnPrimary) || fallbackTheme.onPrimary,
    primaryText: stringValue(providedTokens.primaryText) || stringValue(data.themePrimaryText) || fallbackTheme.primaryText,
    primaryStrong: stringValue(providedTokens.primaryStrong) || stringValue(data.themeColorStrong) || fallbackTheme.primaryStrong,
    surface: stringValue(providedTokens.surface) || fallbackTheme.surface,
    surfaceSoft: stringValue(providedTokens.surfaceSoft) || fallbackTheme.surfaceSoft,
    textPrimary: stringValue(providedTokens.textPrimary) || fallbackTheme.textPrimary,
    textSecondary: stringValue(providedTokens.textSecondary) || fallbackTheme.textSecondary,
    border: stringValue(providedTokens.border) || fallbackTheme.border,
  }
  return {
    apiBase: endpoint.apiBase,
    osClient: endpoint.osClient,
    token: stringValue(data.token),
    menuId: stringValue(data.menuId) || stringValue(permission.sysMenuId),
    menuName: stringValue(data.menuName),
    moduleEngineKey: stringValue(data.moduleEngineKey) || stringValue(permission.moduleEngineKey),
    diyTableId: stringValue(data.diyTableId) || stringValue(permission.diyTableId),
    appKey: stringValue(data.appKey),
    version: stringValue(data.version),
    microRoute: stringValue(data.microRoute) || stringValue(route.microRoute) || stringValue(route.microRoutePath) || (window.microApp ? '' : getLocalRoutePath()),
    route,
    themeColor,
    themeMode,
    themePalette: themeTokens.palette,
    themeOnPrimary: themeTokens.onPrimary,
    themePrimaryText: themeTokens.primaryText,
    themeColorStrong: themeTokens.primaryStrong,
    themeTokens,
    systemStyle: stringValue(data.systemStyle) || 'Classic',
    uiDensity: objectValue(data.uiDensity || providedTokens.uiDensity),
  }
}

function safeCssToken(value: string): string {
  const token = String(value || '').trim()
  return token.length <= 128 && !/[;{}<>]/.test(token) ? token : ''
}

function colorChannels(value: string): [number, number, number] | null {
  const token = String(value || '').trim()
  const shortHex = token.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i)
  if (shortHex) return shortHex.slice(1).map(item => Number.parseInt(item + item, 16)) as [number, number, number]
  const hex = token.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
  if (hex) return hex.slice(1).map(item => Number.parseInt(item, 16)) as [number, number, number]
  const rgb = token.match(/^rgba?\(\s*([\d.]+)[, ]+\s*([\d.]+)[, ]+\s*([\d.]+)/i)
  if (!rgb) return null
  return rgb.slice(1, 4).map(item => Math.max(0, Math.min(255, Number(item)))) as [number, number, number]
}

function relativeLuminance(color: [number, number, number]): number {
  const channels = color.map(channel => {
    const normalized = channel / 255
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
  })
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722
}

function contrastRatio(first: [number, number, number], second: [number, number, number]): number {
  const firstLuminance = relativeLuminance(first)
  const secondLuminance = relativeLuminance(second)
  const lighter = Math.max(firstLuminance, secondLuminance)
  const darker = Math.min(firstLuminance, secondLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}

function accessibleOnPrimary(background: string, proposed: string): string {
  const backgroundColor = colorChannels(background)
  if (!backgroundColor) return proposed || '#ffffff'
  const proposedColor = colorChannels(proposed)
  if (proposedColor && contrastRatio(proposedColor, backgroundColor) >= 4.5) return proposed
  const black: [number, number, number] = [0, 0, 0]
  const white: [number, number, number] = [255, 255, 255]
  return contrastRatio(white, backgroundColor) >= contrastRatio(black, backgroundColor) ? '#ffffff' : '#000000'
}

export function createMicroiThemeStyles(context: MicroiContext): Record<string, string> {
  const values: Record<string, string> = {
    '--vision-primary': context.themeColor,
    '--vision-primary-strong': context.themeColorStrong,
    '--vision-primary-readable': context.themePrimaryText,
    '--vision-on-primary': accessibleOnPrimary(context.themeColor, context.themeOnPrimary),
    '--vision-surface': context.themeTokens.surface,
    '--vision-soft': context.themeTokens.surfaceSoft,
    '--vision-ink': context.themeTokens.textPrimary,
    '--vision-muted': context.themeTokens.textSecondary,
    '--vision-line': context.themeTokens.border,
  }
  // 仅复制宿主公开的几何令牌，避免刷新主题时丢失密度，也不接受任意 CSS 属性。
  for (const [name, value] of Object.entries(context.uiDensity?.variables || {})) {
    if (/^--mci-(ui-|space-|text-|touch-target)/.test(name) && typeof value === 'string') values[name] = value
  }
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, safeCssToken(value)]).filter(([, value]) => value))
}

export const microiV8 = createMicroiV8() as MicroiV8Runtime
let appliedHostToken = ''

export function configureMicroiV8(context: MicroiContext = getMicroiContext()) {
  microiV8.configure?.({
    apiBase: context.apiBase,
    osClient: context.osClient,
    onTokenChanged: (token: string, requestToken: string) => {
      window.microApp?.dispatch?.({ type: 'micro-app:token', data: { token, requestToken } })
    },
    onAuthExpired: (body: unknown) => window.dispatchEvent(new CustomEvent('microi:auth-expired', { detail: body })),
  })
  if (context.token && context.token !== appliedHostToken) {
    appliedHostToken = context.token
    microiV8.setToken?.(context.token)
  }
  return microiV8
}
