using System;
using System.Linq;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>只读验证责任应用安装的表、字段和物理索引；登录/改密过程不自动执行 DDL。</summary>
    internal static class PasswordReceiptSchemaRuntime
    {
        internal static void EnsureReady(string tenant)
        {
            var db = OsClientExtend.GetClient(tenant).Db;
            const string tableName = FirstPasswordChangeService.ReceiptTable;
            var tables = db.From<DiyTable>().Where(t => t.Name == tableName && t.IsDeleted != 1).ToList();
            if (tables.Count != 1 || !string.IsNullOrWhiteSpace(tables[0].DataBaseId))
                throw new InvalidOperationException("PasswordReceiptPrimaryMetadataRequired");
            var names = new[] { "RequestId", "UserId", "ChallengeHash", "RequestDigest", "CompletedAt", "NewRevision" };
            var fields = db.From<DiyField>().Where(f => f.TableId == tables[0].Id && f.IsDeleted != 1).ToList();
            if (names.Any(name => fields.Count(f => name.Equals(f.Name, StringComparison.OrdinalIgnoreCase)) != 1))
                throw new InvalidOperationException("PasswordReceiptFieldMetadataIncomplete");
            db.FromSql("SELECT Id,RequestId,UserId,ChallengeHash,RequestDigest,CompletedAt,NewRevision FROM mci_password_change_receipt WHERE 1=0")
                .ToDataTable();
            JArray evidence;
            switch (db.Db.DbProvider.DatabaseType)
            {
                case DatabaseType.MySql:
                    var raw = JArray.FromObject(db.FromSql("SHOW INDEX FROM mci_password_change_receipt").ToList<dynamic>());
                    evidence = new JArray(raw.OfType<JObject>().Select(row => new JObject {
                        ["IndexName"] = row["Key_name"], ["ColumnName"] = row["Column_name"],
                        ["Ordinal"] = row["Seq_in_index"], ["IsUnique"] = row["Non_unique"]?.Value<int>() == 0,
                        ["IsValid"] = true, ["IsFull"] = (row["Sub_part"] == null || row["Sub_part"].Type == JTokenType.Null)
                            && (row["Expression"] == null || row["Expression"].Type == JTokenType.Null)
                    }));
                    break;
                case DatabaseType.SqlServer:
                case DatabaseType.SqlServer9:
                    evidence = JArray.FromObject(db.FromSql(@"SELECT i.name AS IndexName,c.name AS ColumnName,ic.key_ordinal AS Ordinal,
i.is_unique AS IsUnique,CASE WHEN i.is_disabled=0 AND i.is_hypothetical=0 THEN 1 ELSE 0 END AS IsValid,
CASE WHEN i.has_filter=0 THEN 1 ELSE 0 END AS IsFull
FROM sys.indexes i JOIN sys.index_columns ic ON i.object_id=ic.object_id AND i.index_id=ic.index_id
JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
WHERE i.object_id=OBJECT_ID('mci_password_change_receipt') AND ic.is_included_column=0").ToList<dynamic>());
                    break;
                case DatabaseType.PostgreSql:
                    evidence = JArray.FromObject(db.FromSql(@"SELECT ci.relname AS ""IndexName"",a.attname AS ""ColumnName"",k.ord AS ""Ordinal"",
i.indisunique AS ""IsUnique"",(i.indisvalid AND i.indisready) AS ""IsValid"",
(i.indpred IS NULL AND i.indexprs IS NULL) AS ""IsFull""
FROM pg_index i JOIN pg_class ci ON ci.oid=i.indexrelid
JOIN LATERAL unnest(i.indkey) WITH ORDINALITY k(attnum,ord) ON true
LEFT JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
WHERE i.indrelid=to_regclass('mci_password_change_receipt')").ToList<dynamic>());
                    break;
                case DatabaseType.Oracle:
                    evidence = JArray.FromObject(db.FromSql(@"SELECT i.index_name AS ""IndexName"",c.column_name AS ""ColumnName"",c.column_position AS ""Ordinal"",
CASE WHEN i.uniqueness='UNIQUE' THEN 1 ELSE 0 END AS ""IsUnique"",
CASE WHEN i.status='VALID' THEN 1 ELSE 0 END AS ""IsValid"",
CASE WHEN i.index_type='NORMAL' THEN 1 ELSE 0 END AS ""IsFull""
FROM user_indexes i JOIN user_ind_columns c ON c.index_name=i.index_name
WHERE i.table_name='MCI_PASSWORD_CHANGE_RECEIPT'").ToList<dynamic>());
                    break;
                case DatabaseType.Sqlite3:
                    evidence = JArray.FromObject(db.FromSql(@"SELECT il.name AS IndexName,ii.name AS ColumnName,ii.seqno+1 AS Ordinal,
il.[unique] AS IsUnique,1 AS IsValid,CASE WHEN il.partial=0 THEN 1 ELSE 0 END AS IsFull
FROM pragma_index_list('mci_password_change_receipt') il JOIN pragma_index_info(il.name) ii").ToList<dynamic>());
                    break;
                default:
                    // 不用其它厂商的兼容模式猜测索引状态；普通旧账号登录不依赖这张新表。
                    throw new InvalidOperationException("PasswordReceiptIndexProviderNotVerified");
            }
            if (!PasswordReceiptIndexPolicy.HasFullRequestUnique(evidence))
                throw new InvalidOperationException("PasswordReceiptFullUniqueIndexRequired");
        }
    }
}
