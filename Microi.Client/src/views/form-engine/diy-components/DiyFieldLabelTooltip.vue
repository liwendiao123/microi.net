<template>
    <el-tooltip
        v-if="anchor"
        :content="anchor.textContent"
        :virtual-ref="anchor"
        :visible="true"
        :enterable="false"
        virtual-triggering
        teleported
        placement="top"
        popper-class="diy-field-description-tooltip diy-field-label-tooltip"
    />
</template>

<script setup>
import { onDeactivated, shallowRef } from "vue";

const anchor = shallowRef(null);

// 整个表单共用一个浮层，只在悬停时测量当前标签。
function show(event) {
    const label = event.currentTarget;
    anchor.value = label.scrollWidth > label.clientWidth ? label : null;
}

function hide() {
    anchor.value = null;
}

onDeactivated(hide);
defineExpose({ show, hide });
</script>
