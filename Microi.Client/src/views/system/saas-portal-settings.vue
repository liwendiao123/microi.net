<template>
    <section class="mci-portal-settings" data-mci-ui-root>
        <header class="mci-portal-settings__header">
            <div>
                <el-button v-if="rowEntry || selectedKey" link :disabled="saving" @click="returnToList">
                    {{ rowEntry ? "返回 SaaS 引擎" : "返回子系统列表" }}
                </el-button>
                <h2>{{ selected ? selected.Title : "子系统挂载" }}</h2>
                <p v-if="selected">{{ selected.OsClient }}</p>
            </div>
            <el-button :loading="loading" :disabled="saving" @click="load">刷新状态</el-button>
        </header>

        <el-skeleton v-if="loading" :rows="5" animated />
        <el-alert v-else-if="loadError" :title="loadError" type="error" show-icon :closable="false" />
        <el-alert v-else-if="!catalog?.Available" title="请先安装或更新应用商城中的 SaaS 引擎。"
            type="warning" show-icon :closable="false" />
        <el-alert v-else-if="(rowEntry || selectedKey) && !selected"
            title="当前运行分区找不到这条启用的子租户登记。请返回 SaaS 引擎核对所选系统。"
            type="warning" show-icon :closable="false" />
        <div v-else-if="selected" class="mci-portal-settings__panels">
            <section class="mci-portal-settings__panel" aria-label="主工作台入口">
                <div class="mci-portal-settings__section-title">
                    <h3>主工作台入口</h3>
                    <el-tag :type="selected.Enabled ? 'success' : 'info'" effect="plain">
                        {{ selected.Enabled ? "已加入工作台" : "未加入工作台" }}
                    </el-tag>
                </div>
                <el-alert v-if="directoryError" :title="directoryError" type="warning" show-icon :closable="false" />
                <el-alert v-if="mode === 'Detaching'" title="正在退出统一目录，请先完成或恢复纳管。"
                    type="warning" show-icon :closable="false" />
                <p v-else-if="directoryReady && !managed">
                    首次加入会将该系统纳入企业统一目录，现有账号与业务数据保留。
                </p>
                <el-form label-position="top" @submit.prevent="save(true)">
                    <el-form-item label="菜单名称">
                        <el-input v-model="title" maxlength="120" aria-label="菜单名称"
                            :disabled="saving || needsRefresh"
                            :placeholder="selected.DisplayTitle ? '留空使用系统名称' : selected.Title" />
                    </el-form-item>
                    <div class="mci-portal-settings__actions">
                        <el-button type="primary" native-type="submit" :loading="saving" :disabled="!canEnable">
                            {{ selected.Enabled ? "保存名称" : "加入主工作台" }}
                        </el-button>
                        <el-button v-if="selected.Enabled" type="danger" plain :disabled="saving || needsRefresh" @click="remove">
                            移出工作台
                        </el-button>
                    </div>
                </el-form>
                <el-alert v-if="saveError" :title="saveError" type="error" show-icon :closable="false" />
            </section>
            <SaasPortalAccess v-if="managed" :key="selected.Key" :target="selected.OsClient"
                :mount-key="selected.Key" :enabled="selected.Enabled" />
            <section v-else class="mci-portal-settings__panel" aria-label="访问成员">
                <h3>访问成员</h3>
                <p>目录启用后，可在这里选择主租户人员并授予本系统的角色。</p>
            </section>
        </div>
        <template v-else>
            <el-input v-model="search" clearable placeholder="搜索子系统" aria-label="搜索子系统"
                class="mci-portal-settings__search" />
            <el-table :data="visibleSystems" row-key="Key" empty-text="当前分区没有符合条件的子系统">
                <el-table-column prop="Title" label="系统名称" min-width="185" />
                <el-table-column prop="OsClient" label="子租户" min-width="125" />
                <el-table-column label="主工作台" width="115">
                    <template #default="{ row }">
                        <el-tag :type="row.Enabled ? 'success' : 'info'" effect="plain">
                            {{ row.Enabled ? "已加入" : "未加入" }}
                        </el-tag>
                    </template>
                </el-table-column>
                <el-table-column label="操作" width="110">
                    <template #default="{ row }">
                        <el-button link type="primary" @click="select(row)">配置</el-button>
                    </template>
                </el-table-column>
            </el-table>
        </template>
    </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import { usePermissionStore } from "@/pinia/modules/permission.js";
