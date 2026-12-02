<template>
  <div v-if="shown" class="mci-framework-status" :data-framework-function="placement==='top'?'FrameworkStatusTop':'FrameworkStatusSidebar'" :class="['mci-framework-status--'+placement,{'is-collapsed':collapsed,'has-three-metrics':sidebarMetrics.length===3,'is-motion-paused':!pageVisible}]">
    <el-popover :visible="opened" :placement="placement==='sidebar'?'right-end':'bottom-end'" :width="700" :show-arrow="false" :popper-style="{padding:'0',maxWidth:'calc(100vw - 24px)'}" popper-class="mci-framework-status-popover" @after-enter="focusPanel">
      <template #reference>
        <div ref="reference" class="mci-framework-status__reference" @mouseenter="openHover" @mouseleave="scheduleClose" @focusout="onFocusOut" @keydown.esc.stop.prevent="closePanel(true)">
          <button v-if="placement==='top'" class="mci-framework-status__orb" :class="'is-level-'+activeVisual.level" type="button" :aria-expanded="opened" :aria-controls="panelId" aria-haspopup="dialog" :aria-label="orbLabel" :title="orbLabel" :data-metric-id="activeMetric?.id||''" @click="clickOpen">
            <span class="mci-framework-status__vortex" aria-hidden="true"><span></span></span>
            <strong class="mci-framework-status__orb-value" aria-hidden="true">{{activeVisual.value}}</strong>
            <span v-if="activeVisual.state==='stale'||activeVisual.state==='unavailable'" class="mci-framework-status__orb-unknown" aria-hidden="true"></span>
          </button>
          <button v-else class="mci-framework-status__sidebar" type="button" :aria-expanded="opened" :aria-controls="panelId" aria-haspopup="dialog" :aria-label="sidebarLabel" @click="clickOpen">
            <svg v-if="collapsed" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>
            <template v-else><span v-for="metric in sidebarMetrics" :key="metric.id" class="mci-framework-status__sidebar-row" :title="metricSummary(metric)"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="iconPath(metric)"/></svg><span>{{shortLabel(metric)}}</span><strong>{{visual(metric).value}}</strong></span></template>
          </button>
        </div>
      </template>
      <section v-if="opened" ref="panel" :id="panelId" class="mci-framework-status-panel" role="dialog" tabindex="-1" :aria-labelledby="panelId+'-title'" @mouseenter="cancelClose" @mouseleave="scheduleClose" @focusin="cancelClose" @focusout="onFocusOut" @keydown.esc.stop.prevent="closePanel(true)">
        <header><div><h2 :id="panelId+'-title'">资源概览</h2><p><span class="mci-framework-status-panel__scope">{{state.snapshot?scopeLabel(state.snapshot.resource.sourceScope):'运行状态'}}</span><span>{{state.snapshot?.resource.label||connectionLabel}}</span></p></div><button type="button" class="mci-framework-status-panel__close" aria-label="关闭运行状态" @click="closePanel(true)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
        <div v-if="state.phase==='checking'&&!state.snapshot" class="mci-framework-status-panel__checking" role="status" aria-busy="true"><span></span><span></span><p>正在读取运行状态…</p></div>
        <div v-else-if="!state.snapshot" class="mci-framework-status-panel__empty" role="status"><strong>{{state.reason||'尚未取得运行状态'}}</strong><p>暂无可确认的数据。{{emptyHelp}}</p></div>
        <div v-else class="mci-framework-status-panel__sections">
          <section v-for="section in sections" :key="section.id" class="mci-framework-status-panel__section"><h3>{{section.label}}</h3><div class="mci-framework-status-panel__grid"><article v-for="metric in section.metrics" :key="metric.id" class="mci-framework-status-panel__metric" :class="['is-'+metric.visual.state,'is-level-'+metric.visual.level]">
            <div class="mci-framework-status-panel__gauge" :role="metric.visual.percent!==null?'meter':undefined" :aria-label="metric.visual.label" :aria-valuemin="metric.visual.percent!==null?0:undefined" :aria-valuemax="metric.visual.percent!==null?100:undefined" :aria-valuenow="metric.visual.percent??undefined" :aria-valuetext="metric.visual.value+(metric.visual.detail?'，'+metric.visual.detail:'')">
              <svg viewBox="0 0 100 100" aria-hidden="true"><circle class="mci-framework-status-panel__track" cx="50" cy="50" r="44"/><circle v-if="metric.visual.percent!==null" class="mci-framework-status-panel__progress" cx="50" cy="50" r="44" pathLength="100" :stroke-dasharray="metric.visual.percent+' 100'"/></svg>
              <strong>{{metric.visual.value}}</strong><span>{{metric.unit==='celsius'?'实时温度':metric.visual.percent!==null?'已用':'运行状态'}}</span>
            </div>
            <span class="mci-framework-status-panel__metric-label">{{metric.visual.label}}</span><span v-if="metric.visual.detail" class="mci-framework-status-panel__metric-state">{{metric.visual.detail}}</span><span class="mci-framework-status-panel__source">{{scopeLabel(metric.sourceScope)}}<template v-if="metric.mountPoint"> · {{metric.mountPoint}}</template></span><time v-if="metric.observedAtUtc" :datetime="metric.observedAtUtc">{{timeLabel(metric.observedAtUtc)}}</time>
          </article></div></section>
          <p v-if="!sections.length" class="mci-framework-status-panel__empty">当前布局没有配置详情指标。</p>
        </div>
        <p v-if="state.reason&&state.snapshot" class="mci-framework-status-panel__error" role="status">{{state.reason}}</p>
        <footer><span role="status"><i :class="'is-'+state.phase" aria-hidden="true"></i>{{connectionLabel}}</span><button v-if="state.phase==='unavailable'||state.phase==='stale'" type="button" @click="runtime.retry()">重新读取</button><span v-if="state.snapshot" class="mci-framework-status-panel__observed">采样 {{timeLabel(state.snapshot.observedAtUtc)}}</span></footer>
      </section>
    </el-popover>
  </div>
