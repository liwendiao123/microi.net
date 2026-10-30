<script setup>
import { onBeforeUnmount, ref } from 'vue'
import { selectOfflineDownload } from '../utils/offline-download.mjs'

const props = defineProps({ primaryUrl: { type: String, required: true }, nasUrl: { type: String, required: true }, cdnUrl: { type: String, required: true } })
const busy = ref(false)
const status = ref('优先从 NAS 下载；连接不可用时自动切换 CDN。')
let alive = true, controller, request = 0
onBeforeUnmount(() => { alive = false; request++; controller?.abort() })
function manualCdn() {
  request++
  controller?.abort()
  busy.value = false
  status.value = '正在从 CDN 开始下载。'
}
async function download(event) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  if (busy.value) return
  busy.value = true
  const current = ++request
  status.value = '正在检测 NAS 连接…'
  controller = new AbortController()
  try {
    const choice = await selectOfflineDownload({ primaryUrl: props.primaryUrl, probeUrl: props.nasUrl, cdnUrl: props.cdnUrl, signal: controller.signal })
    if (!alive || current !== request) return
    status.value = choice.source === 'nas' ? 'NAS 可用，正在开始下载。' : 'NAS 暂不可用，已切换 CDN 下载。'
    window.location.assign(choice.url)
  } catch {
    if (alive && current === request) status.value = '下载地址暂不可用，请稍后重试。'
  } finally {
    if (alive && current === request) busy.value = false
  }
}
</script>

<template>
  <div class="mci-offline-download" :aria-busy="busy">
    <div class="mci-offline-download__actions">
      <a class="mci-offline-download__link" :href="primaryUrl" :aria-disabled="busy" @click="download">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" /></svg>
        {{ busy ? '检测下载线路…' : '下载离线 ZIP · NAS 优先' }}
      </a>
      <a class="mci-offline-download__link" :href="cdnUrl" @click="manualCdn">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M8 7h12m-4-4 4 4-4 4M16 17H4m4-4-4 4 4 4" /></svg>
        CDN 备用下载
      </a>
    </div>
    <p class="mci-offline-download__status" role="status" aria-live="polite">{{ status }}</p>
  </div>
</template>

<style scoped>
.mci-offline-download { --mci-download-fg: var(--vp-c-text-1); --mci-download-bg: var(--vp-c-bg-soft); --mci-download-border: var(--vp-c-divider); --mci-download-focus: var(--vp-c-brand-1); margin: 18px 0; }
.mci-offline-download__actions { display: flex; flex-wrap: wrap; gap: 12px; }
.mci-offline-download .mci-offline-download__link { display: inline-flex; align-items: center; justify-content: center; gap: 9px; min-height: 46px; padding: 12px 16px; border: 1px solid var(--mci-download-border); border-radius: var(--mci-shape-button, 8px); color: var(--mci-download-fg); background: var(--mci-download-bg); text-decoration: none; font-size: 14px; font-weight: 600; line-height: 1.25; transition: transform .15s, border-color .15s; }
.mci-offline-download .mci-offline-download__link:visited { color: var(--mci-download-fg); }
.mci-offline-download .mci-offline-download__link:hover { color: var(--mci-download-fg); background: var(--vp-c-default-soft); border-color: var(--mci-download-focus); transform: translateY(-1px); }
.mci-offline-download .mci-offline-download__link:focus-visible { color: var(--mci-download-fg); background: var(--mci-download-bg); outline: 2px solid var(--mci-download-focus) !important; outline-offset: 3px; }
.mci-offline-download .mci-offline-download__link:active { color: var(--mci-download-fg); background: var(--vp-c-default-soft); border-color: var(--mci-download-focus); transform: translateY(0); }
.mci-offline-download .mci-offline-download__link[aria-disabled="true"] { color: var(--mci-download-fg); background: var(--mci-download-bg); border-color: var(--mci-download-border); cursor: progress; }
.mci-offline-download__link svg { flex: 0 0 auto; }
.mci-offline-download .mci-offline-download__status { margin: 10px 0 0; color: var(--vp-c-text-2); font-size: 13px; line-height: 1.6; }
@media (max-width: 540px) { .mci-offline-download__actions { flex-direction: column; } .mci-offline-download__link { width: 100%; box-sizing: border-box; } }
@media (prefers-reduced-motion: reduce) { .mci-offline-download .mci-offline-download__link { transition: none; transform: none; } }
</style>