import { saasPortalDirectory, saasPortalRequest, saasPortalRequestId } from "@/utils/saas-portal-api.js";
import SaasPortalAccess from "./components/saas-portal-access.vue";

const permission = usePermissionStore();
const route = useRoute();
const router = useRouter();
const catalog = ref(null);
const directory = ref(null);
const loading = ref(true);
const saving = ref(false);
const needsRefresh = ref(false);
const loadError = ref("");
const saveError = ref("");
const directoryError = ref("");
const search = ref("");
const title = ref("");
const selectedKey = ref("");
let generation = 0;
let adoptionRequestId;

const rowEntry = computed(() => "registration" in route.query);
const selected = computed(() => {
    if (!rowEntry.value) return catalog.value?.Systems?.find(system => system.Key === selectedKey.value);
    // 使用主库回读的登记 Id 定位本分区记录。不同分区可能有相同的 OsClient。
    const registration = directory.value?.Tenants?.find(row => row.Id === route.query.registration);
    return catalog.value?.Systems?.find(system => system.OsClient === registration?.OsClient);
});
const directoryReady = computed(() => directory.value?.Actor?.Installed === true);
const mode = computed(() => directory.value?.Policies?.find(policy => policy.TargetOsClient === selected.value?.OsClient)?.Mode);
const managed = computed(() => directoryReady.value && mode.value === "Managed");
const canEnable = computed(() => directoryReady.value && mode.value !== "Detaching" && !saving.value && !needsRefresh.value);
const visibleSystems = computed(() => {
    const value = search.value.trim().toLowerCase();
    return (catalog.value?.Systems || []).filter(system => `${system.Title} ${system.OsClient}`.toLowerCase().includes(value));
});

async function load() {
    const request = ++generation;
    loading.value = true;
    loadError.value = "";
    saveError.value = "";
    directoryError.value = "";
    try {
        const [mounts, bootstrap] = await Promise.allSettled([saasPortalRequest("Inspect"), saasPortalDirectory("Bootstrap")]);
        if (request !== generation) return;
        if (mounts.status === "rejected") throw mounts.reason;
        catalog.value = mounts.value;
        directory.value = bootstrap.status === "fulfilled" ? bootstrap.value : null;
        if (!directoryReady.value) {
            directoryError.value = bootstrap.status === "rejected"
                ? bootstrap.reason.message : "请先安装或更新系统账号应用。";
            if (rowEntry.value && !selected.value && bootstrap.status === "rejected") loadError.value = directoryError.value;
        }
        title.value = selected.value?.DisplayTitle || "";
        needsRefresh.value = false;
    } catch (error) {
        if (request === generation) loadError.value = error.message;
    } finally {
        if (request === generation) loading.value = false;
    }
}

function select(row) {
    selectedKey.value = row.Key;
    title.value = row.DisplayTitle;
    saveError.value = "";
    needsRefresh.value = false;
    adoptionRequestId = undefined;
}

function returnToList() {
    if (rowEntry.value) router.push("/osclients");
    else select({ Key: "", DisplayTitle: "" });
}

