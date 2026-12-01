<template>
    <el-tooltip
        :content="description"
        :trigger="['hover', 'focus', 'click']"
        placement="top"
        popper-class="diy-field-description-tooltip"
        :show-after="120"
        :teleported="true"
    >
        <template v-if="richText" #content>
            <div v-safe-html="description"></div>
        </template>
        <button
            type="button"
            class="diy-field-description-hint"
            :class="{ 'diy-field-description-hint--layout': richText, 'diy-field-description-hint--reveal': hideIconByDefault }"
            :aria-label="richText ? (label || '查看说明') : (label ? `${label}：${description}` : description)"
            @click.stop
            @dblclick.stop
        >
            <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                <circle cx="10" cy="10" r="7.2" />
                <path d="M10 5.8v5.1M10 13.7h.01" />
            </svg>
        </button>
    </el-tooltip>
</template>

<script>
import { computed, inject } from "vue";
import { formDescriptionAppearanceKey } from "../utils/layout-description.js";

export default {
    name: "DiyFieldDescriptionHint",
    props: {
        description: { type: String, required: true },
        label: { type: String, default: "" },
        richText: { type: Boolean, default: false }
    },
    setup() {
        const appearance = inject(formDescriptionAppearanceKey, null);
        return { hideIconByDefault: computed(() => appearance?.value.HideDescriptionIconByDefault === true) };
    }
};
</script>

<style scoped>
.diy-field-description-hint {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 2px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--el-text-color-secondary, #606266);
    cursor: help;
    vertical-align: middle;
    pointer-events: auto;
}
.diy-field-description-hint svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.7;
    stroke-linecap: round;
}
.diy-field-description-hint:hover,
.diy-field-description-hint:focus-visible {
    background: var(--el-fill-color-light, #f5f7fa);
    color: var(--el-text-color-primary, #303133);
}
.diy-field-description-hint:focus-visible {
    outline: 2px solid var(--mci-text-link, var(--el-color-primary, #409eff));
    outline-offset: 2px;
}
.diy-field-description-hint--layout {
    width: calc(22px * var(--mci-ui-scale, 1));
    height: calc(22px * var(--mci-ui-scale, 1));
}
.diy-field-description-hint--layout svg {
    width: calc(16px * var(--mci-ui-scale, 1));
    height: calc(16px * var(--mci-ui-scale, 1));
}
@media (pointer: coarse) {
    .diy-field-description-hint {
        min-width: 44px;
        min-height: 44px;
    }
    .diy-field-description-hint--layout {
        min-width: var(--mci-touch-target, 44px);
        min-height: var(--mci-touch-target, 44px);
    }
}
@media print {
    .diy-field-description-hint--layout { display: none; }
}
</style>

<style>
/* 每个字段或页签独立重置变量，父表单的悬停不会点亮嵌套表单的所有图标。 */
@media (hover: hover) and (pointer: fine) {
    .diy-description-hover-area {
        --mci-description-hint-opacity: 0;
        --mci-description-hint-pointer: none;
    }
    .diy-description-hover-area:is(:hover, :has(:focus-visible)) {
        --mci-description-hint-opacity: 1;
        --mci-description-hint-pointer: auto;
    }
    .diy-field-description-hint--reveal:not(:focus-visible) {
        opacity: var(--mci-description-hint-opacity, 0);
        pointer-events: var(--mci-description-hint-pointer, none);
    }
}
</style>
