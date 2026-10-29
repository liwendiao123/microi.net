<template>
  <section class="mci-generic" :aria-busy="state.busy" aria-labelledby="generic-runtime-title">
    <header><div><h3 id="generic-runtime-title">其他高流量公开文件</h3><p>首次达到完整日阈值后保留 NAS 优先偏好，不因次日低流量取消；完成副本校验才分流。脚本通过上方已发布应用的完整依赖组处理。</p></div><button type="button" :disabled="state.busy || !sessionIdentity" @click="model.refresh">刷新文件状态</button></header>
    <p v-if="state.error" class="mci-generic__error" role="alert">{{ state.error }}</p>
    <p v-if="state.notice" role="status">{{ state.notice }}</p>
    <div v-if="state.busy && !state.loaded" class="mci-generic__skeleton" role="status" aria-label="正在读取公开文件分流状态"><i v-for="n in 3" :key="n"></i></div>
    <p v-else-if="!state.loaded">{{ sessionIdentity ? '尚未读取文件分流状态。' : '等待当前租户的管理员会话。' }}</p>
    <p v-else-if="!state.supported">当前后端尚未提供通用文件分流。上方应用组按已有能力继续运行。</p>
    <template v-else>
      <p>当前阈值：{{ formatResourceBytes(state.capabilities.ThresholdBytes) }} / 24 小时。自动复制单文件上限 {{ formatResourceBytes(state.capabilities.GenericObjectMaxBytes) }}，最多 {{ state.capabilities.GenericDependencyMaxObjects }} 个依赖文件。超限文件保持原下载。</p>
      <form @submit.prevent="register"><label>补充公开对象路径<input v-model="objectKey" maxlength="1000" required placeholder="目录/文件.glb" :disabled="locked" autocomplete="off" /><small>只填写公开桶内的对象 Key，保留名称中的空格，不含域名或签名参数。登记不跳过流量阈值与副本校验。</small></label><button type="submit" :disabled="locked">纳入自动评估</button></form>
      <div class="mci-generic__filter"><label>搜索路径<input v-model="filter" type="search" placeholder="文件名或目录" /></label><span>已读取 {{ state.rows.length }} 项，最多展示 1000 项</span></div>
      <div v-if="visibleRows.length" class="mci-generic__list">
        <article v-for="row in visibleRows" :key="row.ObjectKey">
          <div><h4 :title="row.ObjectKey">{{ row.ObjectKey }}</h4><p>{{ genericRowLabel(row, now) }}</p><small v-if="row.PersistentPreference">已持久保留 NAS 优先偏好；停用、权限变化与新版本校验仍有效。</small><small v-if="row.LastErrorCode">{{ genericFailure(row.LastErrorCode) }} <span>{{ row.LastErrorCode }}</span></small><small v-if="row.ProjectionPending">目录显示同步待重试，以上为可信运行状态。</small><small v-if="row.StagingCleanupPending">私有中转分片待清理。</small></div>
          <dl><div><dt>完整日已确认流量下界</dt><dd>{{ formatResourceBytes(row.Qualification?.ConfirmedBytesLowerBound) }}</dd><small>{{ windowText(row.Qualification) }}</small></div><div><dt>已复制字节</dt><dd>{{ formatResourceBytes(row.CopiedBytes) }}</dd><small>最近更新 {{ timeText(row.UpdatedAtUtc) }}</small></div></dl>
          <button type="button" :disabled="locked" @click="model.mutate(row.Enabled ? 'DisablePublicObject' : 'EnablePublicObject', row.ObjectKey)">{{ row.Enabled ? '暂停分流' : '恢复评估' }}</button>
        </article>
      </div>
      <p v-else>{{ state.rows.length ? '没有匹配的对象路径。' : '尚无通用文件记录。可信采集发现达到阈值的公开文件后会自动纳入。' }}</p>
      <footer v-if="filteredRows.length > pageSize"><span>第 {{ page }} / {{ pages }} 页</span><button type="button" :disabled="page <= 1" @click="page--">上一页</button><button type="button" :disabled="page >= pages" @click="page++">下一页</button></footer>
      <p>流量未完整覆盖所有请求，未知不计为零。允许分流表示副本校验已通过，实际下载下降与节省金额仍需日志和完整日账单确认。暂停先停止新分流，旧副本访问以撤权结果为准；私有文件继续使用原有鉴权。</p>
    </template>
  </section>
