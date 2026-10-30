// Application entries only. The native API owns current version, permission,
// Ready receipt and NAS health checks; this helper never constructs a NAS URL.
function cleanBase(value) {
    try {
        const url = new URL(String(value || '').trim());
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
        return url;
    } catch { return null; }
}

function publicOrigin(url) {
    // Existing official public-file alias; never apply this to signed URLs.
    return url.protocol === 'https:' && !url.port && url.hostname === 'static.itdos.com'
        ? 'https://file.microi.net' : url.origin;
}

export function resolvePublicApplicationPreview(value, application, runtime = {}) {
    const original = String(value || '').trim();
    if (!original || !application) return original;
    const tenant = String(runtime.osClient || '').trim();
    const key = String(application.AppKey || '').trim();
    const type = String(application.ApplicationType || '').trim().toLowerCase();
    if (!['1', 'true'].includes(String(application.IsPublic ?? '').trim().toLowerCase())
        || !['web', 'uniapp', 'microservice'].includes(type)
        || !/^[a-z0-9_-]+$/i.test(tenant) || !/^[a-z][a-z0-9_-]{1,79}$/i.test(key)) return original;
    for (const source of [application.OsClient, application.SourceTenant]) {
        if (source && String(source).trim().toLowerCase() !== tenant.toLowerCase()) return original;
    }
    const api = cleanBase(runtime.apiBase);
    if (!api) return original;
    let url;
    try { url = new URL(original); } catch { return original; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    // Query can contain signatures, historical selectors or an explicit storage
    // preference. Keep its exact URL and never reinterpret it as current.
    if (url.search || /\\|%(?:2e|2f|5c)|\/\.{1,2}(?:\/|$)/i.test(original)) return original;
    const file = cleanBase(runtime.fileServer);
    const filePrefix = file?.pathname.replace(/\/+$/, '') || '';
    const projected = `${filePrefix}/${tenant}/micro-app/${key}/index.html`;
    const current = `${api.pathname.replace(/\/+$/, '')}/micro-app/${tenant}/${key}/index.html`;
    const v3 = `${api.pathname.replace(/\/+$/, '')}/micro-app/v3/tenants/${tenant}/kinds/runtime/apps/${key}/assets/index.html`;
    const path = url.pathname.toLowerCase();
    const isProjection = file && publicOrigin(url) === publicOrigin(file) && path === projected.toLowerCase();
    const isApiEntry = url.origin === api.origin && [current, v3].some(item => path === item.toLowerCase());
    // A relative v3 resolver may have been joined to FileServer by old callers.
    const isMisbasedV3 = file && publicOrigin(url) === publicOrigin(file)
        && path === `${filePrefix}/micro-app/v3/tenants/${tenant}/kinds/runtime/apps/${key}/assets/index.html`.toLowerCase();
    const isMisbasedCurrent = file && publicOrigin(url) === publicOrigin(file)
        && path === `${filePrefix}/micro-app/${tenant}/${key}/index.html`.toLowerCase();
    if (!isProjection && !isApiEntry && !isMisbasedV3 && !isMisbasedCurrent) return original;
    url.protocol = api.protocol;
    url.host = api.host;
    url.pathname = `${api.pathname.replace(/\/+$/, '')}/micro-app/${encodeURIComponent(tenant)}/${encodeURIComponent(key)}/index.html`;
    return url.href;
}

export function findInstalledPreviewApplication(application, rows) {
    const normalize = value => String(value || '').trim().toLowerCase();
    const key = normalize(application?.AppKey);
    const appId = normalize(application?.AppId);
    const ids = [application?.Id, application?.StoreId].map(normalize).filter(Boolean);
    const matches = (Array.isArray(rows) ? rows : []).filter(row =>
        (key && key === normalize(row.AppKey))
        || (appId && appId === normalize(row.AppId))
        || ids.includes(normalize(row.Id)));
    return matches.length === 1 ? matches[0] : null;
}

// Keep the existing scalar resolver for exact legacy version previews. It
// rechecks the current signed manifest and returns no route for stale versions.
export function publicApplicationPreviewObjectKey(value, application, runtime = {}) {
    const original = String(value || '').trim();
    const tenant = String(runtime.osClient || '').trim();
    const key = String(application?.AppKey || '').trim();
    if (!application || !['1', 'true'].includes(String(application.IsPublic ?? '').trim().toLowerCase())
        || !['web', 'uniapp', 'microservice'].includes(String(application.ApplicationType || '').trim().toLowerCase())
        || !/^[a-z0-9_-]+$/i.test(tenant) || !/^[a-z][a-z0-9_-]{1,79}$/i.test(key)) return '';
    if ([application.OsClient, application.SourceTenant].some(v => v && String(v).trim().toLowerCase() !== tenant.toLowerCase())) return '';
    const file = cleanBase(runtime.fileServer);
    let url; try { url = new URL(original); } catch { return ''; }
    if (!file || url.username || url.password || url.search || url.hash
        || /\\|%(?:2e|2f|5c)|\/\.{1,2}(?:\/|$)/i.test(original)
        || publicOrigin(url) !== publicOrigin(file)) return '';
    const prefix = `${file.pathname.replace(/\/+$/, '')}/${tenant}/micro-app/${key}/`;
    if (!url.pathname.toLowerCase().startsWith(prefix.toLowerCase())) return '';
    const suffix = url.pathname.slice(prefix.length);
    if (!/^(?:v?\d+(?:\.\d+){1,3}\/)?index\.html$/i.test(suffix)) return '';
    return url.pathname.slice(file.pathname.replace(/\/+$/, '').length).replace(/^\//, '');
}
