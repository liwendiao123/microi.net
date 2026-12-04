const protocol = "microi.saas-portal.v1";
let mounted = null;

export const portalFrameProtocol = protocol;
export const getPortalFrame = () => mounted;
export const validPortalMountKey = value => typeof value === "string" && /^[a-z0-9_-]{1,50}$/.test(value);

export function portalNavigationRows(systems) {
    return (Array.isArray(systems) ? systems : [])
        .filter(system => validPortalMountKey(system?.Key) && typeof system.Title === "string")
        .map(system => ({
            path: `/systems/${system.Key}`,
            name: `saas_portal_${system.Key}`,
            meta: { title: system.Title, icon: "fas fa-cubes" }
        }));
}

export function portalRuntimeUrl(base, key, frameId, destination = "") {
    if (!validPortalMountKey(key)) throw new Error("子系统入口无效");
    const url = new URL(base);
    url.search = "";
    url.hash = "";
    url.searchParams.set("mciSubsystem", key);
    url.searchParams.set("frame", frameId);
    if (destination && /^\/(?!\/)[^\r\n]*$/.test(destination) && !destination.includes("\\")) {
        url.hash = destination;
    }
    return url.href;
}

export function portalGatewayBase(apiBase, key) {
    if (!validPortalMountKey(key)) throw new Error("子系统入口无效");
    const url = new URL(apiBase);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash || url.search) {
        throw new Error("子系统 API 地址无效");
    }
    return `${url.href.replace(/\/+$/, "")}/subsystem-api/${key}`;
}

export function installPortalFrameStorage(host) {
    // 同源下的沙箱必须保持 opaque origin。内存 Storage 兼容旧组件，主站 Cookie 与浏览器存储仍受浏览器隔离。
    for (const name of ["localStorage", "sessionStorage"]) {
        const values = new Map();
        const api = {
            get length() { return values.size; },
            key(index) { return Array.from(values.keys())[index] ?? null; },
            getItem(key) { return values.get(String(key)) ?? null; },
            setItem(key, value) { values.set(String(key), String(value)); },
            removeItem(key) { values.delete(String(key)); },
            clear() { values.clear(); }
        };
        Object.defineProperty(host, name, {
            configurable: true,
            value: new Proxy(api, {
                get(target, key) { return Reflect.has(target, key) ? Reflect.get(target, key) : values.get(key); },
                set(target, key, value) { api.setItem(key, value); return true; },
                deleteProperty(target, key) { api.removeItem(key); return true; },
                ownKeys() { return Array.from(values.keys()); },
                getOwnPropertyDescriptor(target, key) {
                    if (values.has(key)) return { configurable: true, enumerable: true, value: values.get(key) };
                    return Object.getOwnPropertyDescriptor(target, key);
                }
            })
        });
    }
    // js-cookie 读取 opaque origin 时会抛出。框架在挂载态使用内存授权，不读取或设置任何真实 Cookie。
    Object.defineProperty(host.document, "cookie", { configurable: true, get: () => "", set: () => {} });
}

export function portalFrameEventMatches(event, childWindow, key, frameId) {
    return event.source === childWindow && event.origin === "null"
        && event.data?.protocol === protocol && event.data.key === key && event.data.frameId === frameId;
}

export function startPortalFrame(host = window) {
    const page = new URL(host.location.href);
    const key = page.searchParams.get("mciSubsystem");
    if (key == null) return Promise.resolve();
    const frameId = page.searchParams.get("frame");
    if (!validPortalMountKey(key) || !/^[a-f0-9]{32}$/.test(frameId || "")
        || host.parent === host || host.origin !== "null") {
        return Promise.reject(new Error("请在主工作台中打开该子系统。"));
    }
    installPortalFrameStorage(host);
    return new Promise((resolve, reject) => {
        const timeout = host.setTimeout(() => {
            host.removeEventListener("message", accept);
            reject(new Error("子系统授权超时，请返回主工作台重试。"));
        }, 20000);
        function accept(event) {
            if (event.source !== host.parent || event.origin !== page.origin
                || event.data?.protocol !== protocol || event.data.key !== key || event.data.frameId !== frameId
                || event.data.type !== "grant") return;
            const { grant, osClient, apiBase, title } = event.data;
            if (!/^mcip1-[A-Za-z0-9_-]{43}$/.test(grant || "") || typeof osClient !== "string"
                || osClient.toLowerCase() !== key || typeof title !== "string") return;
            let targetBase;
            try { targetBase = portalGatewayBase(apiBase, key); } catch { return; }
            if (mounted && (mounted.osClient !== osClient || mounted.apiBase !== targetBase)) return;
            if (!mounted) {
                host.localStorage.setItem("microi.net", JSON.stringify({ Token: grant, OsClient: osClient, ApiBase: targetBase }));
            }
            mounted = Object.freeze({ key, frameId, osClient, apiBase: targetBase,
                assetApiBase: targetBase.slice(0, -(`/subsystem-api/${key}`).length),
                grant, title, parentOrigin: page.origin });
            host.clearTimeout(timeout);
            resolve();
        }
        host.addEventListener("message", accept);
        host.parent.postMessage({ protocol, type: "ready", key, frameId }, page.origin);
    });
}

export function notifyPortalParent(type, detail = {}) {
    if (!mounted) return;
    const { key, frameId, parentOrigin } = mounted;
    window.parent.postMessage({ ...detail, protocol, type, key, frameId }, parentOrigin);
}
