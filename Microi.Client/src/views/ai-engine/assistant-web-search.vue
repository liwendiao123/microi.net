<template>
    <el-checkbox v-model="enabled" class="assistant-web-search" size="small" :disabled="disabled"
        data-testid="assistant-web-search">{{ $t('Msg.Mobile.ai.webSearch') }}</el-checkbox>
</template>

<script setup>
defineProps({ disabled: Boolean });
const enabled = defineModel({ type: Boolean, default: false });
</script>

<style scoped>
.assistant-web-search { flex: none; margin: 0 0 0 10px; white-space: nowrap; }
</style>
