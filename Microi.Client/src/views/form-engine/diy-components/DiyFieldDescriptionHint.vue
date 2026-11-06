<template>
    <el-tooltip
        :content="description"
        :trigger="['hover', 'focus', 'click']"
        placement="top"
        popper-class="diy-field-description-tooltip"
        :show-after="120"
        :teleported="true"
    >
        <button
            type="button"
            class="diy-field-description-hint"
            :aria-label="label ? `${label}：${description}` : description"
            @click.stop
        >
            <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                <circle cx="10" cy="10" r="7.2" />
                <path d="M10 5.8v5.1M10 13.7h.01" />
            </svg>
        </button>
    </el-tooltip>
</template>

<script>
export default {
    name: "DiyFieldDescriptionHint",
    props: {
        description: { type: String, required: true },
        label: { type: String, default: "" }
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
@media (pointer: coarse) {
    .diy-field-description-hint {
        min-width: 44px;
        min-height: 44px;
    }
}
</style>
