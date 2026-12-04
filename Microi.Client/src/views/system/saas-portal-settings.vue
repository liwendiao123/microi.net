<template>
    <section class="mci-portal-settings" data-mci-ui-root>
        <header class="mci-portal-settings__header">
            <div>
                <h2>子系统挂载</h2>
                <p v-if="catalog">{{ catalog.RuntimeType }} · {{ catalog.RuntimeNetwork }}</p>
            </div>
            <div class="mci-portal-settings__actions">
                <router-link v-if="catalog?.Available" to="/system/role">角色管理</router-link>
                <el-button :loading="loading" @click="load">刷新</el-button>
            </div>
        </header>
        <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" />
        <el-skeleton v-else-if="loading && !catalog" :rows="7" animated />
        <el-alert v-else-if="catalog && !catalog.Available" title="请先安装或更新应用商城中的 SaaS 引擎。"
            type="warning" show-icon :closable="false" />
        <template v-else-if="catalog">
            <el-input v-model="search" clearable placeholder="搜索子系统" aria-label="搜索子系统"
                class="mci-portal-settings__search" />
            <el-table :data="visibleSystems" row-key="Key" empty-text="当前分区没有符合条件的子系统">
                <el-table-column prop="OsClient" label="子租户" min-width="150" />
                <el-table-column prop="Title" label="主站菜单名称" min-width="220" />
                <el-table-column label="主站入口" width="115">
                    <template #default="{ row }">
                        <el-tag :type="row.Enabled ? 'success' : 'info'" effect="plain">{{ row.Enabled ? "已挂载" : "未挂载" }}</el-tag>
                    </template>
                </el-table-column>
                <el-table-column label="操作" width="140">
                    <template #default="{ row }">
                        <el-button link type="primary" @click="edit(row)">配置入口</el-button>
                    </template>
                </el-table-column>
            </el-table>
        </template>
        <el-dialog v-model="editing" title="配置子系统入口" width="min(540px, 94vw)" :close-on-click-modal="false"
            :before-close="beforeClose">
            <el-form label-position="top" @submit.prevent="save">
                <el-form-item label="子租户">{{ draft.Key }}</el-form-item>
                <el-form-item label="主站菜单名称">
                    <el-input v-model="draft.Title" maxlength="120" placeholder="留空则使用目标系统名称" />
                </el-form-item>
                <el-form-item label="挂载到主工作台">
                    <el-switch v-model="draft.Enabled" aria-label="挂载到主工作台" />
                </el-form-item>
            </el-form>
            <el-alert v-if="saveError" :title="saveError" type="error" show-icon :closable="false" />
            <template #footer>
                <el-button :disabled="saving" @click="editing = false">取消</el-button>
                <el-button type="primary" :loading="saving" @click="save">保存</el-button>
            </template>
        </el-dialog>
    </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { usePermissionStore } from "@/pinia/modules/permission.js";
import { saasPortalRequest } from "@/utils/saas-portal-api.js";

const permission = usePermissionStore();
const catalog = ref(null);
const loading = ref(false);
const saving = ref(false);
const editing = ref(false);
const search = ref("");
const error = ref("");
const saveError = ref("");
const draft = reactive({ Key: "", Title: "", Enabled: false, ExpectedRevision: "" });
const visibleSystems = computed(() => {
    const value = search.value.trim().toLowerCase();
    return (catalog.value?.Systems || []).filter(system =>
        `${system.OsClient} ${system.Title}`.toLowerCase().includes(value));
});

async function load() {
    if (loading.value) return;
    loading.value = true;
    error.value = "";
    try { catalog.value = await saasPortalRequest("Inspect"); }
    catch (failure) { error.value = failure.message; }
    finally { loading.value = false; }
}

function edit(row) {
    Object.assign(draft, { Key: row.Key, Title: row.DisplayTitle, Enabled: row.Enabled, ExpectedRevision: row.Revision });
    saveError.value = "";
    editing.value = true;
}

function beforeClose(close) {
    if (!saving.value) close();
}

async function save() {
    if (saving.value) return;
    saving.value = true;
    saveError.value = "";
    try {
        await saasPortalRequest("Save", { ...draft });
        editing.value = false;
        await load();
        void permission.refreshPortalRoutes();
        if (!error.value) ElMessage.success("子系统入口已保存");
    } catch (failure) {
        saveError.value = failure.message;
        // 写回执未知时以当前登记为准，保留用户草稿供核对。
        await load();
    } finally {
        saving.value = false;
    }
}

onMounted(load);
</script>

<style scoped>
.mci-portal-settings { padding: 16px; min-width: 0; }
.mci-portal-settings__header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.mci-portal-settings__header h2 { margin: 0; font-size: 20px; color: var(--el-text-color-primary); }
.mci-portal-settings__header p { margin: 4px 0 0; color: var(--el-text-color-secondary); }
.mci-portal-settings__actions { display: flex; align-items: center; gap: 12px; }
.mci-portal-settings__search { width: min(280px, 100%); margin-bottom: 12px; }
</style>
