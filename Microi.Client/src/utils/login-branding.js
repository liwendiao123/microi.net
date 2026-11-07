const FILE_REFERENCE_KEYS = [
    "Path",
    "path",
    "FilePathName",
    "filePathName",
    "Url",
    "url"
];

export function canonicalPublicBrandingUrl(value) {
    // 只迁移吾码已退役的公开图床；客户HTTP、自建地址、签名URL与特殊端口保持原样。
    // 文件对象/JSON先解包再规范化，不能对整段JSON或客户域名做字符串替换。
    try {
        const url = new URL(value);
        if (url.protocol === 'https:' && url.hostname === 'static.itdos.com' && !url.port
            && !url.username && !url.password && !url.search && !url.hash) {
            url.hostname = 'file.microi.net';
            return url.href;
        }
    } catch { /* 相对HDFS路径继续交给当前租户FileServer解析。 */ }
    return value;
}

function unwrapFileReference(value, depth = 0) {
    if (value == null || depth > 5) return "";

    if (Array.isArray(value)) {
        for (const item of value) {
            const path = unwrapFileReference(item, depth + 1);
            if (path) return path;
        }
        return "";
    }

    if (typeof value === "object") {
        for (const key of FILE_REFERENCE_KEYS) {
            if (Object.prototype.hasOwnProperty.call(value, key)) {
                const path = unwrapFileReference(value[key], depth + 1);
                if (path) return path;
            }
        }
        return "";
    }

    const text = String(value).trim();
    if (!text) return "";

    if (text.startsWith("{") || text.startsWith("[")) {
        try {
            return unwrapFileReference(JSON.parse(text), depth + 1);
        } catch (error) {
            return text;
        }
    }

    return text;
}

/**
 * Resolve SysConfig.SysLogo across Microi's supported file-storage shapes:
 * a Path object, JSON object/array string, absolute URL, app-relative asset,
 * or HDFS path relative to FileServer.
 */
export function resolveLoginResourceUrl(value, getServerPath) {
    const path = unwrapFileReference(value);
    if (!path) return "";

    if (/^(?:https?:|data:|blob:)/i.test(path) || path.startsWith("//") || path.startsWith(".")) {
        return canonicalPublicBrandingUrl(path);
    }

    const storagePath = path.startsWith("/") ? path : `/${path}`;
    if (typeof getServerPath !== "function") return storagePath;

    try {
        return String(getServerPath(storagePath, false) || "").trim();
    } catch (error) {
        return storagePath;
    }
}

export function resolveLoginSystemLogoUrl(value, getServerPath) {
    return resolveLoginResourceUrl(value, getServerPath);
}

/**
 * Resolve the classic sidebar logo without leaking the official Microi brand
 * into a child tenant. Only the official iTdos tenant may use the bundled
 * official asset when SysLogo is empty; every other tenant falls back to its
 * own title initial in the component.
 */
export function resolveSidebarSystemLogoUrl(value, osClient, getServerPath, officialFallback = "") {
    const configured = resolveLoginSystemLogoUrl(value, getServerPath);
    if (configured) return configured;

    return String(osClient || "").trim().toLowerCase() === "itdos"
        ? String(officialFallback || "").trim()
        : "";
}

export function resolveTenantBrandFallbackText(...values) {
    const title = values
        .map((value) => String(value || "").trim())
        .find(Boolean);
    return title ? title.charAt(0).toUpperCase() : "M";
}

export { unwrapFileReference };
