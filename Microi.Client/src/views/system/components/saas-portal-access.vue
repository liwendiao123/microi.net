<template>
    <section class="mci-portal-settings__panel mci-portal-access" aria-label="访问成员">
        <header>
            <h3>访问成员</h3>
            <router-link to="/system/role">配置角色与菜单</router-link>
        </header>
        <p>已授权成员可使用主租户账号进入，菜单和数据权限由子系统角色决定。</p>
        <el-skeleton v-if="loading" :rows="3" animated />
        <el-alert v-else-if="roleError" type="error" show-icon :title="roleError" :closable="false">
            <el-button link type="primary" @click="load">重新读取</el-button>
        </el-alert>
        <p v-else-if="!roles.length">请先在角色管理中为本系统配置可分配的角色。</p>
        <el-form v-else label-position="top" @submit.prevent="add">
            <el-form-item label="主租户人员">
                <el-select v-model="personId" filterable remote clearable :remote-method="searchPeople"
                    :loading="searching" :disabled="saving" placeholder="输入姓名或账号" aria-label="主租户人员">
                    <el-option v-for="person in people" :key="person.Id" :value="person.Id"
                        :label="`${person.Name || person.Account} · ${person.Account}`" />
                    <template #empty>
                        <p class="mci-portal-access__empty">{{ searchError || (searched ? "没有符合条件的人员" : "输入姓名或账号后搜索") }}</p>
                    </template>
                </el-select>
            </el-form-item>
            <el-form-item label="子系统角色">
                <el-select v-model="roleIds" multiple filterable placement="top-start" :disabled="saving"
                    aria-label="子系统角色" placeholder="选择角色">
                    <el-option v-for="role in roles" :key="role.Id" :value="role.Id" :label="role.Name" />
                </el-select>
            </el-form-item>
            <el-button type="primary" native-type="submit" :loading="saving" :disabled="!personId || !roleIds.length">
                添加成员
            </el-button>
        </el-form>
        <el-alert v-if="feedback" :title="feedback" :type="feedbackType" show-icon :closable="false" />
        <router-link v-if="canOpen && enabled" class="mci-portal-access__open" :to="`/systems/${mountKey}`">
            在主工作台打开
        </router-link>
    </section>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { usePermissionStore } from "@/pinia/modules/permission.js";
import { saasPortalDirectory, saasPortalRequest, saasPortalRequestId } from "@/utils/saas-portal-api.js";

const props = defineProps({
    target: { type: String, required: true },
    mountKey: { type: String, required: true },
    enabled: { type: Boolean, required: true }
});
const permission = usePermissionStore();
const roles = ref([]);
const people = ref([]);
const roleIds = ref([]);
const personId = ref("");
const loading = ref(true);
const searching = ref(false);
const searched = ref(false);
const roleError = ref("");
const searchError = ref("");
const saving = ref(false);
const feedback = ref("");
const feedbackType = ref("success");
const canOpen = ref(false);
let searchSequence = 0;
let requestId;
let active = true;

async function load() {
    loading.value = true;
    roleError.value = "";
    try {
        const { RoleCatalog } = await saasPortalDirectory("Read", { Target: props.target, Kind: "Role", Page: 1 });
        roles.value = RoleCatalog.Roles.filter(role => Number(role.Level || 0) < 9999);
    } catch (error) {
        roleError.value = error.message;
    } finally {
        loading.value = false;
    }
}

async function searchPeople(value) {
    const search = value.trim();
    const request = ++searchSequence;
    const selected = people.value.find(person => person.Id === personId.value);
    people.value = selected ? [selected] : [];
    searched.value = Boolean(search);
    searchError.value = "";
    searching.value = Boolean(search);
    if (!search) return;
    try {
        const { Rows } = await saasPortalDirectory("Read", { Kind: "User", Page: 1, Search: search });
        if (request !== searchSequence) return;
        // 主站访问要求本人能登录主租户。内置 admin 与仅目录账号不会成为快捷授权候选。
        people.value = people.value.concat(Rows.filter(person => person.Id !== selected?.Id
            && person.Account && Number(person.State) === 1 && Number(person.EnterpriseDirectoryOnly) !== 1
            && !/^admin$/i.test(person.Account.trim())));
    } catch (error) {
        if (request === searchSequence) searchError.value = error.message;
    } finally {
        if (request === searchSequence) searching.value = false;
    }
}

async function refreshAccess() {
    canOpen.value = false;
    if (!props.enabled) return;
    try {
        const systems = await saasPortalRequest("Systems");
        if (active && props.enabled) canOpen.value = systems.some(system => system.Key === props.mountKey);
    } catch {
        // 只有本人已获授权时才提供打开链接。授权和状态回读仍由上面的目录操作负责。
    }
}

async function add() {
    if (!personId.value || !roleIds.value.length || saving.value) return;
    saving.value = true;
    feedback.value = "";
    const source = personId.value;
    try {
        requestId ||= saasPortalRequestId();
        const result = await saasPortalDirectory("AddMember",
            { Target: props.target, SourceUserId: source, RoleIds: [...roleIds.value], RequestId: requestId });
        await readMember(source, result.Existing);
    } catch (error) {
        // 先回读成员再允许重试，保留相同人员与角色的请求号。
        try { await readMember(source, true); }
        catch {
            feedbackType.value = "error";
            feedback.value = error.message;
        }
    } finally {
        saving.value = false;
    }
}

async function readMember(source, existing) {
    const members = await saasPortalDirectory("Members", { Target: props.target });
    const member = members.find(entry => entry.SourceUserId === source);
    if (!member) throw new Error("尚未确认成员授权，请核对后重试。");
    feedbackType.value = Number(member.Enabled) !== 1 || (member.ExpiresTime && Date.parse(member.ExpiresTime) <= Date.now())
        ? "warning" : "success";
    feedback.value = feedbackType.value === "warning" ? "该人员的系统授权已停用或到期，请在企业统一管理中核对。"
        : existing ? "该人员已有系统成员记录，沿用原授权。" : "成员已添加。";
    personId.value = "";
    void refreshAccess();
    void permission.refreshPortalRoutes();
}

watch([personId, roleIds], () => { requestId = undefined; });
watch(() => props.enabled, refreshAccess, { immediate: true });
onMounted(load);
onBeforeUnmount(() => { active = false; searchSequence++; });
</script>

<style scoped>
.mci-portal-access header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.mci-portal-access h3 { margin: 0; font-size: 16px; color: var(--el-text-color-primary); }
.mci-portal-access p { margin: 8px 0 14px; color: var(--el-text-color-secondary); line-height: 1.5; }
.mci-portal-access a { color: var(--el-color-primary); }
.mci-portal-access .el-select { width: 100%; }
.mci-portal-access__empty { padding: 0 10px; }
.mci-portal-access__open { display: inline-block; margin-top: 12px; }
</style>
