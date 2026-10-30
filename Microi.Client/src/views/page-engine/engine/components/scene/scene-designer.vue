<template>
  <div class="pe-scene-designer">
    <div class="pe-scene-tree">
      <div class="pe-scene-designer-tools"><el-button size="small" @click="addNode">{{ $pet('添加子节点') }}</el-button><el-button size="small" :disabled="selected === draft" @click="removeNode">{{ $pet('删除节点') }}</el-button></div>
      <el-tree :data="[draft]" node-key="id" default-expand-all highlight-current :expand-on-click-node="false" :props="{ label: label, children: 'children' }" @node-click="selected = $event" />
    </div>
    <div v-if="selected" class="pe-scene-properties">
      <el-form label-position="top" size="small">
        <el-form-item v-if="selected === draft" :label="$pet('响应式断点参考')"><el-select v-model="selected.responsiveReference" :placeholder="$pet('组件内容宽度（默认）')"><el-option :label="$pet('组件内容宽度')" value="content" /><el-option :label="$pet('最近滚动口边框盒（匹配 iframe viewport）')" value="scrollport" /></el-select></el-form-item>
        <el-form-item :label="$pet('节点类型')"><el-select v-model="selected.type"><el-option v-for="type in sceneNodeTypes" :key="type" :value="type" :label="type" /></el-select></el-form-item>
        <el-form-item :label="$pet('节点标识')"><el-input v-model="selected.id" /></el-form-item>
        <el-form-item :label="$pet('文本 / 数据绑定')"><el-input v-model="selected.text" :placeholder="$pet('例如：{{metrics.count}}')" /></el-form-item>
        <el-form-item :label="$pet('重复数据路径')"><el-input v-model="selected.repeat" :placeholder="$pet('例如：projects；子节点通过 $item 读取行')" /></el-form-item>
        <el-form-item :label="$pet('条目稳定键')"><el-input v-model="selected.repeatKey" :placeholder="$pet('例如：Id、Code、name；刷新和排序时保留条目身份')" /></el-form-item>
        <div class="pe-scene-property-grid">
          <el-form-item :label="$pet('排列')"><el-select v-model="selected.style.display" clearable><el-option v-for="x in ['grid','flex','block']" :key="x" :label="x" :value="x" /></el-select></el-form-item>
          <el-form-item :label="$pet('间距')"><el-input v-model="selected.style.gap" placeholder="16px" /></el-form-item>
          <el-form-item :label="$pet('网格列')"><el-input v-model="selected.style.gridTemplateColumns" placeholder="2fr 1fr" /></el-form-item>
          <el-form-item :label="$pet('内边距')"><el-input v-model="selected.style.padding" placeholder="18px" /></el-form-item>
          <el-form-item :label="$pet('背景 / 渐变')"><el-input v-model="selected.style.background" /></el-form-item>
          <el-form-item :label="$pet('文字颜色')"><el-color-picker v-model="selected.style.color" show-alpha /></el-form-item>
          <el-form-item :label="$pet('圆角')"><el-input v-model="selected.style.borderRadius" placeholder="16px" /></el-form-item>
          <el-form-item :label="$pet('玻璃模糊')"><el-input v-model="selected.style.backdropFilter" placeholder="blur(16px)" /></el-form-item>
          <el-form-item :label="$pet('卡片材质')"><el-select v-model="selected.surface" clearable><el-option v-for="x in ['card','glass','soft','transparent']" :key="x" :label="x" :value="x" /></el-select></el-form-item>
          <el-form-item :label="$pet('悬停上浮')"><el-switch :model-value="selected.hover === 'lift'" @update:model-value="selected.hover = $event ? 'lift' : ''" /></el-form-item>
          <el-form-item :label="$pet('指针高光')"><el-switch :model-value="selected.pointer === 'glow'" @update:model-value="selected.pointer = $event ? 'glow' : ''" /></el-form-item>
        </div>
        <el-form-item :label="$pet('手机覆盖样式 JSON')"><el-input :model-value="JSON.stringify(selected.mobileStyle || {}, null, 2)" type="textarea" :rows="4" @change="updateMobile" /></el-form-item>
        <el-form-item :label="$pet('完整节点 JSON（图表、表格、绑定和高级样式）')"><el-input :model-value="JSON.stringify(selected, null, 2)" type="textarea" :rows="12" @change="updateNode" /></el-form-item>
      </el-form>
      <p class="pe-scene-designer-help">{{ $pet('节点由 Vue 原生组件渲染；文本绑定只支持数据路径，不执行 HTML 或 JavaScript。保存后仍需验证真实数据、目标路由和手机排版。') }}</p>
      <p v-if="validationError" role="alert" class="pe-scene-designer-error">{{ $pet(validationError) }}</p>
    </div>
  </div>
</template>
<script setup>
import { ref, watch } from 'vue'
import { sceneNodeTypes } from '../../utils/scene-runtime.js'
const props = defineProps({ modelValue: Object })
const emit = defineEmits(['update:modelValue'])
const copy = value => JSON.parse(JSON.stringify(value || { id: 'scene-root', type: 'block', children: [] }))
const prepare = node => { node.style ||= {}; node.id ||= `node-${Math.random().toString(36).slice(2, 10)}`; (node.children || []).forEach(prepare); return node }
const draft = ref(prepare(copy(props.modelValue))), selected = ref(null), validationError = ref('')
selected.value = draft.value
const label = node => `${node.type || 'block'} · ${node.text || node.id}`
// 编辑器仅维护当前副本；深比较阻止父级回显形成循环，并保留未知的向前兼容属性。
watch(draft, value => { if (JSON.stringify(value) !== JSON.stringify(props.modelValue)) emit('update:modelValue', copy(value)) }, { deep: true })
watch(() => props.modelValue, value => { if (JSON.stringify(value) !== JSON.stringify(draft.value)) { draft.value = prepare(copy(value)); selected.value = draft.value } }, { deep: true })
watch(selected, value => { if (value) value.style ||= {} })
const addNode = () => { const node = prepare({ type: 'text', text: '新内容' }); (selected.value.children ||= []).push(node); selected.value = node }
const removeNode = () => {
  const remove = parent => { const i = parent.children?.indexOf(selected.value); if (i >= 0) { parent.children.splice(i, 1); return true }; return (parent.children || []).some(remove) }
  if (selected.value !== draft.value && remove(draft.value)) selected.value = draft.value
}
const updateMobile = value => { try { selected.value.mobileStyle = JSON.parse(value); validationError.value = '' } catch { validationError.value = '手机样式必须是有效 JSON 对象' } }
const updateNode = value => { try { const next = JSON.parse(value); if (!sceneNodeTypes.includes(next.type)) throw new Error(); const target = selected.value; Object.keys(target).forEach(key => delete target[key]); Object.assign(target, prepare(next)); validationError.value = '' } catch { validationError.value = '节点必须是有效 JSON，且 type 属于原生场景节点类型' } }
</script>
<style scoped>
.pe-scene-designer { display: grid; grid-template-columns: minmax(200px, 30%) 1fr; gap: 22px; min-width: 0; }
.pe-scene-tree { border-right: 1px solid var(--el-border-color-lighter); padding-right: 15px; }
.pe-scene-designer-tools { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.pe-scene-properties { min-width: 0; }
.pe-scene-property-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 16px; }
.pe-scene-designer-help { font-size: 12px; color: var(--el-text-color-secondary); }
.pe-scene-designer-error { color: var(--el-color-danger); }
@media(max-width: 767px) { .pe-scene-designer { grid-template-columns: 1fr; } .pe-scene-tree { border: 0; } }
</style>
