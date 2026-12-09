using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Dos.Common;
using Dos.ORM;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>在实际表单的授权范围内解析一个已发布组件，不向浏览器开放页面管理表。</summary>
    internal sealed class MicroAppComponentResolver(IFormEngine forms)
    {
        private const int MaximumPageCandidates = 5000;
        private const int MaximumMetadataLength = 64 * 1024;
        private static readonly Regex LegacyPathPattern = new Regex(
            @"^/[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$",
            RegexOptions.Compiled | RegexOptions.CultureInvariant);
        private static readonly Regex RuntimePartPattern = new Regex(
            @"^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$", RegexOptions.Compiled | RegexOptions.CultureInvariant);

        internal sealed record Request(
            string MenuId, string TableId, string FieldId, string RecordId, string ComponentPath,
            TableChildAuthorizationContext ChildAuthorization);

        public async Task<JObject> ResolveAsync(DbSession database, string osClient, JObject currentUser, Request request)
        {
            if (database == null) return null;

            // 先从主库确认菜单和表确实绑定，再复用 FormEngine 的当前身份、角色、字段和子表权限。
            var menu = database.From<SysMenu>()
                .Select(menu => new { menu.Id, menu.DiyTableId })
                .Where(menu => menu.Id == request.MenuId && menu.DiyTableId == request.TableId && menu.IsDeleted != 1)
                .Top(1).First();
            if (menu == null || !SameIdentity(menu.Id, request.MenuId) || !SameIdentity(menu.DiyTableId, request.TableId))
                return null;

            var authorization = new DiyTableRowParam
            {
                OsClient = osClient,
                _CurrentUser = currentUser,
                _InvokeType = InvokeType.Client.ToString(),
                _SysMenuId = menu.Id,
                TableId = menu.DiyTableId,
                _TableChildAuth = request.ChildAuthorization
            };
            var menuAccess = await forms.AuthorizeClientMenuMetadataOperationAsync(authorization);
            if (menuAccess?.Code != 1) return null;
            var tableAccess = await forms.AuthorizeClientTableMetadataOperationAsync(authorization);
            if (tableAccess?.Code != 1) return null;

            var field = database.From<DiyField>()
                .Select(field => new { field.Id, field.Name, field.Visible, field.Config })
                .Where(field => field.Id == request.FieldId && field.TableId == request.TableId && field.IsDeleted != 1)
                .Top(1).First();
            if (field == null || !SameIdentity(field.Id, request.FieldId)) return null;
            var componentPath = GetAuthorizedFieldPath(field, authorization._FieldPermission, request.ComponentPath);
            if (componentPath == null) return null;

            if (!string.IsNullOrEmpty(request.RecordId))
            {
                // 复用列表计数的菜单数据范围和父子关系校验。这里只检查记录是否可达，
                // 避免为加载组件再次读取表单字段或执行数据展示 V8。
                authorization._Where = new[] { new DiyWhere { Name = "Id", Type = "=", Value = request.RecordId } };
                var count = await forms.GetTableDataCountAsync(authorization);
                if (count?.Code != 1 || count.DataCount is not > 0)
                    return null;
            }
            else if ((await forms.AuthorizeClientTableOperationAsync(authorization, "Add"))?.Code != 1)
            {
                // 新增表单没有业务行；缺少 ID 时仍须有原菜单的新增权限。
                return null;
            }

            return ReadPublishedPage(database, componentPath);
        }

        internal static string GetAuthorizedFieldPath(DiyField field, ModuleFieldPermission permissions, string requestedPath)
        {
            if (field == null || field.Visible == 0 || permissions?.Visible(field.Name) == false)
                return null;
            var config = ParseObject(field.Config);
            // 历史表单允许给已有字段附加开发组件，渲染入口同样只要求存在名称与路径。
            if (string.IsNullOrWhiteSpace((string)config?["DevComponentName"])) return null;
            var found = NormalizeLegacyPath((string)config["DevComponentPath"]);
            return found != null && string.Equals(found, NormalizeLegacyPath(requestedPath), StringComparison.OrdinalIgnoreCase)
                ? found : null;
        }

        private static JObject ReadPublishedPage(DbSession database, string componentPath)
        {
            // 兼容存量 RouteMetaJson 的别名格式。先按固定标识缩小候选集合，再解析并精确匹配，
            // 参数值只取已授权的字段，且不作为通配模板或 SQL 语句使用。
            var deleted = new Field("IsDeleted");
            var id = new Field("Id");
            var routeMeta = new Field("RouteMetaJson");
            var pageQuery = database.From("sys_microiservice_page")
                .Select(id, new Field("MicroServiceId"), new Field("MicroServiceKey"), new Field("PageKey"),
                    new Field("PageTitle"), new Field("RoutePath"), new Field("EntryPath"), routeMeta)
                .Where((deleted.IsNull() || deleted == 0)
                       && new Field("IsEnable") == 1
                       && routeMeta.Like("LegacyComponentPath"))
                .OrderBy(id.Asc);
            // SQLite 本地夹具通过 SQL Server 兼容适配器提供读取；循环仍执行同样的硬上限。
            if (database.Db.DbProvider.DatabaseType != DatabaseType.Sqlite3)
                pageQuery.Top(MaximumPageCandidates + 1);
            using var rows = pageQuery.ToDataReader();

            JObject matched = null;
            var candidates = 0;
            while (rows.Read())
            {
                if (++candidates > MaximumPageCandidates) return null;
                var meta = ParseObject(Convert.ToString(rows["RouteMetaJson"]));
                if (!MatchesAlias(meta, componentPath)) continue;
                if (matched != null) return null;
                matched = new JObject
                {
                    ["Id"] = Convert.ToString(rows["Id"]),
                    ["MicroServiceId"] = Convert.ToString(rows["MicroServiceId"]),
                    ["MicroServiceKey"] = Convert.ToString(rows["MicroServiceKey"]),
                    ["PageKey"] = Convert.ToString(rows["PageKey"]),
                    ["PageTitle"] = Convert.ToString(rows["PageTitle"]),
                    ["RoutePath"] = NormalizeRuntimeRoute(Convert.ToString(rows["RoutePath"])),
                    ["EntryPath"] = Convert.ToString(rows["EntryPath"]),
                    ["IsEnable"] = 1
                };
            }
            return matched != null
                && RuntimePartPattern.IsMatch((string)matched["MicroServiceKey"])
                && !string.IsNullOrWhiteSpace((string)matched["MicroServiceId"])
                && !string.IsNullOrWhiteSpace((string)matched["RoutePath"])
                ? matched : null;
        }

        internal static bool MatchesAlias(JObject routeMeta, string componentPath)
        {
            if (routeMeta == null || componentPath == null) return false;
            var nested = routeMeta["meta"] as JObject;
            var aliases = new[] { routeMeta["LegacyComponentPaths"], routeMeta["LegacyComponentPath"],
                nested?["LegacyComponentPaths"], nested?["LegacyComponentPath"] };
            return aliases.SelectMany(ReadAliases).Any(path =>
                string.Equals(NormalizeLegacyPath(path), componentPath, StringComparison.OrdinalIgnoreCase));
        }

        private static IEnumerable<string> ReadAliases(JToken value)
        {
            if (value is JArray values) return values.Where(item => item.Type == JTokenType.String).Values<string>();
            if (value?.Type != JTokenType.String) return Array.Empty<string>();
            var raw = value.Value<string>();
            if (raw.TrimStart().StartsWith("[", StringComparison.Ordinal))
            {
                try { return ReadAliases(JArray.Parse(raw)); }
                catch (JsonException) { return Array.Empty<string>(); }
            }
            return raw.Split(new[] { ',', ';', '\n', '\r' }, StringSplitOptions.RemoveEmptyEntries);
        }

        internal static string NormalizeLegacyPath(string value)
        {
            if (string.IsNullOrWhiteSpace(value) || value.Length > 512) return null;
            var path = value.Trim().Replace('\\', '/').Split('?', '#')[0];
            path = Regex.Replace(path, @"^(?:~/|@/)?/?(?:src/)?views(?=/)|^~/", "", RegexOptions.IgnoreCase);
            path = "/" + path.TrimStart('/');
            path = Regex.Replace(path, "/+", "/").TrimEnd('/');
            path = Regex.Replace(path, @"\.vue$", "", RegexOptions.IgnoreCase);
            path = Regex.Replace(path, @"/index$", "", RegexOptions.IgnoreCase);
            return LegacyPathPattern.IsMatch(path) ? path.ToLowerInvariant() : null;
        }

        internal static string NormalizeRuntimeRoute(string value)
        {
            if (string.IsNullOrWhiteSpace(value) || value.Length > 512) return null;
            var route = value.Trim();
            if (!route.StartsWith("/", StringComparison.Ordinal)) route = "/" + route;
            return route == "/" || LegacyPathPattern.IsMatch(route) ? route : null;
        }

        private static JObject ParseObject(string text)
        {
            if (string.IsNullOrWhiteSpace(text) || text.Length > MaximumMetadataLength) return null;
            try { return JObject.Parse(text); }
            catch (JsonException) { return null; }
        }

        private static bool SameIdentity(string expected, string actual) =>
            string.Equals(expected, actual, StringComparison.OrdinalIgnoreCase);
    }
}
