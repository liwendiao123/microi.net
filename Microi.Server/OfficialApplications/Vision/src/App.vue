<template>
  <main
    ref="pageRoot"
    :class="['mci-page', { 'vision-runtime-ready': runtimeReady }]"
    data-mci-ui-root="microi-vision"
    :data-theme="embedded ? context.themeMode : 'dark'"
    :data-presentation="embedded ? 'embedded' : 'standalone'"
    :data-mci-palette="context.themePalette"
    :data-mci-shape="context.systemStyle"
    :data-mci-ui-density="context.uiDensity?.scale || 100"
    :style="themeStyles"
    data-testid="microservice-root"
  >
    <PublicTrialPage v-if="publicTrial" :context="context" @login="enterWorkbench" />

    <section v-else-if="auth.loading && !auth.authenticated" class="mci-auth-state" aria-live="polite">
      <span class="mci-auth-spinner" aria-hidden="true"></span>
      <div><strong>正在连接当前平台</strong><p>正在读取租户配置与登录状态…</p></div>
    </section>

    <section v-else-if="!auth.authenticated && (embedded || auth.retryable)" class="mci-auth-state" aria-live="polite">
      <div><strong>{{ embedded ? '等待平台登录态' : '暂时无法连接工作台' }}</strong><p role="alert">{{ auth.error }}</p><button type="button" @click="retryAuth">重试连接</button><button v-if="!embedded" type="button" @click="loginRequested=false">返回公开试用</button></div>
    </section>

    <form v-else-if="!auth.authenticated" class="mci-auth-card" data-testid="standalone-login" @submit.prevent="signIn">
      <div class="mci-auth-brand"><span>VISION ENGINE</span><h1>{{ applicationName }}</h1><p>使用当前平台帐号登录</p></div>
      <label><span>帐号</span><input v-model="auth.account" name="account" autocomplete="username" placeholder="请输入帐号" /></label>
      <label><span>密码</span><input v-model="auth.password" name="password" type="password" autocomplete="current-password" placeholder="请输入密码" /></label>
      <label v-if="auth.captchaEnabled"><span>验证码</span><div class="mci-captcha-row"><input v-model="auth.captchaValue" name="captcha" autocomplete="off" placeholder="请输入验证码" /><button type="button" class="mci-captcha" title="刷新验证码" @click="refreshCaptcha"><img v-if="auth.captchaImage" :src="auth.captchaImage" alt="验证码，点击刷新" /><span v-else>刷新</span></button></div></label>
      <p v-if="auth.error" class="mci-auth-error" role="alert">{{ auth.error }}</p>
      <div class="mci-auth-actions"><button type="submit" class="primary" :disabled="auth.loading">{{ auth.loading ? '登录中…' : '登录并进入' }}</button><button type="button" @click="retryAuth">重新读取配置</button></div>
      <p class="mci-auth-tip">嵌入平台菜单或应用弹窗时会安全复用宿主登录态；独立访问时才显示此登录页。</p>
      <button v-if="!embedded" type="button" @click="loginRequested=false">返回公开试用</button>
    </form>

    <template v-else>
      <nav v-if="routes.length > 1" class="mci-tabs" aria-label="微服务页面">
        <button v-for="item in routes" :key="item.path" type="button" :class="{ active: activeRoute.path === item.path }" @click="setLocalRoute(item.path)">{{ item.title }}</button>
      </nav>

      <component :is="activeRoute.component" :context="context" :route="activeRoute" :presentation="embedded ? 'embedded' : 'standalone'" />
    </template>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useMicroiAuthentication } from './auth'
import { createMicroiThemeStyles, getMicroiContext } from './microi'
import type { MicroiContext } from './microi'
import { findRoute, normalizeRoutePath, routes } from './routes'
import PublicTrialPage from './pages/PublicTrialPage.vue'
import {shouldUsePublicTrial} from './public-trial-client.js'

