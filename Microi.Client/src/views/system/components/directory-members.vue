<template>
    <section class="directory-members">
        <div class="members-tools">
            <el-input v-model="keyword" clearable placeholder="姓名或账号" aria-label="搜索人员" :disabled="busy"
                @clear="load(1)" @keydown.enter.stop.prevent="load(1)" />
            <el-button :disabled="busy" @click="load(1)">搜索</el-button>
            <el-button text type="primary" :disabled="busy || !total" @click="selectAll">选择全部搜索结果</el-button>
            <el-button text :disabled="busy || !selected.size" @click="clear">清空选择</el-button>
        </div>
        <el-alert v-if="error" type="error" :closable="false" :title="error" />
        <el-table ref="table" v-mci-loading:table="busy" :data="rows" row-key="Id" max-height="min(48vh, 510px)"
            @select="updateSelection" @select-all="updateSelection">
            <el-table-column type="selection" :selectable="canSelect" width="42" />
            <el-table-column prop="Name" label="姓名" min-width="120" show-overflow-tooltip />
            <el-table-column prop="Account" label="账号" min-width="140" show-overflow-tooltip />
            <el-table-column prop="DeptName" label="主部门" min-width="148" show-overflow-tooltip />
            <el-table-column label="当前关系" width="112">
                <template #default="{ row }">
                    <el-tag v-if="row.Relation" size="small">{{ labels[row.Relation] }}</el-tag>
                    <span v-else>{{ row.CanChange ? '未加入' : '受保护' }}</span>
                </template>
            </el-table-column>
        </el-table>
        <el-pagination small layout="total, prev, pager, next" :total="total" :page-size="size"
            :current-page="page" :disabled="busy" @current-change="load" />
        <div class="members-tools">
            <span role="status">{{ status || ('已选 ' + selected.size + ' 人') }}</span>
            <el-button :disabled="!selected.size || busy" @click="apply('Remove')">{{ isRole ? '移出角色' : '移除兼职' }}</el-button>
            <el-button v-if="!isRole" :disabled="!selected.size || busy" @click="apply('SetPrimary')">设为主部门</el-button>
            <el-button type="primary" :disabled="!selected.size || busy" @click="apply('Add')">{{ isRole ? '加入角色' : '加入部门' }}</el-button>
        </div>
    </section>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { DiyCommon } from "@/utils/microi.net.import";
import { useDiyStore } from "@/pinia";

const props = defineProps({ DataAppend: { type: Object, required: true } });
const store = useDiyStore();
const isRole = computed(() => props.DataAppend.Kind === "Role");
const labels = { Primary: "主部门", Secondary: "兼职部门", Role: "角色成员" };
const table = ref();
const rows = ref([]);
const selected = ref(new Map());
const page = ref(1);
const size = 50;
const total = ref(0);
const keyword = ref("");
const busy = ref(false);
const status = ref("");
const error = ref("");
let generation = 0;
onBeforeUnmount(() => { generation++; });

const canSelect = row => row.CanChange && !busy.value;

function clear() {
    selected.value.clear();
    table.value?.clearSelection();
}

function updateSelection(selection) {
    for (const row of rows.value) selected.value.delete(row.Id);
    for (const row of selection) if (row.CanChange) selected.value.set(row.Id, row);
}

async function restoreSelection() {
    await nextTick();
    for (const row of rows.value) {
        if (!row.CanChange) selected.value.delete(row.Id);
        if (row.CanChange && selected.value.has(row.Id)) table.value?.toggleRowSelection(row, true);
    }
}

async function request(action, params) {
    const result = await DiyCommon.ApiEngine.Run("platform-directory-members", {
        Kind: props.DataAppend.Kind, TargetId: props.DataAppend.TargetId, Action: action, ...params
    });
    if (result?.Code !== 1) throw new Error(result?.Msg || "成员管理不可用，请检查 SaaS 引擎应用版本。");
    return result;
}

