<template>
    <section class="micro-app-dev-component" :style="{ minHeight: `${frameHeight}px` }">
        <micro-app-loading-skeleton v-if="loading" compact />
        <el-alert
            v-else-if="error"
            :title="error"
            type="warning"
            :closable="false"
            show-icon
        />
        <micro-app
            v-else-if="entryUrl"
            class="micro-app-dev-component__app"
            :style="{ height: `${frameHeight}px` }"
            :key="microAppKey"
            :name="microAppName"
            :url="entryUrl"
            :data="microAppData"
            :default-page="routePath"
            router-mode="pure"
            iframe
            @datachange="handleDataChange"
        />
    </section>
</template>

<script>
import { DiyCommon } from "@/utils/diy.common";
import { buildMicroAppEntryUrl } from "@/utils/microAppEntryUrl.js";
import { useDiyStore } from "@/pinia";
import MicroAppLoadingSkeleton from "./loading-skeleton.vue";
import { applyMicroAppToken } from "./token-sync";
import {
    buildMicroAppComponentSourceInfo,
    serializeMicroAppComponentData
} from "@/utils/microAppDevComponentResolver.js";
import {
    getMicroAppComponentScope,
    loadMicroAppComponentSourceInfo,
    resolveMicroAppComponent
} from "@/utils/microAppComponentSource.js";
import { subscribeMicroAppTheme } from "@/utils/micro-app-appearance.js";

function normalizeName(value) {
    let result = String(value || "dev-component").toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "");
    if (!result || !/^[a-z]/.test(result)) result = "app-" + (result || "dev-component");
    return result.substring(0, 64);
}

function normalizeRoute(value) {
    const route = String(value || "/").trim();
    return route.startsWith("/") ? route : "/" + route;
}

