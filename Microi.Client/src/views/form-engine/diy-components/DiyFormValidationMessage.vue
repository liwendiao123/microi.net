<template>
    <div ref="origin" class="diy-form-validation-origin" :class="{ 'is-anchored': isAnchored }">
        <span :id="messageId" class="diy-form-validation-message" :title="message" role="alert">{{ message }}</span>
    </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, useId } from "vue";

defineProps({ message: { type: String, required: true } });

const origin = ref();
const isAnchored = ref(false);
const messageId = useId();
let describedControl;
let observer;

onMounted(() => {
    const content = origin.value.parentElement;
    // 单行控件有可对齐的输入区域。多选、多行和复合控件在填写区下方显示完整提示。
    const wrapper = content.querySelector(
        ":scope > .el-select > .el-select__wrapper," +
        ":scope > .el-input:not(.el-input-group) > .el-input__wrapper," +
        ":scope > .el-autocomplete > .el-input:not(.el-input-group) > .el-input__wrapper," +
        ":scope > .el-cascader:not(.el-cascader--multiple) > .el-input > .el-input__wrapper," +
        ":scope > .diy-datetime-control > .el-date-editor.el-input > .el-input__wrapper"
    );
    if (wrapper) {
        const suffix = wrapper.querySelector(":scope > .el-select__suffix, :scope > .el-input__suffix");
        if (suffix) {
            const updatePosition = () => {
                if (!origin.value) return;
                const bounds = wrapper.getBoundingClientRect();
                const field = content.getBoundingClientRect();
                const icons = suffix.getBoundingClientRect();
                const rtl = getComputedStyle(wrapper).direction === "rtl";
                const inlineSpace = rtl ? bounds.right - icons.right : icons.left - bounds.left;
                const gap = (rtl ? icons.right - field.left : field.right - icons.left) + 5;
                const maxWidth = inlineSpace - 5 - bounds.width * 0.4;
                isAnchored.value = maxWidth >= 48 && !wrapper.querySelector(".el-tag");
                if (!isAnchored.value) return;
                // 提示留在原表单项里，使用当前输入框和图标的边界定位。隐藏页签、窗口宽度及图标切换后重测。
                origin.value.style.setProperty("--validation-top", `${bounds.top + bounds.height / 2 - field.top}px`);
                origin.value.style.setProperty("--validation-end", `${gap}px`);
                origin.value.style.setProperty("--validation-width", `${maxWidth}px`);
            };
            updatePosition();
            if (typeof ResizeObserver === "function") {
                observer = new ResizeObserver(updatePosition);
                observer.observe(wrapper);
                observer.observe(suffix);
            }
        }
    }
    describedControl = (wrapper || content).querySelector("input:not([type='hidden']), textarea, [role='combobox'], [contenteditable='true']");
    if (describedControl) {
        const previous = describedControl.getAttribute("aria-describedby");
        describedControl.setAttribute("aria-describedby", previous ? `${previous} ${messageId}` : messageId);
    }
});

onBeforeUnmount(() => {
    observer?.disconnect();
    if (!describedControl) return;
    const ids = (describedControl.getAttribute("aria-describedby") || "").split(/\s+/).filter(id => id && id !== messageId);
    if (ids.length) describedControl.setAttribute("aria-describedby", ids.join(" "));
    else describedControl.removeAttribute("aria-describedby");
});
</script>

<style scoped>
.diy-form-validation-origin {
    flex: 0 0 100%;
    min-width: 0;
    margin-block-start: 2px;
}

.diy-form-validation-origin.is-anchored {
    position: absolute;
    z-index: 1;
    inset-block-start: var(--validation-top);
    inset-inline-end: var(--validation-end);
    max-width: min(18em, var(--validation-width));
    margin: 0;
    pointer-events: none;
    transform: translateY(-50%);
}

.diy-form-validation-message {
    display: block;
    min-width: 0;
    color: var(--el-color-danger-dark-2, var(--el-color-danger));
    font-size: var(--el-font-size-extra-small, 12px);
    line-height: 1.4;
    overflow-wrap: anywhere;
}

.diy-form-validation-origin.is-anchored .diy-form-validation-message {
    padding: 1px 5px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--el-color-danger-light-9);
    text-overflow: ellipsis;
    white-space: nowrap;
}
</style>
