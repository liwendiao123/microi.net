<template>
  <main class="mci-physical-import" :class="{ 'mci-physical-import--dark': context.themeMode === 'dark' }" :style="theme" data-mci-ui-root="physical-table-import">
    <header class="mci-physical-toolbar">
      <label class="mci-physical-database"><Coin aria-hidden="true" /><span>数据库</span>
        <select :value="state.databaseId" aria-label="选择数据库" :disabled="state.saving || state.loadingDatabases" @change="changeDatabase($event.target.value)">
          <option v-for="database in state.databases" :key="database.Id" :value="database.Id">{{ database.DbName }} · {{ database.DbType }}</option>
        </select>
      </label>
      <button class="mci-physical-button" :disabled="busy" @click="refresh"><Refresh aria-hidden="true" />刷新</button>
      <span class="mci-physical-summary">{{ state.tables.length }} 张物理表<span> · </span>{{ loadedCount }} 张已加载</span>
    </header>
    <div v-if="state.error" class="mci-physical-message mci-physical-message--error" role="alert">{{ state.error }}</div>
    <div v-if="state.success" class="mci-physical-message mci-physical-message--success" role="status">{{ state.success }}</div>
    <div class="mci-physical-workspace">
      <section class="mci-physical-panel mci-physical-list" aria-label="物理表清单" :aria-busy="state.loadingDatabases || state.loadingTables">
        <div class="mci-physical-list-tools">
          <label class="mci-physical-search"><Search aria-hidden="true" /><input v-model="keyword" aria-label="搜索物理表" placeholder="搜索表名或表单说明" :disabled="state.saving" /></label>
          <select v-model="status" aria-label="加载状态筛选" :disabled="state.saving">
            <option value="all">全部状态</option><option value="unloaded">未加载</option><option value="loaded">已加载</option>
          </select>
        </div>
        <div v-if="state.loadingTables || state.loadingDatabases" class="mci-physical-skeleton" role="status" aria-label="正在读取物理表">
          <div v-for="row in 9" :key="row"><span /><span /></div>
        </div>
        <div v-else-if="!filtered.length" class="mci-physical-empty"><Coin aria-hidden="true" /><strong>{{ keyword || status !== 'all' ? '没有匹配的物理表' : '当前数据库没有可读取的物理表' }}</strong><span>调整搜索条件，或刷新数据库清单。</span></div>
        <div v-else class="mci-physical-table-list">
          <button v-for="table in paged" :key="tableIdentity(state.databaseId, table.Name)" class="mci-physical-table-option" :aria-pressed="state.selected?.Name === table.Name" :disabled="state.saving" @click="model.selectTable(table)">
            <span class="mci-physical-table-name"><strong>{{ table.Name }}</strong><small v-if="table.Description && table.Description !== table.Name">{{ table.Description }}</small></span>
            <span class="mci-physical-status" :class="{ 'mci-physical-status--loaded': isLoaded(table) }">{{ isLoaded(table) ? '已加载' : '未加载' }}</span>
          </button>
        </div>
        <footer class="mci-physical-pagination"><span>{{ filtered.length }} 张</span><button :disabled="page <= 1 || state.saving" aria-label="上一页" @click="page--">上一页</button><span>{{ page }} / {{ pageCount }}</span><button :disabled="page >= pageCount || state.saving" aria-label="下一页" @click="page++">下一页</button></footer>
      </section>
      <section class="mci-physical-panel mci-physical-preview" aria-label="物理字段预览" :aria-busy="state.loadingColumns">
        <header class="mci-physical-preview-title"><div><strong>{{ state.selected?.Name || '字段结构预览' }}</strong><span>{{ state.selected ? databaseLabel : '选择左侧物理表，查看已有字段、说明与类型' }}</span></div><span v-if="state.selected" class="mci-physical-status" :class="{ 'mci-physical-status--loaded': isLoaded(state.selected) }">{{ isLoaded(state.selected) ? '已加载' : `${state.columns.length} 个字段` }}</span></header>
        <div v-if="state.loadingColumns" class="mci-physical-skeleton" role="status" aria-label="正在读取物理字段"><div v-for="row in 9" :key="row"><span /><span /><span /></div></div>
        <div v-else-if="!state.selected" class="mci-physical-empty"><List aria-hidden="true" /><strong>先选择一张物理表</strong><span>仅预览结构，不读取表内业务数据。</span></div>
        <div v-else-if="!state.columns.length" class="mci-physical-empty"><strong>字段结构尚未读取成功</strong><button class="mci-physical-button" @click="model.selectTable(state.selected)">重新读取字段</button></div>
        <div v-else class="mci-physical-columns">
          <table><thead><tr><th scope="col">字段名称</th><th scope="col">字段说明</th><th scope="col">字段类型</th><th scope="col">可空</th><th scope="col">键</th></tr></thead>
            <tbody><tr v-for="column in state.columns" :key="column.Name"><td class="mci-physical-code">{{ column.Name }}</td><td>{{ column.Comment || '—' }}</td><td class="mci-physical-code">{{ column.NativeType || column.DataType }}</td><td>{{ String(column.IsNullable).toUpperCase() === 'YES' ? '是' : '否' }}</td><td>{{ column.Key || '—' }}</td></tr></tbody>
          </table>
        </div>
        <div v-if="state.selected && !state.loadingColumns" class="mci-physical-load-note">
          <p v-if="isLoaded(state.selected)"><Check aria-hidden="true" />该表已加载，可在表单管理中按数据库和表名查找；现有设计保持不变。</p>
          <template v-else><p>加载会创建表单、字段配置，并按平台规则补齐基础字段；已有业务数据保留。</p><label><input v-model="state.confirmed" type="checkbox" :disabled="state.saving || !state.columns.length" />确认加载「{{ databaseLabel }}」中的「{{ state.selected.Name }}」</label></template>
        </div>
      </section>
    </div>
    <footer class="mci-physical-actions"><span>不同数据库的同名表分别管理<span v-if="state.imported.length"> · 本次已加载 {{ state.imported.length }} 张</span></span><button class="mci-physical-button" :disabled="state.saving" @click="finish">{{ state.imported.length ? '完成' : '关闭' }}</button><button class="mci-physical-button mci-physical-button--primary" :disabled="!canLoad" @click="model.loadSelected()">{{ state.saving ? '正在加载…' : '加载至表单引擎' }}</button></footer>
  </main>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Check, Coin, List, Refresh, Search } from '@element-plus/icons-vue'