async function save(enabled) {
    if (saving.value || needsRefresh.value || !selected.value || (enabled && !canEnable.value)) return;
    const system = selected.value;
    const request = generation;
    const draft = { Key: system.Key, Enabled: enabled, Title: enabled ? title.value.trim() : system.DisplayTitle, ExpectedRevision: system.Revision };
    let attemptedSave = false;
    saving.value = true;
    saveError.value = "";
    try {
        if (enabled && !managed.value) {
            adoptionRequestId ||= saasPortalRequestId();
            // 纳管与挂载是两个有独立回执的动作。先确认目录状态，再用原挂载版本提交。
            const result = await saasPortalDirectory("Adopt", { Target: system.OsClient, RequestId: adoptionRequestId });
            const bootstrap = await saasPortalDirectory("Bootstrap");
            if (request !== generation || selected.value?.Key !== system.Key) return;
            directory.value = bootstrap;
            if (!managed.value) throw new Error(result?.Message || "统一目录尚未就绪，请刷新后继续。");
        }
        attemptedSave = true;
        const saved = await saasPortalRequest("Save", draft);
        await verifySave(draft, saved.Revision, request);
    } catch (error) {
        if (request !== generation) return;
        try {
            if (attemptedSave) await verifySave(draft, undefined, request);
            else {
                const bootstrap = await saasPortalDirectory("Bootstrap");
                if (request !== generation) return;
                directory.value = bootstrap;
                saveError.value = managed.value ? "统一目录已启用，请再次点击加入主工作台。" : error.message;
            }
        } catch {
            if (request !== generation) return;
            saveError.value = `${error.message} 请刷新状态后再提交。`;
            needsRefresh.value = true;
        }
    } finally {
        saving.value = false;
    }
}

async function verifySave(draft, revision, request) {
    const result = await saasPortalRequest("Inspect");
    const actual = result.Systems.find(system => system.Key === draft.Key);
    if (!actual || actual.Enabled !== draft.Enabled || actual.DisplayTitle !== draft.Title ||
        (revision !== undefined && actual.Revision !== revision)) {
        throw new Error("工作台入口尚未确认保存。");
    }
    if (request !== generation) return;
    catalog.value = result;
    title.value = actual.DisplayTitle;
    ElMessage.success(draft.Enabled ? "工作台入口已保存" : "已移出主工作台");
    void permission.refreshPortalRoutes();
}

async function remove() {
    try {
        await ElMessageBox.confirm("已授权成员将无法从主工作台进入此系统。成员授权及独立入口将保留。", "移出主工作台",
            { type: "warning", confirmButtonText: "确认移出", cancelButtonText: "取消" });
    } catch {
        return;
    }
    await save(false);
}

watch(() => route.query.registration, () => {
    adoptionRequestId = undefined;
    selectedKey.value = "";
    void load();
}, { immediate: true });
onBeforeUnmount(() => { generation++; });
</script>

<style scoped>
.mci-portal-settings { padding: 16px; min-width: 0; container-type: inline-size; }
.mci-portal-settings__header,
.mci-portal-settings__section-title { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.mci-portal-settings__header { margin-bottom: 16px; align-items: flex-start; }
.mci-portal-settings h2 { margin: 6px 0 0; font-size: 20px; color: var(--el-text-color-primary); overflow-wrap: anywhere; }
.mci-portal-settings h3 { margin: 0; font-size: 16px; color: var(--el-text-color-primary); }
.mci-portal-settings p { margin: 8px 0; line-height: 1.5; color: var(--el-text-color-secondary); }
.mci-portal-settings__panels { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: start; }
.mci-portal-settings__panel { min-width: 0; border: 1px solid var(--el-border-color); padding: 16px; border-radius: var(--el-border-radius-base); }
.mci-portal-settings__panel .el-alert { margin-top: 12px; }
.mci-portal-settings__panel .el-form { margin-top: 14px; }
.mci-portal-settings__actions { display: flex; flex-wrap: wrap; gap: 8px; }
.mci-portal-settings__actions .el-button { margin: 0; }
.mci-portal-settings__search { width: min(280px, 100%); margin-bottom: 12px; }
@container (max-width: 720px) {
    .mci-portal-settings__panels { grid-template-columns: minmax(0, 1fr); }
}
</style>
