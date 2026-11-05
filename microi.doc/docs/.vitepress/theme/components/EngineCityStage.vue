<template>
  <section ref="host" class="engine-city-stage" :data-theme="isDark ? 'dark' : 'light'" aria-label="吾码引擎之城：三维技术架构导览">
    <iframe v-if="activate" ref="frame" :src="entry" title="吾码 · 引擎之城：六大街区、119 栋可进入建筑、48 项引擎能力与馆内三维文档牌" allow="fullscreen" allowfullscreen @load="sendTheme" />
    <div v-else class="engine-city-placeholder"><span>MICROI · ENGINE CITY</span><strong>一座城，读懂吾码技术架构</strong><p>{{ entryError || '48 座能力地标 · 140 项功能 · AI 低代码 · V8 · 全端交付' }}</p><button v-if="entryError" type="button" :disabled="entryLoading" @click="activateEntry">重试</button></div>
  </section>
</template>

<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { useData } from 'vitepress'
import { resolveStableApplicationEntry } from '../utils/app-preview-url.js'
import { OFFICIAL_MICROI_API_BASE } from '../utils/site-api-base.js'
const { isDark } = useData()
const appKey = 'microi-engine-city'
const apiBase = OFFICIAL_MICROI_API_BASE
const currentPath = '/micro-app/v3/tenants/itdos/kinds/runtime/apps/' + appKey + '/assets/index.html'
const projectedPath = '/micro-app/itdos/' + appKey + '/index.html'
const entry = ref(''), entryError = ref(''), entryLoading = ref(false)
const host = ref(null), frame = ref(null), activate = ref(false)
let observer, requestController, disposed = false, entryOrigin = ''
function sendTheme() {
  if (entryOrigin) frame.value?.contentWindow?.postMessage({ type: 'microi-engine-city:theme', theme: isDark.value ? 'dark' : 'light' }, entryOrigin)
}
function receiveTheme(event) {
  // 最终入口来自官方 current resolver 的 HTTPS HEAD；不信任消息自报来源。
  if (!entryOrigin || event.origin !== entryOrigin || event.source !== frame.value?.contentWindow) return
  if (event.data?.type === 'microi-engine-city:theme-ready') { sendTheme(); return }
  if (event.data?.type !== 'microi-engine-city:theme-change' || !['light', 'dark'].includes(event.data.theme)) return
  const dark = event.data.theme === 'dark'
  if (isDark.value !== dark) isDark.value = dark
}
function verifiedEntryTarget(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('InvalidEntryTarget')
  const sourcePath = '/itdos/micro-app/' + appKey + '/index.html'
  const replicaPath = /^\/[a-zA-Z0-9._-]+\/_microi-hotspot\/public\/v2\/itdos\/microi-engine-city\/[a-f0-9]{64}\/[a-f0-9]{32}\/index\.html$/
  const releasePath = /^\/microi\/application-assets\/v3\/tenants\/itdos\/kinds\/runtime\/apps\/microi-engine-city\/releases\/[a-zA-Z0-9._-]+\/requests\/[a-f0-9]{64}\/assets\/index\.html$/
  // 固定入口现在直接返回 HTML；只接受当前官方 API 的同应用精确入口，不扩大外部来源。
  const canonicalCurrent = url.origin === new URL(apiBase).origin && url.pathname === projectedPath
  if (!canonicalCurrent && url.pathname !== currentPath && url.pathname !== sourcePath && !replicaPath.test(url.pathname) && !releasePath.test(url.pathname)) throw new Error('InvalidEntryTarget')
  return url
}
async function activateEntry() {
  if (disposed || entryLoading.value || activate.value) return
  entryLoading.value = true; entryError.value = ''
  const controller = new AbortController()
  requestController = controller
  const timeout = setTimeout(() => controller.abort(), 10000)
  try {
    // 与官网应用详情相同的公开目录入口，拒绝私有、跨租户和历史版本替换。
    const response = await fetch(apiBase + '/apiengine/official_ai_apps?OsClient=iTdos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
      redirect: 'error', signal: controller.signal,
      body: JSON.stringify({ ExactAppKey: appKey, PageIndex: 1, PageSize: 1 })
    })
    if (!response.ok) throw new Error('PublicApplicationUnavailable')
    const result = await response.json()
    const app = result.Code === 1 && Array.isArray(result.Data) && result.Data.length === 1 ? result.Data[0] : null
    if (!app || String(app.AppKey || app.AppId || '') !== appKey
      || !['MicroService', 'Web'].includes(String(app.ApplicationType || app.AppType || ''))) throw new Error('PublicApplicationUnavailable')
    const stable = resolveStableApplicationEntry(app, window.location.origin, {
      apiBase, osClient: 'iTdos', fileServer: String(result.DataAppend?.FileServer || '')
    })
    const current = new URL(stable)
    if (current.origin !== new URL(apiBase).origin || ![currentPath, projectedPath].includes(current.pathname)) throw new Error('CurrentApplicationRequired')
    current.search = ''; current.hash = ''
    // 只读入口响应头，取得受控重定向后的 origin；不读取 GLB 或模型正文。
    const head = await fetch(current.href, { method: 'HEAD', credentials: 'omit', cache: 'no-store',
      redirect: 'follow', signal: controller.signal })
    if (!head.ok) throw new Error('ApplicationEntryUnavailable')
    const target = verifiedEntryTarget(head.url)
    target.searchParams.set('theme', isDark.value ? 'dark' : 'light')
    if (disposed || controller.signal.aborted) return
    entryOrigin = target.origin; entry.value = target.href; activate.value = true
  } catch (_) {
    if (!disposed) entryError.value = '三维城市暂时无法载入，请重试'
  } finally {
    clearTimeout(timeout)
    if (requestController === controller) requestController = null
    if (!disposed) entryLoading.value = false
  }
}
watch(isDark, sendTheme, { flush: 'post' })
onMounted(() => {
  window.addEventListener('message', receiveTheme)
  observer = new IntersectionObserver(([item]) => { if (item.isIntersecting) {
    observer.disconnect(); void activateEntry()
  } }, { rootMargin: '240px' })
  if (host.value) observer.observe(host.value)
})
onBeforeUnmount(() => {
  disposed = true; requestController?.abort(); observer?.disconnect()
  window.removeEventListener('message', receiveTheme)
})

