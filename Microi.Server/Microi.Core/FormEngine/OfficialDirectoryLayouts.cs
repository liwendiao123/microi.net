using System;
using System.IO;
using System.Linq;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>只解析 SaaS 包声明的系统角色、部门和账号布局。调用者先校验当前菜单权限。</summary>
    public static class OfficialDirectoryLayouts
    {
        private const string Table = "diy_LeftJoinRightView";
        private static readonly Lazy<JArray> Layouts = new Lazy<JArray>(() =>
        {
            using var stream = typeof(OfficialDirectoryLayouts).Assembly.GetManifestResourceStream("Microi.OfficialDirectoryLayouts.json");
            using var reader = new StreamReader(stream);
            return JArray.Parse(reader.ReadToEnd());
        });

        /// <summary>旧模板的只读兼容，租户自定义、软删除和已占用 Id 均优先。</summary>
        public static JObject ResolveMissing(DbSession db, string menuId)
        {
            var layout = Layouts.Value.OfType<JObject>().SingleOrDefault(x => x.Value<string>("MenuId") == menuId);
            if (layout == null) return null;
            var matches = db.FromSql("SELECT COUNT(*) FROM sys_menu WHERE Id=@menu AND Url=@url AND DiyTableId=@tableId "
                    + "AND ComponentPath=@component AND (IsDeleted=0 OR IsDeleted IS NULL)")
                .AddInParameter("menu", menuId).AddInParameter("url", layout.Value<string>("Url"))
                .AddInParameter("tableId", layout.Value<string>("TableId"))
                .AddInParameter("component", "/diy/left-right/LeftTreeJoinRightForm").ToScalar<int>();
            if (matches != 1) return null;
            var row = (JObject)layout["Config"];
            var existing = db.FromSql("SELECT COUNT(*) FROM " + Table + " WHERE Id=@id OR GuanlianCD LIKE @menu")
                .AddInParameter("id", row.Value<string>("Id")).AddInParameter("menu", "%" + menuId + "%").ToScalar<int>();
            return existing == 0 ? (JObject)row.DeepClone() : null;
        }

        // 只用于新建的官方空库，失败交由原开库事务补偿。自定义备份还原不执行该步骤。
        internal static void RestoreMissing(DbSession db)
        {
            if (!db.TableExists(Table)) return;
            var columns = db.FromSql("SELECT * FROM " + Table + " WHERE 1=0").ToDataTable().Columns;
            foreach (var layout in Layouts.Value.OfType<JObject>())
            {
                var row = ResolveMissing(db, layout.Value<string>("MenuId"));
                if (row == null) continue;
                var fields = row.Properties().Where(p => columns.Contains(p.Name)).ToArray();
                var names = string.Join(",", fields.Select(p => db.Db.DbProvider.BuildTableName(p.Name, null)));
                var parameters = string.Join(",", fields.Select((_, i) => "@p" + i));
                var insert = db.FromSql("INSERT INTO " + Table + " (" + names + ") VALUES (" + parameters + ")");
                for (int i = 0; i < fields.Length; i++) insert.AddInParameter("p" + i, ((JValue)fields[i].Value).Value);
                if (insert.ExecuteNonQuery() != 1) throw new InvalidOperationException("官方空库组织布局恢复失败。");
            }
        }
    }
}
