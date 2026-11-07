<template>
  <section ref="host" class="delivery-factory-stage" :data-theme="isDark ? 'dark' : 'light'" :aria-busy="activate && !ready && !failed" aria-label="Microi吾码：从一键安装到 AI 交付的三维演示">
    <iframe v-if="activate" :key="frameRevision" ref="frame" :src="entry" title="吾码零代码AI开发：加载登录、对话配置、保存即预览" allow="fullscreen" allowfullscreen @load="synchronize" @error="markFailed" />
    <div v-if="!ready" class="delivery-factory-placeholder" :class="{ 'has-error': failed }" role="status">
      <img class="delivery-factory-poster" :src="poster" alt="AI应用装配工厂真实运行画面" loading="lazy" decoding="async" />
      <div class="delivery-factory-caption">
        <span>MICROI · AI DELIVERY FACTORY</span>
        <strong>从一条命令，到完整业务系统</strong>
        <p>一键安装 <i>→</i> 连接 AI <i>→</i> 描述需求 <i>→</i> 系统交付</p>
        <small v-if="failed">三维演示暂未就绪，当前为真实运行画面预览。</small>
        <small v-else-if="activate">正在准备明亮的 AI 应用装配工厂…</small>
        <small v-else>跟随镜头，了解吾码如何交付企业应用</small>
        <button v-if="failed" type="button" class="delivery-factory-retry" @click="retry">重新加载</button>
      </div>
    </div>
    <details class="delivery-factory-evidence">
      <summary><span>NuGet 官方包下载统计</span><span aria-hidden="true">⌃</span></summary>
      <MciNugetStats />
    </details>
  </section>
</template>

<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { useData } from 'vitepress'
import { createDeliveryFactoryBridge } from '../utils/delivery-factory-bridge.mjs'
import MciNugetStats from './MciNugetStats.vue'

