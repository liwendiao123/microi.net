<template>
  <div ref="root" class="pe-scene" :class="{ 'pe-scene-paused': paused }" @pointermove="movePointer" @pointerleave="clearPointer">
    <div v-if="loading && !hasData" class="pe-scene-loading" role="status" :aria-label="$pet('正在加载看板数据')"><span v-for="i in 6" :key="i" /></div>
    <div v-if="error" class="pe-scene-error" role="alert">{{ error }} <button type="button" @click="load">{{ $pet('重新加载') }}</button></div>
    <SceneNode v-if="scene" :node="scene" :scope="scope" :width="width" :dark="pageEngineStore.dark" :design="isDesign" :action-handler="handleAction" />
    <div v-else class="pe-scene-empty">{{ $pet('请在组件配置中设计场景布局') }}</div>
  </div>
</template>
<script setup>
import { computed, ref, watch, onMounted, onBeforeUnmount, onActivated, onDeactivated } from 'vue'
import { SceneNode } from '../../scene/scene-node.js'
import { get } from '../../../utils/axiosInstance.js'
import { usePageEngineStore } from '../../../stores/pageEngine.js'
import { sceneDockStyle, sceneResponsiveViewport } from '../../../utils/scene-runtime.js'
const props = defineProps({ widgetObj: { type: Object, required: true } })
const pageEngineStore = usePageEngineStore()
const root = ref(null), width = ref(1440), data = ref({}), loading = ref(false), error = ref(''), paused = ref(false), hasData = ref(false)
const scene = computed(() => props.widgetObj.widgetParams?.[1]?.value)
const now = ref(new Date())
const scope = computed(() => {
  const date=now.value, pad=value=>String(value).padStart(2,'0')
  return { ...data.value, $clock: { time: date.toLocaleTimeString('zh-CN', { hour12: false }), date: `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())} ${date.toLocaleDateString('zh-CN',{weekday:'short'})}` } }
})
const isDesign = computed(() => { const c = pageEngineStore.formData.JsonObj?.formConfig || {}; return !!(c.mask || c.drag || c.hover) })
const dataSource = computed(() => props.widgetObj.widgetParams?.[0]?.value || '')
let request = 0, disposed = false, observer, frame, pointerTarget, clockTimer, dockFrame
let responsiveTarget
const measureResponsiveWidth = () => {
  const context = sceneResponsiveViewport(root.value, scene.value?.responsiveReference)
  width.value = context.width || 1440
  return context.element
}
const observeResponsiveTarget = () => {
  if (!observer || !root.value) return
  const nextTarget = measureResponsiveWidth()
  if (nextTarget === responsiveTarget) return
  if (responsiveTarget && responsiveTarget !== root.value) observer.unobserve(responsiveTarget)
  responsiveTarget = nextTarget
  if (responsiveTarget && responsiveTarget !== root.value) observer.observe(responsiveTarget)
}
watch(() => scene.value?.responsiveReference, observeResponsiveTarget)

const load = async () => {
  const current = ++request
  error.value = ''
  if (!dataSource.value) { data.value = props.widgetObj.widgetParams?.[0]?.typeOptions?.dataJson || {}; hasData.value = true; return }
  if (paused.value || isDesign.value) return
  loading.value = true
  try {
    const response = await get(dataSource.value, {})
    if (disposed || current !== request) return
    if (!response || response.Code !== undefined && response.Code !== 1) throw new Error(response?.Msg || '看板数据加载失败')
    // 远端只替换数据域，永远不覆盖已保存场景结构；失败保留旧数据并显式显示错误。
    const payload = response.Code === 1 ? response.Data : response
    data.value = payload && typeof payload === 'object' ? payload : {}
    hasData.value = true
  } catch (cause) { if (!disposed && current === request) error.value = cause.message || '看板数据加载失败' }
  finally { if (!disposed && current === request) loading.value = false }
}
watch(dataSource, load)
watch(() => props.widgetObj.widgetParams?.[0]?.typeOptions?.dataJson, () => { if (!dataSource.value) load() }, { deep: true })
watch(() => pageEngineStore.formData.JsonObj?.formConfig?.lastRefreshTime, load)

