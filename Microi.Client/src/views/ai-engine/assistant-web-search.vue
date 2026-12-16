<template>
    <div class="assistant-web-search">
        <el-checkbox v-model="enabled" size="small" :disabled="disabled">联网搜索</el-checkbox>
        <el-input v-if="enabled" v-model="query" size="small" clearable :maxlength="160" :disabled="disabled"
            placeholder="仅将此处公开关键词发给必应" aria-label="联网搜索公开关键词" @keydown.enter.stop>
            <template #append>
                <el-button :disabled="disabled || !question.trim() || question.length > 160" @click="query = question.trim()">使用问题</el-button>
            </template>
        </el-input>
    </div>
</template>

<script setup>
import { ref, watch } from "vue";

defineProps({ question: { type: String, default: "" }, disabled: Boolean });
const enabled = ref(false);
const query = ref("");
watch(enabled, value => { if (!value) query.value = ""; });

// 公开检索词单独确认并且只用于这次发送。业务问题、聊天历史和附件保持在原问答链路。
function takeQuery() {
    if (!enabled.value) return "";
    const value = query.value.trim();
    if (!value) return null;
    enabled.value = false;
    query.value = "";
    return value;
}
defineExpose({ takeQuery });
</script>

<style scoped>
.assistant-web-search { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; padding: 4px 10px; }
.assistant-web-search .el-checkbox { margin: 0; }
.assistant-web-search .el-input { flex: 1 1 236px; min-width: 0; }
.assistant-web-search :deep(.el-input-group__append) { padding-inline: 12px; }
</style>