const { isDark } = useData()
const baseEntry = 'https://static.itdos.com/itdos/micro-app/microi-ai-delivery-factory/index.html?embedded=1&v=1.2.0'
const poster = 'https://file.microi.net/itdos/official-docs/microi-ai-delivery-factory/202610/microi-story-factory-release-cover-6725387a8b0f.png'
const entryOrigin = new URL(baseEntry).origin
const entry = ref(baseEntry)
const host = ref(null), frame = ref(null), activate = ref(false), ready = ref(false), failed = ref(false)
const frameRevision = ref(0)
let activationObserver, visibilityObserver, readyTimer
function clearReadyTimer() { if (readyTimer !== undefined) { clearTimeout(readyTimer); readyTimer = undefined } }
function markFailed() { clearReadyTimer(); failed.value = true; ready.value = false }
function awaitReady() { clearReadyTimer(); readyTimer = setTimeout(markFailed, 15000) }
function retry() {
  // 只销毁并重建本组件的 iframe，不刷新官网，也不影响其它应用的会话与滚动位置。
  failed.value = false; ready.value = false; frameRevision.value += 1; awaitReady()
}
const bridge = createDeliveryFactoryBridge({
  origin: entryOrigin,
  getTarget: () => frame.value?.contentWindow,
  readTheme: () => isDark.value ? 'dark' : 'light',
  writeTheme: theme => { isDark.value = theme === 'dark' },
  onReady: () => { clearReadyTimer(); ready.value = true; failed.value = false },
  onError: markFailed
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
    awaitReady()
    activationObserver.disconnect()
  }, { rootMargin: '240px' })
  visibilityObserver = new IntersectionObserver(([item]) => { inViewport = item.isIntersecting; updateVisibility() })
  if (host.value) { activationObserver.observe(host.value); visibilityObserver.observe(host.value) }
})
onBeforeUnmount(() => {
  clearReadyTimer()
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
/* 公开证据属于三维舞台的信息层；展开后保留真实快照、更新时间、失败降级及官方链接。 */
.delivery-factory-evidence{position:absolute;z-index:2;right:16px;bottom:16px;width:min(440px,calc(100% - 32px));max-height:calc(100% - 32px);overflow:auto;border:1px solid #b8cce0;border-radius:12px;background:#f8fbff;color:#172b48;box-shadow:0 8px 24px #173c701a}
.delivery-factory-evidence:not([open]){width:auto;max-width:calc(100% - 32px)}
.delivery-factory-evidence summary{display:flex;align-items:center;justify-content:space-between;gap:18px;min-height:44px;padding:0 14px;cursor:pointer;font-size:12px;font-weight:700;list-style:none}
.delivery-factory-evidence summary::-webkit-details-marker{display:none}.delivery-factory-evidence summary:focus-visible{outline:3px solid #285adb;outline-offset:-3px}.delivery-factory-evidence[open] summary{border-bottom:1px solid #b8cce0}.delivery-factory-evidence[open] summary>span:last-child{transform:rotate(180deg)}
.delivery-factory-evidence :deep(.mci-nuget-stats){width:100%;margin:0;padding:12px;box-sizing:border-box}.delivery-factory-evidence :deep(.mci-nuget-stats__card){grid-template-columns:minmax(0,1fr) auto;gap:12px;min-height:0;padding:14px;border-radius:9px;box-shadow:none}.delivery-factory-evidence :deep(.mci-nuget-stats__icon),.delivery-factory-evidence :deep(.mci-nuget-stats__arrow){display:none}.delivery-factory-evidence :deep(.mci-nuget-stats__description){font-size:11px}.delivery-factory-evidence :deep(.mci-nuget-stats__metric strong){font-size:26px}.delivery-factory-evidence :deep(.mci-nuget-stats__meta){margin:10px 0 0;font-size:11px}
.delivery-factory-stage[data-theme=dark] .delivery-factory-evidence{border-color:#405a7a;background:#142238;color:#e8f1ff}.delivery-factory-stage[data-theme=dark] .delivery-factory-evidence[open] summary{border-color:#405a7a}
@media(max-width:480px){.delivery-factory-evidence{right:12px;bottom:12px;width:calc(100% - 24px);max-width:calc(100% - 24px)}.delivery-factory-evidence :deep(.mci-nuget-stats__card){grid-template-columns:1fr}.delivery-factory-evidence :deep(.mci-nuget-stats__metric){align-items:flex-start;text-align:left}}
.delivery-factory-placeholder{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#173c70;background:radial-gradient(ellipse at 50% 35%,#fff,#e4efff 75%);text-align:center;padding:28px;pointer-events:none}
.delivery-factory-placeholder span{font-size:11px;font-weight:700;letter-spacing:3px;color:#5172a4}.delivery-factory-placeholder strong{font-size:clamp(24px,3vw,40px);line-height:1.35;margin-top:20px}.delivery-factory-placeholder p{font-size:clamp(12px,1.2vw,16px);line-height:1.8;margin:18px 0}.delivery-factory-placeholder i{font-style:normal;color:#7c9fd7;padding:0 6px}.delivery-factory-placeholder small{font-size:12px;color:#617ba3}.delivery-factory-placeholder.has-error small{color:#b64d3c}
.delivery-factory-stage[data-theme=dark]{background:#17263e;border-color:#405a7a;box-shadow:0 24px 70px #0003}.delivery-factory-stage[data-theme=dark] iframe{color-scheme:dark}.delivery-factory-stage[data-theme=dark] .delivery-factory-placeholder{color:#e8f1ff;background:radial-gradient(ellipse at 50% 35%,#2d4569,#17263e 75%)}.delivery-factory-stage[data-theme=dark] .delivery-factory-placeholder span,.delivery-factory-stage[data-theme=dark] .delivery-factory-placeholder small{color:#b0c9ed}
.delivery-factory-poster{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:contain;pointer-events:none}.delivery-factory-caption{position:absolute;bottom:24px;left:50%;transform:translateX(-50%);width:min(530px,calc(100% - 32px));padding:16px 20px;border:1px solid #adbfda80;border-radius:16px;background:#f8fcfff0;backdrop-filter:blur(8px);pointer-events:none}.delivery-factory-caption strong{display:block;font-size:clamp(20px,2vw,28px);margin-top:7px}.delivery-factory-caption p{font-size:12px;margin:8px 0}.delivery-factory-retry{display:block;min-height:44px;margin:12px auto 0;padding:0 22px;border:1px solid #285adb;border-radius:10px;background:#285adb;color:#fff;font:inherit;font-size:13px;font-weight:650;cursor:pointer;pointer-events:auto}.delivery-factory-retry:hover{background:#1947bb}.delivery-factory-retry:active{transform:scale(.98)}.delivery-factory-retry:focus-visible{outline:3px solid #84b1ff;outline-offset:3px}.delivery-factory-stage[data-theme=dark] .delivery-factory-caption{background:#192d47ee;border-color:#abc6e845}
@media(max-width:760px){.delivery-factory-stage{height:600px;border-radius:15px;margin-top:18px}}@media(max-width:640px){.delivery-factory-stage{width:calc(100% - 28px)}.delivery-factory-placeholder i{padding:0 2px}}
</style>