// 指针高光只更新当前命中的节点，整张场景共用一条 RAF；触屏/减少动态模式不启用。
const clearPointer = () => { if (frame) cancelAnimationFrame(frame); frame = null; pointerTarget?.removeAttribute('data-scene-pointing'); pointerTarget = null }
const movePointer = event => {
  if (paused.value || isDesign.value || event.pointerType === 'touch' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const target = event.target.closest('[data-scene-pointer]')
  if (!target || !root.value?.contains(target)) return clearPointer()
  if (pointerTarget !== target) clearPointer()
  pointerTarget = target
  if (frame) cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    frame = null
    const rect = target.getBoundingClientRect()
    target.style.setProperty('--pe-pointer-x', `${event.clientX - rect.left}px`)
    target.style.setProperty('--pe-pointer-y', `${event.clientY - rect.top}px`)
    target.setAttribute('data-scene-pointing', '')
  })
}
const syncVisibility = () => { paused.value = document.hidden; if (paused.value) clearPointer(); syncDocks() }
// 吸底条只覆盖当前场景可视内容的矩形，绝不能盖住宿主侧栏、导航或其它页面。
const syncDocks = () => {
  if (!root.value || isDesign.value) return
  if (dockFrame) cancelAnimationFrame(dockFrame)
  dockFrame = requestAnimationFrame(() => {
    dockFrame = null
    const rect = root.value.getBoundingClientRect()
    root.value.querySelectorAll('[data-scene-dock="bottom"]').forEach(element => {
      Object.assign(element.style, sceneDockStyle(rect, { width: window.innerWidth, height: window.innerHeight }, element.offsetHeight, paused.value))
    })
  })
}
const syncViewportLayout = () => { observeResponsiveTarget(); syncDocks() }
// 数据落地会改变祖先的滚动范围；DOM 更新后重选，不能长期停留在初始加载阶段的滚动主人。
watch(data, syncViewportLayout, { flush: 'post' })
const handleAction = async action => {
  if (action === 'refresh') return load()
  if (action === 'fullscreen') {
    try { if (document.fullscreenElement === root.value) await document.exitFullscreen(); else await root.value?.requestFullscreen() }
    catch { error.value = '当前浏览器暂不支持全屏，请使用浏览器全屏功能' }
  }
}
onMounted(() => {
  // iframe 的 CSS media width 含滚动条；选择 scrollport 时按同一滚动口边框盒判断断点。
  // 实际节点仍使用原内容宽度布局，不能为跨越断点而减小业务设计断点值。
  observer = new ResizeObserver(() => { observeResponsiveTarget(); syncDocks() })
  observer.observe(root.value)
  observeResponsiveTarget()
  document.addEventListener('visibilitychange', syncVisibility)
  window.addEventListener('scroll', syncDocks, { passive: true, capture: true })
  window.addEventListener('resize', syncViewportLayout, { passive: true })
  clockTimer = setInterval(() => { if (!paused.value) now.value = new Date() }, 1000)
  syncVisibility(); load()
})
onActivated(() => { paused.value = document.hidden; syncViewportLayout(); if (!hasData.value) load() })
onDeactivated(() => { paused.value = true; clearPointer(); syncDocks(); request++ })
onBeforeUnmount(() => { disposed = true; request++; observer?.disconnect(); clearPointer(); if (dockFrame) cancelAnimationFrame(dockFrame); clearInterval(clockTimer); document.removeEventListener('visibilitychange', syncVisibility); window.removeEventListener('scroll', syncDocks, true); window.removeEventListener('resize', syncViewportLayout) })
</script>
<style lang="scss">
.pe-scene {
  min-width: 0; width: 100%; color: var(--el-text-color-primary); line-height: 1.55;
  --pe-scene-surface: var(--el-bg-color); --pe-scene-muted: var(--el-text-color-secondary); --pe-scene-line: var(--el-border-color-lighter);
  .pe-scene-node { box-sizing: border-box; min-width: 0; }
  .pe-scene-grid { display: grid; gap: 16px; }
  .pe-scene-flex { display: flex; align-items: center; gap: 12px; }
  .pe-scene-text { margin: 0; }
  .pe-scene-icon { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 1.2em; height: 1.2em; }
  .pe-scene-icon > svg { width: 100%; height: 100%; }
  .pe-scene-image { max-width: 100%; display: block; }
  .pe-scene-link, .pe-scene-button { color: inherit; text-decoration: none; }
  .pe-scene-button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 40px; padding: 8px 14px; border: 1px solid var(--pe-scene-line); border-radius: 10px; line-height: 1; }
  .pe-scene-button[aria-disabled] { opacity: .65; }
  .pe-scene-link[href], .pe-scene-button[href] { cursor: pointer; }
  .pe-scene-link:focus-visible, .pe-scene-button:focus-visible { outline: 2px solid currentColor; outline-offset: 4px; }
  .pe-scene-link[href]:hover, .pe-scene-button[href]:hover { filter: brightness(1.12); }
  .pe-scene-button[href]:active { transform: scale(.98); }
  .pe-scene-badge { display: inline-flex; align-items: center; justify-content: center; padding: 3px 9px; border-radius: 999px; font-size: 11px; white-space: nowrap; }
  .pe-scene-surface-card, .pe-scene-surface-glass, .pe-scene-surface-soft { position: relative; padding: 18px; background: var(--pe-scene-surface); border: 1px solid var(--pe-scene-line); border-radius: 16px; }
  .pe-scene-surface-glass { background: color-mix(in srgb, var(--pe-scene-surface) 75%, transparent); backdrop-filter: blur(16px); }
  .pe-scene-surface-soft { background: var(--el-fill-color-light); }
  .pe-scene-metric-label, .pe-scene-metric-caption { display: block; color: var(--pe-scene-muted); font-size: 12px; }
  .pe-scene-metric-value { display: flex; align-items: baseline; gap: 5px; font-size: 30px; font-weight: 750; line-height: 1.2; margin: 7px 0; font-variant-numeric: tabular-nums; }
  .pe-scene-metric-value small { font-size: 12px; font-weight: 500; color: var(--pe-scene-muted); }
  .pe-scene-progress { height: 8px; overflow: hidden; border-radius: 999px; background: var(--el-fill-color); }
  .pe-scene-progress-fill { display: block; height: 100%; border-radius: inherit; }
  .pe-scene-table { overflow-x: auto; }
  .pe-scene-native-table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .pe-scene-native-table th { text-align: left; font-weight: 600; background: color-mix(in srgb, currentColor 3%, transparent); }
  .pe-scene-native-table th, .pe-scene-native-table td { padding: 11px 14px; border-bottom: 1px solid var(--pe-scene-line); white-space: nowrap; }
  .pe-scene-native-table tbody tr:hover { background: color-mix(in srgb, currentColor 4%, transparent); }
  .pe-scene-table-badge { display: inline-flex; align-items: center; padding: 4px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600; background: var(--pe-scene-table-badge-bg, var(--el-color-success-light-9)); color: var(--pe-scene-table-badge-ink, var(--el-color-success-dark-2)); white-space: nowrap; }
  .pe-scene-table-code { display: inline-block; padding: 4px 8px; border-radius: 7px; border: 1px solid var(--pe-scene-line); background: color-mix(in srgb, currentColor 2%, transparent); font-family: ui-monospace,Menlo,Consolas,monospace; font-size: 11.5px; }
  .pe-scene-sparkline { display: block; width: 100%; height: 30px; }
  .pe-scene-divider { border: 0; border-top: 1px solid var(--pe-scene-line); }
  .pe-scene-hover-lift { transition: transform .22s ease, border-color .22s ease; }
  .pe-scene-hover-lift:hover { transform: translateY(-3px); }
  .pe-scene-pointer-glow { position: relative; isolation: isolate; }
  .pe-scene-pointer-glow::after { content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; z-index: -1; opacity: 0; background: radial-gradient(320px circle at var(--pe-pointer-x, 50%) var(--pe-pointer-y, 50%), color-mix(in srgb, var(--el-color-primary) 15%, transparent), transparent 65%); transition: opacity .2s; }
  .pe-scene-pointer-glow[data-scene-pointing]::after { opacity: 1; }
  .pe-scene-enter { animation: pe-scene-rise .45s ease both; }
  .pe-scene-motion-drift { animation: pe-scene-drift 26s linear infinite; }
  .pe-scene-motion-scan { animation: pe-scene-scan 13s linear infinite; }
  .pe-scene-motion-marquee { animation: pe-scene-marquee 42s linear infinite; }
  .pe-scene-motion-pulse { animation: pe-scene-pulse 2s ease-in-out infinite alternate; }
  .pe-scene-paused *, .pe-scene-paused *::after { animation-play-state: paused !important; }
  .pe-scene-error { display: flex; justify-content: space-between; gap: 12px; padding: 12px; color: var(--el-color-danger); border: 1px solid var(--el-color-danger-light-5); background: var(--el-color-danger-light-9); border-radius: 10px; margin-bottom: 12px; }
  .pe-scene-error button { border: 0; background: transparent; color: inherit; cursor: pointer; }
  .pe-scene-loading { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; padding-bottom: 12px; }
  .pe-scene-loading span { height: 90px; border-radius: 12px; background: var(--el-fill-color-light); animation: pe-scene-pulse 1.2s ease-in-out infinite alternate; }
  .pe-scene-empty { padding: 28px; text-align: center; color: var(--pe-scene-muted); }
}
@keyframes pe-scene-rise { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: none; } }
@keyframes pe-scene-pulse { to { opacity: .4; } }
@keyframes pe-scene-drift { to { background-position: 180px 180px; } }
@keyframes pe-scene-scan { to { transform: translateY(1000px); } }
@keyframes pe-scene-marquee { to { transform: translateX(-50%); } }
@media (prefers-reduced-motion: reduce) { .pe-scene *, .pe-scene *::after { animation: none !important; transition: none !important; } .pe-scene .pe-scene-hover-lift:hover { transform: none; } }
@supports not (backdrop-filter: blur(1px)) { .pe-scene .pe-scene-surface-glass { background: var(--pe-scene-surface); } }
</style>
