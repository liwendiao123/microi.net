<template>
    <div
        :class="{
            'has-logo': showLogo,
            'sidebar-js-bg': ShowStar(),
            'sidebar-child-expand-right': isRightChildExpandMode
        }"
        :data-menu-child-expand-mode="menuChildExpandMode"
        @mouseover="handleCompactMenuMouseOver"
        @focusin="handleCompactMenuMouseOver"
        @focusout="handleCompactFocusOut"
        @keydown.esc.stop.prevent="closeCompactMenu"
        @click="handleFlyoutMenuClick"
        @mouseleave="scheduleCompactClose"
    >
        <logo v-if="showLogo && showBrand" :collapse="isCollapse" />
        <el-scrollbar wrap-class="scrollbar-wrapper-microi">
            <el-menu
                class="sidebar-main-menu"
                :key="sidebarRenderKey"
                :default-active="activeMenu"
                :collapse="false"
                :background-color="variables.menuBg"
                :text-color="variables.menuText"
                :unique-opened="true"
                :active-text-color="variables.menuActiveText"
                :collapse-transition="false"
                mode="vertical"
                :show-timeout="100"
                :hide-timeout="100"
                :class="{
                    'sidebar-main-menu--compact': isCollapse,
                    'sidebar-main-menu--flyout': isRightChildExpandMode
                }"
            >
                <template v-for="(route, routeIndex) in renderRoutes" :key="route.path + '-' + (route.meta && route.meta.title || route.Name || '')">
                    <sidebar-item
                        v-if="route.Display !== 0"
                        :key="route.path + '-' + (route.meta && route.meta.title || route.Name || '')"
                        :item="route"
                        :base-path="route.path"
                        :compact-index="routeIndex"
                        :flyout-mode="isRightChildExpandMode"
                    />
                </template>
            </el-menu>
        </el-scrollbar>
        <div class="mci-sidebar-footer" :class="{ 'is-collapsed': isCollapse, 'is-motion-paused': !pageVisible }">
            <div class="mci-sidebar-footer__waves" aria-hidden="true"><span></span><span></span></div>
            <FrameworkStatusWidgets placement="sidebar" :collapsed="isCollapse" />
            <MenuBottom v-show="!isCollapse"></MenuBottom>
        </div>
        <canvas v-if="ShowStar()" id="canv" width="240" style="width: 240px; height: 100%; position: absolute; top: 0; left: 0; z-index: -1"></canvas>
        <teleport to="body">
            <div
                v-for="(panel, panelIndex) in compactPanels"
                v-show="useFlyoutMenu"
                :key="panel.key"
                class="mci-sidebar-menu-popper mci-sidebar-compact-flyout"
                :class="{ 'mci-sidebar-compact-flyout--leaf': panel.leaf }"
                :data-panel-index="panelIndex"
                :style="{ left: `${panel.left}px`, top: `${panel.top}px` }"
                role="menu"
                :aria-label="panel.label || undefined"
                @mouseenter="cancelCompactClose"
                @mouseleave="scheduleCompactClose"
                @focusin="cancelCompactClose"
                @focusout="handleCompactFocusOut"
                @keydown.esc.stop.prevent="closeCompactMenu"
            >
                <div
                    v-for="node in panel.items"
                    :key="node.key"
                    class="mci-sidebar-flyout-item"
                    :class="{ 'is-active': isCompactNodeActive(node) }"
                    role="menuitem"
                    tabindex="0"
                    :data-target="node.target || undefined"
                    :aria-label="node.title"
                    :aria-haspopup="node.hasChildren ? 'menu' : undefined"
                    @mouseenter="openCompactChild(node, panelIndex, $event)"
                    @focus="openCompactChild(node, panelIndex, $event)"
                    @click="handleCompactNodeClick(node, panelIndex, $event)"
                    @keydown.enter.prevent="handleCompactNodeClick(node, panelIndex, $event)"
                    @keydown.space.prevent="handleCompactNodeClick(node, panelIndex, $event)"
                >
                    <menu-item
                        :icon="node.icon"
                        :is-parent="node.hasChildren"
                        :title="node.title"
                        :menu-id="node.menuId"
                        :badge-config="node.badgeConfig"
                    />
                    <el-icon v-if="node.hasChildren" class="mci-sidebar-flyout-arrow"><ArrowRight /></el-icon>
                </div>
            </div>
        </teleport>
    </div>
