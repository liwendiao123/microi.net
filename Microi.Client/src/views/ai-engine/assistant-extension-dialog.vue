<template>
    <el-dialog title="技能与 MCP 工具" :model-value="true" width="min(560px, 94vw)" append-to-body
        destroy-on-close @close="emit('close')">
        <el-skeleton v-if="loading" :rows="4" animated />
        <el-alert v-else-if="loadError" type="error" :closable="false" :title="loadError" />
        <el-empty v-else-if="!skills.length && !servers.length" description="暂无可用扩展，请在系统引擎中启用技能或 MCP 服务并授权。" />
        <el-form v-else label-position="top" @submit.prevent>
            <el-form-item label="技能" v-if="skills.length">
                <el-select v-model="skill" value-key="Id" clearable filterable placeholder="选择本轮使用的技能">
                    <el-option v-for="item in orderedSkills" :key="item.Id" :value="item"
                        :label="item.Name + ' · ' + item.Version + (matched.includes(item) ? '（关键词匹配）' : '')" />
                </el-select>
                <small v-if="skill">{{ skill.Description }}</small>
            </el-form-item>
            <el-form-item label="MCP 服务" v-if="servers.length">
                <el-select v-model="server" value-key="Id" clearable filterable placeholder="选择服务并发现工具" @change="discover">
                    <el-option v-for="item in servers" :key="item.Id" :value="item" :label="item.Name + ' · ' + item.Host" />
                </el-select>
                <small v-if="server">{{ server.Description }}</small>
            </el-form-item>
            <el-form-item v-if="server" label="工具">
                <el-select v-model="tool" value-key="Name" clearable filterable :loading="discovering"
                    placeholder="选择已授权的工具" @change="args = '{}'">
                    <el-option v-for="item in tools" :key="item.Name" :value="item" :disabled="!item.Allowed"
                        :label="item.Name + (item.Allowed ? '' : '（未授权）')" />
                </el-select>
                <small v-if="tool">{{ tool.Description }}</small>
                <small v-else-if="!discovering && !error && !tools.length">服务未返回可用工具</small>
            </el-form-item>
            <template v-if="tool">
                <details><summary>参数定义</summary><pre>{{ JSON.stringify(JSON.parse(tool.Schema), null, 2) }}</pre></details>
                <el-form-item label="发送给工具的参数（JSON）">
                    <el-input v-model="args" type="textarea" :rows="5" maxlength="16000" />
                    <small>仅向 {{ server.Host }} 发送上述参数。工具结果会交给当前 AI 模型回答本轮问题。</small>
                </el-form-item>
            </template>
            <el-alert v-if="error" type="error" :title="error" :closable="false" />
        </el-form>
        <template #footer>
            <el-button @click="emit('apply', null)">清除选择</el-button>
            <el-button type="primary" :disabled="loading || discovering || (!tool && !skill) || (!!server && !tool)"
                @click="apply">应用到本轮</el-button>
        </template>
    </el-dialog>
</template>

<script setup>
import { computed, getCurrentInstance, onMounted, onBeforeUnmount, ref } from "vue";
import { extensionRequest, matchSkills, validateArguments } from "./assistant-extensions.js";

const props = defineProps({ selection: Object, question: String });
const emit = defineEmits(["apply", "close"]);
const client = getCurrentInstance().proxy.DiyCommon;
const skills = ref([]);
const servers = ref([]);
const tools = ref([]);
const skill = ref(null);
const server = ref(null);
const tool = ref(null);
const args = ref("{}");
const loading = ref(true);
const discovering = ref(false);
const error = ref("");
const loadError = ref("");
const matched = computed(() => matchSkills(skills.value, props.question));
const orderedSkills = computed(() => [...matched.value, ...skills.value.filter(item => !matched.value.includes(item))]);
let generation = 0;

onMounted(async () => {
    const current = generation;
    try {
        const data = await extensionRequest(client, "ListAssistantExtensions");
        if (generation !== current) return;
        skills.value = data.Skills;
        servers.value = data.Servers;
        skill.value = skills.value.find(item => item.Id === props.selection?.skill?.Id);
        server.value = servers.value.find(item => item.Id === props.selection?.server?.Id);
        if (server.value) {
            await discover();
            tool.value = tools.value.find(item => item.Allowed && item.Revision === props.selection?.tool?.Revision);
            if (tool.value) args.value = props.selection.args;
        }
    } catch (e) {
        loadError.value = e.message;
    } finally {
        loading.value = false;
    }
});
onBeforeUnmount(() => { generation++; });

async function discover() {
    const current = ++generation;
    tools.value = [];
    tool.value = null;
    args.value = "{}";
    error.value = "";
    discovering.value = Boolean(server.value);
    if (!server.value) return;
    try {
        const data = await extensionRequest(client, "ListAssistantTools", { Id: server.value.Id });
        if (generation === current) tools.value = data.Tools;
    } catch (e) {
        if (generation === current) error.value = e.message;
    } finally {
        if (generation === current) discovering.value = false;
    }
}

function apply() {
    try {
        const input = tool.value ? validateArguments(args.value, tool.value.Schema) : "";
        emit("apply", { skill: skill.value, server: server.value, tool: tool.value, args: input });
    } catch (e) {
        error.value = e.message;
    }
}
</script>

<style scoped>
small { color: var(--el-text-color-secondary); line-height: 1.6; overflow-wrap: anywhere; margin-top: 5px; }
details { margin-bottom: 12px; }
summary { cursor: pointer; color: var(--el-color-primary); }
pre { max-height: 180px; white-space: pre-wrap; overflow: auto; padding: 12px; background: var(--el-fill-color-light); }
</style>
