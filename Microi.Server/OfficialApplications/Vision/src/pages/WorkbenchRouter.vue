<template>
  <section class="vision-mode-root">
    <nav class="vision-workbench-modes" aria-label="视觉工作模式">
      <button :aria-pressed="mode==='video'" @click="mode='video'">视频巡检</button>
      <button :aria-pressed="mode==='image'" @click="mode='image'">图片与样本识别</button>
    </nav>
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
defineProps<{context:MicroiContext;route:MicroServiceRoute}>()
const mode=ref('video')
</script>
<style scoped>
.vision-mode-root{height:100%;flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;gap:8px}.vision-workbench-modes{display:flex;gap:6px;flex:none}.vision-workbench-modes button{border:1px solid var(--vision-line);border-radius:8px;background:var(--vision-surface);color:var(--vision-ink);padding:7px 14px;font:inherit;cursor:pointer}.vision-workbench-modes button[aria-pressed=true]{background:var(--vision-primary);color:var(--vision-on-primary)}
@media(pointer:coarse),(max-width:800px){.vision-workbench-modes button{min-height:44px}}
</style>
