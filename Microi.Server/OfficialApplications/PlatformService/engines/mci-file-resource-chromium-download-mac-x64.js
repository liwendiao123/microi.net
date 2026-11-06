/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 官方应用：系统日志/监控。Managed；官方更新恢复本接口，租户扩展使用独立 Key。
 * ApiEngineKey: mci-file-resource-chromium-download-mac-x64 | Version: v1.1.2
 * ResponseType: HTTP; AllowAnonymous: 1; StopHttp: 0; EnableLog: 0
 * 只处理固定 Chromium 137.0.7151.68；不读取文件正文、不复制、不签发私有地址。
 */
var chromiumPlatform = 'mac-x64';
var chromiumAuthority = {"Contract":"ChromiumThreeOriginBinding/1","Platform":"mac-x64","Tenant":"itdos","ObjectKey":"openclaw/chromium/chrome-mac-x64-137.0.7151.68.zip","PublicBucket":"itdos","PrimaryBase":"https://file.microi.net","BackupOrigin":"https://hub.microi.net:1120","FallbackUrl":"https://itdos.oss-cn-beijing.aliyuncs.com/openclaw/chromium/chrome-mac-x64-137.0.7151.68.zip","Size":168808521,"VerifiedSha256":"d15327182bee2493286f5f0c526ab6efb7888944d6714ffba5b67997e6c1af93","SourceRevision":"253acd73ecaf6b393e90aecde1542cbf9127bf91ec9ec6662f55e1481d78b33b","TargetConfigHash":"d1875e1fe01c3337f78bb5b73e96d90dcb5798cd49938d2afa77277a96f35e78","OriginRulesHash":"eb2a0f49298bb49502d804c3fb3dc37d1a85afe34fc57af34a0dd5c282083b53","EvidenceSha256":"f57c1359aa123848d90d03e03d2653b7236955ef57d276a249a46bfba4cfadc0"}; // CHROMIUM_THREE_AUTHORITY_BINDING_V1
var chromiumSelector = 'https://api.microi.net/apiengine/mci-file-resource-chromium-download-mac-x64--OsClient--iTdos--';
function chromiumReply(status, location) {
    var headers = { 'Cache-Control': 'no-store, max-age=0', Pragma: 'no-cache', 'X-Content-Type-Options': 'nosniff' };
    if (location) headers.Location = location;
    return { Code: 1, DataAppend: { HttpResponse: { StatusCode: status, ContentType: 'text/plain; charset=utf-8', Body: '', Headers: headers } } };
}
function chromiumSafeUrl(value, origin) {
    if (typeof value !== 'string' || value.length > 2048 || value.indexOf(origin + '/') !== 0 ||
        /[%\\?#@\s\u0000-\u0020\u007f]/.test(value) || value.indexOf('/../') >= 0 || value.indexOf('/./') >= 0 ||
        value === chromiumSelector) return false;
    return /^[A-Za-z0-9:/._-]+$/.test(value);
}
try {
    var a = chromiumAuthority, p = V8.Param || {}, tenant = String(V8.OsClient || '').toLowerCase();
    if (tenant !== 'itdos' || !a || a.Contract !== 'ChromiumThreeOriginBinding/1' || a.Platform !== chromiumPlatform || a.Tenant !== tenant ||
        !(Number(a.Size) > 0 && Number(a.Size) <= 2147483648 && Math.floor(Number(a.Size)) === Number(a.Size)) || a.PublicBucket !== 'itdos' || a.PrimaryBase !== 'https://file.microi.net' || a.BackupOrigin !== 'https://hub.microi.net:1120' ||
        !/^[a-f0-9]{64}$/.test(String(a.VerifiedSha256 || '')) || !/^[a-f0-9]{64}$/.test(String(a.SourceRevision || '')) ||
        !/^[a-f0-9]{64}$/.test(String(a.TargetConfigHash || '')) ||
        !/^(?:[A-Za-z0-9_-]+\/)*chromium\/chrome-mac-x64-137\.0\.7151\.68\.zip$/.test(String(a.ObjectKey || '')) ||
        a.FallbackUrl !== 'https://itdos.oss-cn-beijing.aliyuncs.com/' + a.ObjectKey || !chromiumSafeUrl(a.FallbackUrl, 'https://itdos.oss-cn-beijing.aliyuncs.com')) return chromiumReply(503);
    // Host-populated transport fields are not business options. Any URL/key/selection input fails closed.
    var transport = ['OsClient', 'ApiEngineKey', 'ApiAddress', '_InvokeType', '_DeviceId', '_Lang', '_ClientIP',
        '_RawBody', '_HttpMethod', '_ContentType', '_RouteValues', '_RequestMethod', '_RequestPath',
        '_RequestScheme', '_RequestHost', '_RequestPathBase', '_RequestApiEngineKey',
        'ClientKey', 'ActorKey', 'UserId', 'UserName', '_CurrentUser', 'TestParam1'];
    for (var name in p) if (transport.indexOf(name) < 0) return chromiumReply(400);
    if (p.OsClient != null && String(p.OsClient).toLowerCase() !== tenant) return chromiumReply(404);
    var method = String(p._HttpMethod || p._RequestMethod || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return chromiumReply(405);
    var result = V8.Method.GetPublicResourceBackupUrls({ ObjectKeys: [a.ObjectKey] });
    var data = result && result.Code === 1 && result.Data, b = data && data.Binding;
    if (!data || data.Protocol !== 'GenericPublicResourceRoutes/1' || data.PrivateRoutingSupported !== false ||
        !b || b.StorageOwnerTenant !== tenant || b.PrimaryBase !== a.PrimaryBase || b.BackupOrigin !== a.BackupOrigin ||
        b.PublicBucket !== a.PublicBucket || b.TargetConfigHash !== a.TargetConfigHash ||
        !data.Routes || data.Routes.length !== 1 || data.Routes[0].ObjectKey !== a.ObjectKey) return chromiumReply(503);
    var item = data.Routes[0];
    if (item.UseBackup === true) {
        if (item.SourceRevision !== a.SourceRevision || item.VerifiedSha256 !== a.VerifiedSha256 ||
            item.VerifiedSize !== a.Size || !(Number(item.ExpiresAtUtc) > Math.floor(Date.now() / 1000)) ||
            !chromiumSafeUrl(item.Url, a.BackupOrigin) ||
            item.TargetConfigHash !== a.TargetConfigHash || !/^[a-f0-9]{64}$/.test(String(item.ResourceId || '')) ||
            item.Url.indexOf(a.BackupOrigin + '/' + a.PublicBucket + '/_microi-hotspot/public/v3/itdos/' + item.ResourceId + '/' + a.SourceRevision + '/') !== 0 ||
            item.Url.slice(-(a.ObjectKey.length + 1)) !== '/' + a.ObjectKey) return chromiumReply(503);
        var remainder = item.Url.slice((a.BackupOrigin + '/' + a.PublicBucket + '/_microi-hotspot/public/v3/itdos/' + item.ResourceId + '/' + a.SourceRevision + '/').length);
        if (!/^[a-f0-9]{32}$/.test(remainder.slice(0, 32)) || remainder.slice(32) !== '/' + a.ObjectKey) return chromiumReply(503);
        return chromiumReply(302, item.Url);
    }
    // False is not an ACL grant. This unsigned, separately proven public endpoint still enforces source ACL.
    // 两个 CDN 入口都可能有重定向：只回退到已独立验证的固定公共 OSS 源，禁止循环；不签发私有 URL。
    return item.UseBackup === false ? chromiumReply(302, a.FallbackUrl) : chromiumReply(503);
} catch (_) { return chromiumReply(503); }
