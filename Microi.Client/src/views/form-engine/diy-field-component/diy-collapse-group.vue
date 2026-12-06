<template>
    <div
        class="diy-collapse-group"
        :class="['diy-collapse-group--' + theme, isCollapsed ? 'is-collapsed' : 'is-expanded', { 'has-description-hint': showDescriptionHint }]"
    >
        <div class="diy-collapse-group__header diy-description-hover-area">
            <!-- 展开与查看说明是独立控件，避免将提示按钮嵌入折叠按钮。 -->
            <button
                type="button"
                class="diy-collapse-group__toggle"
                :aria-labelledby="titleId"
                :aria-expanded="!isCollapsed"
                @click="toggleCollapse"
            ></button>
            <span class="diy-collapse-group__accent" aria-hidden="true"></span>
            <span class="diy-collapse-group__icon-shell">
                <fa-icon v-if="currentIcon" :icon="currentIcon" class="diy-collapse-group__icon" />
            </span>
            <div class="diy-collapse-group__main">
                <div class="diy-collapse-group__title-row">
                    <div :id="titleId" class="diy-collapse-group__title" v-safe-html="title"></div>
                    <span v-if="showDescriptionHint" class="diy-collapse-group__hint">
                        <DiyFieldDescriptionHint label="折叠分组说明" :description="description" rich-text />
                    </span>
                    <span v-if="showFieldCount && !tabular" class="diy-collapse-group__count">{{ childCount }} 项</span>
                </div>
                <div
                    v-if="description"
                    class="diy-collapse-group__desc"
                    :class="{ 'is-print-description': showDescriptionHint }"
                    v-safe-html="description"
                ></div>
            </div>
            <span class="diy-collapse-group__meta">
                <span v-if="showFieldCount && tabular" class="diy-collapse-group__count">{{ childCount }} 项</span>
                <el-icon class="diy-collapse-group__arrow" aria-hidden="true">
                    <ArrowRight v-if="isCollapsed" />
                    <ArrowDown v-else />
                </el-icon>
            </span>
        </div>
    </div>

    <el-dialog
        v-if="configDialogVisible"
        v-model="configDialogVisible"
        title="折叠分组配置"
        width="560px"
        draggable
        align-center
        :close-on-click-modal="false"
        destroy-on-close
        append-to-body
    >
        <el-form label-width="110px" label-position="top" size="small">
            <el-form-item label="默认状态">
                <el-radio-group v-model="configForm.DefaultCollapsed">
                    <el-radio :value="false">默认展开</el-radio>
                    <el-radio :value="true">默认收起</el-radio>
                </el-radio-group>
            </el-form-item>

            <el-form-item label="作用范围">
                <el-radio-group v-model="configForm.ScopeMode">
                    <el-radio value="UntilNextGroup">直到下一个折叠分组</el-radio>
                    <el-radio value="FieldCount">下方固定字段数</el-radio>
                </el-radio-group>
            </el-form-item>

            <el-form-item v-if="configForm.ScopeMode === 'FieldCount'" label="下方字段数量">
                <el-input-number v-model="configForm.FieldCount" :min="1" :max="100" :step="1" />
            </el-form-item>

            <el-form-item label="说明文字">
                <el-input v-model="configForm.Description" type="textarea" :rows="3" placeholder="说明可以留空" />
            </el-form-item>

            <el-form-item label="说明显示方式">
                <el-radio-group v-model="configForm.DescriptionMode" aria-label="说明显示方式">
                    <el-radio value="">跟随表单</el-radio>
                    <el-radio value="inline">直接显示</el-radio>
                    <el-radio value="tooltip">图标提示</el-radio>
                </el-radio-group>
            </el-form-item>

            <el-form-item label="图标">
                <div class="collapse-icon-picker">
                    <el-button class="collapse-icon-picker__preview" @click="openIconPicker">
                        <fa-icon :icon="configForm.Icon || 'fas fa-layer-group'" />
                    </el-button>
                    <div class="collapse-icon-picker__text">
                        <div class="collapse-icon-picker__label">{{ configForm.Icon || "未选择图标" }}</div>
                        <div class="collapse-icon-picker__tip">点击左侧图标从图标库选择</div>
                    </div>
                    <el-button link type="primary" @click="openIconPicker">选择</el-button>
                    <el-button link type="danger" @click="configForm.Icon = ''">清空</el-button>
                </div>
                <Fontawesome v-if="iconPickerMounted" ref="iconPickerRef" v-model:model="configForm.Icon" />
            </el-form-item>

            <el-form-item label="视觉风格">
                <el-select v-model="configForm.Theme" style="width: 220px">
                    <el-option label="默认" value="default" />
                    <el-option label="重点" value="primary" />
                    <el-option label="成功" value="success" />
                    <el-option label="警告" value="warning" />
                    <el-option label="危险" value="danger" />
                </el-select>
            </el-form-item>

            <el-form-item label="显示字段数量">
                <el-switch v-model="configForm.ShowFieldCount" active-color="#ff6c04" inactive-color="#ccc" />
            </el-form-item>
        </el-form>
        <template #footer>
            <el-button @click="configDialogVisible = false">取消</el-button>
            <el-button type="primary" @click="saveConfig">确定</el-button>
        </template>
    </el-dialog>