</template>
<script setup>
import{computed,nextTick,onBeforeUnmount,onMounted,ref,shallowRef,useId,watch}from'vue';
import{useI18n}from'vue-i18n';
import{useDiyStore}from'@/pinia';import{DiyCommon}from'@/utils/diy.common.js';
import{getFrameworkStatusRuntime}from'@/utils/framework-status-runtime.mjs';
import{statusConnectionLabel}from'@/utils/framework-status-client.mjs';
import{metricVisual,metricIcon,metricShortLabel,sectionGauges,ROTATION_INTERVAL_MS}from'@/utils/framework-status-presentation.mjs';
import{isFrameworkStatusHidden}from'@/utils/framework-functions.mjs';
const props=defineProps({placement:{type:String,default:'top',validator:v=>['top','sidebar'].includes(v)},collapsed:{type:Boolean,default:false}});
const {t}=useI18n({useScope:'global'});
const store=useDiyStore(),runtime=getFrameworkStatusRuntime(store,{DiyCommon,watch}),state=shallowRef(runtime.read()),opened=ref(false),reference=ref(null),panel=ref(null),pageVisible=ref(typeof document==='undefined'||document.hidden!==true),rotationIndex=ref(0),panelId='mci-framework-status-'+useId();
let release=null,closeTimer=null,rotationTimer=null,pinned=false,returnFocus=null,pendingFocus=false;
const area=computed(()=>state.value.config?.[props.placement]),shown=computed(()=>!isFrameworkStatusHidden(store.SysConfig,props.placement)&&state.value.phase!=='disabled'&&state.value.config?.enabled!==false&&state.value.config?.widgets.length!==0&&area.value?.enabled!==false);
const find=id=>state.value.snapshot?.metrics.find(m=>m.id===id);
// 缺配置时仅画诚实的未知占位；不写默认布局、不把null补0，已配置的空数组始终保持隐藏。
const placeholder=id=>({id,label:id==='memory.usedPercent'?'内存已用':id==='disk.availablePercent'?'磁盘剩余':id==='cpu.usedPercent'?'CPU占用':'状态指标',unit:'percent',value:null,total:null,status:'unavailable',observedAtUtc:null});
const slots=ids=>ids.map(id=>find(id)||placeholder(id));
const topMetrics=computed(()=>{const configured=slots(state.value.config?.top.metricIds??['memory.usedPercent','cpu.usedPercent','disk.availablePercent']);const available=configured.filter(m=>m.value!==null&&m.status!=='unavailable');return available.length?available:configured.slice(0,1);}),sidebarMetrics=computed(()=>slots((state.value.config?.sidebar.metricIds??['memory.usedPercent','disk.availablePercent']).slice(0,state.value.config?.sidebar.maxRows||3)));
const activeMetric=computed(()=>topMetrics.value[rotationIndex.value%Math.max(1,topMetrics.value.length)]);
const activeVisual=computed(()=>metricVisual(activeMetric.value,state.value.observedNow,state.value.snapshot?.staleAfterMs));
const shortLabel=metric=>metricShortLabel(metric,key=>t(`Msg.FrameworkLabels.${key}`)),iconPath=metricIcon;
const localizedUsageMetrics = new Set(["memory.usedPercent", "disk.usedPercent", "disk.availablePercent"]);
// 系统盘新旧协议分别可发出占用或剩余比例，展示层将两者都转换成占用率。
const displayMetricLabel = (metric, fallback) => localizedUsageMetrics.has(metric?.id)
    ? t("Msg.FrameworkLabels.used", { label: shortLabel(metric) })
    : fallback;
