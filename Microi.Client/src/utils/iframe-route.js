const IFRAME_PREFIX = "/iframe/";

function decodeTarget(value) {
    const target = String(value || "");
    // 只解开路由这一层编码。原始 HTTP URL 内的 %26/%2F 属于目标服务参数，不能再次解码。
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(target)) return target;
    try { return decodeURIComponent(target); } catch (_) { return target; }
}

function splitTarget(value) {
    const target = String(value || "").trim();
    // 编码后的 URL 与外层 query/hash 有明确边界；旧版未编码 URL 的 ?/# 则属于嵌入页面。
    const encodedUrl = /^(?:[a-z][a-z0-9+.-]*%3a|%2f)/i.test(target);
    const engineId = /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[0-9a-hjkmnp-tv-z]{26})(?:[?#]|$)/i.test(target);
    const outerIndex = encodedUrl || engineId ? target.search(/[?#]/) : -1;
    return outerIndex < 0 ? [target, ""] : [target.slice(0, outerIndex), target.slice(outerIndex)];
}

export function normalizeIframeRouteUrl(value) {
    if (value == null || value === "") return "";
    const route = String(value).trim();
    const rawTarget = route.startsWith(IFRAME_PREFIX) ? route.slice(IFRAME_PREFIX.length) : route;
    // 保留历史 /iframe/?src=... 入口；src 由 Router 的 query 契约解析，不并入路径。
    if (route.startsWith(IFRAME_PREFIX) && rawTarget.startsWith("?")) return route;
    const [target, suffix] = splitTarget(rawTarget);
    return IFRAME_PREFIX + encodeURIComponent(decodeTarget(target)) + suffix;
}

export function extractIframeRouteUrl(route = {}) {
    const fullPath = String(route.fullPath || "");
    if (fullPath.startsWith(IFRAME_PREFIX)) {
        const rawTarget = fullPath.slice(IFRAME_PREFIX.length);
        if (rawTarget && !rawTarget.startsWith("?")) return decodeTarget(splitTarget(rawTarget)[0]);
    }
    let target = route.params?.Url;
    if (Array.isArray(target)) target = target.join("/");
    // Vue Router 的 params/query 已解码一次；这里只为没有 fullPath 的旧调用保留原值。
    if (target) return String(target);
    const source = Array.isArray(route.query?.src) ? route.query.src[0] : route.query?.src;
    return source ? decodeTarget(source) : "";
}
