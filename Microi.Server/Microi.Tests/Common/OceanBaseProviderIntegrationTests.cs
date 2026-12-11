using System.Data;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Dos.ORM;
using Dos.ORM.SeedConversion;
using MySql.Data.MySqlClient;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>Explicitly selected remote OceanBase acceptance; never starts a test container or provisions a platform tenant.</summary>
[Collection("TenantContextGlobal")]
[Trait("Category", "FullStack")]
[Trait("Provider", "OceanBase")]
public class OceanBaseProviderIntegrationTests
{
    public static bool HasTarget => !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("MICROI_OCEANBASE_CONNECTION_FILE"));
    private static readonly Lazy<Context> Target = new(Initialize);
    private const string Owner = "microi-oceanbase-20261110-01a1bfff";
    private const string TableName = "microi_ob_acceptance_crud";

    private sealed record Context(DbSession Db, SeedDatabase Seed, JObject Evidence);

    private static Context Initialize()
    {
        var input = JObject.Parse(File.ReadAllText(Environment.GetEnvironmentVariable("MICROI_OCEANBASE_CONNECTION_FILE")!));
        Assert.Equal(Owner, input["Owner"]?.ToString());
        var settings = new MySqlConnectionStringBuilder(input["ConnectionString"]!.ToString());
        Assert.Equal("127.0.0.1", settings.Server);
        Assert.Equal(63965u, settings.Port);
        Assert.Equal("microi_empty", settings.Database);
        var db = new DbSession(null, "OceanBase", settings.ConnectionString);
        var version = db.FromSql("SELECT VERSION()").ToScalar<string>();
        Assert.Contains("OceanBase_CE-v4.3.5", version);
        var selectedVersion = Environment.GetEnvironmentVariable("MICROI_TEST_OCEANBASE_VERSION");
        if (!string.IsNullOrEmpty(selectedVersion))
        {
            // 已选专项在创建夹具表前回读精确版本，独立运行仍使用原有的版本检查。
            var actualVersion = Regex.Match(version, @"OceanBase_CE-v(\d+\.\d+\.\d+(?:\.\d+)?)").Groups[1].Value;
            Assert.Equal(selectedVersion, actualVersion);
        }
        Assert.Equal(90000000L, db.FromSql("SELECT @@SESSION.ob_query_timeout").ToScalar<long>());
        var existing = db.FromSql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='microi_oceanbase_acceptance'").ToScalar<int>();
        if (existing == 0)
        {
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'").ToScalar<int>());
            db.FromSql("CREATE TABLE microi_oceanbase_acceptance (Id int PRIMARY KEY, Owner varchar(100) NOT NULL)").ExecuteNonQuery();
            db.FromSql("INSERT INTO microi_oceanbase_acceptance VALUES (1,@owner)").AddInParameter("owner", Owner).ExecuteNonQuery();
        }
        Assert.Equal(Owner, db.FromSql("SELECT Owner FROM microi_oceanbase_acceptance WHERE Id=1").ToScalar<string>());
        var seedFile = Environment.GetEnvironmentVariable("MICROI_OCEANBASE_SEED_SQL")!;
        var bytes = File.ReadAllBytes(seedFile);
        var sha = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        Assert.Equal(input["SeedSha256"]?.ToString(), sha);
        SeedDatabase seed;
        using (var source = new StreamReader(seedFile)) seed = new MySql57DumpParser().Parse(source);
        var evidenceFile = input["EvidenceFile"]!.ToString();
        var previous = File.Exists(evidenceFile) ? JObject.Parse(File.ReadAllText(evidenceFile)) : new JObject();
        // Reuse only the completed import phase, with the same source SHA and
        // fresh exact row/column/index readback. A failed CRUD test must not
        // cause another complete restoration of an already valid seed.
        var reusable = previous["SeedSha256"]?.ToString() == sha
            && (previous["ImportedBatches"]?.Value<int>() ?? 0) > 0 && SeedMatches(db, seed);
        var batches = previous["ImportedBatches"]?.Value<int>() ?? 0;
        // 已验收的空库可能已进入平台启动升级/API 验收。此后结构或数据变化须定位，
        // 不能把重新选择测试类解释为获准 DROP 并重新还原整个已使用的验收库。
        Assert.False(batches > 0 && !reusable,
            "已完成还原的库发生结构或数据变化；禁止自动整库重建，请核对平台升级/API 验收阶段及原始证据。");
        if (!reusable)
        {
            using var source = new StreamReader(seedFile);
            var completed = input["ResumeAfterBatch"]?.Value<int>() ?? 0;
            using var recovery = completed > 0 ? VerifiedImportRemainder(db, source, input, sha, completed) : null;
            var imported = DatabaseSeedImporter.ImportMySql57(db, recovery ?? (TextReader)source, progress =>
                File.WriteAllText(evidenceFile + ".progress.json", JObject.FromObject(new {
                    progress.Phase, progress.BatchNumber, progress.ExecutedStatementCount,
                    progress.BatchStatementCount, progress.StatementKind,
                    AbsoluteBatch = completed == 0 ? progress.BatchNumber : completed + Math.Max(0, progress.BatchNumber - 2),
                    SeedSha256 = sha, ObservedAt = DateTimeOffset.UtcNow
                }).ToString()));
            batches = completed == 0 ? imported.BatchCount : completed + imported.BatchCount - 2;
        }
        var evidence = new JObject { ["ProviderVersion"] = version, ["SeedSha256"] = sha,
            ["SeedTables"] = seed.Tables.Count, ["SeedRows"] = seed.Inserts.Sum(x => (long)x.Rows.Count),
            ["ImportedBatches"] = batches, ["RestorationReusedAfterReadback"] = reusable };
        File.WriteAllText(evidenceFile, evidence.ToString());
        return new Context(db, seed, evidence);
    }

    private static StringReader VerifiedImportRemainder(DbSession db, TextReader source, JObject input, string sha, int completed)
    {
        // 只恢复已失败的独占验收库：原始失败 TRX、源文件哈希、已提交前缀的全部
        // 表/列/索引/行数及每一个字段值必须同时匹配，不能凭“表已存在”跳过恢复。
        var trxFile = input["ResumeEvidenceTrx"]!.ToString();
        Assert.Equal(input["ResumeTrxSha256"]?.ToString(), Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(trxFile))).ToLowerInvariant());
        var failures = XDocument.Load(trxFile).Descendants().Where(x => x.Name.LocalName == "UnitTestResult" && (string?)x.Attribute("outcome") == "Failed").ToArray();
        Assert.NotEmpty(failures);
        foreach (var failure in failures)
            Assert.Contains("执行 SQL 批次 " + (completed + 1) + "-" + (completed + 1) + " 失败", failure.Value);
        var plan = DatabaseSeedImporter.BuildMySqlExecutionBatches(DatabaseSeedImporter.ReadMySqlStatements(source)).ToArray();
        Assert.InRange(completed, 1, plan.Length - 1);
        Assert.All(plan.Take(completed), b => Assert.Contains(b.StatementKind, new[] { "SET", "DROP", "CREATE", "INSERT" }));
        string Script(IEnumerable<SeedImportBatch> batches) => string.Join(";\n", batches.Select(x => x.Sql.TrimEnd().TrimEnd(';'))) + ";\n";
        var prefix = Script(plan.Take(completed));
        var prefixSeed = new MySql57DumpParser().Parse(new StringReader(prefix));
        Assert.True(SeedMatches(db, prefixSeed), "Committed import prefix differs from the canonical source; refuse partial reuse");
        Assert.Equal(prefixSeed.Tables.Count + 1, db.FromSql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'").ToScalar<int>());
        VerifySeedValues(db, prefixSeed, input["EvidenceFile"]!.ToString() + ".prefix-data-digests.json");
        var proof = new JObject { ["SeedSha256"] = sha, ["CompletedBatchesVerified"] = completed,
            ["PrefixTables"] = prefixSeed.Tables.Count, ["TrxSha256"] = input["ResumeTrxSha256"], ["ObservedAt"] = DateTimeOffset.UtcNow };
        File.WriteAllText(input["EvidenceFile"]!.ToString() + ".partial-recovery.json", proof.ToString());
        // 前缀仅有这两条会话设置；不跳过事务、LOCK、用户变量或程序状态。
        Assert.Equal(2, plan.Take(completed).Count(x => x.StatementKind == "SET"));
        Assert.Equal("SET NAMES utf8mb4", Regex.Replace(plan[0].Sql, @"(?m)^\s*--[^\r\n]*[\r\n]*", "").Trim().TrimEnd(';'));
        Assert.Equal("SET FOREIGN_KEY_CHECKS=0", plan[1].Sql.Trim().TrimEnd(';'));
        return new StringReader(Script(plan.Take(2).Concat(plan.Skip(completed))));
    }

    private static bool SeedMatches(DbSession db, SeedDatabase seed)
    {
        // 批量回读目录并在同一连接上分组计数，减少 SSH 往返；每张表的原断言完整保留。
        using var connection = new MySqlConnection(db.Db.ConnectionString);
        connection.Open(); MySqlSessionCompatibility.ConfigureOceanBase(connection, 90);
        var columns = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var indexes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var counts = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        using var command = connection.CreateCommand(); command.CommandTimeout = 90;
        command.CommandText = "SELECT TABLE_NAME,COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() GROUP BY TABLE_NAME";
        using (var reader = command.ExecuteReader()) while (reader.Read()) columns[reader.GetString(0)] = reader.GetInt32(1);
        command.CommandText = "SELECT DISTINCT TABLE_NAME,INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()";
        using (var reader = command.ExecuteReader()) while (reader.Read()) indexes.Add(reader.GetString(0) + "/" + reader.GetString(1));
        foreach (var table in seed.Tables) Assert.Matches("^[A-Za-z_][A-Za-z0-9_]*$", table.Name);
        foreach (var group in seed.Tables.Chunk(24))
        {
            if (group.Any(table => !columns.ContainsKey(table.Name))) return false;
            command.CommandText = string.Join(" UNION ALL ", group.Select(table => "SELECT '" + table.Name + "',COUNT(*) FROM `" + table.Name + "`"));
            using var reader = command.ExecuteReader();
            while (reader.Read()) counts[reader.GetString(0)] = reader.GetInt64(1);
        }
        foreach (var table in seed.Tables)
        {
            if (counts[table.Name] != seed.Inserts.Where(x => x.Table.Name == table.Name).Sum(x => (long)x.Rows.Count)) return false;
            if (columns[table.Name] != table.Columns.Count) return false;
            if (table.Indexes.Any(index => !indexes.Contains(table.Name + "/" + index.Name))) return false;
        }
        return true;
    }
    private static string NormalizeValue(object? value, string type)
    {
        if (value is null || value == DBNull.Value) return "N";
        if (value is byte[] bytes) return "B" + Convert.ToHexString(bytes);
        if (type is "bit" or "tinyint" or "smallint" or "int" or "bigint" or "decimal")
            return "D" + Convert.ToDecimal(value, CultureInfo.InvariantCulture).ToString("G29", CultureInfo.InvariantCulture);
        if (type is "date" or "datetime" or "timestamp")
            return "T" + Convert.ToDateTime(value, CultureInfo.InvariantCulture).ToString("yyyy-MM-dd HH:mm:ss.ffffff", CultureInfo.InvariantCulture);
        var text = Convert.ToString(value, CultureInfo.InvariantCulture)!;
        return "S" + (type == "char" ? text.TrimEnd(' ') : text);
    }

    private static string RowHash(IEnumerable<string> values)
    {
        var text = string.Concat(values.Select(value => value.Length.ToString(CultureInfo.InvariantCulture) + ":" + value));
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
    }

    [Fact(Skip = "Explicit OceanBase fixture required", SkipUnless = nameof(HasTarget))]
    public void EveryRestoredColumnValue_MatchesTheCanonicalSourceDigest()
    {
        var context = Target.Value;
        var input = JObject.Parse(File.ReadAllText(Environment.GetEnvironmentVariable("MICROI_OCEANBASE_CONNECTION_FILE")!));
        VerifySeedValues(context.Db, context.Seed, input["EvidenceFile"]!.ToString() + ".data-digests.json");
    }

    private static void VerifySeedValues(DbSession db, SeedDatabase seed, string evidenceFile)
    {
        using var connection = new MySqlConnection(db.Db.ConnectionString);
        connection.Open();
        MySqlSessionCompatibility.ConfigureOceanBase(connection, 90);
        var digests = new JObject();
        foreach (var table in seed.Tables)
        {
            var expected = new List<string>();
            var expectedCells = new List<string[]>();
            foreach (var insert in seed.Inserts.Where(x => x.Table.Name == table.Name))
            {
                Assert.Equal(table.Columns.Count, insert.Columns.Count);
                foreach (var row in insert.Rows)
                {
                    var values = table.Columns.Select(column => {
                        var index = insert.Columns.ToList().FindIndex(x => x.Name == column.Name);
                        Assert.True(index >= 0);
                        var value = row[index];
                        object? raw = value.Kind == SeedValueKind.Null ? null : value.Kind == SeedValueKind.Binary
                            ? Convert.FromHexString(value.Value) : value.Value;
                        return NormalizeValue(raw, column.Type.Name);
                    }).ToArray();
                    expectedCells.Add(values);
                    expected.Add(RowHash(values));
                }
            }
            using var command = connection.CreateCommand();
            command.CommandTimeout = 90;
            command.CommandText = "SELECT " + string.Join(",", table.Columns.Select(c => "`" + c.Name + "`")) + " FROM `" + table.Name + "`";
            var actual = new List<string>();
            var actualCells = new List<string[]>();
            using (var reader = command.ExecuteReader())
                while (reader.Read())
                {
                    var values = table.Columns.Select((c, i) => NormalizeValue(reader.GetValue(i), c.Type.Name)).ToArray();
                    actualCells.Add(values); actual.Add(RowHash(values));
                }
            expected.Sort(StringComparer.Ordinal); actual.Sort(StringComparer.Ordinal);
            if (!expected.SequenceEqual(actual))
            {
                // 定位真实数据差异只写字段名、长度和哈希，不把模板中的认证或脚本正文输出到日志。
                var id = table.Columns.ToList().FindIndex(c => c.Name.Equals("Id", StringComparison.OrdinalIgnoreCase));
                var changes = new List<object>();
                if (id >= 0)
                {
                    var before = expectedCells.ToDictionary(row => row[id]);
                    foreach (var row in actualCells)
                        if (before.TryGetValue(row[id], out var old))
                            for (var i = 0; i < row.Length && changes.Count < 20; i++)
                                if (old[i] != row[i]) changes.Add(new { Field = table.Columns[i].Name, Type = table.Columns[i].Type.Name,
                                    KeyHash = RowHash(new[] { row[id] }), ExpectedLength = old[i].Length, ActualLength = row[i].Length,
                                    ExpectedHash = RowHash(new[] { old[i] }), ActualHash = RowHash(new[] { row[i] }) });
                }
                File.WriteAllText(evidenceFile + ".mismatch.json", JObject.FromObject(new {
                    Table = table.Name, ExpectedRows = expected.Count, ActualRows = actual.Count,
                    ExpectedDigest = RowHash(expected), ActualDigest = RowHash(actual), Changes = changes }).ToString());
            }
            Assert.True(expected.SequenceEqual(actual), table.Name + ": complete row-value digest differs from the canonical source");
            digests[table.Name] = RowHash(actual);
        }
        File.WriteAllText(evidenceFile, digests.ToString());
    }

    [Fact(Skip = "Explicit OceanBase fixture required", SkipUnless = nameof(HasTarget))]
    public void CompleteOfficialSaasEmptyDatabase_RestoresEveryTableColumnIndexAndRow()
    {
        var context = Target.Value;
        Assert.True(context.Seed.Tables.Count > 50);
        foreach (var table in context.Seed.Tables)
        {
            Assert.Matches("^[A-Za-z_][A-Za-z0-9_]*$", table.Name);
            var quote = "`" + table.Name + "`";
            var expectedRows = context.Seed.Inserts.Where(x => x.Table.Name == table.Name).Sum(x => (long)x.Rows.Count);
            Assert.Equal(expectedRows, context.Db.FromSql("SELECT COUNT(*) FROM " + quote).ToScalar<long>());
            Assert.Equal(table.Columns.Count, context.Db.FromSql("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@t")
                .AddInParameter("t", table.Name).ToScalar<int>());
            foreach (var index in table.Indexes)
                Assert.True(context.Db.FromSql("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@t AND INDEX_NAME=@i")
                    .AddInParameter("t", table.Name).AddInParameter("i", index.Name).ToScalar<int>() > 0, table.Name + "." + index.Name);
        }
    }

    [Fact(Skip = "Explicit OceanBase fixture required", SkipUnless = nameof(HasTarget))]
    public async Task OrmDdlTypedCrudTransactionsBulkUpsertAndPaging_UseRealOceanBase()
    {
        await VerifyTypedOrmAsync(Target.Value.Db);
    }

    // 还原摘要与启动升级分阶段验收。升级后的库复测 ORM 时复用同一断言，
    // 不再触发 Initialize 中的种子结构比较或整库重建。
    internal static async Task VerifyTypedOrmAsync(DbSession db)
    {
        db.FromSql("DROP TABLE IF EXISTS " + TableName).ExecuteNonQuery();
        var ddl = new MySqlService();
        var result = ddl.AddDiyTable(new DbServiceParam { TableName = TableName, DbSession = db });
        Assert.Equal(1, result.Code);
        try
        {
            foreach (var field in new[] { ("Amount", "decimal(18,4)"), ("Details", "mediumtext"), ("OccurredAt", "datetime(6)") })
            {
                var param = new DbServiceParam { TableName = TableName, FieldName = field.Item1, FieldType = field.Item2, DbSession = db };
                Assert.Equal(1, ddl.AddColumn(param).Code);
                Assert.Equal(1, ddl.AddColumn(param).Code); // actual replay, not a skipped assertion
            }
            var rows = Enumerable.Range(1, 21).Select(i => new AcceptanceRow { Id = "row-" + i, Amount = i + .125m, Details = i == 1 ? null : "中文😀 ' " + i }).ToArray();
            Assert.Equal(21, db.BulkInsert(rows, batchSize: 7));
            rows[0].Amount = 99.625m;
            rows[0].Details = "更新😀";
            Assert.True(await db.UpsertAsync(rows[0]) > 0);
            Assert.Equal(99.625m, db.FromSql("SELECT Amount FROM " + TableName + " WHERE Id=@id").AddInParameter("id", "row-1").ToScalar<decimal>());
            Assert.Equal("更新😀", db.FromSql("SELECT Details FROM " + TableName + " WHERE Id=@id").AddInParameter("id", "row-1").ToScalar<string>());
            var time = new DateTime(2026, 11, 10, 2, 20, 30).AddTicks(1234560);
            db.FromSql("UPDATE " + TableName + " SET OccurredAt=@time,Details=@text WHERE Id=@id")
                .AddInParameter("time", time).AddInParameter("text", "' OR 1=1 --").AddInParameter("id", "row-2").ExecuteNonQuery();
            Assert.Equal(time, db.FromSql("SELECT OccurredAt FROM " + TableName + " WHERE Id='row-2'").ToScalar<DateTime>());
            Assert.Equal(1, db.FromSql("SELECT COUNT(*) FROM " + TableName + " WHERE Details=@text").AddInParameter("text", "' OR 1=1 --").ToScalar<int>());
            using (var tx = db.BeginTransaction())
            {
                tx.FromSql("DELETE FROM " + TableName + " WHERE Id='row-3'").ExecuteNonQuery();
                tx.Rollback();
            }
            Assert.Equal(21, db.FromSql("SELECT COUNT(*) FROM " + TableName).ToScalar<int>());
            Assert.Equal(5, db.FromSql("SELECT Id FROM " + TableName + " ORDER BY Id LIMIT @take OFFSET @skip")
                .AddInParameter("take", 5).AddInParameter("skip", 2).ToList<dynamic>().Count);
            Assert.ThrowsAny<Exception>(() => db.FromSql("INSERT INTO " + TableName + " (Id) VALUES ('row-1')").ExecuteNonQuery());
            Assert.Equal(21, db.FromSql("SELECT COUNT(*) FROM " + TableName).ToScalar<int>());
            Assert.Equal(1, db.FromSql("DELETE FROM " + TableName + " WHERE Id='row-21'").ExecuteNonQuery());
        }
        finally { db.FromSql("DROP TABLE " + TableName).ExecuteNonQuery(); }
    }

    [Table(TableName)]
    private sealed class AcceptanceRow : Entity
    {
        public string Id { get; set; } = "";
        public decimal Amount { get; set; }
        public string? Details { get; set; }
        private static readonly Field IdField = new("Id", TableName, DbType.String, 36, "Id");
        public override Field[] GetFields() => new[] { IdField, new Field("Amount", TableName, DbType.Decimal, 18, "Amount"), new Field("Details", TableName, DbType.String, 0, "Details") };
        public override object[] GetValues() => new object[] { Id, Amount, Details! };
        public override Field[] GetPrimaryKeyFields() => new[] { IdField };
    }
}
