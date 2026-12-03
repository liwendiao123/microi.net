<template>
  <section class="mci-monitor-policy" aria-labelledby="mci-monitor-policy-heading" :aria-busy="loading || saving">
    <header>
      <h2 id="mci-monitor-policy-heading">采集与留存</h2>
      <p>主租户配置适用于同一部署的 API 节点。采集默认开启，系统日志默认永久保留。</p>
    </header>
    <p v-if="error" class="mci-monitor-policy__error" role="alert">{{ error }}
      <button v-if="!stored || !saving" type="button" @click="load">重新读取</button>
    </p>
    <div v-if="loading && !stored" class="mci-monitor-policy__skeleton" aria-hidden="true"><i v-for="n in 4" :key="n"></i></div>
    <form v-if="stored" @submit.prevent="save">
      <fieldset :disabled="saving || loading">
        <legend>采集项目</legend>
        <div class="mci-monitor-policy__grid">
          <label v-for="item in collectors" :key="item.key">
            <span><b>{{ item.title }}</b><input v-model="enabled[item.key]" type="checkbox" role="switch"></span>
            <small>停采后 {{ item.loss }}。可减少 {{ item.benefit }}。</small>
          </label>
        </div>
      </fieldset>
      <fieldset :disabled="saving || loading">
        <legend>系统日志保留时间</legend>
        <label for="mci-monitor-retention">超过保留时间的 MongoDB 系统日志按批次自动删除</label>
        <select id="mci-monitor-retention" v-model="retentionMode">
          <option value="permanent">永久保留</option>
          <option value="custom">按天数清理</option>
        </select>
        <label v-if="retentionMode === 'custom'" class="mci-monitor-policy__days">保留天数
          <input v-model.number="retentionDays" type="number" min="1" :max="stored.MaxRetentionDays" step="1" required>
        </label>
        <p>资源遥测历史和安全治理专用表有各自的存储策略。改回永久保留会停止后续清理。</p>
        <label v-if="needsConfirmation" class="mci-monitor-policy__confirm">
          <input v-model="confirmed" type="checkbox" required> 确认按新期限清理，已删除日志无法在系统内恢复。
        </label>
      </fieldset>
      <footer>
        <button type="button" :disabled="saving || !changed" @click="apply(stored)">还原编辑</button>
        <button type="submit" class="mci-monitor-policy__save" :disabled="saving || loading || !changed">{{ saving ? '保存中…' : '保存配置' }}</button>
        <span v-if="notice" role="status">{{ notice }}</span>
      </footer>
    </form>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'

const props = defineProps({ query:{type:Function,required:true}, action:{type:Function,required:true} })
const collectors = [
  {key:'Requests',title:'请求与接口运行统计',loss:'缺少新请求的耗时排行和进行中请求样本',benefit:'请求追踪分配和内存聚合'},
  {key:'HttpTraffic',title:'HTTP 流量归因',loss:'缺少按接口、IP、帐号和租户累计的新 HTTP 流量',benefit:'请求与响应字节计数、聚合和汇总入库'},
  {key:'TrafficDetails',title:'上传下载与大流量明细',loss:'缺少单笔传输记录和传输异常取证',benefit:'事件脱敏、队列和 MongoDB 写入'},
  {key:'ApiEngineLogs',title:'接口引擎常规日志',loss:'缺少开启记录的接口的常规执行详情',benefit:'日志参数序列化和写入；慢执行诊断仍继续记录'},
  {key:'NetworkInterfaces',title:'网卡监控',loss:'缺少网卡累计流量、速率以及 HTTP 与设备计数对照',benefit:'网卡枚举和系统计数器读取'},
  {key:'DiskIo',title:'磁盘 I/O 监控',loss:'缺少读写速率、IOPS 与设备延迟',benefit:'块设备或系统计数器读取'},
  {key:'ResourceHistory',title:'节点资源历史',loss:'缺少后续资源历史桶和数据库容量探测',benefit:'MongoDB 历史写入与短时数据库探针；节点最新读数继续更新'}
]
const enabled = reactive({})
const stored = ref(null), loading = ref(false), saving = ref(false)
const retentionMode = ref('permanent'), retentionDays = ref(30), confirmed = ref(false)
const error = ref(''), notice = ref('')
let generation = 0
const selectedDays = computed(() => retentionMode.value === 'permanent' ? 0 : retentionDays.value)
const disabled = computed(() => collectors.filter(item => !enabled[item.key]).map(item => item.key))
const changed = computed(() => stored.value && (selectedDays.value !== stored.value.RetentionDays
  || disabled.value.length !== stored.value.DisabledCollectors.length
  || disabled.value.some(key => !stored.value.DisabledCollectors.includes(key))))
