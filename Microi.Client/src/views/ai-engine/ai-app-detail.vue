<template>
    <div class="mci-ai-app-detail">
        <AiAppWorkbench mode="detail" standalone />
    </div>
</template>

<script setup>
import AiAppWorkbench from "./ai-app-workbench.vue";
</script>

<style scoped>
.mci-ai-app-detail {
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    container: ai-app-detail / inline-size;
}

:global(.app-main-microi.mobile-view:has(> .mci-ai-app-detail)) {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
}

:global(.app-main-microi.mobile-view > .mci-ai-app-detail) {
    display: flex;
    flex: 1 0 auto;
    flex-direction: column;
    height: auto;
}

.mci-ai-app-detail :deep(.ai-app-workbench) {
    flex: 1 0 auto;
}
</style>
