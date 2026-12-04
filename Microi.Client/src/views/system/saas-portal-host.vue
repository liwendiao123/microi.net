<template>
    <section class="mci-portal-host" data-mci-ui-root>
        <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
        <el-button v-if="error" @click="reset">重新打开子系统</el-button>
        <el-skeleton v-else-if="!ready" :rows="8" animated class="mci-portal-host__loading" />
        <iframe v-if="frameUrl && !error" ref="frame" :src="frameUrl" :title="title"
            sandbox="allow-scripts allow-forms allow-downloads" referrerpolicy="no-referrer"
            class="mci-portal-host__frame" :class="{ 'is-loading': !ready }" />
    </section>
</template>

<script setup>
import { onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { DiyCommon } from "@/utils/microi.net.import";
import { useDiyStore } from "@/pinia";
import { saasPortalRequest } from "@/utils/saas-portal-api.js";
import { portalFrameEventMatches, portalFrameProtocol, portalRuntimeUrl, validPortalMountKey } from "@/utils/saas-portal-frame.js";

defineOptions({ name: "saas_portal_host" });
const route = useRoute();
const diyStore = useDiyStore();
const frame = ref(null);
const frameUrl = ref("");
const ready = ref(false);
const error = ref("");
const title = ref("子系统");
// 每个主站页签拥有各自的目标。切换其它路由时，缓存页签不会跟随全局 route 改绑。
const mountKey = String(route.params.mountKey || "");
const businessPath = Array.isArray(route.params.businessPath) ? route.params.businessPath.join("/") : "";
let frameId = "";
let request = null;
let renewTimer = 0;
let loadTimer = 0;

function clearFrame() {
    request?.abort();
    request = null;
    window.clearTimeout(renewTimer);
    window.clearTimeout(loadTimer);
    frameUrl.value = "";
}

function reset() {
    clearFrame();
    error.value = "";
    ready.value = false;
    if (!validPortalMountKey(mountKey)) {
        error.value = "子系统入口无效。";
        return;
    }
    frameId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
    frameUrl.value = portalRuntimeUrl(location.href, mountKey, frameId, businessPath ? "/" + businessPath : "");
    loadTimer = window.setTimeout(() => { error.value = "子系统加载超时，请重新打开。"; clearFrame(); }, 45000);
}

async function renew() {
    if (request || !frame.value) return;
    const controller = new AbortController();
    request = controller;
    const key = mountKey;
    const id = frameId;
    try {
        const grant = await saasPortalRequest("Open", { Key: key }, controller.signal);
        if (controller.signal.aborted || id !== frameId || !frame.value || grant.Key !== key) return;
        title.value = grant.Title;
        // 仅向已核验的 opaque 子窗口交付短票据。父页面的 DiyToken 从不进入消息或子窗口存储。
        frame.value.contentWindow.postMessage({
            protocol: portalFrameProtocol, type: "grant", key, frameId: id,
            grant: grant.Grant, title: grant.Title, osClient: grant.OsClient, apiBase: DiyCommon.GetApiBase()
        }, "*");
        window.clearTimeout(renewTimer);
        renewTimer = window.setTimeout(renew, Math.max(10000, (grant.ExpiresIn - 60) * 1000));
    } catch (failure) {
        if (!controller.signal.aborted) { error.value = failure.message; clearFrame(); }
    } finally {
        if (request === controller) request = null;
    }
}

function receive(event) {
    if (!frame.value || !portalFrameEventMatches(event, frame.value.contentWindow, mountKey, frameId)) return;
    if (event.data.type === "ready") void renew();
    if (event.data.type === "loaded") {
        ready.value = true;
        window.clearTimeout(loadTimer);
    }
    if (event.data.type === "failed" || event.data.type === "closed") {
        error.value = event.data.type === "failed" ? "子系统启动失败，请核对目标服务与菜单权限。" : "子系统已关闭。";
        clearFrame();
    }
}

watch(() => diyStore.GetCurrentUser?.Id, (current, previous) => {
    if (current !== previous) reset();
});
onMounted(() => { window.addEventListener("message", receive); reset(); });
onUnmounted(() => { window.removeEventListener("message", receive); clearFrame(); });
</script>

<style scoped>
.mci-portal-host { position: relative; min-height: max(480px, calc(100dvh - 115px)); padding: 12px; }
.mci-portal-host__frame { width: 100%; height: max(480px, calc(100dvh - 128px)); display: block; border: 0; }
.mci-portal-host__frame.is-loading { position: absolute; inset: 12px; visibility: hidden; }
.mci-portal-host__loading { max-width: 100%; }
.mci-portal-host :deep(.el-alert) { margin-bottom: 12px; }
</style>
