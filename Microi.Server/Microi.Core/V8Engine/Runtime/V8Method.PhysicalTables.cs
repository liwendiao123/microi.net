using System;
using System.Linq;
using Dos.Common;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>
        /// 提供固定接口引擎所需的跨提供商结构读取与既有导入原子；连接只从当前租户配置解析。
        /// 搜索、页面编排和提示由接口引擎与微服务负责，不接受客户端 SQL 或连接串。
        /// </summary>
        public DosResult ManagePhysicalTables(dynamic dynamicParam)
        {
            var denied = ResolveTrustedManagedCurrentUser("platform-physical-tables", true, 0, out var tenant, out var user);
            if (denied != null) return denied;
            if (UserAccessKeySecurity.IsSession(user)
                || !PlatformAdministratorSecurity.IsCurrentPlatformAdministrator(tenant, user))
                return new DosResult(1002, null, "只有当前租户有效的平台管理员可以加载物理表。");
            try
            {
                var request = JsonHelper.ToJObject((object)dynamicParam) ?? new JObject();
                var action = request["Action"]?.ToString() ?? "Databases";
                var client = OsClientExtend.GetClient(tenant);
                var database = client.Db;
                var orm = MicroiEngine.ORM(database.Db.DbProvider.DatabaseType);
                var tableName = orm.GetTableName("microi_database");
                var quote = new Func<string, string>(name => database.Db.DbProvider.LeftToken + name + database.Db.DbProvider.RightToken);
                var saved = database.FromSql($"SELECT {string.Join(",", new[] { "Id", "DbName", "DbKey", "DbType" }.Select(quote))} FROM {tableName} WHERE {quote("IsEnable")}=1 AND ({quote("IsDeleted")}=0 OR {quote("IsDeleted")} IS NULL)")
                    .ToList<OsClientDataBase>();
                if (string.Equals(action, "Databases", StringComparison.OrdinalIgnoreCase))
                    return new DosResult(1, new[]
                    {
                        new { Id = "", DbName = "默认主数据库", DbKey = "", DbType = client.OsClientModel["DbType"]?.ToString(), IsDefault = true }
                    }.Concat(saved.Select(item => new { item.Id, item.DbName, item.DbKey, item.DbType, IsDefault = false })).ToArray());

                var databaseId = PhysicalTableCatalog.NormalizeDatabaseId(request["DataBaseId"]?.ToString());
                var extension = databaseId.Length == 0 ? null : saved.SingleOrDefault(item =>
                    string.Equals(item.Id, databaseId, StringComparison.OrdinalIgnoreCase));
                if (databaseId.Length > 0 && extension == null)
                    return new DosResult(0, null, "所选数据库不存在、已禁用或已删除，请刷新数据库清单。");
                var connection = OsClientExtend.GetClientDbSession(client, extension?.Id ?? "");
                var provider = MicroiEngine.ORM(connection.Db.DbProvider.DatabaseType);
                var physical = provider.GetTables(new DbServiceParam { DbSession = connection, OsClient = tenant, DataBaseId = extension?.Id ?? "" });
                if (physical.Code != 1) return new DosResult(0, null, "读取物理表清单失败，请检查数据库连接及结构读取权限。");
                var forms = PhysicalTableCatalog.ReadRegistered(database);
                var catalog = PhysicalTableCatalog.Project(physical.Data, forms, databaseId);
                if (string.Equals(action, "Tables", StringComparison.OrdinalIgnoreCase))
                    return new DosResult(1, catalog);
                var requestedName = request["Name"]?.ToString() ?? "";
                var selected = catalog.SingleOrDefault(item => string.Equals(item.Name, requestedName, StringComparison.OrdinalIgnoreCase));
                if (selected == null) return new DosResult(0, null, "所选物理表已不存在，请刷新表清单。");
                var columns = provider.GetColumns(new DbServiceParam { DbSession = connection, TableName = selected.Name, OsClient = tenant, DataBaseId = extension?.Id ?? "" });
                if (columns.Code != 1) return new DosResult(0, null, "读取物理字段失败，请检查数据库结构读取权限。");
                var schema = columns.Data.Select(column => new
                {
                    Name = column.column_name, Comment = column.column_comment, DataType = column.data_type,
                    NativeType = column.column_type, IsNullable = column.is_nullable, Key = column.column_key,
                    MaximumLength = column.character_maximum_length
                }).ToArray();
                if (string.Equals(action, "Columns", StringComparison.OrdinalIgnoreCase))
                    return new DosResult(1, new { Table = selected, Columns = schema });
                if (!string.Equals(action, "Load", StringComparison.OrdinalIgnoreCase))
                    return new DosResult(0, null, "不支持的物理表操作。");
                if (!string.Equals(request["ConfirmTableName"]?.ToString(), selected.Name, StringComparison.Ordinal))
                    return new DosResult(0, null, "加载确认与所选物理表不一致。");
                if (selected.IsLoaded)
                    return new DosResult(1, new { Id = selected.FormId, selected.Name, selected.DataBaseId, AlreadyLoaded = true });
                return MicroiEngine.FormEngine.LoadNotDiyTableAsync(new
                {
                    Name = selected.Name, DataBaseId = extension?.Id ?? "", DataBaseName = extension?.DbName ?? "",
                    OsClient = tenant, _CurrentUser = user
                }).ConfigureAwait(false).GetAwaiter().GetResult();
            }
            catch (Exception)
            {
                return new DosResult(0, null, "物理表操作失败，请检查数据库连接、结构权限或重复元数据后重试。");
            }
        }
    }
}
