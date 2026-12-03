<template>
  <section class="mci-io" :aria-busy="loading" aria-labelledby="mci-io-heading">
    <header class="mci-io__header">
      <div>
        <h2 id="mci-io-heading">节点网络与磁盘 I/O</h2>
        <p>{{ boundary }}</p>
      </div>
      <div class="mci-io__filters">
        <label>
          数据源
          <select v-model="kind"><option value="Network">网卡流量</option><option value="Disk">磁盘 I/O</option></select>
        </label>
        <label>
          {{ isNetwork ? '网卡' : '磁盘' }}
          <select v-model="device">
            <option value="">{{ isNetwork ? '全部可见网卡' : '物理磁盘汇总' }}</option>
            <option v-for="name in devices" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
      </div>
    </header>

    <p v-if="error" class="mci-io__error" role="alert">{{ error }}
      <button type="button" @click="refresh">重试</button>
    </p>
    <template v-if="snapshot?.Status === 'Observed'">
      <dl class="mci-io__metrics">
        <div v-for="item in metrics" :key="item.label"><dt>{{ item.label }}</dt><dd>{{ item.value }}</dd></div>
      </dl>
      <div class="mci-io__trend">
        <header>
          <strong>近 5 分钟速率</strong>
          <span v-if="snapshot.SampledAtUtc">采样于 {{ time(snapshot.SampledAtUtc) }} · 每 {{ snapshot.SampleIntervalSeconds }} 秒</span>
        </header>
        <div class="mci-io__legend">
          <span v-for="(line, index) in series" :key="line.key"><i :class="`mci-io__series-${index}`"></i>{{ line.name }}</span>
        </div>
        <canvas v-if="points.length" ref="canvas" role="img" aria-label="设备速率时序图，可用下方滑块查看采样数值" @pointermove="selectPoint" @pointerleave="activeIndex = null"></canvas>
        <p v-else class="mci-io__empty">等待下一次采样</p>
        <div v-if="point" class="mci-io__cursor">
          <input :value="selectedIndex" type="range" min="0" :max="Math.max(0, points.length - 1)" aria-label="选择采样时间" :aria-valuetext="time(point.AtUtc)" @input="activeIndex = Number($event.target.value)">
          <dl>
            <div><dt>时间</dt><dd>{{ time(point.AtUtc) }}</dd></div>
            <div v-for="line in series" :key="line.key"><dt>{{ line.name }}</dt><dd>{{ bytes(point[line.key], true) }}</dd></div>
            <template v-if="!isNetwork">
              <div><dt>读 / 写 IOPS</dt><dd>{{ number(point.ReadIops) }} / {{ number(point.WriteIops) }}</dd></div>
              <div><dt>合并读 / 写每秒</dt><dd>{{ number(point.MergedReadIops) }} / {{ number(point.MergedWriteIops) }}</dd></div>
              <div><dt>读 / 写延迟</dt><dd>{{ latency(point.ReadAwaitMs) }} / {{ latency(point.WriteAwaitMs) }}</dd></div>
              <div v-if="point.BusyPercent != null"><dt>繁忙率</dt><dd>{{ number(point.BusyPercent) }}%</dd></div>
            </template>
          </dl>
        </div>
      </div>
    </template>
    <div v-else-if="loading && !snapshot" class="mci-io__skeleton" aria-hidden="true"><i></i><i></i></div>
    <p v-else-if="snapshot?.Status === 'Disabled'" class="mci-io__empty">此设备监控已停采，可在「采集与留存」开启。</p>
    <p v-else-if="!error" class="mci-io__empty">当前 API 节点暂无可用的设备计数。</p>
    <div v-if="!isNetwork" class="mci-io__processes">
      <button type="button" :disabled="processLoading" @click="loadProcesses">{{ processLoading ? '读取中…' : '查看高 I/O 进程' }}</button>
      <p v-if="processError" class="mci-io__error" role="alert">{{ processError }}</p>
      <template v-if="processes">
        <p>{{ processes.Boundary }} {{ processes.Fresh ? `采样于 ${time(processes.SampledAtUtc)}。` : '当前无新鲜的进程样本。' }}</p>
        <table v-if="processes.Fresh && processes.TopIo?.length">
          <thead><tr><th scope="col">进程</th><th scope="col">PID</th><th scope="col">读取</th><th scope="col">写入</th></tr></thead>
          <tbody><tr v-for="row in processes.TopIo" :key="row.Pid">
            <td>{{ row.Name }}</td><td>{{ row.Pid }}</td><td>{{ bytes(row.ReadBytesPerSecond,true) }}</td><td>{{ bytes(row.WriteBytesPerSecond,true) }}</td>
          </tr></tbody>
        </table>
      </template>
    </div>
  </section>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps({
  query: {type: Function, required: true},
  themeKey: {type: String, default: ''}
})
const kind = ref('Network')
const device = ref('')
const devices = ref([])
const snapshot = ref(null)
const loading = ref(false)
const error = ref('')
const processes = ref(null), processLoading = ref(false), processError = ref('')
const canvas = ref(null)
const activeIndex = ref(null)
let generation = 0
let observer
const isNetwork = computed(() => kind.value === 'Network')
const current = computed(() => snapshot.value?.Current ?? {})
const points = computed(() => snapshot.value?.Points ?? [])
const series = computed(() => isNetwork.value
  ? [{key:'SendBytesPerSecond', name:'上行'}, {key:'ReceiveBytesPerSecond', name:'下行'}]
  : [{key:'ReadBytesPerSecond', name:'读取'}, {key:'WriteBytesPerSecond', name:'写入'}])
