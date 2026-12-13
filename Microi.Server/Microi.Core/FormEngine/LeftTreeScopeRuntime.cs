using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>
    /// 已授权左右结构的只读后代筛选。这里只返回 Client 管线可见的键，不授予右表权限；
    /// 右表继续使用原 Client FormEngine 的菜单、字段、角色和数据范围交集。
    /// </summary>
    internal static class LeftTreeScopeRuntime
    {
        internal const string EngineKey = "platform-left-tree-scope";
        internal const int PageSize = 100;

        internal static async Task<DosResult> ResolveAsync(string tenant, JObject currentUser, string menuId, string selectedId)
        {
            var engine = MicroiEngine.FormEngine;
            var rightAuthorization = await engine.AuthorizeClientMenuMetadataOperationAsync(Client(tenant, currentUser, menuId)).ConfigureAwait(false);
            if (rightAuthorization?.Code != 1) return rightAuthorization ?? Denied();
            var db = OsClientExtend.GetClient(tenant).Db;
            // 固定元数据表、参数化值；LIKE 只定位候选，实际叶菜单必须精确且唯一，不能子串匹配授权。
            var candidates = db.FromSql("SELECT * FROM diy_LeftJoinRightView WHERE (IsDeleted IS NULL OR IsDeleted=0) AND GuanlianCD LIKE @Menu")
                .AddInParameter("Menu", "%" + menuId + "%").ToList<dynamic>()
                .Select(row => JObject.FromObject((object)row)).Where(row => Leaf(row["GuanlianCD"]) == menuId).ToList();
            if (candidates.Count == 0 && OfficialDirectoryLayouts.ResolveMissing(db, menuId) is JObject fallback)
                candidates.Add(fallback);
            if (candidates.Count != 1) return new DosResult(0, null, "当前菜单的左右结构配置必须唯一。");
            var config = candidates[0];
            if (!Enabled(config["RightLoadDescendants"])) return new DosResult(0, null, "当前左右结构未开启右侧加载子级数据。");
            var leftMenuId = Leaf(config["ShuxingGLCD"]);
            var tableName = Identifier(config["GuanlianBD"]);
            var valueField = Identifier(config["FubiaoGLZD"]);
            var rightField = Identifier(config["ZibiaoGLZD"]);
            var comparison = config["GuanlianPPLJ"]?.ToString();
            if (string.IsNullOrEmpty(leftMenuId) || (comparison != "=" && !string.Equals(comparison, "Like", StringComparison.OrdinalIgnoreCase)))
                return new DosResult(0, null, "后代筛选需要已绑定的左树菜单和等于/包含关系。");
            var leftAuthorization = await engine.AuthorizeClientMenuMetadataOperationAsync(Client(tenant, currentUser, leftMenuId)).ConfigureAwait(false);
            if (leftAuthorization?.Code != 1) return leftAuthorization ?? Denied();
            var menu = await engine.GetSysMenuModel(leftMenuId, tenant).ConfigureAwait(false);
            var tableResult = await engine.GetDiyTable(tableName, tenant).ConfigureAwait(false);
            if (menu?.Code != 1 || tableResult?.Code != 1 || menu.Data == null || tableResult.Data == null) return Denied();
            var leftMenu = JObject.FromObject((object)menu.Data); var table = JObject.FromObject((object)tableResult.Data);
            if (!string.Equals(leftMenu["DiyTableId"]?.ToString(), table["Id"]?.ToString(), StringComparison.OrdinalIgnoreCase)
                || !Enabled(table["IsTree"])) return new DosResult(0, null, "左侧菜单绑定或树表配置不一致。");
            var parentField = Identifier(table["TreeParentField"]?.Type == JTokenType.Null || string.IsNullOrEmpty(table["TreeParentField"]?.ToString())
                ? new JValue("ParentId") : table["TreeParentField"]);
            var fields = await engine.GetDiyField(new DiyFieldParam { OsClient = tenant, TableId = table["Id"].ToString(), IsDeleted = 0, _OnlyRealField = true }).ConfigureAwait(false);
            if (fields?.Code != 1 || fields.Data == null) return Denied();
            var names = fields.Data.Select(field => field["Name"]?.ToString()).Where(name => !string.IsNullOrEmpty(name)).ToHashSet(StringComparer.OrdinalIgnoreCase);
            if (!names.Contains(parentField) || (valueField != "Id" && !names.Contains(valueField))) return new DosResult(0, null, "左树关联字段缺失。");
            var sortField = names.Contains("Sort") ? "Sort" : "Id";
            var rows = await ReadAuthorizedSnapshotAsync(engine, tenant, currentUser, leftMenuId, tableName, parentField, valueField, sortField).ConfigureAwait(false);
            var values = ResolveValues(rows, parentField, valueField, sortField, selectedId);
            return new DosResult(1, new { Protocol = "LeftTreeScope/1", MenuId = menuId, ConfigId = config["Id"]?.ToString(),
                SelectedId = selectedId, IncludeDescendants = true, Values = values, RightField = rightField, Comparison = comparison });
        }

        internal static async Task<List<JObject>> ReadAuthorizedSnapshotAsync(IFormEngine engine, string tenant, JObject user,
            string leftMenuId, string tableName, string parentField, string valueField, string sortField)
        {
            var all = new List<JObject>(); int? count = null;
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (var page = 1; page <= (AuthorizedTreeScope.MaximumSnapshotNodes / PageSize) + 1; page++)
            {
                var query = Client(tenant, user, leftMenuId);
                query.FormEngineKey = tableName; query._PageIndex = page; query._PageSize = PageSize;
                query._SelectFields = new[] { "Id", parentField, valueField, sortField }.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                query._OrderBys = new Dictionary<string, string> { [sortField] = "ASC" };
                if (sortField != "Id") query._OrderBys["Id"] = "ASC";
                // 每页从普通 Client 管线读取。禁止 server/trusted、无分页、角色补集或客户端自报授权快照。
                var result = await engine.GetTableDataAsync(query).ConfigureAwait(false);
                if (result?.Code != 1 || result.Data == null || result.DataCount == null || result.DataCount < 0
                    || result.DataCount > AuthorizedTreeScope.MaximumSnapshotNodes || result.Data.Count > PageSize)
                    throw new InvalidOperationException("AuthorizedTreeSnapshotUnavailable");
                if (count == null) count = result.DataCount;
                if (result.DataCount != count) throw new InvalidOperationException("AuthorizedTreeSnapshotChanged");
                foreach (var item in result.Data)
                {
                    var row = JObject.FromObject((object)item); var id = row["Id"]?.ToString();
                    if (string.IsNullOrWhiteSpace(id) || !seen.Add(id)) throw new InvalidOperationException("AuthorizedTreeDuplicateId");
                    all.Add(row);
                }
                if (all.Count > count) throw new InvalidOperationException("AuthorizedTreeSnapshotChanged");
                if (all.Count == count) return all;
                if (result.Data.Count != PageSize) throw new InvalidOperationException("AuthorizedTreeSnapshotIncomplete");
            }
            throw new InvalidOperationException("AuthorizedTreeSnapshotBudgetExceeded");
        }

        internal static IReadOnlyList<string> ResolveValues(IReadOnlyList<JObject> rows, string parentField, string valueField, string sortField, string selectedId)
        {
            var nodes = new List<AuthorizedTreeNode>(); var values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var row in rows)
            {
                var id = row["Id"]?.ToString(); var value = row[valueField];
                if (row.Property(parentField) == null || (sortField != "Id" && row.Property(sortField) == null)
                    || value == null || (value.Type != JTokenType.String && value.Type != JTokenType.Integer) || string.IsNullOrWhiteSpace(value.ToString())
                    || value.ToString().Length > 200) throw new InvalidOperationException("AuthorizedTreeValueUnavailable");
                decimal sort = 0;
                if (sortField != "Id" && row[sortField] != null && row[sortField].Type != JTokenType.Null
                    && !decimal.TryParse(row[sortField].ToString(), NumberStyles.Number, CultureInfo.InvariantCulture, out sort))
                    throw new InvalidOperationException("AuthorizedTreeSortInvalid");
                nodes.Add(new AuthorizedTreeNode(id, row[parentField]?.Type == JTokenType.Null ? null : row[parentField]?.ToString(), sort));
                if (id == null || !values.TryAdd(id, value.ToString())) throw new InvalidOperationException("AuthorizedTreeDuplicateId");
            }
            return AuthorizedTreeScope.Resolve(nodes, selectedId, true).Select(id => values[id]).Distinct(StringComparer.Ordinal).ToArray();
        }

        private static DiyTableRowParam Client(string tenant, JObject user, string menuId) => new DiyTableRowParam
        { OsClient = tenant, _SysMenuId = menuId, _InvokeType = InvokeType.Client.ToString(), _TrustedServerInvocation = false,
            _CurrentUser = user == null ? null : (JObject)user.DeepClone() };
        internal static bool Enabled(JToken token) => token?.Type == JTokenType.Boolean ? token.Value<bool>() : token?.Type == JTokenType.Integer && token.Value<int>() == 1;
        private static string Identifier(JToken token)
        {
            var text = token?.Type == JTokenType.String ? token.ToString() : "";
            if (!Regex.IsMatch(text, "^[A-Za-z][A-Za-z0-9_]{0,63}$")) throw new InvalidOperationException("LeftTreeIdentifierInvalid");
            return text;
        }
        private static string Leaf(JToken token)
        {
            try { var ids = token is JArray array ? array : JArray.Parse(token?.ToString() ?? "");
                return ids.Count > 0 && ids.All(id => id.Type == JTokenType.String) ? ids.Last.ToString() : null; }
            catch { return null; }
        }
        private static DosResult Denied() => new DosResult(0, null, "当前账号无权读取此左右结构的树范围。");
    }
}
