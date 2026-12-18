using System;
using System.Collections.Generic;
using System.Linq;
using Dos.ORM;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>只补充当前日志页中已授权的操作人。姓名快照保留原值，名片及私有头像按当前目录解析。</summary>
    internal static class FormLogOperatorDirectory
    {
        // 头像字段也可能是上传组件的对象或数组。仅保留私有文件键，过滤附加元数据与旧签名。
        private static string AvatarReference(string value)
        {
            var path = value?.Trim();
            if (string.IsNullOrEmpty(path)) return null;
            if (path.StartsWith("{") || path.StartsWith("["))
            {
                JToken token;
                try { token = JToken.Parse(path); }
                catch (JsonException) { return null; }
                if (token is JArray files) token = files.First;
                if (token is not JObject file) return null;
                path = new[] { "Path", "FilePathName", "FilePath" }
                    .Select(key => file.GetValue(key, StringComparison.OrdinalIgnoreCase))
                    .Where(t => t?.Type == JTokenType.String)
                    .Select(t => ((string)t).Trim()).FirstOrDefault(s => s.Length > 0);
            }
            if (string.IsNullOrEmpty(path)) return null;
            var end = path.IndexOfAny(new[] { '?', '#' });
            if (end >= 0) path = path.Substring(0, end);
            if (path.Length == 0 || path.Length > 2048 || path.StartsWith(".") || path.StartsWith("//")
                || path.Contains(':') || path.Contains('\\') || path.StartsWith("{") || path.StartsWith("[")) return null;
            return path;
        }

        internal static void Attach(string osClient, string viewerId, List<JObject> rows)
        {
            if (string.IsNullOrWhiteSpace(osClient) || string.IsNullOrWhiteSpace(viewerId) || rows.Count == 0) return;
            try
            {
                var ids = rows.Select(row => (string)row["UserId"]).Where(id => !string.IsNullOrWhiteSpace(id))
                    .Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                if (ids.Count == 0) return;

                // 同一 OsClient 下可能有多个企业。把查看人并入同一条查询，以主库的 TenantId 划定名片范围。
                var db = OsClientExtend.GetClient(osClient)?.Db;
                if (db == null) return;
                if (!ids.Contains(viewerId, StringComparer.OrdinalIgnoreCase)) ids.Add(viewerId);
                var people = db.From<SysUser>()
                    .Select(SysUser._.Id, SysUser._.TenantId, SysUser._.Name, SysUser._.Account,
                        SysUser._.DeptName, SysUser._.Avatar, SysUser._.RoleIds, SysUser._.State)
                    .Where(person => person.Id.In(ids) && person.IsDeleted != 1).ToList();
                var viewer = people.FirstOrDefault(p => string.Equals(p.Id, viewerId, StringComparison.OrdinalIgnoreCase));
                if (viewer == null || viewer.State != 1) return;
                bool SameTenant(string id) => string.Equals((id ?? "").Trim(), (viewer.TenantId ?? "").Trim(), StringComparison.OrdinalIgnoreCase);
                var authors = people.Where(p => SameTenant(p.TenantId))
                    .ToDictionary(p => p.Id, StringComparer.OrdinalIgnoreCase);
                // 只有实际操作人的角色需要解析。上限 200 条日志，各数据库的 IN 参数预算分别分块。
                var assignments = rows.Select(r => (string)r["UserId"]).Where(id => id != null && authors.ContainsKey(id))
                    .Distinct(StringComparer.OrdinalIgnoreCase).ToDictionary(id => id,
                        id => PlatformAdministratorSecurity.ParseRoleIds(authors[id].RoleIds), StringComparer.OrdinalIgnoreCase);
                var roleNames = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                var allRoles = assignments.Values.SelectMany(r => r).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                for (int i = 0; i < allRoles.Count; i += 500)
                {
                    var keys = allRoles.GetRange(i, Math.Min(500, allRoles.Count - i));
                    var roles = db.From<SysRole>().Select(SysRole._.Id, SysRole._.Name, SysRole._.TenantId)
                        .Where(role => role.Id.In(keys) && role.IsDeleted != 1).ToList();
                    foreach (var role in roles)
                        if (SameTenant(role.TenantId) && !string.IsNullOrWhiteSpace(role.Name)) roleNames[role.Id] = role.Name;
                }

                // 同一人可能连续修改同一张单据。每个用户只解析一次上传字段和角色名。
                var profiles = assignments.ToDictionary(pair => pair.Key, pair =>
                {
                    var person = authors[pair.Key];
                    var profile = new JObject
                    {
                        ["Name"] = person.Name, ["Account"] = person.Account, ["DeptName"] = person.DeptName,
                        ["RoleNames"] = new JArray(pair.Value.Where(roleNames.ContainsKey)
                            .Select(key => roleNames[key]).Distinct(StringComparer.OrdinalIgnoreCase))
                    };
                    return (Card: profile, Avatar: AvatarReference(person.Avatar));
                }, StringComparer.OrdinalIgnoreCase);
                foreach (var row in rows)
                {
                    var id = (string)row["UserId"];
                    if (id == null || !profiles.TryGetValue(id, out var profile)) continue;
                    if (profile.Avatar != null) row["Avatar"] = profile.Avatar;
                    row["OperatorProfile"] = profile.Card;
                }
            }
            catch (Exception ex)
            {
                // 旧库可能缺少人员扩展列。目录异常不影响历史读取，也不把查询正文和个人资料写进错误日志。
                Console.WriteLine($"Microi：[FormLogOperatorDirectory] 操作人资料不可用，保留日志姓名。{ex.GetType().Name}");
            }
        }
    }
}
