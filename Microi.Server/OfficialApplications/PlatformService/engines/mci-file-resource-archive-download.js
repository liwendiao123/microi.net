/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 官方应用：系统日志/监控。Managed；ApiEngineKey: mci-file-resource-archive-download
 * Version: v1.0.0; ResponseType: HTTP; AllowAnonymous: 1; EnableLog: 0
 * 只读精确历史安装包入口。授权版本与云地址由原生主库重算，不收URL/桶/密钥/Ready。
 */
var names = ['SourceTenant', 'AppKey', 'VersionId', 'AssetPath'];
var request = {};
var valid = names.every(function (name) {
    var value = V8.Param[name];
    if (typeof value !== 'string' || !value || value.length > 1000) return false;
    request[name] = value; return true;
});
var selected = valid ? V8.Method.GetHistoricalApplicationAssetUrl(request) : null;
var data = selected && selected.Code === 1 && selected.Data;
var allowed = data && data.AuthorizedPublic === true && typeof data.Url === 'string'
    && /^https:\/\//.test(data.Url) && !/[\r\n]/.test(data.Url);
return { Code: 1, DataAppend: { HttpResponse: {
    StatusCode: allowed ? 302 : 404,
    ContentType: 'text/plain; charset=utf-8',
    Body: allowed ? '' : '该历史下载当前不可用。',
    Headers: allowed ? { Location: data.Url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
        : { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
} } };