import { configureV8, dispatch, getContext, subscribeContext } from './microi.js'
import { createPhysicalTableBrowser, filterPhysicalTables, isLoaded, tableIdentity } from './physical-table-browser.js'

const context = ref(getContext())
const state = reactive({})
const keyword = ref('')
const status = ref('all')
const page = ref(1)
const model = createPhysicalTableBrowser(parameters => configureV8().ApiEngine.Run({ ApiEngineKey: 'platform-physical-tables', ...parameters }), state)
const busy = computed(() => state.loadingDatabases || state.loadingTables || state.loadingColumns || state.saving)
const filtered = computed(() => filterPhysicalTables(state.tables, keyword.value, status.value))
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / 50)))
const paged = computed(() => filtered.value.slice((page.value - 1) * 50, page.value * 50))
const loadedCount = computed(() => state.tables.filter(isLoaded).length)
const databaseLabel = computed(() => state.databases.find(database => String(database.Id || '') === state.databaseId)?.DbName || '默认主数据库')
const canLoad = computed(() => !busy.value && state.selected && !isLoaded(state.selected) && state.columns.length > 0 && state.confirmed)
const theme = computed(() => ({ '--mci-physical-primary': context.value.themeColor, '--mci-physical-on-primary': context.value.themeOnPrimary }))
const changeDatabase = databaseId => { page.value = 1; model.selectDatabase(databaseId) }
const refresh = () => model.initialize()
const finish = () => dispatch(state.imported.length ? 'app-dialog:success' : 'app-dialog:cancel', { loadedTables: state.imported })
watch([keyword, status], () => { page.value = 1 })
watch(pageCount, maximum => { page.value = Math.min(page.value, maximum) })
const unsubscribe = subscribeContext(value => { context.value = value })
onMounted(() => model.initialize())
onBeforeUnmount(() => { model.dispose(); unsubscribe() })
</script>

