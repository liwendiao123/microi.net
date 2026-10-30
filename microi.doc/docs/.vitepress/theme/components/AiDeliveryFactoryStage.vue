<template>
  <section ref="host" class="delivery-factory-stage" :data-theme="isDark ? 'dark' : 'light'" :aria-busy="activate && !ready" aria-label="Microi吾码：从一键安装到 AI 交付的三维演示">
    <iframe v-if="activate" ref="frame" :src="entry" title="吾码 AI 应用装配工厂：一键安装、连接 AI、描述需求、交付业务系统" allow="fullscreen" allowfullscreen @load="synchronize" @error="failed = true" />
    <div v-if="!ready" class="delivery-factory-placeholder" :class="{ 'has-error': failed }" role="status">
      <span>MICROI · AI DELIVERY FACTORY</span>
      <strong>从一条命令，到完整业务系统</strong>
      <p>一键安装 <i>→</i> 连接 AI <i>→</i> 描述需求 <i>→</i> 系统交付</p>
      <small v-if="failed">三维演示暂时未能加载，请稍后刷新页面。</small>
      <small v-else-if="activate">正在准备明亮的 AI 应用装配工厂…</small>
      <small v-else>跟随镜头，了解吾码如何交付企业应用</small>
    </div>
  </section>
</template>

<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { useData } from 'vitepress'
import { createDeliveryFactoryBridge } from '../utils/delivery-factory-bridge.mjs'

const { isDark } = useData()
const baseEntry = 'https://static.itdos.com/itdos/micro-app/microi-ai-delivery-factory/index.html?embedded=1'
const entryOrigin = new URL(baseEntry).origin
const entry = ref(baseEntry)
const host = ref(null), frame = ref(null), activate = ref(false), ready = ref(false), failed = ref(false)
let activationObserver, visibilityObserver
const bridge = createDeliveryFactoryBridge({
  origin: entryOrigin,
  getTarget: () => frame.value?.contentWindow,
  readTheme: () => isDark.value ? 'dark' : 'light',
  writeTheme: theme => { isDark.value = theme === 'dark' },
  onReady: () => { ready.value = true; failed.value = false },
  onError: () => { failed.value = true; ready.value = false }
})
function synchronize() { bridge.synchronize() }
function updateVisibility() { bridge.setVisible(!document.hidden && inViewport) }
let inViewport = false
watch(isDark, bridge.sendTheme, { flush: 'post' })

onMounted(() => {
  window.addEventListener('message', bridge.receive)
  document.addEventListener('visibilitychange', updateVisibility)
  // 先在接近视口时加载；真正离屏时暂停渲染，避免首页其余区块承担 WebGL 持续开销。
  activationObserver = new IntersectionObserver(([item]) => {
    if (!item.isIntersecting) return
    const initial = new URL(baseEntry)
    initial.searchParams.set('theme', isDark.value ? 'dark' : 'light')
    entry.value = initial.href
    activate.value = true
    activationObserver.disconnect()
  }, { rootMargin: '240px' })
  visibilityObserver = new IntersectionObserver(([item]) => { inViewport = item.isIntersecting; updateVisibility() })
  if (host.value) { activationObserver.observe(host.value); visibilityObserver.observe(host.value) }
})
onBeforeUnmount(() => {
  bridge.setVisible(false)
  activationObserver?.disconnect()
  visibilityObserver?.disconnect()
  window.removeEventListener('message', bridge.receive)
  document.removeEventListener('visibilitychange', updateVisibility)
})
</script>

<style scoped>
.delivery-factory-stage{position:relative;width:min(1440px,calc(100% - 48px));height:clamp(600px,44vw,700px);margin:24px auto 0;border:1px solid #b8cce0;border-radius:22px;overflow:hidden;background:#edf5ff;box-shadow:0 24px 70px #264d7b16;isolation:isolate}
.delivery-factory-stage iframe{display:block;width:100%;height:100%;border:0;color-scheme:light}
.delivery-factory-placeholder{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#173c70;background:radial-gradient(ellipse at 50% 35%,#fff,#e4efff 75%);text-align:center;padding:28px;pointer-events:none}
.delivery-factory-placeholder span{font-size:11px;font-weight:700;letter-spacing:3px;color:#5172a4}.delivery-factory-placeholder strong{font-size:clamp(24px,3vw,40px);line-height:1.35;margin-top:20px}.delivery-factory-placeholder p{font-size:clamp(12px,1.2vw,16px);line-height:1.8;margin:18px 0}.delivery-factory-placeholder i{font-style:normal;color:#7c9fd7;padding:0 6px}.delivery-factory-placeholder small{font-size:12px;color:#617ba3}.delivery-factory-placeholder.has-error small{color:#b64d3c}
.delivery-factory-stage[data-theme=dark]{background:#17263e;border-color:#405a7a;box-shadow:0 24px 70px #0003}.delivery-factory-stage[data-theme=dark] iframe{color-scheme:dark}.delivery-factory-stage[data-theme=dark] .delivery-factory-placeholder{color:#e8f1ff;background:radial-gradient(ellipse at 50% 35%,#2d4569,#17263e 75%)}.delivery-factory-stage[data-theme=dark] .delivery-factory-placeholder span,.delivery-factory-stage[data-theme=dark] .delivery-factory-placeholder small{color:#b0c9ed}
@media(max-width:760px){.delivery-factory-stage{height:600px;border-radius:15px;margin-top:18px}}@media(max-width:640px){.delivery-factory-stage{width:calc(100% - 28px)}.delivery-factory-placeholder i{padding:0 2px}}
</style>
