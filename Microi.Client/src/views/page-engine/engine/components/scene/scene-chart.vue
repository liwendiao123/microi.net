<template><div ref="chartElement" class="pe-scene-chart" :style="{ height }" role="img" :aria-label="option?.title?.text || '数据图表'" /></template>
<script setup>
import { ref, watch, onMounted, onBeforeUnmount, onActivated, nextTick } from 'vue'
import * as echarts from 'echarts'
const props = defineProps({ option: Object, dark: Boolean, height: [String, Number], design: Boolean })
const chartElement = ref(null)
let chart, observer
const draw = () => {
  if (!chart) return
  // JSON 只提供 ECharts 声明；提示以画布富文本呈现，避免把业务值解释为 HTML。
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  chart.setOption({ ...props.option, animation: props.design || reduced ? false : props.option?.animation !== false, tooltip: { ...props.option?.tooltip, renderMode: 'richText', confine: true } }, true)
}
watch(() => [props.option, props.dark], draw, { deep: true })
onMounted(() => {
  chart = echarts.init(chartElement.value)
  observer = new ResizeObserver(() => chart?.resize())
  observer.observe(chartElement.value)
  draw()
})
onActivated(() => nextTick(() => chart?.resize()))
onBeforeUnmount(() => { observer?.disconnect(); chart?.dispose(); chart = null })
</script>
