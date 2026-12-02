using System.Collections.Concurrent;
using System.Text;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class DiyMessageConcurrencyTests
{
    [Fact]
    public void TenantMessageSnapshots_SupportConcurrentReadersAndWriters()
    {
        var osClient = "test-lang-" + Guid.NewGuid().ToString("N");
        var failures = new ConcurrentQueue<Exception>();
        try
        {
            DiyMessage.ReplaceTenantMessages(osClient, new Dictionary<string, JObject>
            {
                ["Greeting"] = Message("你好", "Hello")
            });

            Parallel.For(0, 200, index =>
            {
                try
                {
                    if ((index & 1) == 0)
                    {
                        DiyMessage.UpsertTenantMessage(
                            osClient,
                            "Key" + index,
                            Message("值" + index, "Value" + index));
                    }
                    else
                    {
                        Assert.Equal("Hello", DiyMessage.GetLang(osClient, "Greeting", "en"));
                        _ = DiyMessage.GetLangBundle(osClient, "en");
                    }
                }
                catch (Exception ex)
                {
                    failures.Enqueue(ex);
                }
            });

            Assert.Empty(failures);
            Assert.True(DiyMessage.Msg.TryGetValue(osClient, out var snapshot));
            Assert.NotNull(snapshot);
            Assert.Equal(101, snapshot.Count);
        }
        finally
        {
            DiyMessage.Msg.TryRemove(osClient, out _);
            DiyMessage.ClearSourceTextCache(osClient);
        }
    }

    [Fact]
    public void UpsertTenantMessage_InvalidatesSourceTextLookupCache()
    {
        var osClient = "test-lang-cache-" + Guid.NewGuid().ToString("N");
        try
        {
            DiyMessage.ReplaceTenantMessages(osClient, new Dictionary<string, JObject>
            {
                ["Greeting"] = Message("你好", "Hello")
            });
            Assert.True(DiyMessage.TryGetLangBySourceText(osClient, "你好", "en", out var oldValue));
            Assert.Equal("Hello", oldValue);

            DiyMessage.UpsertTenantMessage(osClient, "Greeting", Message("你好", "Welcome"));

            Assert.True(DiyMessage.TryGetLangBySourceText(osClient, "你好", "en", out var newValue));
            Assert.Equal("Welcome", newValue);
        }
        finally
        {
            DiyMessage.Msg.TryRemove(osClient, out _);
            DiyMessage.ClearSourceTextCache(osClient);
        }
    }

    [Fact]
    public void CommittedWordEdits_NormalizeColumnsAndReplaceOnlyTheSavedRecord()
    {
        var tenant = "lang-form-" + Guid.NewGuid().ToString("N");
        try
        {
            var original = new Dictionary<string, JObject>
            {
                ["Msg.Original"] = new JObject { ["Id"] = "example", ["ZhCN"] = "生产入库", ["Vi"] = "Cũ" },
                ["Msg.Other"] = new JObject { ["Id"] = "other", ["ZhCN"] = "其它词条", ["Vi"] = "Khác" }
            };
            DiyMessage.ReplaceTenantMessages(tenant, original);
            var snapshotBeforeWrite = DiyMessage.Msg[tenant];
            Assert.True(DiyMessage.TryGetLangBySourceText(tenant, "生产入库", "vi", out var previous));
            Assert.Equal("Cũ", previous);

            // 回读来自旧库的物理列名，像仅提交 Vi 的修改一样使用已提交完整记录。
            var persisted = new JObject
            {
                ["id"] = "example", ["key"] = "Msg.New", ["code"] = "prod-stock",
                ["zhcn"] = "生产入库", ["en"] = "Production receipt", ["vi"] = "Nhập kho",
                ["ignored"] = "数据库中的非词条列"
            };
            var canonical = FormEngineExtend.ProjectDiyLangRuntimeRow(persisted, out var rowCharacters);
            DiyMessage.ApplyCommittedTenantMessage(tenant, "example", canonical);

            Assert.True(rowCharacters > 0);
            Assert.Null(canonical["ignored"]);
            Assert.Null(canonical["vi"]);
            Assert.Equal("Msg.Original", DiyMessage.GetLang(tenant, "Msg.Original", "vi"));
            Assert.Equal("Nhập kho", DiyMessage.GetLang(tenant, "Msg.New", "vi"));
            Assert.Equal("生产入库", DiyMessage.GetLang(tenant, "Msg.New", "cn"));
            Assert.Equal("Production receipt", DiyMessage.GetLang(tenant, "Msg.New", "en"));
            Assert.Equal("prod-stock", DiyMessage.GetLangCode(tenant, "Msg.New"));
            Assert.Equal("Khác", DiyMessage.GetLang(tenant, "Msg.Other", "vi"));
            Assert.True(DiyMessage.TryGetLangBySourceText(tenant, "生产入库", "vi", out var current));
            Assert.Equal("Nhập kho", current);
            Assert.False(DiyMessage.TryReplaceTenantMessages(tenant, snapshotBeforeWrite, original));
            Assert.Equal("Nhập kho", DiyMessage.GetLang(tenant, "Msg.New", "vi"));

            persisted["isdeleted"] = 1;
            DiyMessage.ApplyCommittedTenantMessage(tenant, "example",
                FormEngineExtend.ProjectDiyLangRuntimeRow(persisted, out _));
            Assert.Equal("Msg.New", DiyMessage.GetLang(tenant, "Msg.New", "vi"));
            Assert.Equal("Khác", DiyMessage.GetLang(tenant, "Msg.Other", "vi"));
        }
        finally
        {
            DiyMessage.InvalidateTenantMessages(tenant);
            DiyMessage.Msg.TryRemove(tenant, out _);
        }
    }

    [Theory]
    [InlineData("OfficialApplications", "app.microi.saas-engine.json")]
    [InlineData("Microi.Upgrade", "app.microi.bootstrap.json")]
    public void BuiltInWordHook_RecognizesReleasedCodeAndPreservesOtherHooks(string project, string file)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root != null && !Directory.Exists(Path.Combine(root.FullName, "Microi.Server")))
        {
            root = root.Parent;
        }
        Assert.NotNull(root);
        var package = JObject.Parse(File.ReadAllText(Path.Combine(root.FullName, "Microi.Server", project, "Resource", file)));
        var code = Assert.Single(package["DiyTables"]!.OfType<JObject>(), row => row.Value<string>("Name") == "diy_lang")
            .Value<string>("SubmitAfterServerV8")!;
        var base64 = Convert.ToBase64String(Encoding.Default.GetBytes(code));

        Assert.True(FormEngineExtend.IsBuiltInDiyLangSubmitAfter("DIY_LANG", code));
        Assert.True(FormEngineExtend.IsBuiltInDiyLangSubmitAfter("diy_lang", base64));
        Assert.True(FormEngineExtend.IsBuiltInDiyLangSubmitAfter("diy_lang", "\r\n" + code.ReplaceLineEndings("\r\n")));
        Assert.False(FormEngineExtend.IsBuiltInDiyLangSubmitAfter("other", code));
        Assert.False(FormEngineExtend.IsBuiltInDiyLangSubmitAfter("diy_lang", code + "\nreturn { Code: 0 };"));
    }

    private static JObject Message(string zhCn, string en)
    {
        return JObject.FromObject(new { ZhCN = zhCn, En = en, Code = zhCn });
    }
}