const applicationName = "视觉引擎"
const context = ref<MicroiContext>(getMicroiContext())
const authFlow = useMicroiAuthentication()
const auth = authFlow.state
const localRoute = ref(context.value.microRoute || routes.find(item => item.isHome)?.path || routes[0]!.path)
const activeRoute = computed(() => findRoute(localRoute.value))
const embedded = computed(() => Boolean(window.microApp))
const loginRequested=ref(false)
const publicTrial=computed(()=>shouldUsePublicTrial({embedded:embedded.value,authenticated:auth.authenticated,loginRequested:loginRequested.value}))
const runtimeReady=computed(()=>auth.authenticated||publicTrial.value)
const pageRoot = ref<HTMLElement | null>(null)
const runtimeHeight = ref('')
const themeStyles = computed(() => ({
  ...(embedded.value ? createMicroiThemeStyles(context.value) : {}),
  ...(runtimeHeight.value ? { '--vision-runtime-height': runtimeHeight.value } : {})
}))
let removeListener: (() => void) | null = null
let removeHashListener: (() => void) | null = null
let removeThemeListener: (() => void) | null = null
let runtimeHeightTimer = 0
let runtimeHeightSettleTimers: number[] = []

function syncRuntimeHeight() {
  window.clearTimeout(runtimeHeightTimer)
  runtimeHeightTimer = window.setTimeout(() => {
    const root = pageRoot.value
    if (!root || !runtimeReady.value) return
    const rootTop = Math.max(0, root.getBoundingClientRect().top)
    // 页面缩放、微前端沙箱、移动端浏览器工具栏及软键盘可能让沙箱 window、
    // 顶层 window、documentElement 与 visualViewport 使用不同坐标系。
    // 收集所有可读取的正值并取最小值，避免工作台越过宿主底部导航。
    let topViewportHeight = 0
    let parentViewportHeight = 0
    try { topViewportHeight = Math.max(0, Number(window.top?.innerHeight) || 0) } catch { /* 跨域 iframe */ }
    try { parentViewportHeight = Math.max(0, Number(window.parent?.innerHeight) || 0) } catch { /* 跨域 iframe */ }
    const viewportCandidates = [
      Number(window.innerHeight),
      Number(document.documentElement.clientHeight),
      Number(window.visualViewport?.height),
      topViewportHeight,
      parentViewportHeight
    ].filter(value => Number.isFinite(value) && value > 0)
    const viewportHeight = viewportCandidates.length ? Math.min(...viewportCandidates) : Math.max(0, rootTop + root.clientHeight)
    const hostAvailableHeight = Number.parseFloat(
      window.getComputedStyle(root).getPropertyValue('--micro-app-available-height')
    )
    const hasHostAvailableHeight = Number.isFinite(hostAvailableHeight) && hostAvailableHeight > 0
    const mobileNavigation = document.querySelector<HTMLElement>('nav[aria-label="移动端主导航"]')
    const navigationRect = mobileNavigation?.getBoundingClientRect()
    // micro-app 的沙箱 document 在部分生产宿主中看不到平台底部导航。
    // 吾码移动端主导航固定占 56px；仅嵌入且进入移动断点时使用该兜底，
    // 能读取真实导航位置时仍以实测 top 为准，独立运行不预留空白。
    const embeddedMobileBottom = (embedded.value || hasHostAvailableHeight) && window.innerWidth <= 1000
      ? rootTop + Math.max(0, (hasHostAvailableHeight ? hostAvailableHeight : viewportHeight - rootTop) - 56)
      : viewportHeight
    const measuredNavigationBottom = navigationRect
      && navigationRect.height > 0
      && navigationRect.top > rootTop
      && navigationRect.top < viewportHeight
      ? navigationRect.top
      : 0
    // 宿主响应式切换时，导航的 DOM 坐标可能短暂保留旧视口位置；宿主高度
    // 契约会更早更新。两者同时可用时取较小值，确保旧坐标不会遮挡工作台。
    const visibleBottomCandidates = [embeddedMobileBottom, measuredNavigationBottom]
      .filter(value => Number.isFinite(value) && value > rootTop)
    const visibleBottom = visibleBottomCandidates.length
      ? Math.min(...visibleBottomCandidates)
      : viewportHeight
    runtimeHeight.value = `${Math.max(320, Math.floor(visibleBottom - rootTop))}px`
  }, 0)
}

