<template>
  <section class="vision-mode-root" :data-console-theme="presentation === 'standalone' ? 'dark' : context.themeMode" :data-presentation="presentation">
    <header class="vision-workbench-bar">
    <h1><span class="mci-vision-brandmark"><VisionIcon name="scan"/></span><span>视觉引擎<small>VISION / 01</small></span></h1>
    <nav class="vision-workbench-modes" aria-label="视觉工作模式">
      <button :aria-pressed="mode==='video'" @click="mode='video'"><VisionIcon name="video"/>视频巡检</button>
      <button :aria-pressed="mode==='image'" @click="accessMode==='public-trial'?emit('login'):mode='image'"><VisionIcon name="scan"/>图片识别</button>
      <button v-if="accessMode==='public-trial'" @click="emit('login')">登录</button>
    </nav>
    </header>
    <MonitorPage v-if="mode==='video'" :context="context" :access-mode="accessMode" @login="emit('login')" />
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
defineProps<{context:MicroiContext;route:MicroServiceRoute;presentation?:'standalone'|'embedded';accessMode?:'authenticated'|'public-trial'}>()
const emit=defineEmits<{login:[]}>()
const mode=ref('video')
</script>
<style scoped src="./monitor-theme.css"></style>
<style scoped src="./console-shell.css"></style>
<style scoped>
.vision-mode-root{height:100%;flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;gap:10px;color:var(--mci-vision-ink);background:var(--mci-vision-canvas);--vision-ink:var(--mci-vision-ink);--vision-muted:var(--mci-vision-muted);--vision-surface:var(--mci-vision-panel);--vision-soft:var(--mci-vision-soft);--vision-line:var(--mci-vision-line);--vision-primary-readable:var(--mci-vision-accent);--vision-surface-translucent:var(--mci-vision-panel)}
.vision-workbench-bar{display:flex;align-items:center;justify-content:space-between;gap:16px;flex:none;min-height:48px;padding:0 4px}
.vision-workbench-bar h1{display:flex;align-items:center;gap:10px;margin:0;font-size:18px;line-height:1.15;font-weight:750;white-space:nowrap;letter-spacing:.04em}
.mci-vision-brandmark{display:grid;place-items:center;width:38px;height:38px;border:1px solid var(--mci-vision-line);border-radius:var(--mci-vision-radius-control);color:var(--mci-vision-accent);background:var(--mci-vision-panel)}
.mci-vision-brandmark svg{width:25px;height:25px}
.vision-workbench-bar h1 small{display:block;margin-top:5px;font:600 9px/1 Consolas,monospace;letter-spacing:.18em;color:var(--mci-vision-muted)}
.vision-workbench-modes{display:flex;align-items:center;gap:6px}
.vision-workbench-modes button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:44px;border:1px solid transparent;border-radius:var(--mci-vision-radius-control);background:transparent;color:var(--mci-vision-muted);padding:0 14px;font-family:inherit;font-size:12px;font-weight:600;line-height:1;white-space:nowrap;cursor:pointer;transition:background .16s,transform .16s}
.vision-workbench-modes button[aria-pressed=true]{background:var(--mci-vision-panel);color:var(--mci-vision-accent);border-color:var(--mci-vision-line);box-shadow:0 3px 12px var(--mci-vision-shadow)}
.vision-workbench-modes button:active{transform:translateY(1px)}
.vision-workbench-modes button:focus-visible{outline:2px solid var(--mci-vision-accent);outline-offset:2px}
@media(hover:hover){.vision-workbench-modes button:hover{background:var(--mci-vision-soft);color:var(--mci-vision-ink)}}
@media(max-width:600px){.vision-mode-root{gap:6px}.vision-workbench-bar{gap:6px;min-height:44px;padding:0}.vision-workbench-bar h1{font-size:15px;gap:6px}.mci-vision-brandmark{width:30px;height:32px}.mci-vision-brandmark svg{width:21px}.vision-workbench-bar h1 small{font-size:7px;letter-spacing:.12em;margin-top:4px}.vision-workbench-modes{gap:2px}.vision-workbench-modes button{font-size:11px;padding:0 7px;gap:4px}.vision-workbench-modes button svg{width:15px}}
@media(max-width:360px){.vision-workbench-bar h1{font-size:14px}.mci-vision-brandmark{display:none}.vision-workbench-modes button{padding:0 5px}.vision-workbench-modes button svg{display:none}}
@media(max-height:560px) and (orientation:landscape){.vision-mode-root{gap:5px}.vision-workbench-bar{min-height:44px}.vision-workbench-bar h1{font-size:15px}.vision-workbench-bar h1 small{display:none}.mci-vision-brandmark{height:30px;width:32px}}
@media(prefers-reduced-motion:reduce){.vision-workbench-modes button{transition:none}}
</style>
