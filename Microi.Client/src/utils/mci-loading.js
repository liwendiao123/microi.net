import { readonly, ref } from "vue";

const LOADING_STATE = Symbol("mci-loading-state");
const VALID_VARIANTS = new Set(["table", "cards", "form", "detail", "page", "stats", "list", "tree", "compact"]);
const HOST_VARIANT_CLASSES = Array.from(VALID_VARIANTS, variant => `mci-loading-host--${variant}`);
const SERVICE_BUSY_STATE = new WeakMap();
// 同一 DOM 区域只有一个绘制所有者；子请求仍保留 busy，父层结束后立即接管。
const ACTIVE_LOADING_HOSTS = new Set();

function appendBlock(parent, className) {
    const block = document.createElement("span");
    block.className = `mci-loading-skeleton__block ${className || ""}`.trim();
    block.setAttribute("aria-hidden", "true");
    parent.appendChild(block);
    return block;
}

function appendRows(parent, rowCount, cellCount, rowClass = "") {
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
        const row = document.createElement("div");
        row.className = `mci-loading-skeleton__row ${rowClass}`.trim();
        for (let cellIndex = 0; cellIndex < cellCount; cellIndex += 1) {
            appendBlock(row, `is-cell is-cell-${cellIndex + 1}`);
        }
        parent.appendChild(row);
    }
}

function appendCards(parent, count) {
    const grid = document.createElement("div");
    grid.className = "mci-loading-skeleton__cards";
    for (let index = 0; index < count; index += 1) {
        const card = document.createElement("div");
        card.className = "mci-loading-skeleton__card";
        appendBlock(card, "is-avatar");
        const copy = document.createElement("div");
        copy.className = "mci-loading-skeleton__copy";
        appendBlock(copy, "is-title");
        appendBlock(copy, "is-text");
        appendBlock(copy, "is-text is-short");
        card.appendChild(copy);
        grid.appendChild(card);
    }
    parent.appendChild(grid);
}

function appendFields(parent, count) {
    const grid = document.createElement("div");
    grid.className = "mci-loading-skeleton__fields";
    for (let index = 0; index < count; index += 1) {
        const field = document.createElement("div");
        field.className = "mci-loading-skeleton__field";
        appendBlock(field, "is-label");
        appendBlock(field, "is-input");
        grid.appendChild(field);
    }
    parent.appendChild(grid);
}

function buildSkeletonLayout(variant) {
    const layout = document.createElement("div");
    layout.className = `mci-loading-skeleton__layout is-${variant}`;

    if (variant === "table") {
        appendRows(layout, 1, 5, "is-header");
        appendRows(layout, 7, 5);
    } else if (variant === "cards") {
        appendCards(layout, 6);
    } else if (variant === "form" || variant === "detail") {
        appendBlock(layout, "is-form-title");
        appendFields(layout, variant === "detail" ? 6 : 8);
        appendBlock(layout, "is-form-action");
    } else if (variant === "page") {
        appendBlock(layout, "is-page-title");
        appendBlock(layout, "is-page-subtitle");
        appendCards(layout, 4);
        const panels = document.createElement("div");
        panels.className = "mci-loading-skeleton__panels";
        appendRows(panels, 5, 4);
        layout.appendChild(panels);
    } else if (variant === "stats") {
        appendCards(layout, 4);
    } else if (variant === "tree") {
        appendRows(layout, 8, 2, "is-tree-row");
    } else {
        appendRows(layout, variant === "compact" ? 3 : 6, variant === "compact" ? 2 : 3);
    }

    return layout;
}

function normalizeOptions(binding) {
    const raw = binding && binding.value;
    const config = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const requestedVariant = binding && binding.arg ? binding.arg : config.variant;
    return {
        active: config.loading !== undefined ? Boolean(config.loading) : Boolean(raw),
        label: config.label || "内容加载中",
        variant: VALID_VARIANTS.has(requestedVariant) ? requestedVariant : "list"
    };
}

function createOverlay(variant, label, fullscreen = false) {
    const overlay = document.createElement("div");
    overlay.className = `mci-loading-skeleton mci-loading-skeleton--${variant}${fullscreen ? " is-fullscreen" : ""}`;
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "polite");
    overlay.setAttribute("aria-label", label);
    overlay.dataset.mciLoadingVariant = variant;
    overlay.appendChild(buildSkeletonLayout(variant));
    const accessibleLabel = document.createElement("span");
    accessibleLabel.className = "mci-loading-skeleton__sr-only";
    accessibleLabel.textContent = label;
    overlay.appendChild(accessibleLabel);
    return overlay;
}

