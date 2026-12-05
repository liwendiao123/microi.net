<template>
        <section class="ui-density-panel" :aria-label="$t('Msg.FrameworkAppearance.densitySettings')">
            <header>
                <div>
                    <strong>{{ $t('Msg.FrameworkAppearance.density') }}</strong>
                    <p>{{ $t('Msg.FrameworkAppearance.densityHint') }}</p>
                </div>
                <span>{{ snapshot.scale }}%</span>
            </header>

            <el-slider
                v-model="selectedScale"
                :min="UI_DENSITY_MIN"
                :max="UI_DENSITY_MAX"
                :step="UI_DENSITY_STEP"
                :show-tooltip="false"
                :marks="marks"
                :aria-label="$t('Msg.FrameworkAppearance.density')"
                @input="changeScale"
            />

            <div class="ui-density-preview">
                <span class="preview-kicker">{{ $t('Msg.FrameworkAppearance.' + densityNames[snapshot.scale]) }}</span>
                <strong>{{ $t('Msg.FrameworkAppearance.densityPreview') }}</strong>
                <p>{{ $t('Msg.FrameworkAppearance.densityPreviewHint') }}</p>
            </div>

        </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from "vue";
import {
    UI_DENSITY_MAX,
    UI_DENSITY_MIN,
    UI_DENSITY_STEP,
    getUiDensitySnapshot,
    applyUiDensity,
    setUiDensityScale,
    subscribeUiDensity,
} from "@/utils/ui-density.js";

import { useI18n } from 'vue-i18n';
const { t } = useI18n();
const densityNames = {90:'compact',95:'nearCompact',100:'standard',105:'comfortable',110:'largeText'};
const snapshot = ref(getUiDensitySnapshot());
const emit = defineEmits(['change']);
const props = defineProps({ persist: { type: Boolean, default: true } });
const selectedScale = ref(snapshot.value.scale);
const marks = computed(() => ({ 90: t('Msg.FrameworkAppearance.small'), 100: t('Msg.FrameworkAppearance.standard'), 110: t('Msg.FrameworkAppearance.large') }));

const unsubscribe = subscribeUiDensity((next) => {
    snapshot.value = next;
    selectedScale.value = next.scale;
});

function changeScale(value) {
    snapshot.value = props.persist ? setUiDensityScale(value) : applyUiDensity(value, { persist: false });
    selectedScale.value = snapshot.value.scale;
    emit('change', snapshot.value.scale);
}

onBeforeUnmount(unsubscribe);
</script>

<style scoped lang="scss">
.ui-density-panel {
    padding: 4px 2px 2px;

    header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
        margin-bottom: 14px;
    }

    header strong { color: var(--el-text-color-primary); font-size: 15px; }
    header p { margin: 3px 0 0; color: var(--el-text-color-secondary); font-size: 12px; }
    header > span {
        flex: none;
        padding: 4px 9px;
        border-radius: 999px;
        color: var(--el-color-primary);
        background: var(--el-color-primary-light-9);
        font-weight: 600;
    }
}

.ui-density-panel :deep(.el-slider) { margin: 4px 8px 26px; width: calc(100% - 16px); }
.ui-density-panel :deep(.el-slider__marks-text) { white-space: nowrap; font-size: 11px; }

.ui-density-preview {
    padding: var(--mci-space-3, 12px) var(--mci-space-4, 16px);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 10px;
    background: linear-gradient(135deg, var(--el-fill-color-light), var(--el-bg-color));

    .preview-kicker { color: var(--el-color-primary); font-size: var(--el-font-size-extra-small); }
    strong { display: block; margin-top: var(--mci-space-1, 4px); color: var(--el-text-color-primary); font-size: var(--el-font-size-base); }
    p { margin: var(--mci-space-1, 4px) 0 0; color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
}

@media (max-width: 768px) {
    .ui-density-panel :deep(.el-slider) {
        min-height: 44px;
        --el-slider-button-wrapper-size: 44px;
        --el-slider-button-wrapper-offset: calc((var(--el-slider-height, 6px) - 44px) / 2);
    }
    .ui-density-panel header p,
    .ui-density-panel :deep(.el-slider__marks-text),
    .ui-density-preview .preview-kicker,
    .ui-density-preview p { font-size: var(--mci-mobile-caption-font, 12px); }
    .ui-density-panel header strong,
    .ui-density-preview strong { font-size: var(--mci-mobile-body-font, 14px); }
}

</style>
