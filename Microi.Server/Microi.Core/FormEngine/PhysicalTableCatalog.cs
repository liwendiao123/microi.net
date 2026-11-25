using System;
using System.Collections.Generic;
using System.Linq;
using Dos.ORM;

namespace Microi.net
{
    /// <summary>物理表与表单的身份由所属数据库和表名共同确定；主库兼容历史 null/空字符串。</summary>
    public static class PhysicalTableCatalog
    {
        /// <summary>返回用于判重与锁键的规范数据库标识，不将扩展库名称当作数据库身份。</summary>
        public static string NormalizeDatabaseId(string databaseId) => (databaseId ?? "").Trim().ToLowerInvariant();

        /// <summary>从权威元数据库读取判重所需列；扩展属性 DataBaseId 不在旧生成实体的默认字段集中。</summary>
        public static IReadOnlyList<DiyTable> ReadRegistered(DbSession database) => database.From<DiyTable>()
            .Select(DiyTable._.Id, DiyTable._.Name, DiyTable._.Description, new Field("DataBaseId", "diy_table"), DiyTable._.IsDeleted)
            .Where((DiyTable._.IsDeleted != 1) | DiyTable._.IsDeleted.IsNull()).ToList();

        /// <summary>按数据库投影已加载状态，保留物理名称，拒绝同一物理表的歧义元数据。</summary>
        public static IReadOnlyList<PhysicalTableSummary> Project(
            IEnumerable<string> physicalNames, IEnumerable<DiyTable> forms, string databaseId)
        {
            var identity = NormalizeDatabaseId(databaseId);
            var registered = (forms ?? Enumerable.Empty<DiyTable>())
                .Where(form => form.IsDeleted != 1 && NormalizeDatabaseId(form.DataBaseId) == identity)
                .GroupBy(form => form.Name ?? "", StringComparer.OrdinalIgnoreCase)
                .ToDictionary(group => group.Key, group =>
                {
                    var items = group.ToArray();
                    if (items.Length != 1) throw new InvalidOperationException("同一数据库存在重复的表单表名，请先处理元数据歧义。");
                    return items[0];
                }, StringComparer.OrdinalIgnoreCase);
            return (physicalNames ?? Enumerable.Empty<string>())
                .Where(name => !string.IsNullOrWhiteSpace(name))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .OrderBy(name => name, StringComparer.OrdinalIgnoreCase)
                .Select(name =>
                {
                    registered.TryGetValue(name, out var form);
                    return new PhysicalTableSummary
                    {
                        Name = name, DataBaseId = identity, IsLoaded = form != null,
                        FormId = form?.Id, Description = form?.Description ?? ""
                    };
                }).ToArray();
        }
    }

    /// <summary>无连接串和业务行数据的物理表目录项。</summary>
    public sealed class PhysicalTableSummary
    {
        public string Name { get; set; }
        public string DataBaseId { get; set; }
        public bool IsLoaded { get; set; }
        public string FormId { get; set; }
        public string Description { get; set; }
    }
}