function updateTableSkeleton(el, state) {
    const layout = state.overlay?.firstElementChild;
    if (!layout || state.overlay.hidden) return;
    const header = el.querySelector(".el-table__header-wrapper table");
    const columns = Array.from(header?.querySelectorAll(":scope > colgroup > col:not([name='gutter'])") || [])
        .slice(0, 32)
        .map(col => Math.round(col.getBoundingClientRect().width * 10) / 10)
        .filter(width => width > 0);
    const heightOf = node => Math.round((node?.getBoundingClientRect().height || 0) * 10) / 10;
    const head = heightOf(header?.tHead);
    const body = el.querySelector(".el-table__body-wrapper table")?.tBodies[0];
    const heights = Array.from({ length: Math.min(body?.rows.length || 7, 8) }, (_, index) => heightOf(body?.rows[index]));
    const signature = JSON.stringify([columns, head, heights]);
    if (state.tableSignature === signature) return;
    state.tableSignature = signature;
    state.overlay.classList.add("mci-loading-skeleton--aligned-table");
    layout.classList.add("is-table-aligned");
    if (columns.length) layout.style.setProperty("--mci-loading-table-columns", columns.map(width => `${width}px`).join(" "));
    else layout.style.removeProperty("--mci-loading-table-columns");
    layout.replaceChildren();
    for (const [index, height] of [head, ...heights].entries()) {
        appendRows(layout, 1, columns.length || 5, index === 0 ? "is-header" : "");
        if (height) layout.lastElementChild.style.setProperty("--mci-loading-row-height", `${height}px`);
    }
}

function stopTableSkeleton(state) {
    state.tableObserver?.disconnect();
    state.tableObserver = null;
    state.tableSignature = null;
}

function restoreHost(el, state) {
    el.classList.remove("mci-loading-host", "mci-loading-host--relative", ...HOST_VARIANT_CLASSES);
    if (state.previousAriaBusy === null) el.removeAttribute("aria-busy");
    else el.setAttribute("aria-busy", state.previousAriaBusy);
}

function getHostState(el) {
    if (!el[LOADING_STATE]) {
        el[LOADING_STATE] = {
            overlay: null,
            variant: "",
            fullscreen: false,
            directiveOptions: null,
            hasDirective: false,
            services: new Map(),
            content: new Map(),
            observer: null,
            tableObserver: null,
            tableSignature: null,
            previousAriaBusy: el.getAttribute("aria-busy")
        };
    }
    return el[LOADING_STATE];
}

function restoreContent(state) {
    state.observer?.disconnect();
    state.observer = null;
    for (const [child, previous] of state.content) {
        child.inert = previous.inert;
        if (previous.ariaHidden === null) child.removeAttribute("aria-hidden");
        else child.setAttribute("aria-hidden", previous.ariaHidden);
    }
    state.content.clear();
}

function suspendContent(el, state) {
    // 只暂挂交互/可访问性，不卸载业务组件，也不清草稿。CSS 同步隐藏旧绘制并保留几何。
    for (const child of el.children) {
        if (child === state.overlay) continue;
        if (!state.content.has(child)) state.content.set(child, { inert: child.inert, ariaHidden: child.getAttribute("aria-hidden") });
        child.inert = true;
        child.setAttribute("aria-hidden", "true");
    }
    if (!state.observer && typeof MutationObserver !== "undefined") {
        state.observer = new MutationObserver(() => {
            if (ACTIVE_LOADING_HOSTS.has(el)) reconcileLoadingOwners();
        });
        state.observer.observe(el, { childList: true });
    }
}

function hasLoadingAncestor(el) {
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
        if (ACTIVE_LOADING_HOSTS.has(parent)) return true;
    }
    return false;
}

function reconcileLoadingOwners() {
    for (const el of ACTIVE_LOADING_HOSTS) {
        const state = el[LOADING_STATE];
        const options = state.directiveOptions || state.services.values().next().value;
        const fullscreen = [...state.services.values()].some(service => service.fullscreen);
        if (!state.overlay || state.variant !== options.variant || state.fullscreen !== fullscreen) {
            if (state.overlay?.parentNode) state.overlay.parentNode.removeChild(state.overlay);
            stopTableSkeleton(state);
            state.overlay = createOverlay(options.variant, options.label, fullscreen);
            state.variant = options.variant;
            state.fullscreen = fullscreen;
            el.appendChild(state.overlay);
        }
        const wasHidden = state.overlay.hidden;
        state.overlay.hidden = hasLoadingAncestor(el);
        state.overlay.setAttribute("aria-label", options.label);
        state.overlay.querySelector(".mci-loading-skeleton__sr-only").textContent = options.label;
        el.classList.add("mci-loading-host");
        el.classList.remove(...HOST_VARIANT_CLASSES);
        el.classList.add(`mci-loading-host--${options.variant}`);
        if (typeof window !== "undefined" && window.getComputedStyle && window.getComputedStyle(el).position === "static") {
            el.classList.add("mci-loading-host--relative");
        }
        el.setAttribute("aria-busy", "true");
        suspendContent(el, state);
        if (options.variant === "table" && !fullscreen && el.matches?.(".el-table.table-data")) {
            if (!state.tableSignature || wasHidden) updateTableSkeleton(el, state);
            if (!state.tableObserver && typeof ResizeObserver !== "undefined") {
                // 表头可能比骨架晚挂载。监听实际布局，结束加载立即释放。
                state.tableObserver = new ResizeObserver(() => updateTableSkeleton(el, state));
                state.tableObserver.observe(el);
                const header = el.querySelector(".el-table__header-wrapper");
                if (header) state.tableObserver.observe(header);
            }
        }
    }
}