</script>

<style scoped>
.engine-city-stage{width:min(1440px,calc(100% - 48px));height:clamp(620px,46vw,720px);margin:24px auto 0;border:1px solid rgba(113,187,224,.28);border-radius:22px;overflow:hidden;background:#061529;box-shadow:0 28px 80px #0003;isolation:isolate}
.engine-city-stage iframe{display:block;width:100%;height:100%;border:0;color-scheme:dark}
.engine-city-placeholder{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#e1f8ff;background:radial-gradient(ellipse at center,#153c61,#061529 70%);text-align:center;padding:30px}
.engine-city-placeholder span{font-size:12px;letter-spacing:4px;color:#75bdd9}.engine-city-placeholder strong{font-size:clamp(22px,3vw,38px);margin-top:20px}.engine-city-placeholder p{font-size:14px;color:#a4bed6}
.engine-city-stage[data-theme=light]{background:#e8f3fa;border-color:#96b9d0}
.engine-city-stage[data-theme=light] iframe{color-scheme:light}
.engine-city-stage[data-theme=light] .engine-city-placeholder{color:#163c57;background:radial-gradient(ellipse at center,#fff,#dceef8 70%)}
.engine-city-stage[data-theme=light] .engine-city-placeholder span,.engine-city-stage[data-theme=light] .engine-city-placeholder p{color:#3e6880}
@media(max-width:760px){.engine-city-stage{height:600px;border-radius:15px;margin-top:18px}}
@media(max-width:640px){.engine-city-stage{width:calc(100% - 28px)}}
</style>
