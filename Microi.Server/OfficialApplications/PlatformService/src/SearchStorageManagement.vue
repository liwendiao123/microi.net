<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { configureV8, dispatch, getContext, subscribeContext } from './microi.js'
import { boundedRequest, managementReason, readIndexResult, readManagementResult } from './search-storage-management.mjs'

const context = ref(getContext()), loading = ref(true), error = ref(''), notice = ref(''), status = ref(null)
const rows = ref([]), total = ref(0), page = ref(1), keyword = ref(''), tablesLoading = ref(false), busy = ref('')
const indexes = ref({}), uncertain = ref({}), frameOpen = ref(false), frameLoaded = ref(false)
let generation = 0, mounted = false
const storage = computed(() => String(context.value.microRoute).includes('object-storage'))
const admin = computed(() => !!context.value.token && Number(context.value.currentUser?.Level || 0) >= 9999)
const nativeUrl = computed(() => status.value?.ConsoleUrls?.[storage.value ? 'MinIO' : 'SearchEngine'] || '')
const title = computed(() => storage.value ? '对象存储管理' : '搜索引擎管理')
const style = computed(() => {
  const t = context.value.themeTokens || {}, dark = context.value.themeMode === 'dark'
  return { '--mci-manage-surface': t.surface || (dark ? '#19202b' : '#ffffff'), '--mci-manage-bg': t.background || (dark ? '#121924' : '#f6f8fb'),
    '--mci-manage-text': t.textPrimary || (dark ? '#edf1f7' : '#172133'), '--mci-manage-muted': t.textSecondary || (dark ? '#aebace' : '#64748b'),
    '--mci-manage-border': t.border || (dark ? '#354052' : '#e2e8f0'), '--mci-manage-primary': context.value.themeColor || '#409eff',
    '--mci-manage-link': context.value.themePrimaryText || context.value.themeColor || '#337ecc', '--mci-manage-on-primary': context.value.themeOnPrimary || '#ffffff' }
})
const unsubscribe = subscribeContext(data => { context.value = data })
const current = key => mounted && key === generation
function engine(action, parameters = {}) {
  return boundedRequest(configureV8().ApiEngine.Run({ ApiEngineKey: 'platform-search-engine', Action: action, ...parameters }))
}
async function loadTables(nextPage = 1, key = generation) {
  if (!admin.value || storage.value || !current(key)) return
  tablesLoading.value = true
  try {
    const query = { FormEngineKey: 'diy_table', _SelectFields: ['Id', 'Name', 'Description'], _PageIndex: nextPage, _PageSize: 12,
      _OrderBy: 'Name', _OrderByType: 'ASC', _Where: keyword.value.trim() ? [['Name', 'Like', keyword.value.trim().slice(0, 100)]] : [] }
    const result = await boundedRequest(configureV8().FormEngine.GetTableData(query))
    if (!current(key)) return
    if (Number(result?.Code) !== 1 || !Array.isArray(result.Data)) throw Error('TableReadFailed')
    rows.value = result.Data; total.value = Number(result.DataCount || 0); page.value = nextPage
  } catch { if (current(key)) { rows.value = []; error.value = '无法读取当前租户的数据表，请核对登录状态和表单管理权限。' } }
  finally { if (current(key)) tablesLoading.value = false }
}
async function load() {
  const key = ++generation
  loading.value = true; error.value = ''; notice.value = ''; status.value = null; rows.value = []; indexes.value = {}; uncertain.value = {}
  frameOpen.value = false; frameLoaded.value = false
  if (!admin.value) { loading.value = false; error.value = '此管理页面仅向当前租户的平台管理员开放。'; return }
  try {
    const result = await engine('Status')
    if (!current(key)) return
    status.value = readManagementResult(result)
  } catch {
    if (current(key)) error.value = '无法读取管理状态。请确认当前会话拥有平台管理员权限，并更新到包含搜索管理接口的后端版本。'
  } finally {
    if (current(key)) { loading.value = false; await loadTables(1, key) }
  }
}
async function inspect(row) {
  const key = generation
  if (busy.value || !admin.value) return
  busy.value = row.Id; notice.value = ''
  try {
    const data = readIndexResult(await engine('DescribeIndex', { TableId: row.Id }), row.Id)
    if (!current(key)) return
    indexes.value = { ...indexes.value, [row.Id]: data }
    // 只在权威回读成功后解除本表“结果未知”，避免写请求超时后的自动重发。
    uncertain.value = { ...uncertain.value, [row.Id]: false }
  } catch { if (current(key)) notice.value = '索引状态读取失败；请检查搜索服务和当前表权限。' }
  finally { if (current(key)) busy.value = '' }
}
async function synchronize(row, action) {
  if (busy.value || !admin.value || uncertain.value[row.Id] || !status.value?.Reachable) return
  const label = action === 'AsyncIndex' ? '同步索引结构' : '同步表数据'
  if (!window.confirm(`${label}：${row.Name}。仅操作当前租户对应索引；数据同步可能耗时。是否继续？`)) return
  const key = generation
  busy.value = row.Id; notice.value = ''
  try {
    const result = await engine(action, { TableId: row.Id })
    if (!current(key)) return
    if (Number(result?.Code) !== 1) { notice.value = `${label}未成功，请检查服务配置及后台日志。`; return }
    notice.value = `${row.Name}：${label}成功。请检查索引确认最新文档数量。`
    indexes.value = { ...indexes.value, [row.Id]: undefined }
  } catch {
    if (current(key)) { uncertain.value = { ...uncertain.value, [row.Id]: true }; notice.value = '同步请求结果未知，后台操作可能仍在执行。请先检查索引状态，再决定是否重试。' }
  } finally { if (current(key)) busy.value = '' }
}
function openFrame() { frameLoaded.value = false; frameOpen.value = true }
function hostNavigate() {
  const capability = context.value.hostCapabilities
  if (capability?.protocol === 'microi.host.v1' && capability.actions?.includes('navigate') &&
      dispatch('micro-app:host-action', { action: 'navigate', requestId: `storage-files-${Date.now()}`, to: '/mci-file-manage' })) {
    notice.value = '已请求宿主打开文件柜。'
  } else notice.value = '请从系统引擎 → 文件柜管理当前租户的业务文件。'
}
// 同一会话的正常续签不触发整页重读；身份/租户/路由变化才清理旧请求和可见数据。
watch(() => [context.value.apiBase, context.value.osClient, context.value.currentUser?.Id, !!context.value.token, admin.value, storage.value].join('|'), () => {
  if (mounted) { busy.value = ''; load() }
})
onMounted(() => { mounted = true; load() })
onUnmounted(() => { mounted = false; ++generation; unsubscribe() })
</script>