export default {
    name: "MicroAppDevComponent",
    components: { MicroAppLoadingSkeleton },
    inheritAttrs: false,
    props: {
        legacyComponentPath: {
            type: String,
            required: true
        },
        componentResolutionContext: {
            type: Object,
            default: null
        }
    },
    data() {
        return {
            loading: true,
            error: "",
            page: null,
            entryUrl: "",
            frameHeight: 120,
            themePayload: {},
            stopThemeSubscription: null,
            resolutionController: null,
            instanceId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        };
    },
    computed: {
        resolutionScope() {
            // These reactive fields notify the host when its session or endpoint changes.
            const { ApiBase, OsClient, Token, GetCurrentUser } = useDiyStore();
            return JSON.stringify([ApiBase, OsClient, Token && getMicroAppComponentScope(),
                GetCurrentUser?.Id, GetCurrentUser?.Level, GetCurrentUser?.RoleIds]);
        },
        routePath() {
            return normalizeRoute(this.page?.RoutePath || "/");
        },
        microAppName() {
            return normalizeName(`${this.page?.MicroServiceKey || "custom"}-${this.page?.PageKey || this.routePath}-${this.instanceId}`);
        },
        microAppKey() {
            return `${this.microAppName}@${this.entryUrl}`;
        },
        componentData() {
            return serializeMicroAppComponentData(this.$attrs);
        },
        microAppData() {
            const { GetCurrentUser } = useDiyStore();
            const permissionContext = {
                sysMenuId: this.componentResolutionContext?.sysMenuId || this.$attrs.SysMenuId || this.$attrs.sysMenuId || this.$route?.meta?.Id || "",
                moduleEngineKey: this.$attrs.ModuleEngineKey || this.$attrs.moduleEngineKey || this.$route?.meta?.ModuleEngineKey || "",
                diyTableId: this.componentResolutionContext?.tableId || this.$attrs.DiyTableId || this.$attrs.diyTableId || this.$route?.meta?.DiyTableId || ""
            };
            return {
                ...this.themePayload,
                apiBase: DiyCommon.GetApiBase(),
                osClient: DiyCommon.GetOsClient(),
                token: DiyCommon.getToken(),
                currentUser: GetCurrentUser || {},
                menuId: permissionContext.sysMenuId,
                moduleEngineKey: permissionContext.moduleEngineKey,
                diyTableId: permissionContext.diyTableId,
                permissionContext,
                appKey: this.page?.MicroServiceKey || "",
                version: this.page?.BuildVersion || "",
                microRoute: this.routePath,
                componentMode: true,
                componentData: this.componentData,
                route: {
                    microRoute: this.routePath,
                    microRoutePath: this.routePath,
                    query: {}
                }
            };
        }
    },
    watch: {
        legacyComponentPath: "resolvePage",
        componentResolutionContext: { handler: "resolvePage", deep: true },
        resolutionScope: "resolvePage"
    },
    created() {
        this.resolvePage();
    },
    mounted() {
        this.stopThemeSubscription = subscribeMicroAppTheme(theme => {
            this.themePayload = theme;
        });
    },
    beforeUnmount() {
        this.resolutionController?.abort();
        this.stopThemeSubscription?.();
    },
    methods: {
        async resolvePage() {
            this.resolutionController?.abort();
            const controller = new AbortController();
            this.resolutionController = controller;
            this.loading = true;
            this.error = "";
            this.page = null;
            this.entryUrl = "";
            this.frameHeight = 120;
            const componentPath = this.legacyComponentPath;
            const apiBase = DiyCommon.GetApiBase();
            const osClient = DiyCommon.GetOsClient();
            const scope = getMicroAppComponentScope();
            const formContext = this.componentResolutionContext;
            const isCurrent = () => !controller.signal.aborted && scope === getMicroAppComponentScope()
                && this.legacyComponentPath === componentPath && this.componentResolutionContext === formContext;
            try {
                const resolution = await resolveMicroAppComponent({
                    ...formContext,
                    componentPath,
                    osClient,
                    signal: controller.signal
                }, isCurrent);
                if (!resolution || !isCurrent()) return;
                const { page, legacy } = resolution;
                this.page = page;
                this.entryUrl = buildMicroAppEntryUrl({
                    apiBase,
                    osClient,
                    appKey: page.MicroServiceKey,
                    version: page.BuildVersion
                });
                const sourceContext = { componentPath, entryUrl: this.entryUrl, apiBase, osClient };
                this.$emit("render-source-resolved", buildMicroAppComponentSourceInfo(this.page, {}, sourceContext));
                if (legacy) {
                    // Keep the optional source badge in the old catalog path only.
                    loadMicroAppComponentSourceInfo(this.page, componentPath).then(sourceInfo => {
                        if (isCurrent()) {
                            this.$emit("render-source-resolved", { ...sourceInfo, entryUrl: this.entryUrl });
                        }
                    }).catch(() => {});
                }
            } catch (error) {
                if (isCurrent()) this.error = error?.response?.data?.Msg || error?.message || String(error);
            } finally {
                if (!controller.signal.aborted) this.loading = false;
            }
        },
        handleDataChange(event) {
            const payload = event?.detail?.data ?? event?.detail ?? event ?? {};
            if (applyMicroAppToken(payload)) return;
            const type = String(payload?.type || payload?.Type || "");
            if (type === "dev-component:resize") {
                const height = Number(payload.height || payload.Height || payload.data?.height || 0);
                if (height > 0) this.frameHeight = Math.max(80, Math.min(height, 1600));
                return;
            }
            if (type !== "dev-component:event") return;
            const eventName = payload.event || payload.Event;
            const args = Array.isArray(payload.args) ? payload.args : [payload.data ?? payload.Data];
            if (eventName) this.$emit(eventName, ...args);
        }
    }
};
</script>

<style lang="scss" scoped>
.micro-app-dev-component {
    width: 100%;
    overflow: hidden;
}

.micro-app-dev-component__app {
    display: block;
    width: 100%;
    border: 0;
}
</style>