</template>

<script>
import FrameworkStatusWidgets from '@/components/FrameworkStatusWidgets.vue';
import Logo from "./Logo";
import SidebarItem from "./SidebarItem";
import MenuItem from "./Item";
import variables from "@/styles/variables.js";
import MenuBottom from "@/layout/components/menu-bottom.vue";
import { AnimateStar } from "@/utils/animate-star";
import path from "@/utils/path";
import { generateTitle } from "@/utils/i18n";
import { isExternal } from "@/utils/validate";
import { ArrowRight } from "@element-plus/icons-vue";
import { useDiyStore, usePermissionStore, useAppStore, useSettingsStore } from "@/pinia";
import { computed, onMounted, onUnmounted, ref } from "vue";
import {
    MENU_CHILD_EXPAND_MODE,
    normalizeMenuChildExpandMode
} from "./menu-child-expand-mode.mjs";
import { resolveUserMenuChildExpandMode } from "@/utils/user-visual-preferences.js";

export default {
    components: { FrameworkStatusWidgets, SidebarItem, Logo, MenuBottom, MenuItem, ArrowRight },
    props: {
        navigationRoutes: { type: Array, default: null },
        showBrand: { type: Boolean, default: true }
    },
    setup() {
        const diyStore = useDiyStore();
        const permissionStore = usePermissionStore();
        const appStore = useAppStore();
        const settingsStore = useSettingsStore();

        const permission_routes = computed(() => permissionStore.routes);
        const sidebar = computed(() => appStore.sidebar);
        const OsClient = computed(() => diyStore.OsClient);
        const SysConfig = computed(() => diyStore.SysConfig);
        const CurrentUser = computed(() => diyStore.GetCurrentUser || {});
        const showLogo = computed(() => settingsStore.sidebarLogo);
        const isCollapse = computed(() => !sidebar.value.opened);
        const sidebarRenderKey = ref(0);
        const pageVisible = ref(globalThis.document?.hidden !== true);
        const updatePageVisibility = () => { pageVisible.value = globalThis.document?.hidden !== true; };
        const refreshSidebar = () => {
            sidebarRenderKey.value += 1;
        };

        onMounted(() => {
            window.addEventListener("microi:lang-routes-reloaded", refreshSidebar);
            globalThis.document?.addEventListener("visibilitychange", updatePageVisibility);
            window.addEventListener("pageshow", updatePageVisibility);
            updatePageVisibility();
        });
        onUnmounted(() => {
            window.removeEventListener("microi:lang-routes-reloaded", refreshSidebar);
            globalThis.document?.removeEventListener("visibilitychange", updatePageVisibility);
            window.removeEventListener("pageshow", updatePageVisibility);
        });

        return {
            permission_routes,
            sidebar,
            OsClient,
            SysConfig,
            CurrentUser,
            showLogo,
            isCollapse,
            sidebarRenderKey,
            pageVisible,
            variables
        };
    },
    computed: {
        renderRoutes() { return this.navigationRoutes || this.permission_routes; },
        menuChildExpandMode() {
            return normalizeMenuChildExpandMode(resolveUserMenuChildExpandMode(
                this.CurrentUser?.MenuChildExpandMode,
                this.SysConfig?.MenuChildExpandMode
            ));
        },
        isRightChildExpandMode() {
            return !this.isCollapse && this.menuChildExpandMode === MENU_CHILD_EXPAND_MODE.RIGHT;
        },
        useFlyoutMenu() {
            return this.isCollapse || this.isRightChildExpandMode;
        },
        activeMenu() {
            const route = this.$route;
            const { meta, path } = route;
            // if set path, the sidebar will highlight the path you set
            if (meta.activeMenu) {
                return meta.activeMenu;
            }
            return path;
        }
    },
    data() {
        return {
            compactPanels: [],
            compactCloseTimer: null,
            compactPanelSequence: 0,
            compactRootKey: ""
        };
    },
    watch: {
        isCollapse() {
            // 切回展开态即撤掉叶子提示，不能因 Right 模式仍启用而留下旧浮层。
            this.closeCompactMenu();
        },
        useFlyoutMenu(value) {
            if (!value) this.closeCompactMenu();
        },
        "$route.fullPath"() {
            this.closeCompactMenu();
        }
    },
    created() {
        var self = this;
        self.$nextTick(function () {
            // require("@/views/microi/js/animate-star");
            // AnimateStar.run();
            if (self.ShowStar()) {
                new AnimateStar().run();
            }
        });
    },
    mounted() {
        var self = this;
        // 鼠标悬停打开时焦点可能仍在顶栏；只在导航浮层打开时响应Escape，不抢占其它快捷键。
        window.addEventListener('keydown', this.handleCompactEscape);
        self.$nextTick(function () {
            // require("@/views/microi/js/animate-star");
            // AnimateStar.run();
            if (self.ShowStar()) {
                new AnimateStar().run();
            }
        });
    },
    beforeUnmount() {
        window.removeEventListener('keydown', this.handleCompactEscape);
        this.cancelCompactClose();
    },
    methods: {
        handleCompactEscape(event) {
            if (event.key === 'Escape' && !event.defaultPrevented && this.compactPanels.length) this.closeCompactMenu();
        },
        visibleCompactChildren(item) {
            return Array.isArray(item?.children)
                ? item.children.filter((child) => child?.Display !== 0 && !child?.hidden)
                : [];
        },
        resolveCompactPath(routeModel, basePath = "") {
            const routePath = typeof routeModel === "string" ? routeModel : routeModel?.path || "";
            if (!routePath) return basePath;
            if (isExternal(routePath)) {
                const urlParam = typeof routeModel === "object" ? routeModel?.UrlParam : "";
                return routePath + (urlParam ? `?${urlParam}` : "");
            }
            if (isExternal(basePath)) return basePath;
            const urlParam = typeof routeModel === "object" ? routeModel?.UrlParam : "";
            return path.resolve(basePath || "/", routePath + (urlParam ? `?${urlParam}` : ""));
        },
        buildCompactNode(item, basePath = "", fallbackIcon = "") {
            if (!item || item.Display === 0 || item.hidden) return null;
            const visibleChildren = this.visibleCompactChildren(item);
            const meta = item.meta || {};

            // 与 SidebarItem 的单子级扁平化规则保持一致，避免收缩态凭空多出一层。
            if (visibleChildren.length === 1 && (!visibleChildren[0]?.children || visibleChildren[0]?.noShowingChildren) && !item.alwaysShow) {
                const onlyChild = visibleChildren[0];
                const childMeta = onlyChild.meta || {};
                const target = this.resolveCompactPath(onlyChild, basePath);
                return {
                    key: childMeta.Id || target || `${childMeta.title || onlyChild.Name}-leaf`,
                    source: onlyChild,
                    basePath: target,
                    title: this.generateCompactTitle(childMeta.title || onlyChild.Name || meta.title || item.Name || ""),
                    icon: childMeta.icon || meta.icon || fallbackIcon,
                    menuId: childMeta.Id || "",
                    badgeConfig: childMeta.MenuBadgeConfig || "",
                    target,
                    hasChildren: false
                };
            }

            if (visibleChildren.length === 0) {
                const target = basePath || this.resolveCompactPath(item, "");
                return {
                    key: meta.Id || target || `${meta.title || item.Name}-leaf`,
                    source: item,
                    basePath: target,
                    title: this.generateCompactTitle(meta.title || item.Name || ""),
                    icon: meta.icon || fallbackIcon,
                    menuId: meta.Id || "",
                    badgeConfig: meta.MenuBadgeConfig || "",
                    target,
                    hasChildren: false
                };
            }

            return {
                key: meta.Id || basePath || `${meta.title || item.Name}-group`,
                source: item,
                basePath,
                title: this.generateCompactTitle(meta.title || item.Name || ""),
                icon: meta.icon || fallbackIcon,
                menuId: meta.Id || "",
                badgeConfig: meta.MenuBadgeConfig || "",
                target: "",
                hasChildren: true
            };
        },
        buildCompactChildren(node) {
            if (!node?.hasChildren || !node?.source) return [];
            return this.visibleCompactChildren(node.source)
                .map((child) => {
                    const childBasePath = this.resolveCompactPath(child, node.basePath || "");
                    return this.buildCompactNode(child, childBasePath, node.icon || "");
                })
                .filter(Boolean);
        },
        generateCompactTitle(title) {
            try {
                return generateTitle.call(this, title || "");
            } catch (error) {
                return title || "";
            }
        },
        handleCompactMenuMouseOver(event) {
            if (!this.useFlyoutMenu || !event?.target) return;
            const rootElement = event.target.closest?.('.sidebar-menu-node[data-menu-level="0"][data-compact-index]');
            if (!rootElement || !event.currentTarget?.contains(rootElement)) return;
            const routeIndex = Number(rootElement.dataset.compactIndex);
            const item = this.renderRoutes[routeIndex];
            if (!item) return;
            const rootKey = item.meta?.Id || item.path || String(routeIndex);
            this.cancelCompactClose();
            if (this.compactRootKey === rootKey && this.compactPanels.length) return;
            const rect = rootElement.getBoundingClientRect();
            this.openCompactMenu({
                item,
                basePath: item.path || "",
                rootKey,
                rect: {
                    left: rect.left,
                    right: rect.right,
                    top: rect.top,
                    bottom: rect.bottom,
                    width: rect.width,
                    height: rect.height
                }
            });
        },
        openCompactMenu(payload) {
            if (!this.useFlyoutMenu || !payload?.item || !payload?.rect) return;
            this.cancelCompactClose();
            const rootNode = this.buildCompactNode(payload.item, payload.basePath || payload.item.path || "");
            if (!rootNode) {
                this.closeCompactMenu();
                return;
            }
            // 收起态的叶子同样需要可读名称；复用现有导航浮层而不叠加 Tooltip。
            // 展开态 Right 的叶子已有正文，仍不弹出；多级菜单继续只展示其子项。
            const leaf = !rootNode.hasChildren;
            const rootItems = leaf
                ? (this.isCollapse && rootNode.title ? [rootNode] : [])
                : this.buildCompactChildren(rootNode);
            if (!rootItems.length) {
                this.closeCompactMenu();
                return;
            }
            this.compactRootKey = payload.rootKey || rootNode.key;
            this.compactPanels = [{
                key: `compact-root-${++this.compactPanelSequence}`,
                items: rootItems,
                leaf,
                label: rootNode.title,
                left: Math.round(payload.rect.right + 4),
                top: Math.round(payload.rect.top)
            }];
            this.$nextTick(() => this.fitCompactPanel(0));
        },
        openCompactChild(node, panelIndex, event) {
            if (!this.useFlyoutMenu) return;
            this.cancelCompactClose();
            this.compactPanels = this.compactPanels.slice(0, panelIndex + 1);
            if (!node?.hasChildren || !event?.currentTarget) return;
            const childItems = this.buildCompactChildren(node);
            if (!childItems.length) return;
            const rect = event.currentTarget.getBoundingClientRect();
            this.compactPanels.push({
                key: `compact-child-${panelIndex + 1}-${node.key}-${++this.compactPanelSequence}`,
                items: childItems,
                left: Math.round(rect.right + 4),
                top: Math.round(rect.top)
            });
            this.$nextTick(() => this.fitCompactPanel(panelIndex + 1));
        },
        fitCompactPanel(panelIndex) {
            const panelElement = document.querySelector(`.mci-sidebar-compact-flyout[data-panel-index="${panelIndex}"]`);
            const panel = this.compactPanels[panelIndex];
            if (!panelElement || !panel) return;
            const rect = panelElement.getBoundingClientRect();
            const viewportGap = 8;
            let top = panel.top;
            let left = panel.left;
            if (top + rect.height > window.innerHeight - viewportGap) {
                top = Math.max(viewportGap, window.innerHeight - rect.height - viewportGap);
            }
            if (left + rect.width > window.innerWidth - viewportGap) {
                const previousPanel = panelIndex > 0
                    ? document.querySelector(`.mci-sidebar-compact-flyout[data-panel-index="${panelIndex - 1}"]`)
                    : null;
                const anchorLeft = previousPanel?.getBoundingClientRect().left || 54;
                left = Math.max(viewportGap, anchorLeft - rect.width - 4);
            }
            if (top !== panel.top || left !== panel.left) {
                this.compactPanels[panelIndex] = { ...panel, top, left };
            }
        },
        handleCompactNodeClick(node, panelIndex, event) {
            if (node?.hasChildren) {
                this.openCompactChild(node, panelIndex, event);
                return;
            }
            if (!node?.target) return;
            this.closeCompactMenu();
            if (isExternal(node.target)) {
                window.open(node.target, "_blank", "noopener,noreferrer");
                return;
            }
            if (this.$route?.fullPath === node.target || this.$route?.path === node.target) return;
            this.$router.push(node.target).catch(() => {});
        },
        isCompactNodeActive(node) {
            return Boolean(node?.target) && (this.$route?.fullPath === node.target || this.$route?.path === node.target);
        },
        handleFlyoutMenuClick(event) {
            if (!this.useFlyoutMenu) return;
            this.handleCompactMenuMouseOver(event);
        },
        handleCompactFocusOut(event) {
            // Teleport 后的浮层不属于侧栏 DOM；键盘移入浮层不能被当作离开导航。
            const target = event?.relatedTarget;
            if (target && (event.currentTarget?.contains(target)
                || target.closest?.(".mci-sidebar-compact-flyout"))) return;
            this.scheduleCompactClose();
        },
        scheduleCompactClose() {
            this.cancelCompactClose();
            this.compactCloseTimer = window.setTimeout(() => {
                this.compactPanels = [];
                this.compactRootKey = "";
                this.compactCloseTimer = null;
            }, 180);
        },
        cancelCompactClose() {
            if (this.compactCloseTimer) {
                window.clearTimeout(this.compactCloseTimer);
                this.compactCloseTimer = null;
            }
        },
        closeCompactMenu() {
            this.cancelCompactClose();
            this.compactPanels = [];
            this.compactRootKey = "";
        },
        MenuClick(route) {
            var self = this;
            self.DiyCommon.Tips("用户点击了菜单！");
        },
        ShowStar() {
            var self = this;
            return false;
        }
    }
};
</script>
<style scoped lang="scss">
// 波纹和文字分层，曲线只平移；状态区与版权仍是一个紧凑页脚，不占用额外菜单滚动层。
.mci-sidebar-footer { --mci-footer-water:var(--sidebar-footer-wave-bg,#8b5cf6);position:relative;isolation:isolate;flex:0 0 auto; min-width:0; padding:40px 8px 8px; overflow:hidden;border-radius:0 0 var(--mci-shape-panel,8px) var(--mci-shape-panel,8px);background:transparent;color:var(--sidebar-footer-text-color, #f8fafc); }
.mci-sidebar-footer::before { content:'';position:absolute;z-index:-1;inset:38px 0 0;background:var(--mci-footer-water);pointer-events:none; }
.mci-sidebar-footer__waves { position:absolute;z-index:-1;inset:0 0 auto;height:48px;overflow:hidden;pointer-events:none; }
/* 连续三次同一宽波长，首尾切线一致；显式拉满视口避免SVG等比留白形成斜线。 */
.mci-sidebar-footer__waves>span { --mci-wave-duration:8s;position:absolute;inset:0 auto auto 0;width:300%;height:48px;background:color-mix(in srgb,var(--mci-footer-water) 82%,var(--sidebar-bg-color,#6d28d9));mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 720 48' preserveAspectRatio='none'%3E%3Cpath d='M0 18C60 66 180 -30 240 18C300 66 420 -30 480 18C540 66 660 -30 720 18V48H0Z'/%3E%3C/svg%3E");mask-size:100% 100%;mask-repeat:no-repeat;animation:mci-sidebar-water var(--mci-wave-duration) linear infinite; }
.mci-sidebar-footer__waves>span+span { --mci-wave-duration:12s;top:6px;background:var(--mci-footer-water);animation-delay:-3s;animation-direction:reverse; }
.mci-sidebar-footer.is-collapsed { padding:16px 4px 4px; }
.mci-sidebar-footer.is-motion-paused .mci-sidebar-footer__waves>span { animation-play-state:paused; }
@keyframes mci-sidebar-water {
    from { transform: translateX(0); }
    to { transform: translateX(-33.333333%); }
}
@media (forced-colors: active) {
    .mci-sidebar-footer::before { background: Canvas; }
    .mci-sidebar-footer__waves { display: none; }
    .mci-sidebar-footer { color: CanvasText; }
}
// 只有单叶名称可多行，完整长名称无需再叠提示框；父级弹出菜单的尺寸保持原样。
:global(.mci-sidebar-compact-flyout.mci-sidebar-compact-flyout--leaf .mci-sidebar-flyout-item) {
    height: auto;
    min-height: 40px;
    padding-top: 8px;
    padding-bottom: 8px;
}

:global(.mci-sidebar-compact-flyout.mci-sidebar-compact-flyout--leaf .menu-title) {
    white-space: normal;
    overflow-wrap: anywhere;
    text-overflow: clip;
    line-height: 1.5;
}

// 侧边栏背景由主题运行时生成：浅色保留品牌渐变，暗色使用低饱和表面渐变。
.has-logo {
    background: var(--sidebar-bg-gradient, linear-gradient(180deg,
        var(--color-primary, #409eff) 0%,
        var(--color-primary-dark, #2c7acc) 100%
    ));
}

.sidebar-js-bg {
    // 星空背景样式（特殊主题）
    background-image: -webkit-radial-gradient(ellipse farthest-corner at center top, #2d5a99 0%, #0a0a0a 100%);
    background-image: radial-gradient(ellipse farthest-corner at center top, #2d5a99 0%, #0a0a0a 100%);
}

// 菜单项现代化样式
:deep(.sidebar-main-menu) {
    border-right: none;
    background: transparent !important;
    padding: 6px 0 10px;

    .el-sub-menu__title {
        height: 42px;
        line-height: 42px;
    }

    .el-menu-item,
    .el-sub-menu__title {
        position: relative;
        box-sizing: border-box;
        margin: 3px 8px;
        border: 0 !important;
        border-radius: 10px;
        background: transparent !important;
        box-shadow: none !important;
        transition: background-color 0.18s ease, color 0.18s ease;
        overflow: hidden;
        color: var(--sidebar-text-color, rgba(255, 255, 255, 0.9)) !important;

        &:hover {
            background: var(--sidebar-hover-bg, rgba(255, 255, 255, 0.12)) !important;
            box-shadow: none;
            color: var(--sidebar-text-color, #ffffff) !important;

            .sub-el-icon {
                transform: scale(1.05);
                color: var(--sidebar-text-color, #ffffff) !important;
            }

            .menu-title {
                color: var(--sidebar-text-color, #ffffff) !important;
            }
        }

        // 活动状态
        &.is-active {
            background: var(--sidebar-active-bg, rgba(255, 255, 255, 0.25)) !important;
            color: var(--sidebar-active-text-color, var(--sidebar-text-color, #ffffff)) !important;
            box-shadow: none !important;
            font-weight: 600;

            &::before {
                content: '';
                position: absolute;
                left: 0;
                top: 50%;
                transform: translateY(-50%);
                width: 3px;
                height: 42%;
                background: var(--sidebar-active-text-color, var(--sidebar-text-color, #ffffff));
                border-radius: 0 3px 3px 0;
                box-shadow: none;
            }

            .sub-el-icon {
                color: var(--sidebar-active-text-color, var(--sidebar-text-color, #ffffff)) !important;
                filter: none;
            }

            .menu-title {
                color: var(--sidebar-active-text-color, var(--sidebar-text-color, #ffffff)) !important;
            }
        }

        // 图标美化
        .sub-el-icon {
            margin-right: 8px;
            font-size: 18px;
            transition: all 0.2s ease;
            color: var(--sidebar-text-color, rgba(255, 255, 255, 0.9)) !important;
        }

        // 文字颜色
        .menu-title {
            color: var(--sidebar-text-color, rgba(255, 255, 255, 0.9)) !important;
        }
    }

    // Element Plus 默认把菜单层级换算为 20/40/60/80px 左内边距，
    // 同时每层 el-menu 还会继续缩窄内容盒。深层业务菜单因此只剩
    // 两三个汉字。层级缩进由 SidebarItem 的 CSS 变量统一控制，
    // 第三级以后封顶，保留树形辨识度但不继续吞噬文字宽度。
    &:not(.el-menu--collapse) {
        .el-menu-item,
        .el-sub-menu__title {
            padding-left: var(--mci-sidebar-menu-indent, 20px) !important;
        }

        .el-menu-item {
            padding-right: 12px !important;
        }

        .el-sub-menu__title {
            padding-right: 36px !important;
        }
    }

    .el-menu-item {
        width: calc(100% - 16px);
    }

    // Element Plus 的箭头使用 width: inherit；一级标题不能继承整行宽度。
    .el-sub-menu__title {
        width: auto;
    }

    // 子菜单样式
    .el-sub-menu {
        border: 0 !important;
        border-bottom: 0 !important;
        box-shadow: none !important;

        > .el-sub-menu__title {
            border: 0 !important;
            border-bottom: 0 !important;
            box-shadow: none !important;
        }

        &.is-opened {
            > .el-sub-menu__title {
                background: var(--sidebar-opened-title-bg, transparent) !important;
                border: 0 !important;
                box-shadow: none !important;
            }
        }

        &.is-active {
            > .el-sub-menu__title {
                background: var(--sidebar-parent-active-bg, rgba(255, 255, 255, 0.1)) !important;
                border: 0 !important;
                color: var(--sidebar-active-text-color, var(--sidebar-text-color, #ffffff)) !important;
                box-shadow: none !important;

                i,
                span {
                    color: inherit !important;
                }
            }
        }

        .el-menu {
            box-sizing: border-box;
            width: 100% !important;
            margin: 2px 0 6px;
            padding: 2px 0 6px;
            border-radius: 0;
            border-bottom: 0 !important;
            background: transparent !important;
            box-shadow: none;

            .el-menu-item,
            .el-sub-menu__title {
                min-width: 0 !important;
                width: calc(100% - 16px);
                margin: 2px 8px;
                background: var(--sidebar-submenu-item-bg, transparent) !important;
                border: 0 !important;
                box-shadow: none !important;

                &:hover {
                    background: var(--sidebar-submenu-hover-bg, var(--sidebar-hover-bg, rgba(255, 255, 255, 0.12))) !important;
                }

                &.is-active {
                    background: var(--sidebar-submenu-active-bg, var(--sidebar-active-bg, rgba(255, 255, 255, 0.22))) !important;
                }
            }
        }
    }
}
:deep(.el-sub-menu .el-sub-menu__icon-arrow) {
    width: 1em;
    height: 1em;
    margin-top: -6px;
    margin-right: 0;
    font-size: 12px;
}

</style>