function scheduleRuntimeHeightSync() {
  runtimeHeightSettleTimers.forEach(timer => window.clearTimeout(timer))
  // 宿主导航、容器宽度和继承的高度变量并非总在同一帧稳定；短周期重算让
  // 微前端跟随宿主响应式过渡收敛，同时避免常驻轮询。
  runtimeHeightSettleTimers = [0, 120, 360, 720, 1500]
    .map(delay => window.setTimeout(syncRuntimeHeight, delay))
}

watch(runtimeReady, async ready => {
  if (!ready) return
  await nextTick()
  scheduleRuntimeHeightSync()
})

function refreshContext(data?: Record<string, unknown>) {
  context.value = { ...getMicroiContext(), ...(data || {}) } as MicroiContext
  localRoute.value = normalizeRoutePath(context.value.microRoute || context.value.route?.microRoute || context.value.route?.microRoutePath || localRoute.value)
  const hostChanged = authFlow.acceptHostContext(context.value)
  if (embedded.value && hostChanged) void authFlow.initialize(context.value)
}

function setLocalRoute(routePath: string) {
  const normalized = normalizeRoutePath(routePath)
  localRoute.value = normalized
  if (!window.microApp && window.location.hash !== '#' + normalized) window.location.hash = normalized
}

async function signIn() { await authFlow.login(context.value) }
async function enterWorkbench() { loginRequested.value = true; await authFlow.initialize(context.value) }
async function retryAuth() { await authFlow.initialize(context.value) }
async function refreshCaptcha() { await authFlow.refreshCaptcha(context.value).catch(error => { auth.error = error instanceof Error ? error.message : String(error) }) }
const handleAuthExpired = (event: Event) => { authFlow.expire(context.value, (event as CustomEvent<unknown>).detail) }
const handleAppStateChange = (event: Event) => {
  const appState = (event as CustomEvent<{ appState?: string }>).detail?.appState
  if (appState === 'aftershow') {
    refreshContext()
    scheduleRuntimeHeightSync()
  }
}

onMounted(async () => {
  refreshContext()
  if (window.microApp?.addDataListener) {
    window.microApp.addDataListener(refreshContext, true)
    removeListener = () => window.microApp?.removeDataListener?.(refreshContext)
  } else {
    const handleHashChange = () => { localRoute.value = normalizeRoutePath(getMicroiContext().microRoute || localRoute.value) }
    window.addEventListener('hashchange', handleHashChange)
    removeHashListener = () => window.removeEventListener('hashchange', handleHashChange)
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    const handleSystemThemeChange = () => refreshContext()
    media?.addEventListener?.('change', handleSystemThemeChange)
    removeThemeListener = () => media?.removeEventListener?.('change', handleSystemThemeChange)
  }
  window.addEventListener('microi:auth-expired', handleAuthExpired)
  window.addEventListener('appstate-change', handleAppStateChange)
  window.addEventListener('resize', scheduleRuntimeHeightSync)
  window.addEventListener('orientationchange', scheduleRuntimeHeightSync)
  window.visualViewport?.addEventListener('resize', scheduleRuntimeHeightSync)
  if (embedded.value) await authFlow.initialize(context.value)
  await nextTick()
  scheduleRuntimeHeightSync()
})

onUnmounted(() => {
  removeListener?.()
  removeHashListener?.()
  removeThemeListener?.()
  window.removeEventListener('microi:auth-expired', handleAuthExpired)
  window.removeEventListener('appstate-change', handleAppStateChange)
  window.removeEventListener('resize', scheduleRuntimeHeightSync)
  window.removeEventListener('orientationchange', scheduleRuntimeHeightSync)
  window.visualViewport?.removeEventListener('resize', scheduleRuntimeHeightSync)
  window.clearTimeout(runtimeHeightTimer)
  runtimeHeightSettleTimers.forEach(timer => window.clearTimeout(timer))
  authFlow.revokeCaptcha()
})
</script>

<style scoped src="./pages/monitor-theme.css"></style>
<style scoped src="./pages/console-viewport.css"></style>
