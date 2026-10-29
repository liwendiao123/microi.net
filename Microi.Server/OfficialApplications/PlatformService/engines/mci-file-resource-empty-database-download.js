/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 官方应用：系统日志/监控。Managed；ApiEngineKey: mci-file-resource-empty-database-download
 * Version: v1.0.1; ResponseType: HTTP; AllowAnonymous: 1; EnableLog: 0
 * 七种官方空库的当前公开副本，只返回地址和完整性元数据，不读取正文或触发复制。
 */
var files = {
    mysql57: 'microi_empty_mysql57.sql.zip', mysql80: 'microi_empty_mysql80.sql.zip',
    sqlserver2022: 'microi_empty_sqlserver2022.sql.zip', oracle19c: 'microi_empty_oracle19c.sql.zip',
    dm8: 'microi_empty_dm8.sql.zip', postgresql17: 'microi_empty_postgresql17.sql.zip',
    kingbasees: 'microi_empty_kingbasees.sql.zip'
};
function reply(status, location, proof) {
    var headers = { 'Cache-Control': 'no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' };
    if (location) headers.Location = location;
    // Integrity metadata stays in the JSON body accepted by the HTTP contract.
    // An unsigned V8 engine cannot emit arbitrary X-* response headers.
    var body = proof ? JSON.stringify({ Sha256: proof.VerifiedSha256, Size: proof.VerifiedSize }) : '';
    return { Code: 1, DataAppend: { HttpResponse: { StatusCode: status, ContentType: 'application/json; charset=utf-8', Body: body, Headers: headers } } };
}
try {
    var p = V8.Param || {}, database = String(p.Database || '');
    var transport = ['Database','OsClient','ApiEngineKey','ApiAddress','_InvokeType','_Lang','_DeviceId','_ClientIP',
        '_RawBody','_HttpMethod','_ContentType','_RouteValues','_RequestMethod','_RequestPath','_RequestScheme',
        '_RequestHost','_RequestPathBase','_RequestApiEngineKey','ClientKey','ActorKey','UserId','UserName','_CurrentUser','TestParam1'];
    for (var name in p) if (transport.indexOf(name) < 0) return reply(400);
    if (String(V8.OsClient || '').toLowerCase() !== 'itdos' || p.OsClient != null && String(p.OsClient).toLowerCase() !== 'itdos') return reply(404);
    if (!Object.prototype.hasOwnProperty.call(files, database)) return reply(404);
    var method = String(p._HttpMethod || p._RequestMethod || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return reply(405);
    var key = 'install/' + files[database], fallback = 'https://static.itdos.com/' + key;
    var result = V8.Method.GetPublicResourceBackupUrls({ ObjectKeys: [key] });
    var d = result && result.Code === 1 && result.Data, b = d && d.Binding, x = d && d.Routes && d.Routes.length === 1 && d.Routes[0];
    if (!d || d.Protocol !== 'GenericPublicResourceRoutes/1' || d.PrivateRoutingSupported !== false || !b ||
        b.StorageOwnerTenant !== 'itdos' || b.PublicBucket !== 'itdos' || b.BackupOrigin !== 'https://hub.microi.net:1120' ||
        !x || x.ObjectKey !== key) return reply(302, fallback);
    if (x.UseBackup !== true) return reply(302, fallback);
    var prefix = b.BackupOrigin + '/itdos/_microi-hotspot/public/v3/itdos/' + x.ResourceId + '/' + x.SourceRevision + '/';
    if (!/^[a-f0-9]{64}$/.test(String(x.ResourceId || '')) || !/^[a-f0-9]{64}$/.test(String(x.SourceRevision || '')) ||
        !/^[a-f0-9]{64}$/.test(String(x.VerifiedSha256 || '')) || !/^[a-f0-9]{64}$/.test(String(b.TargetConfigHash || '')) || x.TargetConfigHash !== b.TargetConfigHash ||
        !(x.VerifiedSize > 0 && x.VerifiedSize <= 2147483648 && Math.floor(x.VerifiedSize) === x.VerifiedSize) ||
        !(Number(x.ExpiresAtUtc) > Math.floor(Date.now()/1000)) || typeof x.Url !== 'string' || x.Url.indexOf(prefix) !== 0 ||
        !/^[a-f0-9]{32}$/.test(x.Url.slice(prefix.length,prefix.length+32)) || x.Url.slice(prefix.length+32) !== '/' + key) return reply(302, fallback);
    return reply(302, x.Url, x);
} catch (_) { return reply(503); }