function refreshLoading(el, state) {
    if (state.directiveOptions || state.services.size) ACTIVE_LOADING_HOSTS.add(el);
    else {
        ACTIVE_LOADING_HOSTS.delete(el);
        if (state.overlay) state.overlay.hidden = true;
        stopTableSkeleton(state);
        restoreContent(state);
        restoreHost(el, state);
    }
    reconcileLoadingOwners();
}

function removeState(el) {
    const state = el[LOADING_STATE];
    if (!state) return;
    ACTIVE_LOADING_HOSTS.delete(el);
    state.disposed = true;
    state.services.clear();
    if (el === document.body && SERVICE_BUSY_STATE.get(el)?.lockCount) document.body.classList.remove("mci-loading-service-active");
    SERVICE_BUSY_STATE.delete(el);
    if (state.overlay?.parentNode) state.overlay.parentNode.removeChild(state.overlay);
    stopTableSkeleton(state);
    restoreContent(state);
    restoreHost(el, state);
    delete el[LOADING_STATE];
    reconcileLoadingOwners();
}

function updateLoading(el, binding) {
    const options = normalizeOptions(binding);
    const state = getHostState(el);
    state.hasDirective = true;
    state.directiveOptions = options.active ? options : null;
    const refreshGeometry = options.active && state.tableSignature !== null;
    refreshLoading(el, state);
    if (refreshGeometry) updateTableSkeleton(el, state);
}

export const MciLoadingDirective = {
    mounted: updateLoading,
    updated: updateLoading,
    beforeUnmount: removeState
};

export function openMciLoading(options = {}) {
    const target = typeof options.target === "string"
        ? document.querySelector(options.target)
        : options.target || document.body;
    if (!target) return { close() {} };

    const variant = VALID_VARIANTS.has(options.variant) ? options.variant : "page";
    const state = getHostState(target);
    const lease = Symbol("loading-service");
    const shouldLockBody = target === document.body && Boolean(options.fullscreen);
    let busyState = SERVICE_BUSY_STATE.get(target);
    if (!busyState) {
        busyState = { count: 0, lockCount: 0 };
        SERVICE_BUSY_STATE.set(target, busyState);
    }
    busyState.count += 1;
    if (shouldLockBody) busyState.lockCount += 1;
    state.services.set(lease, { variant, label: options.label || "内容加载中", fullscreen: Boolean(options.fullscreen) });
    refreshLoading(target, state);
    if (shouldLockBody) document.body.classList.add("mci-loading-service-active");

    let closed = false;
    return {
        close() {
            if (closed) return;
            closed = true;
            if (state.disposed) return;
            state.services.delete(lease);
            const currentBusyState = SERVICE_BUSY_STATE.get(target);
            if (currentBusyState) {
                currentBusyState.count = Math.max(0, currentBusyState.count - 1);
                if (shouldLockBody) currentBusyState.lockCount = Math.max(0, currentBusyState.lockCount - 1);
                if (shouldLockBody && currentBusyState.lockCount === 0) document.body.classList.remove("mci-loading-service-active");
                if (currentBusyState.count === 0) {
                    SERVICE_BUSY_STATE.delete(target);
                }
            }
            if (!state.hasDirective && state.services.size === 0) removeState(target);
            else refreshLoading(target, state);
        }
    };
}

const routeLoadingState = ref(false);
let routeShowTimer = null;
let routeHideTimer = null;
let routeVisibleAt = 0;

export const routeLoading = readonly(routeLoadingState);

export function cancelRouteLoading() {
    if (routeShowTimer) {
        clearTimeout(routeShowTimer);
        routeShowTimer = null;
    }
    if (routeHideTimer) {
        clearTimeout(routeHideTimer);
        routeHideTimer = null;
    }
    routeVisibleAt = 0;
    routeLoadingState.value = false;
}

export function startRouteLoading() {
    if (routeHideTimer) {
        clearTimeout(routeHideTimer);
        routeHideTimer = null;
    }
    if (routeShowTimer || routeLoadingState.value) return;
    routeShowTimer = setTimeout(() => {
        routeShowTimer = null;
        routeVisibleAt = Date.now();
        routeLoadingState.value = true;
    }, 90);
}

export function finishRouteLoading() {
    if (routeShowTimer) {
        clearTimeout(routeShowTimer);
        routeShowTimer = null;
        routeLoadingState.value = false;
        return;
    }
    if (!routeLoadingState.value) return;
    const remaining = Math.max(0, 180 - (Date.now() - routeVisibleAt));
    routeHideTimer = setTimeout(() => {
        routeHideTimer = null;
        routeLoadingState.value = false;
    }, remaining);
}
