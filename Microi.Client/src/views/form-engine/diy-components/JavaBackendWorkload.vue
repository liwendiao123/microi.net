<template>
    <section v-if="status?.Configured || error" class="java-workload" aria-label="后端微服务">
        <header>
            <strong>后端微服务</strong>
            <el-button :loading="busy" text @click="refresh">刷新</el-button>
        </header>
        <el-alert v-if="error" :title="error" type="warning" :closable="false" />
        <el-descriptions v-else :column="2">
            <el-descriptions-item label="应用">{{ status.AppKey }}</el-descriptions-item>
            <el-descriptions-item label="状态">{{ statusLabels[status.runtimeStatus] || '待部署' }}</el-descriptions-item>
            <el-descriptions-item label="运行版本">{{ status.active?.version || '—' }}</el-descriptions-item>
            <el-descriptions-item label="可回滚版本">{{ status.previous?.version || '—' }}</el-descriptions-item>
        </el-descriptions>
        <el-button v-if="status?.previous" :disabled="busy" size="small" @click="rollback">回滚</el-button>
    </section>
</template>

<script setup>
import { onActivated, onMounted, ref } from "vue";
import { ElMessageBox } from "element-plus";
import { DiyCommon } from "@/utils/diy.common";

const status = ref(null);
const busy = ref(false);
const error = ref("");
const endpoint = "/api/V8Debug/ControlJavaWorkload";
const statusLabels = { Pending: "待部署", Running: "运行中", Unavailable: "不可用" };

async function refresh() {
    if (busy.value) return;
    busy.value = true;
    error.value = "";
    try {
        const response = await DiyCommon.PostAsync(endpoint, { Action: "List" });
        if (response?.Code === 1) {
            status.value = response.Data;
        } else if (status.value?.Configured) {
            error.value = response?.Msg || "暂时无法读取后端微服务状态";
        }
    } catch {
        if (status.value?.Configured) error.value = "暂时无法读取后端微服务状态";
    } finally {
        busy.value = false;
    }
}

async function rollback() {
    const previous = status.value?.previous;
    if (busy.value || !previous) return;
    const generation = status.value.generation;
    const appKey = status.value.AppKey;
    try {
        await ElMessageBox.confirm(`将 ${appKey} 回滚到 ${previous.version}？`, "回滚后端微服务", { type: "warning" });
    } catch {
        return;
    }

    busy.value = true;
    let failure = "";
    try {
        const response = await DiyCommon.PostAsync(endpoint, { Action: "Rollback", AppKey: appKey, ExpectedGeneration: generation });
        if (response?.Code !== 1) failure = response?.Msg || "回滚未完成";
    } catch {
        failure = "回滚结果未知，请以刷新后的运行版本为准";
    } finally {
        busy.value = false;
    }
    await refresh();
    if (failure) error.value = failure;
}

onMounted(refresh);
onActivated(refresh);
</script>

<style scoped>
.java-workload {
    margin: 12px;
    padding: 12px 16px;
    border: 1px solid var(--el-border-color);
    border-radius: var(--el-border-radius-base);
    background: var(--el-bg-color);
}

.java-workload header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    min-height: 32px;
}
</style>