<template>
  <main class="mci-engine-management" :style="style" data-mci-ui-root="microi-platform-service" :data-theme="context.themeMode || 'light'">
    <header class="mci-management-heading"><div><h1>{{ title }}</h1><p>{{ storage ? '当前租户存储与原生控制台入口' : '集中检查表索引，维护结构与数据同步' }}</p></div><button :disabled="loading || !!busy" @click="load">↻ 刷新状态</button></header>
    <p v-if="error" class="mci-management-message" role="alert">{{ error }}</p>
    <p v-if="notice" class="mci-management-message" role="status">{{ notice }}</p>
    <section v-if="loading" class="mci-management-skeleton" aria-busy="true" aria-label="正在读取管理状态"><span></span><span></span><span></span></section>
    <template v-else-if="admin">
      <section class="mci-management-overview">
        <div><small>{{ storage ? '存储提供商' : 'Elasticsearch' }}</small><strong>{{ storage ? status?.StorageProvider || '待核对' : status ? managementReason(status.Reason) : '等待后端升级或恢复' }}</strong><p>{{ storage ? '业务文件继续由吾码权限和文件柜管理。' : '数据库是业务事实源；索引只作为可重建的搜索读模型。' }}</p></div>
        <div><small>原生控制台</small><strong>{{ nativeUrl ? (storage ? 'MinIO Console' : 'Kibana / 搜索控制台') : '尚未配置地址' }}</strong><p>在 SaaS 引擎 → 后端运行配置填写{{ storage ? 'MinIO控制台地址' : '搜索引擎控制台地址' }}。</p></div>
        <div class="mci-management-console-actions" v-if="nativeUrl"><a :href="nativeUrl" target="_blank" rel="noopener noreferrer">在新窗口打开 ↗</a><button :disabled="frameOpen" @click="openFrame">▣ 在页面内打开</button></div>
      </section>
      <section v-if="storage" class="mci-management-storage">
        <h2>文件与控制台</h2><p>文件柜用于当前租户的上传、检索和文件管理；MinIO Console 用于存储管理员维护桶与存储服务。使用各自已有权限，不自动共享登录。</p>
        <button @click="hostNavigate">▤ 打开文件柜</button>
        <p v-if="status?.StorageProvider && status.StorageProvider !== 'MinIO'">当前存储提供商为 {{ status.StorageProvider }}，MinIO 控制台是可选入口；不配置时保留当前存储方式。</p>
      </section>
      <section v-else class="mci-management-indexes">
        <div class="mci-management-toolbar"><h2>当前租户数据表</h2><form @submit.prevent="loadTables(1)"><label><span class="mci-management-sr">按表名搜索</span><input v-model="keyword" maxlength="100" placeholder="按表名搜索"></label><button :disabled="tablesLoading || !!busy">⌕ 查询</button></form></div>
        <div v-if="tablesLoading" class="mci-management-skeleton" aria-busy="true"><span></span><span></span><span></span></div>
        <div v-else-if="!rows.length" class="mci-management-empty">当前筛选没有可显示的数据表。</div>
        <div v-else class="mci-management-table-scroll"><table><thead><tr><th>表名 / 说明</th><th>索引状态</th><th>文档数</th><th>操作</th></tr></thead><tbody>
          <tr v-for="row in rows" :key="row.Id"><td><strong>{{ row.Name }}</strong><small>{{ row.Description || '未填写说明' }}</small></td><td>{{ indexes[row.Id]?.Exists === true ? '已建立' : indexes[row.Id]?.Exists === false ? '未建立' : '尚未检查' }}<small>{{ indexes[row.Id]?.IndexName || '' }}</small><small v-if="uncertain[row.Id]">同步结果未知，请先回读</small></td><td>{{ indexes[row.Id]?.DocumentCount ?? '—' }}</td><td><div class="mci-management-row-actions"><button :disabled="!!busy" @click="inspect(row)">{{ busy === row.Id ? '处理中…' : '检查索引' }}</button><button :disabled="!!busy || !status?.Reachable || uncertain[row.Id]" @click="synchronize(row, 'AsyncIndex')">同步结构</button><button :disabled="!!busy || !status?.Reachable || uncertain[row.Id]" @click="synchronize(row, 'AsyncTableDataToIndex')">同步数据</button></div></td></tr>
        </tbody></table></div>
        <footer><span>共 {{ total }} 张表 · 第 {{ page }} 页</span><div><button :disabled="page <= 1 || tablesLoading || !!busy" @click="loadTables(page - 1)">上一页</button><button :disabled="page * 12 >= total || tablesLoading || !!busy" @click="loadTables(page + 1)">下一页</button></div></footer>
      </section>
      <section v-if="frameOpen && nativeUrl" class="mci-management-native"><div class="mci-management-toolbar"><h2>{{ storage ? 'MinIO Console' : '搜索控制台' }}</h2><button @click="frameOpen = false">关闭嵌入</button></div><p>嵌入需要控制台允许当前来源，且浏览器允许其登录会话。载入事件不代表已登录；无法显示时请使用独立窗口。</p><iframe :key="nativeUrl" :src="nativeUrl" :title="storage ? 'MinIO Console' : '搜索控制台'" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads" @load="frameLoaded = true"/><p v-if="!frameLoaded" role="status">正在载入控制台…</p></section>
    </template>
  </main>
