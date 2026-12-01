using System;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Microi.net
{
    /// <summary>
    /// Shared sys_apiengine table-event contract for rolling v3/v6 deployments.
    /// v3 Redis expects JSON text and turns a raw dynamic object into
    /// "System.Dynamic.ExpandoObject", which it cannot deserialize later.
    /// </summary>
    internal static class ApiEngineCacheCompatibility
    {
        internal const string Marker = "MICROI_APIENGINE_CACHE_INVALIDATE_V3";
        private const string LegacyJsonMarker = "MICROI_APIENGINE_CACHE_MULTI_ROUTE_V2";
        private const string StockV2Hash = "dc8078c84e799cfb1fdee7d61192db6c1544b32ca37c2b3d8183f13a41c26ecd";
        private const string LegacyMarker = "MICROI_APIENGINE_CACHE_V3_COMPAT_V1";
        internal const string ValidationMarker = "MICROI_APIENGINE_MULTI_ROUTE_VALIDATE_V1";

        internal const string SubmitBeforeServerV8 = @"// MICROI_APIENGINE_MULTI_ROUTE_VALIDATE_V1
/*
 * V8 Event
 * TableKey: sys_apiengine
 * EventType: SubmitBeforeServerV8
 * Version: v1.0.0
 * Function:
 * - 校验 ApiAddress 与“多路由”格式；多路由使用英文分号分隔。
 * - 拒绝同一租户两个启用接口占用相同主路由/多路由，避免缓存覆盖与错调。
 */
if(V8.FormSubmitAction != 'Del'){
  var current = V8.Form || {};
  var primary = String(current.ApiAddress || '').trim();
  var rawRoutes = String(current.ApiRoutes || '');
  var seen = {};
  var routes = [];
  function validateRoute(route){
    if(!route || route.charAt(0) != '/' || route.length > 500
      || route.indexOf('\\') >= 0 || route.indexOf('?') >= 0 || route.indexOf('#') >= 0
      || route.indexOf('\r') >= 0 || route.indexOf('\n') >= 0){
      return '路由[' + route + ']必须以 / 开头、长度不超过500，且不能包含查询串、片段、反斜杠或换行。';
    }
    var segments = route.split('/').filter(function(segment){ return !!segment; });
    for(var segmentIndex = 0; segmentIndex < segments.length; segmentIndex++){
      var segment = segments[segmentIndex];
      if((segment.indexOf('{') >= 0 || segment.indexOf('}') >= 0)
        && !/^\{[A-Za-z][A-Za-z0-9_]{0,63}\}$/.test(segment)){
        return '模板路由[' + route + ']的占位符必须独占完整路径段，并使用 {Name} 格式。';
      }
    }
    return '';
  }
  if(primary){
    var primaryError = validateRoute(primary);
    if(primaryError) return { Code:0, Msg:primaryError };
    seen[primary.toLowerCase()] = true;
  }
  rawRoutes.split(';').forEach(function(value){
    var route = String(value || '').trim();
    if(!route) return;
    var lower = route.toLowerCase();
    if(seen[lower]) return;
    seen[lower] = true;
    routes.push(route);
  });
  if(routes.length > 128) return { Code:0, Msg:'多路由最多允许128个地址。' };
  for(var routeIndex = 0; routeIndex < routes.length; routeIndex++){
    var routeError = validateRoute(routes[routeIndex]);
    if(routeError) return { Code:0, Msg:routeError };
  }
  current.ApiRoutes = routes.join(';');

  var candidates = V8.FormEngine.GetTableData('sys_apiengine', {
    _SelectFields:['Id','ApiEngineKey','ApiAddress','ApiRoutes','IsEnable','IsDeleted'],
    _PageIndex:1,
    _PageSize:100000
  });
  if(candidates && candidates.Code == 1 && candidates.Data){
    for(var rowIndex = 0; rowIndex < candidates.Data.length; rowIndex++){
      var row = candidates.Data[rowIndex];
      if(!row || String(row.Id || '').toLowerCase() == String(current.Id || '').toLowerCase()
        || Number(row.IsEnable || 0) != 1 || Number(row.IsDeleted || 0) == 1) continue;
      var otherAliases = [row.ApiAddress].concat(String(row.ApiRoutes || '').split(';'));
      for(var aliasIndex = 0; aliasIndex < otherAliases.length; aliasIndex++){
        var alias = String(otherAliases[aliasIndex] || '').trim();
        if(alias && seen[alias.toLowerCase()]){
          return { Code:0, Msg:'路由[' + alias + ']已被接口引擎[' + String(row.ApiEngineKey || row.Id) + ']占用。' };
        }
      }
    }
  }
}
";

        private const string RawObjectCacheWritePattern =
            @"V8\.Cache\.Set\((?<key>[^;\r\n]+?),\s*formModel\s*\);";

        private const string JsonFormModelAssignmentPattern =
            @"var\s+formModel\s*=\s*JSON\.stringify\(V8\.Form\)\s*;";

        internal const string SubmitAfterServerV8 = @"// MICROI_APIENGINE_CACHE_INVALIDATE_V3
/*
 * V8 Event
 * TableKey: sys_apiengine
 * EventType: SubmitAfterServerV8
 * Version: v3.0.0
 * Function:
 * - 清理旧节点认识的接口别名，兼容共享 Redis 的滚动发布。
 * - 表单是更新补丁。提交后的完整快照由宿主从主库读取。
 */

var formModel = V8.Form || {};
function aliases(model){
  if(!model) return [];
  var values = [model.Id, model.ApiEngineKey, model.ApiAddress];
  if(model.ApiEngineKey) values.push('/apiengine/' + model.ApiEngineKey);
  return values.concat(String(model.ApiRoutes || '').split(';'));
}
var removed = Object.create(null);
aliases(V8.OldForm).concat(aliases(formModel)).forEach(function(value){
  var alias = String(value || '').trim().toLowerCase();
  if(!alias || removed[alias]) return;
  removed[alias] = true;
  V8.Cache.Remove(`Microi:${V8.OsClient}:FormData:sys_apiengine:${alias}`);
});
";

        /// <summary>
        /// Repairs only the platform-owned cache assignment and leaves any
        /// customer code around it byte-for-byte unchanged.
        /// </summary>
        internal static bool TryUpgradeEvent(string currentCode, out string upgradedCode)
        {
            upgradedCode = currentCode ?? "";
            if (string.IsNullOrWhiteSpace(currentCode)) return false;
            if (currentCode.IndexOf(LegacyMarker, StringComparison.Ordinal) >= 0 || IsStockV2(currentCode))
            {
                upgradedCode = SubmitAfterServerV8;
                return !string.Equals(currentCode, upgradedCode, StringComparison.Ordinal);
            }
            if (currentCode.IndexOf(Marker, StringComparison.Ordinal) >= 0
                || currentCode.IndexOf(LegacyJsonMarker, StringComparison.Ordinal) >= 0)
            {
                return false;
            }
            if (currentCode.IndexOf(
                    "FormData:sys_apiengine",
                    StringComparison.OrdinalIgnoreCase) < 0
                || currentCode.IndexOf(
                    "V8.Cache.Set",
                    StringComparison.Ordinal) < 0)
            {
                return false;
            }

            var formModelIsAlreadyJson = Regex.IsMatch(
                currentCode,
                JsonFormModelAssignmentPattern,
                RegexOptions.CultureInvariant);
            var normalized = formModelIsAlreadyJson
                ? currentCode
                : Regex.Replace(
                    currentCode,
                    RawObjectCacheWritePattern,
                    "V8.Cache.Set(${key}, JSON.stringify(formModel));",
                    RegexOptions.CultureInvariant);
            var hasCompatibleWrite = normalized.IndexOf(
                    "JSON.stringify(formModel)",
                    StringComparison.Ordinal) >= 0
                || formModelIsAlreadyJson;
            if (!hasCompatibleWrite
                || (!formModelIsAlreadyJson
                    && Regex.IsMatch(
                        normalized,
                        RawObjectCacheWritePattern,
                        RegexOptions.CultureInvariant)))
            {
                return false;
            }

            normalized = "// " + LegacyJsonMarker + Environment.NewLine + normalized;

            upgradedCode = normalized;
            return !string.Equals(currentCode, upgradedCode, StringComparison.Ordinal);
        }

        private static bool IsStockV2(string code)
        {
            if (code.IndexOf(LegacyJsonMarker, StringComparison.Ordinal) < 0) return false;
            // 只替换随平台发出的原版脚本。租户定制版继续由运行时快照校验保护。
            using var sha256 = SHA256.Create();
            var normalized = code.Trim().Replace("\r\n", "\n");
            var hash = sha256.ComputeHash(Encoding.UTF8.GetBytes(normalized));
            return string.Equals(BitConverter.ToString(hash).Replace("-", ""), StockV2Hash, StringComparison.OrdinalIgnoreCase);
        }

        internal static bool TryUpgradeValidationEvent(string currentCode, out string upgradedCode)
        {
            currentCode ??= string.Empty;
            if (currentCode.IndexOf(ValidationMarker, StringComparison.Ordinal) >= 0)
            {
                upgradedCode = currentCode;
                return false;
            }

            // 保留租户既有校验逻辑；平台协议块先执行，校验通过后才进入原事件。
            upgradedCode = SubmitBeforeServerV8
                + (string.IsNullOrWhiteSpace(currentCode)
                    ? string.Empty
                    : Environment.NewLine + currentCode);
            return true;
        }
    }
}
