<template>
    <el-dialog :model-value="true" :title="name || '附件预览'" width="min(1100px, 94vw)"
        append-to-body destroy-on-close @update:model-value="$emit('close')">
        <div class="attachment-preview" v-mci-loading:detail="loading">
            <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
            <video v-else-if="kind === 'video'" :src="url" controls playsinline preload="metadata"
                @loadedmetadata="loading = false" @error="onError" />
            <DocxPreview v-else-if="kind === 'docx' && !error" :src="url" @rendered="loading = false" @error="onError" />
        </div>
        <template #footer>
            <el-button @click="$emit('download')">下载文件</el-button>
            <el-button @click="$emit('close')">关闭</el-button>
        </template>
    </el-dialog>
</template>

<script setup>
import { defineAsyncComponent, ref, watch } from 'vue';
import { loadOfficeDocx } from '@/utils/lazy-imports';
import '@vue-office/docx/lib/index.css';

const props = defineProps({ url: String, name: String, kind: String });
defineEmits(['close', 'download']);
const loading = ref(true);
const error = ref('');
const onError = () => {
    loading.value = false;
    error.value = '预览失败，请重新打开附件或下载查看；视频格式需浏览器支持。';
};
const DocxPreview = defineAsyncComponent({
    loader: loadOfficeDocx,
    onError: (failure, retry, fail) => { onError(); fail(); }
});
watch(() => props.url, () => { loading.value = true; error.value = ''; });
</script>

<style scoped>
.attachment-preview { min-height: 180px; max-height: 72vh; overflow: auto; }
.attachment-preview video { display: block; width: 100%; max-height: 70vh; background: #111; }
</style>
