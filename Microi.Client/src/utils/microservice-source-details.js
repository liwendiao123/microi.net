import { isExplicitlyEnabled } from './framework-presentation.js';
import { parseMicroAppPath, assertMicroAppTenant } from '../router/micro-app-route.js';

export function canInspectMicroserviceSource(user) {
    const level = user?.Level;
    return !isExplicitlyEnabled(user?._AccessKeySession)
        && ['number', 'string'].includes(typeof level)
        && Number.isFinite(Number(level)) && Number(level) >= 9999;
}

export function getMicroserviceSourceTarget(tag = {}, osClient = '') {
    const meta = tag.meta || {};
    const fullPath = String(tag.fullPath || tag.path || '');
    const path = fullPath.split(/[?#]/, 1)[0];
    const isHost = meta.microAppHost === true || meta.OpenType === 'MicroService'
        || meta.ComponentPath === '/micro-app/host' || Boolean(meta.MicroServiceKey || meta.MicroServiceId)
        || path.startsWith('/micro-app/');
    if (!isHost) return null;
    const parsed = parseMicroAppPath(fullPath, { osClient,
        appKeyHint: meta.MicroServiceKey || meta.MsKey || meta.AppKey || '',
        routePathHint: meta.MicroServiceRoutePath || meta.RoutePath || '', format: meta.microAppRouteFormat || 'auto' });
    try { assertMicroAppTenant(parsed, osClient); } catch { return null; }
    const appKey = String(parsed.isTenantScoped ? parsed.appKey : meta.MicroServiceKey || meta.MsKey || meta.AppKey || parsed.appKey || '');
    if (!/^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(appKey)) return null;
    // 右键来源完全来自所选 Tab；显式租户路径继续优先于查询参数和历史菜单元数据。
    return { appKey, routePath: parsed.isTenantScoped ? parsed.routePath || '/' : meta.MicroServiceRoutePath || meta.RoutePath || parsed.routePath || '/',
        version: parsed.version || String(tag.query?.version || tag.query?.v || ''), fullPath,
        title: meta.title || tag.title || appKey, osClient };
}

export async function loadMicroserviceSourceDetails(target, readRuntime, context = {}) {
    const result = await readRuntime({ OsClient: target.osClient, AppKey: target.appKey,
        Version: target.version, RoutePath: target.routePath, RequirePage: false, IncludePageMetadata: true });
    if (Number(result?.Code) !== 1) throw new Error(result?.Msg || '无法读取微服务详情');
    const runtime = result.Data || {};
    let metadata = runtime;
    if (!runtime.Page && target.routePath) {
        // 老后端可能忽略 IncludePageMetadata；和菜单宿主一样只读补取页面，不能改为读取当前页。
        try {
            const pageResult = await readRuntime({ OsClient: target.osClient, AppKey: target.appKey,
                Version: target.version, RoutePath: target.routePath, RequirePage: true });
            if (Number(pageResult?.Code) === 1 && pageResult.Data?.Page) metadata = pageResult.Data;
        } catch { /* 辅助页面元数据失败时保留已验证的运行坐标。 */ }
    }
    const page = metadata.Page || runtime.Page || {};
    let routeMeta = page.RouteMetaJson || page.RouteMeta || {};
    if (typeof routeMeta === 'string') { try { routeMeta = JSON.parse(routeMeta); } catch { routeMeta = {}; } }
    const cached = (context.runtimeEntries || []).find(item => item.routeFullPath === target.fullPath && item.appKey === target.appKey);
    // 只投影与来源胶囊相同的描述字段，绝不转交 Resolve 的完整响应或会话对象。
    return { appName: target.title, appKey: target.appKey, pageKey: page.PageKey || '', routePath: target.routePath,
        frameworkRoute: target.fullPath, sourceFile: page.SourceFile || routeMeta.SourceFile || routeMeta.sourceFile || '',
        privateSourcePath: metadata.PrivateSourcePath || metadata.Application?.PrivateSourcePath || runtime.PrivateSourcePath || runtime.Application?.PrivateSourcePath || '',
        version: runtime.Version || target.version, entryUrl: (target.version && runtime.VersionedEntryUrl) || runtime.EntryUrl || '',
        publishStatus: runtime.PublishStatus || '', assetSource: runtime.AssetSource || runtime.StorageMode || '',
        mountState: cached?.state || 'not-mounted', apiBase: context.apiBase || '', osClient: target.osClient };
}