const needsConfirmation = computed(() => selectedDays.value > 0 && selectedDays.value !== stored.value?.RetentionDays)
watch([retentionMode,retentionDays], () => { confirmed.value = false })

function apply(data) {
  if (!Array.isArray(data?.DisabledCollectors) || !Number.isInteger(data.RetentionDays)
      || !Number.isInteger(data.MaxRetentionDays) || !/^[a-f0-9]{64}$/.test(data.Revision || ''))
    throw new Error('服务器未返回有效的采集配置。')
  stored.value = data
  for (const item of collectors) enabled[item.key] = !data.DisabledCollectors.includes(item.key)
  retentionMode.value = data.RetentionDays ? 'custom' : 'permanent'
  retentionDays.value = data.RetentionDays || 30
  confirmed.value = false
}
async function load() {
  const request = ++generation
  loading.value = true
  error.value = ''
  notice.value = ''
  try {
    const result = await props.query({Action:'CollectionPolicy'})
    if (request === generation) apply(result.Data)
  } catch (failure) {
    if (request === generation) error.value = failure?.message || '读取配置失败。'
  } finally {
    if (request === generation) loading.value = false
  }
}
async function save() {
  if (!changed.value || (needsConfirmation.value && !confirmed.value)) return
  const request = ++generation
  saving.value = true
  error.value = ''
  notice.value = ''
  try {
    const result = await props.action({Action:'SaveCollectionPolicy', ExpectedRevision:stored.value.Revision,
      DisabledCollectors:disabled.value, RetentionDays:selectedDays.value, ConfirmRetention:confirmed.value})
    if (request !== generation) return
    apply(result.Data)
    notice.value = result.Msg || '已保存，并回读配置。'
  } catch (failure) {
    if (request === generation) error.value = failure?.message || '保存结果待确认，请重新读取。'
  } finally {
    if (request === generation) saving.value = false
  }
}
onMounted(() => void load())
onBeforeUnmount(() => { generation++ })
defineExpose({refresh:load})
</script>

<style scoped>
.mci-monitor-policy {display:grid; gap:12px; min-width:0; padding:14px; border:1px solid var(--obs-border); border-radius:10px; background:var(--obs-panel)}
.mci-monitor-policy h2 {margin:0; font-size:16px}
.mci-monitor-policy p,.mci-monitor-policy small {margin:5px 0 0; color:var(--obs-muted); font-size:12px; line-height:1.55}
.mci-monitor-policy form {display:grid; gap:13px}
.mci-monitor-policy fieldset {min-width:0; margin:0; padding:10px; border:1px solid var(--obs-border); border-radius:8px}
.mci-monitor-policy legend {padding:0 4px; font-size:13px; font-weight:650}
.mci-monitor-policy__grid {display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr)); gap:8px}
.mci-monitor-policy__grid label {display:grid; gap:5px; padding:8px 10px; border:1px solid var(--obs-border); border-radius:7px; background:var(--obs-bg); cursor:pointer}
.mci-monitor-policy__grid span {display:flex; justify-content:space-between; align-items:center; gap:10px; font-size:13px}
.mci-monitor-policy__grid small {margin:0}
.mci-monitor-policy input[type="checkbox"] {accent-color:var(--obs-primary); width:18px; height:18px; flex:none}
.mci-monitor-policy select,.mci-monitor-policy button,.mci-monitor-policy input[type="number"] {min-height:34px; margin:3px 4px; padding:0 9px; border:1px solid var(--obs-border); border-radius:6px; color:var(--obs-text); background:var(--obs-panel)}
.mci-monitor-policy input[type="number"] {max-width:90px}
.mci-monitor-policy footer,.mci-monitor-policy__confirm {display:flex; align-items:center; flex-wrap:wrap; gap:8px}
.mci-monitor-policy footer span,.mci-monitor-policy fieldset>label {font-size:13px}
.mci-monitor-policy__confirm {margin-top:8px}
.mci-monitor-policy button:enabled {cursor:pointer}
.mci-monitor-policy .mci-monitor-policy__save {color:var(--obs-on-primary); background:var(--obs-primary)}
.mci-monitor-policy button:disabled {opacity:.55}
.mci-monitor-policy .mci-monitor-policy__error {color:var(--mci-color-danger,#c54855)}
.mci-monitor-policy__skeleton {display:grid; gap:8px}
.mci-monitor-policy__skeleton i {height:55px; border-radius:7px; background:var(--obs-bg)}
</style>