</template>

<script setup>
import { computed, defineAsyncComponent, getCurrentInstance, inject, nextTick, ref, useId } from "vue";
import { ArrowDown, ArrowRight } from "@element-plus/icons-vue";
import DiyFieldDescriptionHint from "../diy-components/DiyFieldDescriptionHint.vue";
import { formDescriptionAppearanceKey, normalizeLayoutDescriptionMode } from "../utils/layout-description.js";

const Fontawesome = defineAsyncComponent(() => import("./dos.fontawesome/Fontawesome.vue"));

defineOptions({
    name: "diy-collapse-group",
    inheritAttrs: false
});

const props = defineProps({
    field: {
        type: Object,
        required: true
    },
    FormMode: {
        type: String,
        default: ""
    },
    LoadMode: {
        type: String,
        default: ""
    },
    tabular: {
        type: Boolean,
        default: false
    }
});

const emit = defineEmits(["CallbackGroupCollapseChange"]);

const instance = getCurrentInstance();
const DiyCommon = instance.appContext.config.globalProperties.DiyCommon;

const configDialogVisible = ref(false);
const iconPickerRef = ref(null);
const iconPickerMounted = ref(false);
const titleId = useId();
const descriptionAppearance = inject(formDescriptionAppearanceKey, null);
const configForm = ref({
    DefaultCollapsed: false,
    ScopeMode: "UntilNextGroup",
    FieldCount: 10,
    Description: "",
    DescriptionMode: "",
    Icon: "fas fa-layer-group",
    Theme: "default",
    ShowFieldCount: true
});

const groupConfig = computed(() => {
    return props.field && props.field.Config && props.field.Config.CollapseGroup ? props.field.Config.CollapseGroup : {};
});

const title = computed(() => props.field.Label || groupConfig.value.Title || "折叠分组");
const description = computed(() => String(groupConfig.value.Description || "").trim());
const showDescriptionHint = computed(() => !!description.value
    && normalizeLayoutDescriptionMode(groupConfig.value.DescriptionMode, descriptionAppearance?.value.SectionDescriptionMode) === "tooltip");
const currentIcon = computed(() => groupConfig.value.Icon || "fas fa-layer-group");
const theme = computed(() => groupConfig.value.Theme || "default");
const childCount = computed(() => props.field._collapseChildCount || 0);
const showFieldCount = computed(() => groupConfig.value.ShowFieldCount !== false);
const isCollapsed = computed(() => props.field._collapseCollapsed === true);

const toggleCollapse = (event) => {
    if (props.LoadMode !== "Design" && event && event.stopPropagation) {
        event.stopPropagation();
    }
    const nextCollapsed = !isCollapsed.value;
    emit("CallbackGroupCollapseChange", props.field, nextCollapsed);
};

const openIconPicker = () => {
    iconPickerMounted.value = true;
    nextTick(() => {
        if (iconPickerRef.value && iconPickerRef.value.show) {
            iconPickerRef.value.show();
        }
    });
};

