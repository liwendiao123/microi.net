<template>
    <section class="mci-phone-bindings">
        <div class="mci-phone-bindings__head">
            <div><b>人员电话组合</b><p>{{ scene === 'MobileCard' ? '将电话放在卡片人员右侧；人员须在卡片中可见。' : '将电话放在详情人员右侧；人员与电话须在同一可见分组。' }}</p></div>
            <el-button :disabled="readonly || !ready || bindings.length >= 50" @click="add">添加组合</el-button>
        </div>
        <el-empty v-if="!bindings.length" description="未配置，保留原有展示" :image-size="42" />
        <article v-for="(binding, index) in bindings" :key="index" class="mci-phone-bindings__item">
            <div class="mci-phone-bindings__fields">
                <label>人员字段<el-select v-model="binding.PersonField" filterable :disabled="readonly" placeholder="选择人员字段">
                    <el-option v-for="field in fieldOptions" :key="field.value" :label="field.label" :value="field.value" />
                </el-select></label>
                <label>电话字段<el-select v-model="binding.PhoneField" filterable :disabled="readonly" placeholder="选择对应电话字段">
                    <el-option v-for="field in fieldOptions" :key="field.value" :label="field.label" :value="field.value" />
                </el-select></label>
                <el-button text type="danger" :disabled="readonly" @click="remove(binding)">删除组合</el-button>
            </div>
            <div class="mci-phone-bindings__options">
                <label v-for="option in options" :key="option.key">{{ option.label }}<el-switch :model-value="enabled(binding[option.key])" :disabled="readonly" @update:model-value="binding[option.key] = $event" /></label>
            </div>
        </article>
    </section>
</template>
<script setup>
import { computed } from 'vue';
import { addMobileDetailPhoneBinding } from './mobile-detail-phone-config.js';
const props = defineProps({ schema: { type: Object, required: true }, scene: { type: String, required: true }, fieldOptions: { type: Array, default: () => [] }, readonly: Boolean, ready: Boolean });
const bindings = computed(() => Array.isArray(props.schema[props.scene]?.PhoneBindings) ? props.schema[props.scene].PhoneBindings.filter(item => item && typeof item === 'object' && !Array.isArray(item)) : []);
const options = [{ key: 'Enabled', label: '启用组合' }, { key: 'ShowNumber', label: '显示号码' }, { key: 'EnableDial', label: '拨号图标' }, { key: 'HidePhoneRow', label: '隐藏独立电话行' }];
const enabled = value => ![false, 0, '0', 'false'].includes(value);
// 直接维护父设计器持有的响应式草稿，由父层统一校验、递增版本和保存。
function add() { addMobileDetailPhoneBinding(props.schema, props.scene); }
function remove(binding) { const list = props.schema[props.scene].PhoneBindings; const index = list.indexOf(binding); if (index >= 0) list.splice(index, 1); }
</script>
<style scoped>
.mci-phone-bindings { padding: 16px; margin-top: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-bg-color); }
.mci-phone-bindings__head, .mci-phone-bindings__options { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.mci-phone-bindings p { margin: 6px 0; color: var(--el-text-color-secondary); font-size: 12px; }
.mci-phone-bindings__item { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--el-border-color-lighter); }
.mci-phone-bindings__fields { display: grid; grid-template-columns: 1fr 1fr auto; gap: 12px; align-items: end; }
.mci-phone-bindings__fields label { display: grid; gap: 6px; font-size: 12px; }
.mci-phone-bindings__options { justify-content: flex-start; flex-wrap: wrap; margin-top: 8px; }
.mci-phone-bindings__options label { display: flex; gap: 6px; align-items: center; font-size: 12px; }
@media (max-width: 600px) { .mci-phone-bindings__fields { grid-template-columns: 1fr; } }
</style>
