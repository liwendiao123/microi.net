using System.Data;
using System.Reflection;
using Dos.ORM;
using Microsoft.Data.Sqlite;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class DiyLangBackgroundTaskTests
{
    [Theory]
    [InlineData("NULL", "loctek", true)]
    [InlineData("0", "loctek", true)]
    [InlineData("1", "loctek", false)]
    [InlineData("0", "other", false)]
    public void ChangedRowsUpdate_RequiresTheCurrentAuthorizedTarget(
        string currentDeleteState, string currentOwner, bool expected)
    {
        using var connection = new SqliteConnection("Data Source=:memory:");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE diy_lang (Id text primary key, IsDeleted int null, Owner text, vi text);
            INSERT INTO diy_lang VALUES ('row', NULL, 'loctek', 'Số lượng');
            """;
        command.ExecuteNonQuery();
        command.CommandText = "SELECT vi FROM diy_lang WHERE Id='row' AND Owner='loctek' AND (IsDeleted <> 1 OR IsDeleted IS NULL)";
        Assert.Equal("Số lượng", command.ExecuteScalar());
        command.CommandText = "UPDATE diy_lang SET IsDeleted=@deleted, Owner=@owner WHERE Id='row'";
        command.Parameters.AddWithValue("@deleted", currentDeleteState == "NULL" ? DBNull.Value : (object)int.Parse(currentDeleteState));
        command.Parameters.AddWithValue("@owner", currentOwner);
        command.ExecuteNonQuery();
        command.Parameters.Clear();

        var db = new DbSession(new Database(new DiyLangSqliteProvider()));
        var inner = connection.BeginTransaction();
        using var transaction = new SqliteDiyLangTransaction(inner, db);
        command.Transaction = inner;
        var where = "Id=@id AND Owner=@scope AND " + FormEngineExtend.BuildDiyLangDeleteStatePredicate("IsDeleted");
        var updateCalls = 0;
        var affectedRows = FormEngineExtend.ExecuteDiyLangRowUpdate(transaction, "diy_lang", where,
            sql => sql.AddInParameter("id", DbType.String, 36, "row")
                .AddInParameter("scope", DbType.String, 36, "loctek"),
            () =>
            {
                updateCalls++;
                // SQLite counts matching rows. The extra comparison models MySQL changed-row reporting
                // while the unmodified production lock predicate executes against this real SQL table.
                return transaction.FromSql($"UPDATE diy_lang SET vi=@vi WHERE {where} AND vi<>@vi")
                    .AddInParameter("id", DbType.String, 36, "row")
                    .AddInParameter("scope", DbType.String, 36, "loctek")
                    .AddInParameter("vi", DbType.String, 60, expected ? "Số lượng" : "Không được ghi")
                    .ExecuteNonQuery();
            });
        Assert.Equal($"SELECT 1 FROM diy_lang WHERE {where} FOR UPDATE", transaction.LockSql);
        Assert.Equal(expected ? 0 : (int?)null, affectedRows);
        Assert.Equal(expected ? 1 : 0, updateCalls);
        command.CommandText = "SELECT vi FROM diy_lang WHERE Id='row'";
        Assert.Equal("Số lượng", command.ExecuteScalar());
    }

    [Fact]
    public void MatchedRowsUpdate_DoesNotProbeOrAcceptANonMatch()
    {
        Assert.Equal(1, FormEngineExtend.ExecuteDiyLangRowUpdate(null, "unused", "unused",
            _ => throw new InvalidOperationException("Unexpected row probe."), () => 1));
        Assert.Null(FormEngineExtend.ExecuteDiyLangRowUpdate(null, "unused", "unused",
            _ => throw new InvalidOperationException("Unexpected row probe."), () => 0));
    }

    [Theory]
    [InlineData(true, false, false)]
    [InlineData(true, true, true)]
    [InlineData(false, false, false)]
    [InlineData(false, true, true)]
    public void ChangedRowsDetection_UsesTheActiveDriver(bool lightweight, bool changedRows, bool expected)
    {
        var connection = $"Server=localhost;Database=fixture;Use Affected Rows={changedRows}";
        var db = lightweight
            ? Dos.ORM.MySql.MySqlProvider.CreatePlatformSession(connection)
            : new DbSession(DatabaseType.MySql, connection);
        Assert.Equal(expected, FormEngineExtend.UsesDiyLangMySqlChangedRows(db));
    }

    private sealed class SqliteDiyLangTransaction(SqliteTransaction inner, DbSession db) : DbTrans(inner, db)
    {
        internal string? LockSql { get; private set; }

        public override SqlSection FromSql(string sql)
        {
            const string lockClause = " FOR UPDATE";
            if (sql.EndsWith(lockClause, StringComparison.Ordinal))
            {
                LockSql = sql;
                sql = sql[..^lockClause.Length];
            }
            return base.FromSql(sql);
        }
    }

    private sealed class DiyLangSqliteProvider() : DbProvider("Data Source=:memory:", SqliteFactory.Instance, '"', '"', '@')
    {
        public override string RowAutoID => "SELECT last_insert_rowid()";
        public override bool SupportBatch => true;
    }

    [Fact]
    public void LegacyDeleteState_AllowsActiveReadsAndGuardsPrimaryKeyUpdates()
    {
        using var connection = new SqliteConnection("Data Source=:memory:");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE diy_lang (Id text primary key, IsDeleted int null, vi text);
            INSERT INTO diy_lang VALUES ('legacy', NULL, ''), ('normal', 0, ''), ('trash', 1, '');
            """;
        command.ExecuteNonQuery();

        var active = FormEngineExtend.BuildDiyLangDeleteStatePredicate("A.IsDeleted");
        command.CommandText = $"SELECT COUNT(*) FROM diy_lang A WHERE {active}";
        Assert.Equal(2L, command.ExecuteScalar());
        command.CommandText = "SELECT COUNT(*) FROM diy_lang A WHERE "
            + FormEngineExtend.BuildDiyLangDeleteStatePredicate("A.IsDeleted", 0);
        Assert.Equal(2L, command.ExecuteScalar());
        command.CommandText = "SELECT Id FROM diy_lang A WHERE "
            + FormEngineExtend.BuildDiyLangDeleteStatePredicate("A.IsDeleted", 1);
        Assert.Equal("trash", command.ExecuteScalar());

        command.Parameters.AddWithValue("@id", "legacy");
        command.Parameters.AddWithValue("@translation", "Số lượng");
        command.CommandText = $"UPDATE diy_lang AS A SET vi=@translation WHERE Id=@id AND {active}";
        Assert.Equal(1, command.ExecuteNonQuery());
        // 预读成功后若另一请求软删，带状态保护的同一保存不能再改该行。
        command.CommandText = "UPDATE diy_lang SET IsDeleted=1 WHERE Id=@id";
        Assert.Equal(1, command.ExecuteNonQuery());
        command.Parameters["@translation"].Value = "Không được ghi";
        command.CommandText = $"UPDATE diy_lang AS A SET vi=@translation WHERE Id=@id AND {active}";
        Assert.Equal(0, command.ExecuteNonQuery());
        command.CommandText = "SELECT vi FROM diy_lang WHERE Id=@id";
        Assert.Equal("Số lượng", command.ExecuteScalar());
    }

    [Fact]
    public void NativeDiyLangInsert_UsesExplicitActiveState()
    {
        var row = JObject.Parse("""{"Key":"Msg.Test","ZhCN":"测试"}""");
        var now = new DateTime(2026, 12, 8, 14, 0, 0);
        FormEngineExtend.PrepareNativeDiyLangInsert(row, now);
        Assert.Equal("Msg.Test", row.Value<string>("Key"));
        Assert.Equal(0, row.Value<int>("IsDeleted"));
        Assert.Equal(now, row.Value<DateTime>("CreateTime"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void MenuColumnTitles_TranslatePerAliasAndKeepStoredConfiguration(bool serialized)
    {
        var original = JArray.Parse("""
            [
              {"Id":"field","Name":"Amount","Label":"计划数量","AsName":"Planned"},
              {"Id":"field","Name":"Amount","Label":"计划数量","AsName":"Other"},
              {"Id":"field","Name":"Amount","Label":"工单数量"},
              "old-field-id"
            ]
            """);
        var menu = new JObject
        {
            ["Id"] = "test-menu",
            ["SelectFields"] = serialized ? (JToken)original.ToString(Formatting.None) : original
        };
        var columnTitles = FormEngineExtend.GetSysMenuColumnTitles(menu,
            new Dictionary<string, string> { ["field"] = "工单数量" }).ToList();
        Assert.Equal(2, columnTitles.Count);
        Assert.NotEqual(columnTitles[0].Key, columnTitles[1].Key);
        Assert.All(columnTitles, column => Assert.Equal("计划数量", column.SourceText));

        FormEngineExtend.LocalizeSysMenuColumnTitles(menu, (key, text) =>
            key == columnTitles[0].Key ? "Số lượng kế hoạch" : text);
        var localized = menu["SelectFields"] as JArray ?? JArray.Parse(menu["SelectFields"]!.ToString());
        Assert.Equal(serialized, menu["SelectFields"]!.Type == JTokenType.String);
        Assert.Equal("Số lượng kế hoạch", localized[0]["_DisplayLabel"]?.ToString());
        Assert.Equal("计划数量", localized[0]["Label"]?.ToString());
        Assert.Equal("Planned", localized[0]["AsName"]?.ToString());
        Assert.Null(localized[1]["_DisplayLabel"]);
        Assert.Null(original[0]["_DisplayLabel"]);
        Assert.Equal("old-field-id", localized[3].ToString());

        SysMenuConfigurationNormalizer.NormalizeNotShowFieldsForWrite("sys_menu", menu);
        var stored = menu["SelectFields"] as JArray ?? JArray.Parse(menu["SelectFields"]!.ToString());
        Assert.True(JToken.DeepEquals(original, stored));
    }

    [Fact]
    public void MenuColumnTitles_RepeatedReadsDiscardPreviousLanguageWhenThereIsNoCurrentTranslation()
    {
        var menu = JObject.Parse("""
            {"Id":"test-menu","SelectFields":[{"Id":"field","Label":"仓库编号","_DisplayLabel":"Mã kho"}]}
            """);
        FormEngineExtend.LocalizeSysMenuColumnTitles(menu, (_, text) => text);
        Assert.Equal("仓库编号", menu["SelectFields"]![0]!["Label"]?.ToString());
        Assert.Null(menu["SelectFields"]![0]!["_DisplayLabel"]);
    }

    [Fact]
    public void ClientLangSeeds_UseCompactFormRightPanelLabels()
    {
        var source = File.ReadAllText(Path.Combine(
            FindRepositoryRoot(),
            "Microi.Server",
            "Microi.Core",
            "FormEngine",
            "FormEngineLang.cs"));

        Assert.Contains(
            "Key = \"Msg.DataLog\", ZhCN = \"日志\"",
            source,
            StringComparison.Ordinal);
        Assert.Contains(
            "Key = \"Msg.DataComment\", ZhCN = \"评论\"",
            source,
            StringComparison.Ordinal);
        Assert.Contains(
            "Key = \"Msg.DataVersion\", ZhCN = \"版本\"",
            source,
            StringComparison.Ordinal);
    }

    [Fact]
    public void SourceTag_RemovesCallerControlledLogCharacters()
    {
        var value = DiyLangBackgroundTaskService.SanitizeSource(
            "lang init\r\ncredential=unsafe/value",
            "api");

        Assert.Equal("lang-init--credential-unsafe-value", value);
        Assert.DoesNotContain('\r', value);
        Assert.DoesNotContain('\n', value);
        Assert.True(value.Length <= 80);
    }

    [Fact]
    public void DiyLangRowId_IsDeterministicPerTenantAndKey()
    {
        var first = FormEngineExtend.BuildDeterministicDiyLangRowId(
            "Tenant-A",
            "Sys_Menu:example");
        var sameIdentity = FormEngineExtend.BuildDeterministicDiyLangRowId(
            " tenant-a ",
            "sys_menu:EXAMPLE");
        var otherTenant = FormEngineExtend.BuildDeterministicDiyLangRowId(
            "tenant-b",
            "sys_menu:example");
        var otherKey = FormEngineExtend.BuildDeterministicDiyLangRowId(
            "tenant-a",
            "sys_menu:other");

        Assert.Equal(first, sameIdentity);
        Assert.NotEqual(first, otherTenant);
        Assert.NotEqual(first, otherKey);
        Assert.True(Guid.TryParse(first, out _));
    }

    [Fact]
    public void ProviderIdentity_IsStableFingerprintWithoutEndpointOrCredential()
    {
        const string providerKey =
            "libretranslate:https://translate.example.test/translate:credential-value";
        var method = typeof(FormEngineExtend).GetMethod(
            "SafeDiyLangProviderIdentity",
            BindingFlags.Static | BindingFlags.NonPublic);

        Assert.NotNull(method);
        var first = Assert.IsType<string>(method!.Invoke(null, new object?[] { providerKey }));
        var second = Assert.IsType<string>(method.Invoke(null, new object?[] { providerKey }));
        var changedCredential = Assert.IsType<string>(method.Invoke(
            null,
            new object?[]
            {
                "libretranslate:https://translate.example.test/translate:different-credential"
            }));
        var credentialDigest = Convert.ToHexString(
                System.Security.Cryptography.SHA256.HashData(
                    System.Text.Encoding.UTF8.GetBytes("credential-value")))
            .Substring(0, 12)
            .ToLowerInvariant();

        Assert.Equal(first, second);
        Assert.Equal(first, changedCredential);
        Assert.StartsWith("configured:", first, StringComparison.Ordinal);
        Assert.DoesNotContain("translate.example.test", first, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("credential-value", first, StringComparison.Ordinal);
        Assert.DoesNotContain(credentialDigest, first, StringComparison.OrdinalIgnoreCase);
        Assert.Equal("configured:".Length + 12, first.Length);
    }

    [Fact]
    public void ProviderDiagnostics_RedactUrlAndCredentialBeforePersistence()
    {
        const string providerKey =
            "libretranslate:https://translate.example.test/translate:credential-value";
        const string diagnostic =
            "Request https://translate.example.test/translate failed; apiKey=credential-value; provider returned ultra-secret-raw";
        var method = typeof(FormEngineExtend).GetMethod(
            "SanitizeDiyLangDiagnosticText",
            BindingFlags.Static | BindingFlags.NonPublic);

        Assert.NotNull(method);
        var safe = Assert.IsType<string>(method!.Invoke(
            null,
            new object?[] { diagnostic, providerKey, 500, new[] { "ultra-secret-raw" } }));

        Assert.DoesNotContain("translate.example.test", safe, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("credential-value", safe, StringComparison.Ordinal);
        Assert.DoesNotContain("ultra-secret-raw", safe, StringComparison.Ordinal);
        Assert.Contains("[redacted-url]", safe, StringComparison.Ordinal);
        Assert.Contains("[redacted]", safe, StringComparison.Ordinal);
    }

    [Fact]
    public void AllWaitModes_UseDurableTaskWithoutSynchronousFormEngineBypass()
    {
        var root = FindRepositoryRoot();
        var controller = File.ReadAllText(Path.Combine(
            root,
            "Microi.Server",
            "Microi.net.Api",
            "Controllers",
            "FormEngineController.cs"));
        var queueIndex = controller.IndexOf(
            "DiyLangBackgroundTaskService.QueueManualSync(",
            StringComparison.Ordinal);

        Assert.True(queueIndex >= 0);
        Assert.Contains(
            "DiyLangBackgroundTaskService.WaitForCompletionAsync(",
            controller,
            StringComparison.Ordinal);
        Assert.DoesNotContain("QueueDiyLangFullSync(osClient", controller, StringComparison.Ordinal);
        Assert.DoesNotContain("SyncDiyLangFullAsync(osClient", controller, StringComparison.Ordinal);
        Assert.DoesNotContain("RepairMissingDiyLangTranslationsAsync(osClient", controller, StringComparison.Ordinal);
        Assert.DoesNotContain("requestedOsClient", controller, StringComparison.Ordinal);
    }

    [Fact]
    public void NativeWorkerAndStartupProducer_UseDurableTaskPath()
    {
        var root = FindRepositoryRoot();
        var worker = File.ReadAllText(Path.Combine(
            root,
            "Microi.Server",
            "Microi.Core",
            "Runtime",
            "BackgroundTaskService.cs"));
        var startupRuntime = File.ReadAllText(Path.Combine(
            root,
            "Microi.Server",
            "Microi.net",
            "Common",
            "MicroiRuntimeInitializationHostedService.cs"));

        Assert.Contains(
            "DiyLangBackgroundTaskService.WorkerApiEngineKey",
            worker,
            StringComparison.Ordinal);
        Assert.Contains(
            "await DiyLangBackgroundTaskService.RunAsync(",
            worker,
            StringComparison.Ordinal);
        Assert.Contains(
            "DiyLangBackgroundTaskService.QueueStartupRepair(osClient)",
            startupRuntime,
            StringComparison.Ordinal);
        Assert.Contains(
            "启动修复任务投递部分失败",
            startupRuntime,
            StringComparison.Ordinal);
        Assert.DoesNotContain(
            "RepairMissingDiyLangTranslationsAsync(item, \"startup\")",
            startupRuntime,
            StringComparison.Ordinal);
    }

    [Fact]
    public void LanguageMaintenance_IsTenantIsolatedProcessBoundedAndReportsDurableProgress()
    {
        var root = FindRepositoryRoot();
        var formEngine = File.ReadAllText(Path.Combine(
            root,
            "Microi.Server",
            "Microi.Core",
            "FormEngine",
            "FormEngineLang.cs"));
        var worker = File.ReadAllText(Path.Combine(
            root,
            "Microi.Server",
            "Microi.Core",
            "Services",
            "DiyLangBackgroundTaskService.cs"));

        Assert.Contains("DiyLangTenantFullSyncSemaphores", formEngine, StringComparison.Ordinal);
        Assert.Contains("GetDiyLangTenantFullSyncSemaphore(osClient)", formEngine, StringComparison.Ordinal);
        Assert.Contains("DiyLangProcessMaintenanceSemaphore", formEngine, StringComparison.Ordinal);
        Assert.Contains("DiyLangStartupRepairMaxCandidateRows = 200", formEngine, StringComparison.Ordinal);
        Assert.Contains("RepairCandidateLimit", formEngine, StringComparison.Ordinal);
        Assert.Contains("var candidateSql = string.Join(\" OR \", candidatePredicates)", formEngine, StringComparison.Ordinal);
        Assert.Contains("PlaceholderCandidatesIncluded", formEngine, StringComparison.Ordinal);
        Assert.Contains("LOWER(TRIM({field})) LIKE 'diy_table:%'", formEngine, StringComparison.Ordinal);
        Assert.Contains("!startupRepair", formEngine, StringComparison.Ordinal);
        Assert.DoesNotContain("RepairCandidateLimitPerLanguage", formEngine, StringComparison.Ordinal);
        Assert.Contains("EnterDiyLangSyncProgressReporter", worker, StringComparison.Ordinal);
        Assert.Contains("currentWork, totalWork", formEngine, StringComparison.Ordinal);
        Assert.Contains("已合并检查", formEngine, StringComparison.Ordinal);
        Assert.Contains("CoverageDeferred", formEngine, StringComparison.Ordinal);
        Assert.Contains("TimeSpan.FromSeconds(1)", worker, StringComparison.Ordinal);
        Assert.Contains("ClusterConcurrencyKey", worker, StringComparison.Ordinal);
        Assert.Contains("ToString(\"yyyyMMdd\"", worker, StringComparison.Ordinal);
        Assert.DoesNotContain("ToString(\"yyyyMMddHH\"", worker, StringComparison.Ordinal);
    }

    [Fact]
    public void ActiveTaskReuse_RequiresEquivalentOrSupersetSemantics()
    {
        var repair = new Newtonsoft.Json.Linq.JObject
        {
            ["OnlyFillMissing"] = true,
            ["IncludeClientText"] = true,
            ["Force"] = false
        };
        var fullWithoutClientText = new Newtonsoft.Json.Linq.JObject
        {
            ["OnlyFillMissing"] = false,
            ["IncludeClientText"] = false,
            ["Force"] = false
        };
        var forcedFull = new Newtonsoft.Json.Linq.JObject
        {
            ["OnlyFillMissing"] = false,
            ["IncludeClientText"] = true,
            ["Force"] = true
        };

        Assert.False(DiyLangBackgroundTaskService.CanReuseActiveTask(
            repair, true, false, false));
        Assert.True(DiyLangBackgroundTaskService.CanReuseActiveTask(
            forcedFull, true, false, true));
        Assert.False(DiyLangBackgroundTaskService.CanReuseActiveTask(
            fullWithoutClientText, true, false, false));
        Assert.False(DiyLangBackgroundTaskService.CanReuseActiveTask(
            fullWithoutClientText, false, true, false));
    }

    [Fact]
    public void GenericApiEngineEntry_RejectsReservedNativeWorkerKey()
    {
        Assert.True(BackgroundTaskService.IsReservedNativeWorkerKey(
            DiyLangBackgroundTaskService.WorkerApiEngineKey));

        var root = FindRepositoryRoot();
        var atom = File.ReadAllText(Path.Combine(
            root,
            "Microi.Server",
            "Microi.Core",
            "V8Engine",
            "Runtime",
            "V8Method.cs"));
        var worker = File.ReadAllText(Path.Combine(
            root,
            "Microi.Server",
            "Microi.Core",
            "Services",
            "DiyLangBackgroundTaskService.cs"));
        var formEngine = File.ReadAllText(Path.Combine(
            root,
            "Microi.Server",
            "Microi.Core",
            "FormEngine",
            "FormEngineLang.cs"));
        var store = File.ReadAllText(Path.Combine(
            root,
            "Microi.Server",
            "Microi.Core",
            "Runtime",
            "BackgroundTaskStore.cs"));

        Assert.Contains(
            "BackgroundTaskService.IsReservedNativeWorkerKey(apiEngineKey)",
            atom,
            StringComparison.Ordinal);
        Assert.False(File.Exists(Path.Combine(
            root,
            "Microi.Server",
            "Microi.net.Api",
            "Controllers",
            "BackgroundTaskController.cs")));
        Assert.Contains(
            "PlatformAdministratorSecurity.IsCurrentPlatformAdministrator(osClient, trustedUser)",
            worker,
            StringComparison.Ordinal);
        Assert.Contains(
            "[\"OsClient\"] = osClient",
            worker,
            StringComparison.Ordinal);
        Assert.Contains(
            "FormEngineExtend.EnterDiyLangSyncOwnershipGuard(",
            worker,
            StringComparison.Ordinal);
        Assert.Contains(
            "ThrowIfDiyLangSyncOwnershipLost();",
            formEngine,
            StringComparison.Ordinal);
        Assert.Contains(
            "BuildDeterministicDiyLangRowId(osClient, TokenString(row, \"Key\"))",
            formEngine,
            StringComparison.Ordinal);
        Assert.Contains(
            "catch (Exception ex) when (IsDiyLangDuplicateKeyException(ex))",
            formEngine,
            StringComparison.Ordinal);
        Assert.Contains("LeaseExpiresAt>@p4", store, StringComparison.Ordinal);
        Assert.Contains("FencingToken=@p3", store, StringComparison.Ordinal);
    }

    [Fact]
    public void GeneratedInitializeButton_ReportsPersistentTaskId()
    {
        var method = typeof(FormEngineExtend).GetMethod(
            "BuildSysConfigInitLangButtonV8Code",
            BindingFlags.Static | BindingFlags.NonPublic);

        Assert.NotNull(method);
        var script = Assert.IsType<string>(method!.Invoke(null, null));

        Assert.Contains("SyncLangMetadata?Source=sys_config", script, StringComparison.Ordinal);
        Assert.Contains("Wait: false", script, StringComparison.Ordinal);
        Assert.Contains("r.Data.TaskId", script, StringComparison.Ordinal);
        Assert.Contains(
            "持久后台任务队列",
            System.Text.RegularExpressions.Regex.Unescape(script),
            StringComparison.Ordinal);
    }

    [Fact]
    public void SaaSEnginePackage_CarriesDurableInitializeButtonScript()
    {
        var root = FindRepositoryRoot();
        var package = Newtonsoft.Json.Linq.JObject.Parse(File.ReadAllText(Path.Combine(
            root,
            "Microi.Server",
            "OfficialApplications",
            "Resource",
            "app.microi.saas-engine.json")));
        var moreButtons = package.Descendants()
            .OfType<Newtonsoft.Json.Linq.JProperty>()
            .Where(property => property.Name == "MoreBtns")
            .Select(property => property.Value?.ToString())
            .Where(value => value?.Contains("sys-config-init-langs", StringComparison.Ordinal) == true)
            .ToList();

        var resource = Assert.Single(moreButtons);
        var button = Newtonsoft.Json.Linq.JArray.Parse(resource!)
            .OfType<Newtonsoft.Json.Linq.JObject>()
            .Single(item => item["Id"]?.ToString() == "sys-config-init-langs");
        var script = button["V8Code"]?.ToString() ?? "";

        Assert.Contains("r.Data.TaskId", script, StringComparison.Ordinal);
        Assert.Contains(
            "持久后台任务队列",
            System.Text.RegularExpressions.Regex.Unescape(script),
            StringComparison.Ordinal);
    }

    private static string FindRepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null)
        {
            if (Directory.Exists(Path.Combine(directory.FullName, "Microi.Server")))
            {
                return directory.FullName;
            }
            directory = directory.Parent;
        }
        throw new DirectoryNotFoundException("Unable to locate the Microi repository root.");
    }
}