const orbLabel=computed(()=>[displayMetricLabel(activeMetric.value,activeVisual.value.label),activeVisual.value.value,activeVisual.value.detail,connectionLabel.value].filter(Boolean).join('，'));
const metricSummary=metric=>{
  const value=visual(metric);
  const label=displayMetricLabel(metric,value.label);
  return `${label} ${value.value}`;
};
const sidebarLabel=computed(()=>[t('Msg.FrameworkLabels.status'),...sidebarMetrics.value.map(metricSummary)].join('，'));
const sections = computed(() => (state.value.snapshot?.sections || []).map(section => {
    const metrics = sectionGauges(section.metricIds.map(find).filter(Boolean), state.value.observedNow, state.value.snapshot?.staleAfterMs);
    return {
        ...section,
        metrics: metrics.map(metric => ({
            ...metric,
            visual: { ...metric.visual, label: displayMetricLabel(metric, metric.visual.label) }
        }))
    };
}).filter(section => section.metrics.length));
const connectionLabel=computed(()=>statusConnectionLabel(state.value));
const emptyHelp=computed(()=>({'not-installed':'安装配套组件后可重新读取，也会定期检查安装状态。','auth-required':'请重新登录后再读取。','permission-denied':'请使用具有相应权限的账号。','upgrade-required':'升级配套后端后可重新读取。'})[state.value.reasonCode]||'可稍后手动重新读取。');
const visual=m=>metricVisual(m,state.value.observedNow,state.value.snapshot?.staleAfterMs);
const scopeLabel=v=>({host:'宿主机',container:'容器',service:'服务'})[v]||'来源未确认';
const timeLabel=v=>{const t=Date.parse(v);return Number.isFinite(t)?new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(t):'时间未确认';};
function cancelClose(){if(closeTimer!==null)clearTimeout(closeTimer);closeTimer=null;}
function focusPanel(){if(pendingFocus&&opened.value){panel.value?.focus?.({preventScroll:true});pendingFocus=false;}}
function openHover(){cancelClose();if(shown.value)opened.value=true;}
function clickOpen(event){cancelClose();if(pinned&&opened.value){closePanel(true);return;}returnFocus=event?.currentTarget||document.activeElement;pinned=true;pendingFocus=true;opened.value=true;void nextTick(focusPanel);}
function closePanel(restore=false){cancelClose();opened.value=false;pinned=false;pendingFocus=false;if(restore&&returnFocus?.isConnected!==false)returnFocus?.focus?.({preventScroll:true});returnFocus=null;}
function scheduleClose(){if(pinned)return;cancelClose();closeTimer=setTimeout(()=>closePanel(false),200);}
function onFocusOut(event){const target=event.relatedTarget;if(reference.value?.contains?.(target)||panel.value?.contains?.(target))return;if(pinned)closePanel(false);else scheduleClose();}
function stopRotation(){if(rotationTimer!==null)clearInterval(rotationTimer);rotationTimer=null;}
function syncRotation(){stopRotation();if(props.placement==='top'&&shown.value&&pageVisible.value&&topMetrics.value.length>1)rotationTimer=setInterval(()=>{rotationIndex.value=(rotationIndex.value+1)%topMetrics.value.length;},ROTATION_INTERVAL_MS);}
function visibilityChanged(){pageVisible.value=document.hidden!==true;syncRotation();}
watch(shown,value=>{if(!value)closePanel(false);syncRotation();});
watch(()=>topMetrics.value.map(m=>m.id).join('|'),()=>{rotationIndex.value=0;syncRotation();});
watch(()=>[store.ApiBase,store.OsClient,store.CurrentUser?.Id,store.Token],()=>{closePanel(false);rotationIndex.value=0;});
// 这是纯展示轮播，不发起采样请求；隐藏与卸载即停，恢复沿用最后已核验数据。
onMounted(()=>{release=runtime.acquire(value=>{state.value=value;},{placement:props.placement});document.addEventListener?.('visibilitychange',visibilityChanged);syncRotation();});
onBeforeUnmount(()=>{closePanel(false);stopRotation();release?.();document.removeEventListener?.('visibilitychange',visibilityChanged);});
</script>
<style scoped>
.mci-framework-status{min-width:0;flex:0 0 auto;color:var(--el-text-color-regular,var(--mci-text-primary,#334155));font-size:12px;line-height:1.4}
.mci-framework-status__reference{display:flex;align-items:center;gap:2px;min-width:0}
.mci-framework-status button{display:inline-flex;align-items:center;justify-content:center;gap:5px;font:inherit;cursor:pointer;color:inherit;background:transparent;border:1px solid transparent;border-radius:var(--mci-shape-button,6px);height:40px;min-height:36px;line-height:1}
.mci-framework-status button:hover,.mci-framework-status button:active{background:var(--el-fill-color-light,rgba(100,116,139,.1));color:inherit}
.mci-framework-status button:focus-visible,.mci-framework-status-panel button:focus-visible,.mci-framework-status-panel:focus-visible{outline:2px solid var(--mci-color-primary-readable,#6c2bd9);outline-offset:2px}
.mci-framework-status .mci-framework-status__orb{--mci-status-accent:var(--mci-text-tertiary,#94a3b8);--mci-status-orb-text:var(--sidebar-text-color,var(--mci-text-primary,#334155));--mci-status-orb-surface:var(--sidebar-bg-color,var(--mci-bg-elevated,#fff));position:relative;isolation:isolate;box-sizing:border-box;width:44px;height:44px;min-height:44px;padding:10px;border:0;border-radius:var(--mci-radius-full,50%);background:transparent;color:var(--mci-status-orb-text);flex:none}
.mci-framework-status .mci-framework-status__orb:hover,.mci-framework-status .mci-framework-status__orb:active{background:var(--sidebar-hover-bg,rgba(100,116,139,.08));color:var(--mci-status-orb-text)}
.mci-framework-status__orb.is-level-1,.mci-framework-status-panel__metric.is-level-1{--mci-status-accent:var(--mci-color-cyan,#22d3ee)}.mci-framework-status__orb.is-level-2,.mci-framework-status-panel__metric.is-level-2{--mci-status-accent:var(--mci-color-success,#34d399)}.mci-framework-status__orb.is-level-3,.mci-framework-status-panel__metric.is-level-3{--mci-status-accent:var(--mci-color-warning,#facc15)}.mci-framework-status__orb.is-level-4,.mci-framework-status-panel__metric.is-level-4{--mci-status-accent:var(--mci-color-orange,#fb923c)}.mci-framework-status__orb.is-level-5,.mci-framework-status-panel__metric.is-level-5{--mci-status-accent:var(--mci-color-danger,#fb7185)}
.mci-framework-status__vortex{position:absolute;inset:10px;overflow:hidden;border-radius:50%;background:color-mix(in srgb,var(--mci-status-accent) 12%,var(--mci-status-orb-surface));box-shadow:0 0 0 1px color-mix(in srgb,var(--mci-status-accent) 72%,var(--mci-status-orb-text));pointer-events:none}
.mci-framework-status__vortex::before,.mci-framework-status__vortex::after,.mci-framework-status__vortex>span{content:'';position:absolute;inset:-16%;border-radius:50%;pointer-events:none}
/* 漩涡只旋转三层局部材质，文字独立在上层；不使用Canvas、滤镜或每帧JS。 */
.mci-framework-status__vortex::before{background:conic-gradient(from 22deg,transparent 0deg,var(--mci-status-accent) 38deg,transparent 92deg,transparent 155deg,var(--mci-status-accent) 206deg,transparent 260deg,transparent 360deg);opacity:.3;animation:mci-status-orbit 9s linear infinite}
.mci-framework-status__vortex::after{inset:0;background:radial-gradient(ellipse at 50% 50%,var(--mci-status-orb-surface) 0 36%,color-mix(in srgb,var(--mci-status-orb-surface) 80%,transparent) 62%,transparent 80%);transform:rotate(-25deg);animation:mci-status-orbit 13s linear infinite reverse}
.mci-framework-status__vortex>span{inset:16%;border:1px solid color-mix(in srgb,var(--mci-status-accent) 72%,transparent);border-inline-end-color:transparent;border-radius:45%;transform:rotate(30deg);animation:mci-status-orbit 7s linear infinite}
.mci-framework-status__orb-value{position:relative;z-index:1;color:var(--mci-status-orb-text);font-size:9px;font-weight:650;font-variant-numeric:tabular-nums;letter-spacing:-.5px;line-height:1}
.mci-framework-status__orb-unknown{position:absolute;z-index:2;top:10px;inset-inline-end:10px;width:3px;height:3px;border-radius:50%;background:var(--mci-status-accent)}
@keyframes mci-status-orbit{to{transform:rotate(360deg)}}
.is-motion-paused .mci-framework-status__vortex::before,.is-motion-paused .mci-framework-status__vortex::after,.is-motion-paused .mci-framework-status__vortex>span{animation-play-state:paused}
.mci-framework-status svg,.mci-framework-status-panel svg{width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.mci-framework-status--sidebar{width:100%;margin:0;color:var(--sidebar-footer-text-color,var(--sidebar-text-color,#f8fafc))}.mci-framework-status--sidebar .mci-framework-status__reference{display:block}
.mci-framework-status__sidebar{width:100%;min-height:36px;height:36px!important;padding:0 6px;justify-content:center!important;gap:12px!important;flex-wrap:nowrap;text-align:left}.mci-framework-status--sidebar button:hover,.mci-framework-status--sidebar button:active{background:transparent;color:inherit}
.mci-framework-status__sidebar-row{display:inline-flex;align-items:center;gap:4px;min-width:0;flex:0 1 auto;white-space:nowrap;font-size:12px}.mci-framework-status__sidebar-row svg{width:14px;height:14px}.mci-framework-status__sidebar-row strong{flex:none;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums}.mci-framework-status__sidebar-row>span{min-width:0;max-width:48px;overflow:hidden;text-overflow:ellipsis}
.mci-framework-status.is-collapsed{margin:0}.is-collapsed .mci-framework-status__sidebar{min-height:44px;height:44px!important;justify-content:center!important;padding:0}
.mci-framework-status i,.mci-framework-status-panel footer i{display:inline-block;flex:none;width:4px;height:4px;border-radius:50%;background:var(--mci-text-tertiary,#64748b)}.mci-framework-status i.is-live,.mci-framework-status-panel footer i.is-live{background:var(--mci-color-success,#10b981)}.mci-framework-status i.is-stale,.mci-framework-status-panel footer i.is-stale{background:var(--mci-color-warning,#f59e0b)}
.mci-framework-status-panel{box-sizing:border-box;width:700px;max-width:calc(100vw - 24px);max-height:min(680px,calc(100dvh - 32px));overflow-y:auto;overscroll-behavior:contain;padding:18px;color:var(--mci-text-primary,#0f172a);background:var(--mci-bg-elevated,#fff);font-size:12px;line-height:1.5;border-radius:var(--mci-shape-panel,8px)}
.mci-framework-status-panel>header{display:flex;align-items:center;justify-content:space-between;gap:12px}.mci-framework-status-panel h2{font-size:16px;line-height:1.5;margin:0;font-weight:600}.mci-framework-status-panel header p{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin:6px 0 0;font-size:11px;color:var(--mci-text-secondary,#475569)}.mci-framework-status-panel__scope{padding:2px 6px;background:var(--mci-bg-soft,#f1f5f9);border-radius:var(--mci-shape-button,6px)}
.mci-framework-status-panel button{min-height:32px;padding:6px 10px;border:1px solid var(--mci-border-strong,#cbd5e1);border-radius:var(--mci-shape-button,6px);background:var(--mci-bg-soft,#f1f5f9);color:var(--mci-text-primary,#0f172a);font:inherit;cursor:pointer}.mci-framework-status-panel button:hover,.mci-framework-status-panel button:active{background:var(--mci-bg-card-hover,#e2e8f0);border-color:var(--mci-color-primary-readable,#6c2bd9);color:var(--mci-text-primary,#0f172a)}.mci-framework-status-panel .mci-framework-status-panel__close{display:grid;place-items:center;flex:none;width:36px;height:36px;padding:0}
.mci-framework-status-panel__section{margin-top:18px}.mci-framework-status-panel h3{font-size:11px;font-weight:600;line-height:1.5;margin:0 0 8px;color:var(--mci-text-secondary,#475569)}.mci-framework-status-panel__grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.mci-framework-status-panel__metric{--mci-status-accent:var(--mci-text-tertiary,#94a3b8);display:flex;flex-direction:column;align-items:center;text-align:center;gap:4px;min-width:0;padding:10px 7px;overflow-wrap:anywhere;background:transparent;border-radius:var(--mci-shape-panel,8px)}.mci-framework-status-panel__metric-label{font-size:12px;font-weight:600;color:var(--mci-text-primary,#334155)}.mci-framework-status-panel__source,.mci-framework-status-panel__metric time,.mci-framework-status-panel__metric-state{font-size:10px;color:var(--mci-text-secondary,#475569)}
.mci-framework-status-panel__gauge{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;width:100px;height:100px;margin-bottom:5px;color:var(--mci-text-primary,#0f172a)}.mci-framework-status-panel__gauge>svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg);stroke-width:5;stroke-linecap:round}.mci-framework-status-panel__track{stroke:var(--mci-border-color,#e2e8f0)}.mci-framework-status-panel__progress{stroke:var(--mci-status-accent,var(--mci-color-primary-readable,#6c2bd9))}.mci-framework-status-panel__gauge>strong{font-size:21px;font-weight:600;font-variant-numeric:tabular-nums;line-height:1.3}.mci-framework-status-panel__gauge>span{font-size:10px;color:var(--mci-text-secondary,#475569)}
.mci-framework-status-panel__checking{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:18px 0}.mci-framework-status-panel__checking>span{height:80px;background:var(--mci-bg-soft,#f1f5f9);border-radius:var(--mci-shape-panel,8px)}.mci-framework-status-panel__checking p{grid-column:1/-1;margin:0;color:var(--mci-text-secondary,#475569)}.mci-framework-status-panel__empty{padding:18px 0;font-size:12px;line-height:1.8;color:var(--mci-text-secondary,#475569)}.mci-framework-status-panel__empty strong{color:var(--mci-text-primary,#0f172a);font-weight:500}.mci-framework-status-panel__empty p{margin:6px 0 0}
.mci-framework-status-panel__error{font-size:11px;color:var(--mci-text-secondary,#475569);margin:10px 0 0}
.mci-framework-status-panel footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:16px;padding-top:12px;border-top:1px solid var(--mci-border-color,#e2e8f0);font-size:10px;color:var(--mci-text-secondary,#475569)}.mci-framework-status-panel footer>span{display:flex;align-items:center;gap:6px}.mci-framework-status-panel__observed{margin-left:auto}
@media(pointer:coarse){.mci-framework-status button{min-height:44px}.mci-framework-status-panel button{min-height:44px;min-width:44px}}
@media(max-width:600px){.mci-framework-status-panel__grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:480px){.mci-framework-status-panel{padding:14px;max-height:calc(100dvh - 24px);padding-bottom:max(14px,env(safe-area-inset-bottom))}}
@media(max-width:340px){.mci-framework-status-panel__grid{grid-template-columns:repeat(1,minmax(0,1fr))}}
@media(forced-colors:active){.mci-framework-status button,.mci-framework-status-panel{background:Canvas;color:CanvasText;border:1px solid ButtonText}.mci-framework-status-panel__progress{stroke:Highlight}}
</style>
