using System;
using System.Collections.Generic;
using System.Linq;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>解析当前用户在指定模块实际获授的按钮。传入按钮标识时，未授权直接失败。</summary>
        public DosResult ResolveModuleActions(string menuId, string moduleKey, string buttonId)
        {
            var denied = ResolveTrustedManagedCurrentUser("platform-module-actions", true, 0, out var tenant, out var user);
            if (denied != null) return denied;
            try
            {
                menuId = menuId?.Trim() ?? "";
                moduleKey = moduleKey?.Trim() ?? "";
                if ((menuId.Length == 0 && moduleKey.Length == 0) || menuId.Length > 128 ||
                    moduleKey.Length > 128 || buttonId?.Length > 128)
                    return new DosResult(0, null, "请指定有效的菜单或模块标识。");

                // 共享 FormEngine 的禁用、角色撤销及版本失效语义。禁止信任浏览器或 V8.Param 提供的用户声明。
                var snapshot = MicroiEngine.FormEngine.GetUserAuthorizationSnapshotAsync(tenant, user)
                    .ConfigureAwait(false).GetAwaiter().GetResult();
                if (snapshot?.IsActiveUser != true) return ModuleActionDenied();
                var db = OsClientExtend.GetClient(tenant).Db;
                var sql = "SELECT Id, ModuleEngineKey, DiyTableId, MoreBtns, PageBtns, FormBtns, BatchSelectMoreBtns, ExportMoreBtns " +
                    "FROM sys_menu WHERE (IsDeleted IS NULL OR IsDeleted=0) AND " +
                    (menuId.Length > 0 ? "Id=@lookup" : "ModuleEngineKey=@lookup");
                var matches = db.FromSql(sql).AddInParameter("lookup", menuId.Length > 0 ? menuId : moduleKey)
                    .ToList<dynamic>();
                if (matches.Count != 1) return ModuleActionDenied();
                var menu = JObject.FromObject((object)matches[0]);
                if (moduleKey.Length > 0 && !string.Equals(moduleKey, (string)menu["ModuleEngineKey"], StringComparison.OrdinalIgnoreCase))
                    return ModuleActionDenied();
                return ProjectModuleActions(menu, snapshot, buttonId);
            }
            catch
            {
                return new DosResult(0, null, "模块按钮配置或权限读取失败，请检查模块设计。");
            }
        }

        private static DosResult ModuleActionDenied() => new DosResult(0, null, "当前账号无权访问该模块或操作。");

        internal static DosResult ProjectModuleActions(JObject menu, FormEngineAuthorizationSnapshot snapshot, string buttonId)
        {
            string id = (string)menu["Id"];
            if (string.IsNullOrWhiteSpace(id) || snapshot?.IsActiveUser != true) return ModuleActionDenied();
            bool admin = snapshot.UserLevel >= DiyCommon.MaxRoleLevel;
            var granted = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var limit in snapshot.RoleLimits)
            {
                if (!string.Equals(limit.Type, "Menu", StringComparison.OrdinalIgnoreCase) ||
                    !string.Equals(limit.FkId, id, StringComparison.OrdinalIgnoreCase) ||
                    !snapshot.EffectiveRoleIds.Contains(limit.RoleId, StringComparer.OrdinalIgnoreCase) ||
                    string.IsNullOrWhiteSpace(limit.Permission)) continue;
                try
                {
                    foreach (var token in JArray.Parse(limit.Permission))
                        if (token.Type == JTokenType.String) granted.Add((string)token);
                }
                catch (Newtonsoft.Json.JsonException) { /* 异常权限记录不产生授权。 */ }
            }
            if (!admin && !granted.Contains("Read")) return ModuleActionDenied();

            // 角色权限按菜单下的 Id 保存。重复 Id 或与内置 CRUD 同名会把不同操作合并授权。
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                { "Read", "Add", "Edit", "Del", "Import", "Export", "Insert", "Update", "Delete" };
            var buttons = new JArray();
            foreach (string group in new[] { "PageBtns", "MoreBtns", "BatchSelectMoreBtns", "FormBtns", "ExportMoreBtns" })
            {
                var raw = menu[group]?.ToString();
                if (string.IsNullOrWhiteSpace(raw) || raw == "null") continue;
                foreach (var button in JArray.Parse(raw).OfType<JObject>())
                {
                    string key = (string)button["Id"];
                    if (string.IsNullOrWhiteSpace(key)) continue;
                    if (!seen.Add(key)) return new DosResult(0, null, "请为模块内每个按钮配置唯一的操作标识。");
                    if (!admin && !granted.Contains(key)) continue;
                    if (!string.IsNullOrEmpty(buttonId) && !string.Equals(key, buttonId, StringComparison.OrdinalIgnoreCase)) continue;
                    buttons.Add(new JObject
                    {
                        ["Id"] = key, ["Group"] = group, ["Name"] = button["Name"], ["Icon"] = button["Icon"],
                        ["IsVisible"] = button["IsVisible"], ["V8CodeShow"] = button["V8CodeShow"], ["V8Code"] = button["V8Code"]
                    });
                }
            }
            if (!string.IsNullOrEmpty(buttonId) && buttons.Count == 0) return ModuleActionDenied();
            return new DosResult(1, new JObject
            {
                ["SysMenuId"] = id, ["ModuleEngineKey"] = menu["ModuleEngineKey"],
                ["DiyTableId"] = menu["DiyTableId"], ["Buttons"] = buttons
            });
        }
    }
}