</template>

<style scoped>
.mci-engine-management{container-type:inline-size;width:100%;max-width:none;min-width:0;min-height:var(--micro-app-available-height,100vh);box-sizing:border-box;padding:16px;color:var(--mci-manage-text);background:var(--mci-manage-bg);font:14px/1.6 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif}
.mci-management-heading,.mci-management-toolbar,.mci-management-indexes footer{display:flex;align-items:center;justify-content:space-between;gap:12px}.mci-management-heading{margin-bottom:16px}.mci-management-heading h1{font-size:22px;line-height:1.4;margin:0}.mci-engine-management h2{font-size:16px;margin:0}.mci-engine-management p{margin:5px 0 0;color:var(--mci-manage-muted)}
.mci-engine-management button,.mci-management-console-actions a{min-height:36px;padding:6px 12px;border:1px solid var(--mci-manage-border);border-radius:6px;background:var(--mci-manage-surface);color:var(--mci-manage-link);font:inherit;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:5px}.mci-engine-management button:disabled{opacity:.5;cursor:default}.mci-engine-management :focus-visible{outline:2px solid var(--mci-manage-link);outline-offset:3px}
.mci-management-overview{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:16px;padding:16px;border:1px solid var(--mci-manage-border);border-radius:8px;background:var(--mci-manage-surface)}.mci-management-overview small,.mci-management-overview strong{display:block}.mci-management-overview strong{font-size:17px;margin:4px 0}.mci-engine-management small{color:var(--mci-manage-muted)}.mci-management-console-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.mci-management-console-actions a{background:var(--mci-manage-primary);color:var(--mci-manage-on-primary)}
.mci-management-indexes,.mci-management-storage,.mci-management-native{margin-top:16px;padding:16px;border:1px solid var(--mci-manage-border);border-radius:8px;background:var(--mci-manage-surface)}.mci-management-storage button{margin-top:14px}.mci-management-toolbar{flex-wrap:wrap;margin-bottom:12px}.mci-management-toolbar form{display:flex;gap:8px}.mci-management-toolbar input{min-width:0;width:220px;max-width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid var(--mci-manage-border);border-radius:6px;background:var(--mci-manage-surface);color:var(--mci-manage-text);font:inherit}.mci-management-table-scroll{overflow:auto;min-width:0}.mci-engine-management table{width:100%;border-collapse:collapse;text-align:left}.mci-engine-management th{font-weight:600;color:var(--mci-manage-muted)}.mci-engine-management td,.mci-engine-management th{padding:11px 10px;border-bottom:1px solid var(--mci-manage-border);vertical-align:middle}.mci-engine-management td small{display:block;overflow-wrap:anywhere}.mci-management-row-actions{display:flex;gap:6px;flex-wrap:wrap}.mci-management-indexes footer{margin-top:14px;color:var(--mci-manage-muted)}.mci-management-indexes footer>div{display:flex;gap:8px}.mci-management-message{padding:10px 12px;border:1px solid var(--mci-manage-border);border-radius:6px;background:var(--mci-manage-surface);margin-bottom:12px!important}.mci-management-empty{padding:32px 12px;text-align:center;color:var(--mci-manage-muted)}.mci-management-native iframe{width:100%;height:max(540px,65vh);margin-top:14px;border:1px solid var(--mci-manage-border);border-radius:6px;box-sizing:border-box}.mci-management-skeleton{display:grid;gap:14px;padding:20px 0}.mci-management-skeleton span{height:18px;background:var(--mci-manage-border);border-radius:4px;animation:mci-management-pulse 1.6s ease-in-out infinite}.mci-management-skeleton span:nth-child(2){width:76%}.mci-management-skeleton span:nth-child(3){width:54%}.mci-management-sr{position:absolute;clip:rect(0,0,0,0);width:1px;height:1px;overflow:hidden}
@keyframes mci-management-pulse{50%{opacity:.4}}@media(prefers-reduced-motion:reduce){.mci-management-skeleton span{animation:none}}@container(max-width:800px){.mci-management-overview{grid-template-columns:minmax(0,1fr)}.mci-management-heading{align-items:flex-start}.mci-management-toolbar form{width:100%}.mci-management-toolbar label{flex:1;min-width:0}.mci-management-toolbar input{width:100%}.mci-engine-management table{min-width:620px}}@container(max-width:480px){.mci-engine-management button,.mci-management-console-actions a{min-height:44px}.mci-management-heading{flex-direction:column}.mci-management-indexes footer{flex-wrap:wrap}}
</style>