const selectedIndex = computed(() => Math.min(activeIndex.value ?? points.value.length - 1, points.value.length - 1))
const point = computed(() => points.value[selectedIndex.value])
const boundary = computed(() => {
  if (isNetwork.value) return snapshot.value?.Scope === 'NetworkNamespace'
    ? '当前 API 网络命名空间。累计值为网卡计数，含服务间通信。'
    : '当前 API 可见网卡。累计值自设备计数起点开始。'
  if (snapshot.value?.Scope === 'WindowsPhysicalDiskTotal') return 'Windows 物理磁盘汇总由系统计数器提供。'
  return '当前 API 可见的块设备。汇总以物理整盘为准，避免与 RAID 和映射设备重复累计。'
})
const metrics = computed(() => {
  const row = current.value
  return isNetwork.value
    ? [{label:'上行速率',value:bytes(row.SendBytesPerSecond,true)}, {label:'下行速率',value:bytes(row.ReceiveBytesPerSecond,true)},
       {label:'累计发送',value:bytes(row.SentBytes)}, {label:'累计接收',value:bytes(row.ReceivedBytes)}]
    : [{label:'读取速率',value:bytes(row.ReadBytesPerSecond,true)}, {label:'写入速率',value:bytes(row.WriteBytesPerSecond,true)},
       {label:'读 / 写 IOPS',value:`${number(row.ReadIops)} / ${number(row.WriteIops)}`}, {label:'平均 I/O 延迟',value:latency(row.AwaitMs)}]
})
const timeFormatter = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
const numerals = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:1})
function time(value) { return Number.isFinite(Date.parse(value)) ? timeFormatter.format(new Date(value)) : '—' }
function number(value) { return Number.isFinite(value) ? numerals.format(value) : '—' }
function latency(value) { return Number.isFinite(value) ? `${number(value)} ms` : '—' }
function bytes(value, rate = false) {
  if (!Number.isFinite(value)) return '—'
  let unit = 0
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++ }
  return `${number(value)} ${units[unit]}${rate ? '/s' : ''}`
}

async function refresh({ selectionChanged = false } = {}) {
  if (loading.value && !selectionChanged) return
  const request = ++generation
  loading.value = true
  try {
    const result = await props.query({ Action:'NodeIo', Kind:kind.value, Device:device.value })
    if (request !== generation) return
    if (!result.Data?.Status || !Array.isArray(result.Data.Points)) throw new Error('服务器未返回设备采样协议。')
    snapshot.value = result.Data
    devices.value = result.Data.Devices || []
    if (device.value && !devices.value.includes(device.value)) device.value = ''
    error.value = ''
  } catch (failure) {
    if (request === generation) error.value = failure?.message || '无法读取设备采样。'
  } finally {
    if (request === generation) loading.value = false
  }
}

async function loadProcesses() {
  if (processLoading.value) return
  processLoading.value = true
  processError.value = ''
  try {
    processes.value = (await props.query({Action:'NodeIoProcesses'})).Data
  } catch (failure) {
    processError.value = failure?.message || '无法读取高 I/O 进程。'
  } finally {
    processLoading.value = false
  }
}