const openConfig = () => {
    const cfg = groupConfig.value;
    configForm.value = {
        DefaultCollapsed: cfg.DefaultCollapsed === true || cfg.DefaultCollapsed === 1 || cfg.DefaultCollapsed === "true",
        ScopeMode: cfg.ScopeMode || "UntilNextGroup",
        FieldCount: Number(cfg.FieldCount || 10),
        Description: cfg.Description || "",
        DescriptionMode: normalizeLayoutDescriptionMode(cfg.DescriptionMode, ""),
        Icon: cfg.Icon || "fas fa-layer-group",
        Theme: cfg.Theme || "default",
        ShowFieldCount: cfg.ShowFieldCount !== false
    };
    iconPickerMounted.value = false;
    configDialogVisible.value = true;
};

const saveConfig = () => {
    if (!props.field.Config) {
        props.field.Config = {};
    }
    if (!props.field.Config.CollapseGroup) {
        props.field.Config.CollapseGroup = {};
    }
    props.field.Config.CollapseGroup = {
        ...groupConfig.value,
        ...configForm.value
    };
    emit("CallbackGroupCollapseChange", props.field, isCollapsed.value, { force: true });
    configDialogVisible.value = false;
    DiyCommon.Tips("配置已保存", true);
};

defineExpose({
    openConfig
});
</script>

<style lang="scss" scoped>
// 标题、图标和留白随同一密度缩放；仅缩放呈现几何，不缩放其下方业务控件。
.diy-collapse-group {
    --group-color: var(--collapse-group-color, var(--el-color-primary));
    --group-bg: var(--collapse-group-bg, var(--mci-bg-card, var(--el-bg-color)));
    box-sizing: border-box;
    width: 100%;
    border: 0;
    border-radius: 12px;
    background: var(--group-bg);
    cursor: pointer;
    overflow: hidden;
    box-shadow: 0 5px 16px rgba(15, 35, 60, 0.05);
    outline: none;
    transition: background 0.18s ease, box-shadow 0.18s ease;

    &:hover {
        box-shadow: 0 7px 20px rgba(15, 35, 60, 0.07);
    }

    &.is-expanded {
        border-bottom-left-radius: 0;
        border-bottom-right-radius: 0;
        box-shadow: none;
    }

    &__header {
        position: relative;
        min-height: calc(56px * var(--mci-ui-scale, 1));
        display: flex;
        align-items: center;
        gap: calc(10px * var(--mci-ui-scale, 1));
        box-sizing: border-box;
        padding: calc(9px * var(--mci-ui-scale, 1)) calc(14px * var(--mci-ui-scale, 1)) calc(9px * var(--mci-ui-scale, 1)) calc(17px * var(--mci-ui-scale, 1));
        background: var(--group-bg);
        transition: background-color .18s ease;
    }

    &__toggle {
        position: absolute;
        inset: 0;
        z-index: 1;
        width: 100%;
        padding: 0;
        border: 0;
        border-radius: inherit;
        background: transparent;
        cursor: pointer;

        &:focus-visible {
            outline: 2px solid var(--group-color);
            outline-offset: -2px;
        }
    }

    &:hover &__header,
    &:focus-within &__header {
        background: color-mix(in srgb, var(--group-color) 2.5%, var(--group-bg) 97.5%);
    }

    &__accent {
        position: absolute;
        top: 50%;
        left: 5px;
        width: calc(3px * var(--mci-ui-scale, 1));
        height: calc(23px * var(--mci-ui-scale, 1));
        border-radius: 999px;
        background: var(--group-color);
        transform: translateY(-50%);
    }

    &__arrow,
    &__icon,
    &__icon-shell {
        flex: 0 0 auto;
        color: var(--group-color);
    }

    &__meta {
        display: inline-flex;
        flex: 0 0 auto;
        align-items: center;
        gap: var(--mci-space-2, 8px);
        white-space: nowrap;
    }

    &__arrow {
        width: calc(22px * var(--mci-ui-scale, 1));
        height: calc(22px * var(--mci-ui-scale, 1));
        margin-left: calc(2px * var(--mci-ui-scale, 1));
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--el-text-color-secondary);
        font-size: calc(14px * var(--mci-ui-scale, 1));
        transition: color .18s ease, transform .18s ease;
    }

    &__icon-shell {
        width: calc(34px * var(--mci-ui-scale, 1));
        height: calc(34px * var(--mci-ui-scale, 1));
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 10px;
        background: color-mix(in srgb, var(--group-color) 7%, var(--el-bg-color) 93%);
    }

    &__icon {
        width: calc(16px * var(--mci-ui-scale, 1));
        height: calc(16px * var(--mci-ui-scale, 1));
    }

    &__main {
        min-width: 0;
        flex: 1;
    }

    &__title-row {
        min-width: 0;
        display: flex;
        align-items: baseline;
        gap: calc(8px * var(--mci-ui-scale, 1));
    }

    &__title {
        font-weight: 720;
        font-size: calc(14px * var(--mci-ui-scale, 1));
        line-height: calc(20px * var(--mci-ui-scale, 1));
        color: var(--el-text-color-primary);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    &__hint {
        position: relative;
        z-index: 2;
        display: inline-flex;
        flex: 0 0 auto;
    }

    &__desc {
        margin-top: calc(1px * var(--mci-ui-scale, 1));
        font-size: calc(11px * var(--mci-ui-scale, 1));
        line-height: calc(16px * var(--mci-ui-scale, 1));
        color: var(--el-text-color-regular);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;

        &.is-print-description { display: none; }
    }

    &__count {
        flex: 0 0 auto;
        color: var(--el-text-color-regular);
        font-size: calc(11px * var(--mci-ui-scale, 1));
        font-weight: 500;
        line-height: calc(16px * var(--mci-ui-scale, 1));
    }

    &.has-description-hint {
        .diy-collapse-group__header {
            min-height: calc(42px * var(--mci-ui-scale, 1));
            padding-block: calc(5px * var(--mci-ui-scale, 1));
        }
        .diy-collapse-group__icon-shell {
            width: calc(28px * var(--mci-ui-scale, 1));
            height: calc(28px * var(--mci-ui-scale, 1));
        }
        .diy-collapse-group__title-row {
            align-items: center;
            gap: calc(5px * var(--mci-ui-scale, 1));
        }
    }

    &--primary { --group-color: var(--el-color-primary); }
    // 兼容历史配置值；保持与其既有主色视觉一致。
    &--info { --group-color: var(--el-color-primary); }
    &--default {
        --group-color: var(--mci-color-primary, var(--el-color-primary));
    }
    &--success { --group-color: var(--el-color-success); }
    &--warning { --group-color: var(--el-color-warning); }
    &--danger { --group-color: var(--el-color-danger); }
}

