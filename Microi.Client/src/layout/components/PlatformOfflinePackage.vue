<template>
    <div class="offline-app-actions">
        <el-button :loading="busy === 'list'" :disabled="Boolean(busy)" @click="showExport">{{ $t("Msg.PlatformOfflineExport") }}</el-button>
        <el-button v-if="canImport" :disabled="Boolean(busy)" :loading="busy === 'import'" @click="fileInput?.click()">
            {{ $t("Msg.PlatformOfflineImport") }}
        </el-button>
        <input v-if="canImport" ref="fileInput" hidden type="file" accept=".json,application/json" @change="selectFile">
        <el-dialog v-model="exportVisible" append-to-body width="min(600px, 90vw)" :title="$t('Msg.PlatformOfflineExport')">
            <el-select v-model="selected" multiple filterable collapse-tags collapse-tags-tooltip :placeholder="$t('Msg.PlatformOfflineSelect')" style="width: 100%">
                <el-option v-for="app in apps" :key="app.StoreId" :value="app.StoreId" :label="`${app.AppName || app.AppId} ${app.AppVersion}`" />
            </el-select>
            <div v-if="problems.length" class="offline-app-errors" role="status">
                <p v-for="problem in problems" :key="problem">{{ problem }}</p>
            </div>
            <template #footer>
                <el-button :disabled="Boolean(busy)" @click="exportVisible = false">{{ $t("Msg.Cancel") }}</el-button>
                <el-button type="primary" :loading="busy === 'export'" :disabled="!selected.length" @click="exportSelected">
                    {{ $t("Msg.PlatformOfflineExport") }}
                </el-button>
            </template>
        </el-dialog>
    </div>
</template>

<script setup>
import { getCurrentInstance, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { requestOfficialStoreList, normalizeOfficialAppNotices } from "@/utils/official-app-notice";
import { fetchPlatformOfflinePackage, PLATFORM_OFFLINE_MAX_BYTES, readPlatformOfflinePackage } from "@/utils/platform-offline-package";

const props = defineProps({
    canImport: Boolean,
    queue: { type: Function, required: true }
});
const emit = defineEmits(["queued"]);
const { proxy } = getCurrentInstance();
const t = (...args) => proxy.$t(...args);
const fileInput = ref();
const apps = ref([]);
const selected = ref([]);
const problems = ref([]);
const exportVisible = ref(false);
const busy = ref("");

async function showExport() {
    busy.value = "list";
    try {
        const result = await requestOfficialStoreList({
            Action: "CheckPlatformApps", _PageIndex: 1, _PageSize: 500,
            ApplicationType: "Platform", ApplicationTypes: ["Platform"], InstalledVersions: []
        });
        apps.value = normalizeOfficialAppNotices(result).filter(item => item.AppVersion && item.Status !== "Abnormal");
        selected.value = [];
        problems.value = [];
        exportVisible.value = true;
    } catch (error) {
        ElMessage.error(error?.message || t("Msg.OfficialAppCheckFailed"));
    } finally {
        busy.value = "";
    }
}

async function exportSelected() {
    busy.value = "export";
    problems.value = [];
    try {
        // 每个下载文件保持官方安装包正文，离线目标能通过现有导入器单独识别和重试。
        for (const app of apps.value.filter(item => selected.value.includes(item.StoreId))) {
            try {
                const item = await fetchPlatformOfflinePackage(app);
                const url = URL.createObjectURL(new Blob([item.text], { type: "application/json" }));
                const link = document.createElement("a");
                link.href = url;
                link.download = `${item.id}-${item.version}.json`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch (error) {
                problems.value.push(`${app.AppName || app.AppId} · ${error.message}`);
            }
        }
        if (!problems.value.length) exportVisible.value = false;
    } finally {
        busy.value = "";
    }
}

async function selectFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !props.canImport || busy.value) return;
    if (file.size > PLATFORM_OFFLINE_MAX_BYTES) {
        ElMessage.error(t("Msg.PlatformOfflineTooLarge"));
        return;
    }
    busy.value = "import";
    try {
        const item = readPlatformOfflinePackage(await file.text());
        try {
            await ElMessageBox.confirm(t("Msg.PlatformOfflineConfirm", item), t("Msg.PlatformOfflineImport"));
        } catch {
            return;
        }
        const result = await props.queue(item, file.name);
        if (Number(result?.Code) !== 1) throw new Error(result?.Msg || t("Msg.PlatformAppsBulkTaskFailed", { message: "" }));
        emit("queued", result.Data || {});
    } catch (error) {
        ElMessage.error(error.message);
    } finally {
        busy.value = "";
    }
}
</script>

<style scoped>
.offline-app-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.offline-app-actions :deep(.el-button) { margin: 0; }
.offline-app-errors { color: var(--el-color-danger); margin-top: 12px; }
</style>
