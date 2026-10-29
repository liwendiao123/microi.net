/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 官方应用：系统日志/监控。Managed；ApiEngineKey: mci-file-resource-public-url
 * 从可信官方源安装、更新或重新安装将恢复本接口；不承载租户个性化代码。
 */
/* Version: v1.2.0
 * 匿名只读公开选择；空 ObjectKeys 仅返回当前公开绑定，不读文件正文或触发复制。
 */
var param = V8.Param || {};
if (param.PublicUrls !== undefined && param.PublicUrls !== null) {
  if (param.ObjectKeys !== undefined || param.FilePathName !== undefined) return { Code: 0, Msg: 'AMBIGUOUS_PUBLIC_RESOURCE_REQUEST' };
  var urls;
  try { urls = JSON.parse(JSON.stringify(param.PublicUrls)); } catch (_) { return { Code: 0, Msg: 'INVALID_PUBLIC_SOURCE_URLS' }; }
  if (!Array.isArray(urls) || urls.length > 100 || urls.some(function (value) {
    return typeof value !== 'string' || value.length > 1600 || value.indexOf('https://') !== 0 || /[\\?#@\x00-\x20\x7f]/.test(value);
  })) return { Code: 0, Msg: 'INVALID_PUBLIC_SOURCE_URLS' };
  // Exact URL is only an identity claim. Native code rechecks registered alias
  // authority; neither this wrapper nor callers can authorize source mappings.
  return V8.Method.GetPublicResourceBackupUrls({ PublicUrls: urls });
}
function validKey(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 1000
    && !/[\\%?#:\x00-\x1f\x7f]/.test(value);
}
if (param.ObjectKeys !== undefined && param.ObjectKeys !== null) {
  if (param.FilePathName !== undefined) return { Code: 0, Msg: 'AMBIGUOUS_PUBLIC_RESOURCE_REQUEST' };
  var keys;
  try { keys = JSON.parse(JSON.stringify(param.ObjectKeys)); } catch (_) { return { Code: 0, Msg: 'INVALID_PUBLIC_OBJECT_KEYS' }; }
  if (!Array.isArray(keys) || keys.length > 100 || keys.some(function (key) { return !validKey(key); }))
    return { Code: 0, Msg: 'INVALID_PUBLIC_OBJECT_KEYS' };
  return V8.Method.GetPublicResourceBackupUrls({ ObjectKeys: keys });
}
var key = String(param.FilePathName || '');
if (!validKey(key)) return { Code: 1, Data: { UseBackup: false } };
return V8.Method.GetPublicResourceBackupUrl({ FilePathName: key });
