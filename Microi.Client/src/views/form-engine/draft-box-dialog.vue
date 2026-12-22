<template>
    <el-dialog
        v-model="ShowDraftDialog"
        class="draft-box-dialog"
        @closed="$emit('closeReview')"
        :title="$t('Msg.DraftBox')"
        :width="isPhone ? '92%' : '760px'"
        append-to-body
        destroy-on-close
    >
        <div class="draft-box-toolbar">
            <div class="draft-box-heading">
                <div class="draft-box-title">{{ $t('Msg.CurrentFormDraft') }}</div>
                <div class="draft-box-subtitle">{{ tableTitle }}</div>
            </div>
            <div class="draft-box-actions">
                <el-button v-if="allowSave" type="primary" size="small" @click="$emit('save')">{{ $t('Msg.SaveToDraftBox') }}</el-button>
                <el-button size="small" :loading="DraftListLoading" @click="$emit('refresh')">{{ $t('Msg.Refresh') }}</el-button>
            </div>
        </div>
        <el-skeleton v-if="DraftListLoading" :rows="4" animated />
        <el-empty v-else-if="!DraftList || DraftList.length == 0" :description="$t('Msg.NoDraft')" />
        <div v-else class="draft-box-list">
            <div
                v-for="draft in DraftList"
                :key="draft.Id"
                class="draft-box-item"
                :class="{ 'is-current': CurrentDraftId == draft.Id }"
            >
                <div class="draft-box-main">
                    <div class="draft-box-name">
                        <button type="button" class="draft-box-link" @click="$emit('review', draft)">
                            {{ draft.DraftName || $t('Msg.UnnamedDraft') }}
                        </button>
                        <el-tag v-if="CurrentDraftId == draft.Id" size="small" type="success" effect="plain">{{ $t('Msg.Current') }}</el-tag>
                    </div>
                    <div class="draft-box-meta">
                        <span>{{ draft.CreateTime }}</span>
                        <span>{{ draft.FormMode || 'Edit' }}</span>
                        <span v-if="draft.TableRowId">数据：{{ draft.TableRowId }}</span>
                    </div>
                </div>
                <div class="draft-box-actions">
                    <el-button size="small" text @click="$emit('review', draft)">{{ $t('Msg.View') }}</el-button>
                    <el-button size="small" text @click="$emit('review', draft, 'current')">{{ $t('Msg.ViewDiff') }}</el-button>
                    <el-button size="small" type="primary" @click="$emit('load', draft)">{{ $t('Msg.Load') }}</el-button>
                    <el-button size="small" type="danger" text @click="$emit('remove', draft)">{{ $t('Msg.Delete') }}</el-button>
                </div>
            </div>
        </div>
        <el-dialog
            v-if="DraftReview && ShowDraftDialog"
            :model-value="true"
            :title="DraftReview.compareId ? $t('Msg.ViewDiff') : $t('Msg.DraftPreview')"
            :width="isPhone ? '96%' : 'min(920px, 90vw)'"
            append-to-body
            @close="$emit('closeReview')"
        >
            <div class="draft-box-toolbar">
                <strong>{{ DraftReview.draft.DraftName }} · {{ DraftReview.draft.CreateTime }}</strong>
                <el-select
                    v-if="DraftReview.compareId"
                    class="draft-compare-select"
                    :aria-label="$t('Msg.DraftCompareWith')"
                    :model-value="DraftReview.compareId"
                    @change="$emit('review', DraftReview.draft, $event)"
                >
                    <el-option value="current" :label="$t('Msg.DraftLiveForm')" />
                    <el-option v-for="item in DraftList.filter(row => row.Id !== DraftReview.draft.Id)"
                        :key="item.Id" :value="item.Id" :label="item.DraftName + ' · ' + item.CreateTime" />
                </el-select>
                <el-button v-else @click="$emit('review', DraftReview.draft, 'current')">{{ $t('Msg.ViewDiff') }}</el-button>
            </div>
            <el-table :data="DraftReview.rows" max-height="56vh" border
                :empty-text="$t(DraftReview.compareId ? 'Msg.DraftNoChanges' : 'Msg.NoData')">
                <el-table-column prop="Label" :label="$t('Msg.DraftField')" :width="isPhone ? 88 : 160" />
                <el-table-column v-if="DraftReview.compareId" :label="$t('Msg.DraftCompareWith')">
                    <template #default="{ row }"><pre class="draft-value">{{ row.CurrentDisplay || $t('Msg.EmptyValue') }}</pre></template>
                </el-table-column>
                <el-table-column :label="$t('Msg.DraftValue')">
                    <template #default="{ row }"><pre class="draft-value is-selected">{{ row.VersionDisplay || $t('Msg.EmptyValue') }}</pre></template>
                </el-table-column>
            </el-table>
        </el-dialog>
    </el-dialog>
</template>

<script setup>
const ShowDraftDialog = defineModel({ type: Boolean });
defineProps({
    tableTitle: String,
    isPhone: Boolean,
    allowSave: Boolean,
    DraftList: Array,
    DraftListLoading: Boolean,
    CurrentDraftId: String,
    DraftReview: Object
});
defineEmits(["save", "closeReview", "review", "refresh", "load", "remove"]);
</script>

<style lang="scss" scoped>
.draft-box-dialog :deep(.el-dialog__body) {
    padding-top: 6px;
}

.draft-box-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
}

.draft-box-heading {
    min-width: 0;
}

.draft-box-title {
    color: var(--el-text-color-primary, #303133);
    font-size: 15px;
    font-weight: 600;
}

.draft-box-subtitle {
    margin-top: 3px;
    color: var(--el-text-color-secondary, #909399);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.draft-box-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-height: 52vh;
    overflow-y: auto;
    padding-right: 2px;
}

.draft-box-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px;
    border: 1px solid var(--el-border-color-lighter, #ebeef5);
    border-radius: 8px;
    background: var(--el-fill-color-extra-light, #fafafa);

    &.is-current {
        border-color: var(--el-color-success-light-5, #b3e19d);
        background: var(--el-color-success-light-9, #f0f9eb);
    }
}

.draft-box-main {
    min-width: 0;
    flex: 1;
}

.draft-box-name {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--el-text-color-primary, #303133);
    font-size: 14px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.draft-box-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 6px;
    color: var(--el-text-color-secondary, #909399);
    font-size: 12px;
    line-height: 1.5;
}

.draft-box-link {
    background: transparent;
    border: 0;
    padding: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: inherit;
    font: inherit;
    cursor: pointer;
    &:hover { color: var(--el-color-primary); }
}

.draft-compare-select { width: min(320px, 48%); flex-shrink: 0; }
.draft-value {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font: inherit;
    &.is-selected { color: var(--el-color-primary); }
}

.draft-box-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
}

@media (max-width: 640px) {
    .draft-box-toolbar,
    .draft-box-item {
        align-items: flex-start;
        flex-direction: column;
    }

    .draft-box-actions {
        width: 100%;
        :deep(.el-button + .el-button) { margin-left: 0; }
        justify-content: flex-end;
    }
}
</style>