</template>
<script setup>
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { configureV8 } from '../microi'
import { formatResourceBytes } from '../file-resource-directory.mjs'
import { createGenericRuntime, genericFailure, genericResourceEngine, genericRowLabel, genericState, pendingGenericWrites } from '../generic-resource-runtime.mjs'
const props = defineProps({ sessionIdentity: { type: String, required: true } })
const state = reactive(genericState()), objectKey = ref(''), filter = ref(''), page = ref(1), now = ref(Date.now()), pageSize = 20
const locked = computed(() => state.busy || state.uncertain || !state.supported)
const filteredRows = computed(() => state.rows.filter(r => r.ObjectKey.toLowerCase().includes(filter.value.toLowerCase())))
const pages = computed(() => Math.max(1, Math.ceil(filteredRows.value.length / pageSize)))
const visibleRows = computed(() => filteredRows.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const timeText = seconds => Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + ' 北京时间' : '未知'
const windowText = q => q && Number(q.WindowEndUtc) - Number(q.WindowStartUtc) === 86400 ? `${timeText(q.WindowStartUtc)} — ${timeText(q.WindowEndUtc)}` : '等待可信完整窗口'
const model = createGenericRuntime(async payload => { const v8 = configureV8(); return v8.Http?.Post ? v8.Http.Post({ Url: genericResourceEngine, PostParam: payload }) : v8.post(genericResourceEngine, payload) }, state, pendingGenericWrites)
async function register() { const identity = props.sessionIdentity; if (await model.mutate('RegisterPublicObject', objectKey.value)) { if (identity === props.sessionIdentity) objectKey.value = '' } }
watch([filter, () => state.rows], () => { page.value = 1 })
watch(() => props.sessionIdentity, identity => { model.reset(identity); objectKey.value = ''; filter.value = ''; page.value = 1; if (identity) void model.refresh() }, { immediate: true })
// No network polling; the clock only prevents an expired proof remaining visually Ready.
let timer = null, hostHidden = false
function syncClock() { clearInterval(timer); timer = null; now.value = Date.now(); if (!hostHidden && !document.hidden) timer = setInterval(() => { now.value = Date.now() }, 1000) }
function hostState(event) { if (event.detail?.appState === 'afterhidden') hostHidden = true; else if (event.detail?.appState === 'aftershow') hostHidden = false; syncClock() }
document.addEventListener('visibilitychange', syncClock)
window.addEventListener('appstate-change', hostState)
syncClock()
onBeforeUnmount(() => { clearInterval(timer); document.removeEventListener('visibilitychange', syncClock); window.removeEventListener('appstate-change', hostState); model.dispose() })
</script>
<style scoped>
.mci-generic{margin-block:var(--mci-space-5,20px);padding:var(--mci-space-4,16px);border:1px solid var(--obs-border);border-radius:var(--mci-shape-panel,12px);color:var(--obs-text);background:var(--obs-panel);min-width:0}.mci-generic header,.mci-generic form,.mci-generic__filter,.mci-generic footer{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--mci-space-3,12px)}.mci-generic h3{margin:0;font-size:var(--mci-text-lg,17px)}.mci-generic h4{margin:0;overflow-wrap:anywhere;font-size:var(--mci-text-sm,14px)}.mci-generic p,.mci-generic small,.mci-generic dt,.mci-generic__filter>span{font-size:var(--mci-text-xs,12px);color:var(--obs-muted);line-height:1.65}.mci-generic small{display:block;overflow-wrap:anywhere}.mci-generic .mci-generic__error{color:var(--mci-color-danger,var(--obs-text));font-weight:600}.mci-generic label{display:grid;gap:var(--mci-space-2,8px);font-size:var(--mci-text-sm,14px);min-width:0}.mci-generic form>label{flex:1;min-width:min(100%,280px)}.mci-generic input,.mci-generic button{box-sizing:border-box;font:inherit;min-height:var(--mci-touch-target,44px);padding:var(--mci-space-2,8px) var(--mci-space-3,12px);border:1px solid var(--obs-muted);border-radius:var(--mci-shape-input,8px);background:var(--obs-bg);color:var(--obs-text)}.mci-generic input{min-width:0;width:100%}.mci-generic button{display:inline-flex;align-items:center;justify-content:center;line-height:1.2;cursor:pointer}.mci-generic button:hover:not(:disabled),.mci-generic button:active:not(:disabled){background:var(--obs-panel);color:var(--obs-text);border-color:var(--obs-text)}.mci-generic button:disabled{opacity:.6;cursor:not-allowed;color:var(--obs-text);background:var(--obs-bg)}.mci-generic :focus-visible{outline:2px solid var(--obs-text);outline-offset:3px}.mci-generic__filter{margin-block:var(--mci-space-4,16px)}.mci-generic__list article{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) auto;gap:var(--mci-space-4,16px);padding-block:var(--mci-space-4,16px);border-top:1px solid var(--obs-border);align-items:start}.mci-generic dl{display:grid;gap:var(--mci-space-3,12px);margin:0}.mci-generic dd{margin:4px 0;font-size:var(--mci-text-sm,14px);font-weight:650}.mci-generic footer{justify-content:flex-end}.mci-generic__skeleton{display:grid;gap:12px;margin-top:16px}.mci-generic__skeleton i{display:block;height:120px;border-radius:var(--mci-shape-panel,12px);background:linear-gradient(100deg,var(--obs-bg),var(--obs-border),var(--obs-bg));background-size:200% 100%;animation:mci-generic-loading 1.2s infinite}@keyframes mci-generic-loading{to{background-position:-200% 0}}@media(max-width:800px){.mci-generic__list article{grid-template-columns:minmax(0,1fr) auto}.mci-generic__list article>div{grid-column:1/-1}}@media(max-width:520px){.mci-generic{padding:var(--mci-space-3,12px)}.mci-generic form{display:grid}.mci-generic__list article{display:flex;flex-direction:column}.mci-generic header>button,.mci-generic article>button{width:100%}}@media(prefers-reduced-motion:reduce){.mci-generic__skeleton i{animation:none}}
</style>
