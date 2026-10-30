<template>
  <div ref="root" class="pe-scene-vector-chart" :style="{ height }">
    <VectorDrawing />
    <Teleport to="body"><div v-if="tip" class="pe-scene-vector-tip" :style="{ left: tip.x+'px', top: tip.y+'px' }"><b>{{ tip.parts[0] }}</b><span v-for="(part,index) in tip.parts.slice(1)" :key="index">{{ part }}</span></div></Teleport>
  </div>
</template>
<script setup>
import { ref, h, onMounted, onBeforeUnmount, onDeactivated, getCurrentInstance } from 'vue'
import { sceneVectorGeometry } from './scene-vector-geometry.js'
const props=defineProps({option:Object,height:[String,Number],design:Boolean})
const root=ref(null),width=ref(0),chartHeight=ref(250),tip=ref(null)
const identity=`pe-vector-${getCurrentInstance().uid}`
let observer
const hideTip=()=>{tip.value=null}
const showTip=(parts,event)=>{ if(!props.design)tip.value={parts,x:Math.min(event.clientX+12,window.innerWidth-275),y:Math.min(event.clientY+14,window.innerHeight-85)} }
const VectorDrawing=()=>{
  const elements=sceneVectorGeometry(props.option,width.value,chartHeight.value,identity,showTip,hideTip)
  return elements.length?h('svg',{viewBox:`0 0 ${width.value} ${chartHeight.value}`,width:'100%',height:'100%',preserveAspectRatio:'xMidYMid meet',role:'img','aria-label':props.option?.label||'数据图表',class:'pe-scene-vector-svg'},elements):h('div',{class:'pe-scene-vector-empty'},props.option?.empty||'暂无数据')
}
onMounted(()=>{observer=new ResizeObserver(entries=>{const rect=entries[0]?.contentRect;if(rect){width.value=Math.round(rect.width);chartHeight.value=Math.round(rect.height)}});observer.observe(root.value)})
onBeforeUnmount(()=>{observer?.disconnect();hideTip()})
onDeactivated(hideTip)
</script>
<style>
.pe-scene-vector-chart { position:relative;width:100%;min-width:0; }
.pe-scene-vector-svg { display:block;overflow:visible; }
.pe-scene-vector-mark { cursor:default;transition:filter .18s,opacity .18s; }
.pe-scene-vector-mark:hover { filter:brightness(1.28); }
.pe-scene-vector-enter { animation:pe-scene-rise .5s cubic-bezier(.22,.9,.3,1) both; }
.pe-scene-vector-empty { height:100%;min-height:110px;display:flex;align-items:center;justify-content:center;color:#7f97b7;font-size:12px; }
.pe-scene-vector-tip { position:fixed;z-index:9999;pointer-events:none;max-width:260px;padding:7px 10px;border-radius:9px;border:1px solid rgba(34,211,238,.42);background:rgba(6,18,40,.96);box-shadow:0 10px 26px rgba(0,0,0,.5);font-size:12px;line-height:1.45;color:#e8f3ff; }
.pe-scene-vector-tip b { display:block;font-weight:600;color:#eaf7ff;margin-bottom:2px; }
.pe-scene-vector-tip span { display:block;color:#9fc6e8;font-size:11px; }
@media(prefers-reduced-motion:reduce){.pe-scene-vector-enter{animation:none!important}.pe-scene-vector-mark{transition:none!important}}
</style>
