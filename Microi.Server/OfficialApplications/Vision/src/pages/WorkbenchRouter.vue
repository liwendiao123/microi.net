<template>
  <section class="vision-mode-root">
    <header class="vision-workbench-bar">
    <h1><VisionIcon name="scan"/>视觉引擎</h1>
    <nav class="vision-workbench-modes" aria-label="视觉工作模式">
      <button :aria-pressed="mode==='video'" @click="mode='video'">视频巡检</button>
      <button :aria-pressed="mode==='image'" @click="mode='image'">图片识别</button>
    </nav>
    </header>
    <MonitorPage v-if="mode==='video'" :context="context" />
    <WorkbenchPage v-else :context="context" :route="route" />
  </section>
</template>
<script setup lang="ts">
import {ref} from 'vue'
import type {MicroiContext} from '../microi'
import type {MicroServiceRoute} from '../routes'
import MonitorPage from './MonitorPage.vue'
import WorkbenchPage from './WorkbenchPage.vue'
import VisionIcon from './VisionIcon.vue'
defineProps<{context:MicroiContext;route:MicroServiceRoute}>()
const mode=ref('video')
</script>
<style scoped>
.vision-mode-root{height:100%;flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;gap:var(--mci-space-3,12px)}
.vision-workbench-bar{display:flex;align-items:center;justify-content:flex-start;gap:20px;flex:none;min-height:44px}
.vision-workbench-bar h1{display:flex;align-items:center;gap:9px;margin:0;font-size:var(--mci-text-lg,18px);line-height:1.3;font-weight:650;white-space:nowrap;letter-spacing:-.4px}
.vision-workbench-bar h1 svg{width:23px;height:23px;color:var(--vision-primary-readable)}
.vision-workbench-modes{display:flex;align-items:center;gap:4px}
.vision-workbench-modes button{display:inline-flex;align-items:center;justify-content:center;min-height:44px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--vision-muted);padding:0 13px;font:inherit;font-size:var(--mci-text-sm,13px);white-space:nowrap;cursor:pointer}
.vision-workbench-modes button[aria-pressed=true]{background:var(--vision-surface);color:var(--vision-primary-readable);box-shadow:0 1px 4px #0000000a;font-weight:650}
.vision-workbench-modes button:hover{background:var(--vision-primary-soft)}
.vision-workbench-modes button:focus-visible{outline:2px solid var(--vision-primary);outline-offset:2px}
@media(max-width:600px){.vision-mode-root{gap:8px}.vision-workbench-bar h1{font-size:16px;gap:6px}.vision-workbench-bar h1 svg{width:20px}.vision-workbench-modes button{padding:0 10px;font-size:12px}}
@media(max-width:360px){.vision-workbench-bar{gap:8px}.vision-workbench-bar h1{font-size:0;gap:0}.vision-workbench-modes button{padding:0 8px}}
</style>