@media (max-width: 720px) {
    .diy-collapse-group {
        border-radius: 11px;

        &__header { min-height: max(var(--mci-touch-target, 44px), calc(52px * var(--mci-ui-scale, 1))); gap: calc(8px * var(--mci-ui-scale, 1)); padding: calc(8px * var(--mci-ui-scale, 1)) calc(10px * var(--mci-ui-scale, 1)) calc(8px * var(--mci-ui-scale, 1)) calc(15px * var(--mci-ui-scale, 1)); }
        &__icon-shell { width: calc(31px * var(--mci-ui-scale, 1)); height: calc(31px * var(--mci-ui-scale, 1)); border-radius: 9px; }
        &__arrow { width: calc(20px * var(--mci-ui-scale, 1)); height: calc(20px * var(--mci-ui-scale, 1)); }
        &.has-description-hint .diy-collapse-group__header {
            min-height: var(--mci-touch-target, 44px);
            padding-block: calc(3px * var(--mci-ui-scale, 1));
        }
    }
}

@media print {
    .diy-collapse-group__desc.is-print-description { display: block; }
}

.collapse-icon-picker {
    display: flex;
    align-items: center;
    gap: calc(10px * var(--mci-ui-scale, 1));
    width: 100%;

    &__preview {
        width: calc(38px * var(--mci-ui-scale, 1));
        height: calc(32px * var(--mci-ui-scale, 1));
        padding: 0;
    }

    &__text {
        min-width: 0;
        flex: 1;
    }

    &__label {
        font-size: calc(13px * var(--mci-ui-scale, 1));
        line-height: calc(18px * var(--mci-ui-scale, 1));
        color: var(--el-text-color-primary);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    &__tip {
        font-size: calc(12px * var(--mci-ui-scale, 1));
        line-height: calc(18px * var(--mci-ui-scale, 1));
        color: var(--el-text-color-secondary);
    }
}
</style>