async function load(number = 1) {
    const current = ++generation;
    busy.value = true;
    error.value = "";
    try {
        const result = await request("List", { Page: number, Size: size, Keyword: keyword.value });
        if (current !== generation) return;
        rows.value = result.Data;
        total.value = Number(result.DataCount);
        page.value = number;
    } catch (reason) {
        if (current !== generation) return;
        error.value = reason.message;
        rows.value = [];
        total.value = 0;
    } finally {
        if (current === generation) {
            busy.value = false;
            await restoreSelection();
        }
    }
}

// 搜索结果跨页时按稳定账号标识去重，全部读取成功才替换勾选，目录变化时不提交残缺清单。
async function selectAll() {
    const current = generation;
    const matches = new Map();
    busy.value = true;
    error.value = "";
    try {
        let expected = 0;
        for (let number = 1; ; number++) {
            const result = await request("List", { Page: number, Size: 100, Keyword: keyword.value });
            if (current !== generation) return;
            if (number === 1) expected = Number(result.DataCount);
            if (!Number.isSafeInteger(expected) || expected !== Number(result.DataCount)) throw new Error("人员目录已变化，请重新搜索。");
            for (const row of result.Data) matches.set(row.Id, row);
            status.value = "已读取 " + matches.size + " / " + expected;
            if (matches.size === expected) break;
            if (matches.size !== number * 100) throw new Error("人员分页不完整，请刷新重试。");
        }
        clear();
        for (const row of matches.values()) if (row.CanChange) selected.value.set(row.Id, row);
    } catch (reason) {
        if (current === generation) error.value = reason.message;
    } finally {
        if (current === generation) {
            busy.value = false;
            status.value = "";
            await restoreSelection();
        }
    }
}

async function apply(action) {
    if (busy.value || !selected.value.size) return;
    const current = generation;
    const users = [...selected.value.values()].map(({ Id, DeptId }) => ({ Id, DeptId: DeptId || "" }));
    const target = props.DataAppend.TargetName;
    const verb = action === "SetPrimary" ? "改为主部门" : action === "Add" ? "加入" : isRole.value ? "移出" : "移除兼职";
    const note = !isRole.value && action === "Add" ? "已有主部门的人员将作为兼职加入，其余人员将设置主部门。" : "";
    busy.value = true;
    error.value = "";
    try {
        await ElMessageBox.confirm("确认将选中的 " + users.length + " 人" + verb + "「" + target + "」？" + note,
            "确认成员变更", { type: "warning", confirmButtonText: "确定", cancelButtonText: "取消" });
    } catch {
        if (current === generation) busy.value = false;
        return;
    }
    let changed = 0;
    try {
        for (let start = 0; start < users.length; start += 100) {
            if (current !== generation) return;
            const batch = users.slice(start, start + 100);
            const result = await request(action, { Users: batch });
            if (current !== generation) return;
            changed += Number(result.Data.Changed);
            for (const person of batch) selected.value.delete(person.Id);
            status.value = "已处理 " + (start + batch.length) + " / " + users.length;
        }
        ElMessage.success("已处理 " + users.length + " 人，变更 " + changed + " 人");
    } catch (reason) {
        if (current === generation) error.value = "已确认变更 " + changed + " 人。请核对其余人员后再操作。" + reason.message;
    } finally {
        if (current === generation) {
            const warning = error.value;
            status.value = "";
            await load(page.value);
            if (warning && generation === current + 1) error.value = warning;
        }
    }
}

watch([() => props.DataAppend.Kind, () => props.DataAppend.TargetId, () => store.OsClient, () => store.GetCurrentUser?.Id], () => {
    generation++;
    clear();
    rows.value = [];
    keyword.value = "";
    status.value = "";
    if (props.DataAppend.TargetId) load();
}, { immediate: true });
</script>

<style scoped>
.directory-members { padding: 4px 2px; }
.members-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-block: 10px; }
.members-tools .el-input { flex: 1 1 180px; max-width: 340px; }
.members-tools .el-button { margin: 0; }
.members-tools span { margin-right: auto; font-size: 13px; color: var(--el-text-color-secondary); }
.directory-members .el-pagination { margin-block: 14px; justify-content: end; flex-wrap: wrap; }
</style>