function chartArea(width) { return {left:82, right:width-12} }
function selectPoint(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  const { left, right } = chartArea(rect.width)
  const offset = Math.max(0, Math.min(1, (event.clientX - rect.left - left) / Math.max(1, right - left)))
  activeIndex.value = Math.round(offset * (points.value.length - 1))
}
function draw() {
  const element = canvas.value
  if (!element || !points.value.length) return
  const {width, height} = element.getBoundingClientRect()
  if (!width || !height) return
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  element.width = Math.round(width * ratio)
  element.height = Math.round(height * ratio)
  const ctx = element.getContext('2d')
  if (!ctx) return
  ctx.scale(ratio, ratio)
  const css = getComputedStyle(element)
  const {left, right} = chartArea(width)
  const top = 12, bottom = height - 26
  let maximum = 1
  for (const row of points.value) for (const line of series.value) {
    if (Number.isFinite(row[line.key])) maximum = Math.max(maximum, row[line.key])
  }
  const x = index => left + (right - left) * index / Math.max(1, points.value.length - 1)
  const y = value => bottom - (bottom - top) * value / maximum
  ctx.font = '11px system-ui'
  ctx.fillStyle = css.getPropertyValue('--obs-muted').trim()
  ctx.strokeStyle = css.getPropertyValue('--obs-border').trim()
  for (let step = 0; step <= 4; step++) {
    const value = maximum * step / 4
    const at = y(value)
    ctx.beginPath(); ctx.moveTo(left,at); ctx.lineTo(right,at); ctx.stroke()
    ctx.fillText(bytes(value,true), 0, at + 3)
  }
  ctx.fillText(time(points.value[0].AtUtc),left,bottom+19)
  ctx.textAlign = 'right'
  ctx.fillText(time(points.value.at(-1).AtUtc),right,bottom+19)

  series.value.forEach((line, index) => {
    ctx.strokeStyle = css.getPropertyValue(`--mci-io-series-${index}`).trim()
    ctx.fillStyle = ctx.strokeStyle
    ctx.lineWidth = 2
    ctx.beginPath()
    let preceding = false
    for (const [i,row] of points.value.entries()) {
      const value = row[line.key]
      if (!Number.isFinite(value)) { preceding = false; continue }
      if (preceding) ctx.lineTo(x(i),y(value))
      else ctx.moveTo(x(i),y(value))
      preceding = true
    }
    ctx.stroke()
    const selected = point.value?.[line.key]
    if (Number.isFinite(selected)) {
      ctx.beginPath(); ctx.arc(x(selectedIndex.value),y(selected),3,0,Math.PI*2); ctx.fill()
    }
  })
}

watch([kind,device], ([nextKind], [oldKind]) => {
  if (nextKind !== oldKind) {
    devices.value = []
    // Reset the filter before the single request for the newly selected source.
    if (device.value) { device.value = ''; return }
  }
  snapshot.value = null
  activeIndex.value = null
  void refresh({selectionChanged:true})
})
watch(canvas, element => {
  observer?.disconnect()
  if (element && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(draw)
    observer.observe(element)
  }
  draw()
})
watch([points, activeIndex, () => props.themeKey], () => void nextTick(draw))
onMounted(() => void refresh())
onBeforeUnmount(() => { generation++; observer?.disconnect() })
defineExpose({refresh})
</script>

<style scoped>
.mci-io {
  --mci-io-series-0: var(--obs-primary-strong);
  --mci-io-series-1: color-mix(in srgb, #188374 78%, var(--obs-text));
  display:grid; gap:14px; min-width:0; padding:14px;
  border:1px solid var(--obs-border); border-radius:10px; background:var(--obs-panel);
}
.mci-io__header,.mci-io__filters,.mci-io__trend header,.mci-io__legend {display:flex; align-items:center; gap:12px; flex-wrap:wrap}
.mci-io__header,.mci-io__trend header {justify-content:space-between}
.mci-io h2 {margin:0; font-size:16px}
.mci-io p {margin:4px 0 0; color:var(--obs-muted); font-size:12px}
.mci-io__filters label {display:grid; gap:4px; font-size:12px}
.mci-io select,.mci-io button {min-height:34px; padding:0 9px; border:1px solid var(--obs-border); border-radius:6px; color:var(--obs-text); background:var(--obs-panel)}
.mci-io__metrics {display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr)); margin:0; gap:8px}
.mci-io__metrics div {padding:9px 11px; border:1px solid var(--obs-border); border-radius:7px; background:var(--obs-bg)}
.mci-io dt,.mci-io__legend,.mci-io__trend header span {color:var(--obs-muted); font-size:12px}
.mci-io dd {margin:3px 0 0; font-variant-numeric:tabular-nums}
.mci-io__metrics dd {font-size:19px; font-weight:650}
.mci-io__legend {margin-top:10px}
.mci-io__legend span {display:inline-flex; gap:6px; align-items:center}
.mci-io__legend i {width:14px; height:3px; background:var(--mci-io-series-0)}
.mci-io__series-1 {background:var(--mci-io-series-1)!important}
.mci-io canvas {display:block; width:100%; height:210px; margin-top:5px}
.mci-io__cursor input {width:100%; margin:0; accent-color:var(--obs-primary)}
.mci-io__cursor dl {display:flex; flex-wrap:wrap; gap:10px 20px; margin:6px 0 0}
.mci-io__cursor dd {font-size:13px}
.mci-io .mci-io__error {color:var(--mci-color-danger,#c54855)}
.mci-io__empty {padding:24px 0; text-align:center}
.mci-io__skeleton {display:grid; gap:8px}
.mci-io__skeleton i {height:52px; border-radius:7px; background:var(--obs-bg)}
.mci-io__skeleton i:last-child {height:220px}
.mci-io__processes {overflow-x:auto}
.mci-io__processes table {width:100%; margin-top:8px; border-collapse:collapse; font-size:12px}
.mci-io__processes th,.mci-io__processes td {padding:7px; border-bottom:1px solid var(--obs-border); text-align:start}
</style>