<style scoped>
.mci-physical-import{--mci-physical-bg:#f7f9fc;--mci-physical-surface:#fff;--mci-physical-text:#263244;--mci-physical-muted:#66758a;--mci-physical-border:#dfe5ee;--mci-physical-soft:#edf2f8;--mci-physical-success:#18764c;--mci-physical-error:#bd3543;display:flex;flex-direction:column;gap:12px;width:100%;height:var(--micro-app-available-height,100vh);min-height:440px;padding:16px;color:var(--mci-physical-text);background:var(--mci-physical-bg);font-size:13px}
.mci-physical-import--dark{--mci-physical-bg:#151b25;--mci-physical-surface:#1e2735;--mci-physical-text:#e3e9f3;--mci-physical-muted:#a2b1c7;--mci-physical-border:#38465a;--mci-physical-soft:#27354a;--mci-physical-success:#7cddb1;--mci-physical-error:#ffacb3}
.mci-physical-import svg{width:17px;height:17px;flex-shrink:0}.mci-physical-import select,.mci-physical-import input:not([type=checkbox]){height:34px;min-width:0;border:1px solid var(--mci-physical-border);border-radius:6px;color:var(--mci-physical-text);background:var(--mci-physical-surface);padding:0 9px;font:inherit}
.mci-physical-import :is(button,input,select):focus-visible{outline:2px solid var(--mci-physical-primary,#409eff);outline-offset:2px}.mci-physical-import button{font:inherit;cursor:pointer}.mci-physical-import button:disabled{opacity:.55;cursor:not-allowed}
.mci-physical-toolbar{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.mci-physical-database{display:flex;align-items:center;gap:8px;min-width:280px;flex:1}.mci-physical-database select{flex:1}.mci-physical-summary{color:var(--mci-physical-muted);font-variant-numeric:tabular-nums}
.mci-physical-button{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;min-width:72px;line-height:1;padding:0 12px;color:var(--mci-physical-text);border:1px solid var(--mci-physical-border);border-radius:6px;background:var(--mci-physical-surface)}.mci-physical-button:hover:not(:disabled){background:var(--mci-physical-soft)}.mci-physical-button:active:not(:disabled){filter:brightness(.94)}.mci-physical-button--primary{color:var(--mci-physical-on-primary,#fff);background:var(--mci-physical-primary,#409eff);border-color:var(--mci-physical-primary,#409eff)}.mci-physical-button--primary:hover:not(:disabled){background:var(--mci-physical-primary,#409eff);filter:brightness(.94)}
.mci-physical-workspace{display:grid;grid-template-columns:minmax(270px,35%) minmax(0,1fr);gap:12px;min-height:0;flex:1}.mci-physical-panel{display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;border:1px solid var(--mci-physical-border);border-radius:8px;background:var(--mci-physical-surface)}.mci-physical-list-tools{display:flex;gap:8px;padding:10px;border-bottom:1px solid var(--mci-physical-border)}.mci-physical-list-tools>select{width:100px}.mci-physical-search{position:relative;flex:1;min-width:0}.mci-physical-search input{width:100%;padding-left:31px!important}.mci-physical-search svg{position:absolute;left:9px;top:9px;color:var(--mci-physical-muted)}
.mci-physical-table-list{overflow:auto;flex:1;min-height:0;padding:5px}.mci-physical-table-option{display:flex;align-items:center;gap:8px;justify-content:space-between;width:100%;min-height:43px;border:1px solid transparent;border-radius:5px;text-align:left;color:var(--mci-physical-text);background:transparent;padding:8px}.mci-physical-table-option:hover,.mci-physical-table-option[aria-pressed=true]{background:var(--mci-physical-soft)}.mci-physical-table-option[aria-pressed=true]{border-color:var(--mci-physical-primary,#409eff)}.mci-physical-table-name{display:flex;flex-direction:column;gap:3px;min-width:0;overflow-wrap:anywhere}.mci-physical-table-name strong{font-weight:600}.mci-physical-table-name small{color:var(--mci-physical-muted);font-size:12px}.mci-physical-status{flex-shrink:0;white-space:nowrap;border-radius:4px;padding:3px 6px;background:var(--mci-physical-soft);color:var(--mci-physical-muted);font-size:12px}.mci-physical-status--loaded{color:var(--mci-physical-success)}
.mci-physical-pagination{display:flex;align-items:center;justify-content:flex-end;gap:9px;padding:9px;border-top:1px solid var(--mci-physical-border);font-size:12px}.mci-physical-pagination>span:first-child{margin-right:auto}.mci-physical-pagination button{border:0;padding:4px;color:var(--mci-physical-text);background:transparent}.mci-physical-preview-title{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px;border-bottom:1px solid var(--mci-physical-border)}.mci-physical-preview-title>div{display:flex;flex-direction:column;gap:5px;min-width:0;overflow-wrap:anywhere}.mci-physical-preview-title strong{font-size:14px}.mci-physical-preview-title div>span{color:var(--mci-physical-muted);font-size:12px}
.mci-physical-columns{flex:1;min-height:0;overflow:auto}.mci-physical-columns table{width:100%;border-collapse:collapse;font-size:12px}.mci-physical-columns th{position:sticky;top:0;background:var(--mci-physical-bg);font-weight:600;white-space:nowrap;z-index:1}.mci-physical-columns td,.mci-physical-columns th{padding:10px;border-bottom:1px solid var(--mci-physical-border);text-align:left;overflow-wrap:anywhere}.mci-physical-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}.mci-physical-columns tbody tr:hover{background:var(--mci-physical-soft)}
.mci-physical-load-note{padding:10px 13px;border-top:1px solid var(--mci-physical-border);background:var(--mci-physical-bg);font-size:12px}.mci-physical-load-note p{display:flex;align-items:center;gap:6px;margin:0 0 8px;color:var(--mci-physical-muted);line-height:1.6}.mci-physical-load-note label{display:flex;align-items:flex-start;gap:6px;line-height:1.6}.mci-physical-load-note input{accent-color:var(--mci-physical-primary,#409eff)}.mci-physical-actions{display:flex;gap:8px;align-items:center}.mci-physical-actions>span{margin-right:auto;color:var(--mci-physical-muted);font-size:12px}
.mci-physical-empty{display:flex;flex:1;min-height:130px;flex-direction:column;justify-content:center;align-items:center;gap:12px;padding:24px;text-align:center;color:var(--mci-physical-muted)}.mci-physical-empty>svg{width:30px;height:30px}.mci-physical-empty strong{color:var(--mci-physical-text);font-weight:500}.mci-physical-message{padding:9px 12px;border:1px solid currentColor;border-radius:6px;line-height:1.5}.mci-physical-message--error{color:var(--mci-physical-error)}.mci-physical-message--success{color:var(--mci-physical-success)}
.mci-physical-skeleton{padding:8px;flex:1;overflow:hidden}.mci-physical-skeleton>div{display:flex;gap:16px;height:43px;align-items:center;border-bottom:1px solid var(--mci-physical-border)}.mci-physical-skeleton span{height:12px;flex:1;border-radius:4px;background:var(--mci-physical-soft);animation:mci-physical-pulse 1.3s ease-in-out infinite}.mci-physical-skeleton span:last-child{flex:.5}@keyframes mci-physical-pulse{50%{opacity:.45}}@media(prefers-reduced-motion:reduce){.mci-physical-skeleton span{animation:none}}
.mci-physical-database>span{white-space:nowrap;flex-shrink:0}
.mci-physical-pagination{position:static;width:auto;margin:0;padding:9px;background:var(--mci-physical-surface);color:var(--mci-physical-text);flex-shrink:0}
.mci-physical-actions{position:static;width:auto;margin:0;padding:0;border:0;background:var(--mci-physical-bg);color:var(--mci-physical-text);flex-shrink:0}
@media(max-width:680px){.mci-physical-import{height:var(--micro-app-available-height,100vh);min-height:0;padding:10px;overflow:auto}.mci-physical-workspace{display:flex;flex-direction:column;flex:none}.mci-physical-list{height:280px;flex-shrink:0}.mci-physical-preview{min-height:320px}.mci-physical-columns{max-height:300px;flex:auto}.mci-physical-database{flex:0 0 100%;min-width:0;width:100%}.mci-physical-toolbar .mci-physical-summary{margin-left:auto;min-width:0;flex:1;text-align:right;font-size:12px}.mci-physical-actions{position:sticky;bottom:0;flex-wrap:wrap;padding:10px 0;background:var(--mci-physical-bg)}.mci-physical-actions>span{flex:0 0 100%;width:100%;overflow-wrap:anywhere}.mci-physical-actions>button{height:44px}.mci-physical-actions>button:first-of-type{margin-left:auto}.mci-physical-table-option{min-height:44px}}
</style>
