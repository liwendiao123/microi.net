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

// 字段与分组共用浮层，进入当前标签时才检查实际溢出。
function show(label) {
    anchor.value = label && label.scrollWidth > label.clientWidth ? label : null;
}

function hide() {
    anchor.value = null;
}

onDeactivated(hide);
defineExpose({ show, hide });
</script>
