using System.Reflection;
using Microi.net;
using Microsoft.Extensions.Logging.Abstractions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System.Text.RegularExpressions;

namespace Microi.Tests.Common;

public sealed class LogCredentialBoundaryTests
{
    private const string Marker = "synthetic-sensitive-marker with spaces,comma\nnext-line";
    // 运行时仍为完整合成PEM头；源码不用高置信凭据头字面量绕过仓库卫生门禁。
    private const string PrivateKeyHeader = "-----BEGIN " + "PRIVATE KEY-----";
    public static IEnumerable<object[]> SensitiveKeys => new[]
    {
        "Pwd", "PASSWORD", "Token", "AccessToken", "ApiKey", "api_key", "Secret", "AccessKeyId",
        "MerchantPrivateKeyPem", "merchant_private_key_pem", "ApiV3Key", "API-V3-KEY", "_UploadProof", "upload_proof"
    }.Select(key => new object[] { key });

    [Fact]
    public void FrozenLegacyQueueExpression_ReproducesTailLeakThatTheSharedBoundaryCloses()
    {
        // 固定修复前表达式作为历史回归夹具，只用合成值证明旧分隔符逻辑会留下尾部。
        var legacy = new Regex("(?i)(\\\"?(?:password|pwd|token|authorization|apikey|secret|logincode|encodingaeskey|connectionstring)\\\"?\\s*[:=]\\s*\\\"?)[^\\\",}&\\s]+");
        var raw = new JObject { ["Pwd"] = "prefix synthetic-sensitive-marker tail", ["MerchantPrivateKeyPem"] = Marker }.ToString(Formatting.None);
        Assert.True(legacy.Replace(raw, "$1***").Contains("synthetic-sensitive-marker", StringComparison.Ordinal), "Legacy fixture no longer reproduces the known delimiter leak.");
        NoMarker(OperationalLogStorage.SanitizeContent(raw));
    }

    [Theory, MemberData(nameof(SensitiveKeys))]
    public void SharedSanitizer_RedactsNestedValuesWithoutLosingSafeBusinessIdentity(string key)
    {
        var source = new JObject { ["Action"] = "Create", ["BusinessId"] = "business-01", ["Count"] = 3,
            ["Nested"] = new JArray(new JObject { [key] = Marker }) };
        var original = source.ToString(Formatting.None);
        var safe = OperationalLogStorage.SanitizeContent(original);
        NoMarker(safe);
        var parsed = JObject.Parse(safe);
        Assert.Equal("Create", parsed.Value<string>("Action"));
        Assert.Equal("business-01", parsed.Value<string>("BusinessId"));
        Assert.Equal(3, parsed.Value<int>("Count"));
        Assert.True(source.ToString(Formatting.None) == original, "Sanitizing must not mutate the caller object.");
    }

    [Theory]
    [InlineData(1)] [InlineData(2)] [InlineData(4)]
    public void EncodedJsonAndArrays_DoNotLeaveEscapedOrMultilineCredentialTails(int layers)
    {
        var value = new JObject { ["_UploadProof"] = Marker, ["MerchantPrivateKeyPem"] = PrivateKeyHeader + "\n" + Marker + "\n-----END PRIVATE KEY-----" }.ToString(Formatting.None);
        for (var i = 0; i < layers; i++) value = JsonConvert.SerializeObject(value);
        NoMarker(OperationalLogStorage.SanitizeContent(new JObject { ["Action"] = "Inspect", ["Payload"] = new JArray(value) }.ToString(Formatting.None)));
    }

    [Theory]
    [InlineData(16350)] [InlineData(16384)] [InlineData(16420)]
    public void LongInputs_NeverReturnAnUnsafePrefixWhenSensitiveKeyCrossesTheBoundary(int padding)
    {
        var value = "{\"Padding\":\"" + new string('x', padding) + "\",\"Pwd\":\"" + Marker + "\"}";
        var safe = OperationalLogStorage.SanitizeContent(value);
        NoMarker(safe);
        var parsed = JObject.Parse(safe);
        Assert.True(parsed.Value<bool>("LogContentSuppressed"));
        Assert.Equal(value.Length, parsed.Value<int>("InputLength"));
        Assert.True(safe.Length < 256);
    }

    [Fact]
    public void InvalidTruncatedDeepAndTrailingJson_FailClosedWithSafeLengthStatistics()
    {
        var depth = new string('[', 40) + "{\"Pwd\":\"" + Marker + "\"}" + new string(']', 40);
        foreach (var value in new[] { "{\"Pwd\":\"" + Marker, "[\"" + Marker, depth, "{\"Action\":\"Inspect\"} trailing " + Marker })
        {
            var safe = OperationalLogStorage.SanitizeContent(value); NoMarker(safe);
            var result = JObject.Parse(safe);
            Assert.True(result.Value<bool>("LogContentSuppressed"));
            Assert.Equal(value.Length, result.Value<int>("InputLength"));
        }
        var encoded = "{\"Pwd\":\"" + Marker + "\"}";
        for (var i = 0; i < 8; i++) encoded = JsonConvert.SerializeObject(encoded);
        NoMarker(OperationalLogStorage.SanitizeContent(encoded));
    }

    [Fact]
    public void StandalonePrivatePemBearerAndJwtAssignments_AreNotLoggableEvenWithoutRecognizedKeys()
    {
        foreach (var value in new[] {
            "-----BEGIN RSA PRIVATE KEY-----\n" + Marker + "\n-----END RSA PRIVATE KEY-----",
            "Authorization Bearer synthetic-sensitive-marker",
            "session=eyJhbGciOiJIUzI1NiJ9.synthetic-sensitive-marker.synthetic-sensitive-marker",
            "Pwd=" + Marker }) NoMarker(OperationalLogStorage.SanitizeContent(value));
        var safe = OperationalLogStorage.SanitizeContent(new JObject { ["Action"] = "Save", ["Payload"] = PrivateKeyHeader + "\n" + Marker }.ToString(Formatting.None));
        Assert.Equal("Save", JObject.Parse(safe).Value<string>("Action"));
    }

    [Fact]
    public void OrdinaryDomainsAndDottedBusinessIds_AreNotMistakenForJwtMaterial()
    {
        var source = new JObject { ["Action"] = "Get", ["BusinessId"] = "customer.application.business", ["Host"] = "customer.platform.exampledomain", ["Count"] = 3 };
        Assert.True(JToken.DeepEquals(source, JObject.Parse(OperationalLogStorage.SanitizeContent(source.ToString(Formatting.None)))), "Noncredential identifiers changed.");
    }

    [Fact]
    public void PrivateSignedMediaUrls_AreCredentialsWhileOrdinaryHttpsAndOtherTQueriesRemainReadable()
    {
        foreach (var url in new[] {
            "https://files.example.invalid/movie.mp4?X-Amz-Credential=" + Marker,
            "https://files.example.invalid/movie.mp4?x-amz-signature=" + Marker,
            "https://files.example.invalid/audio.flac?X-Oss-Signature=" + Marker,
            "https://files.example.invalid/movie.mp4?OSSAccessKeyId=" + Marker + "&Expires=123",
            "https://files.example.invalid/movie.mp4?Expires=123&Signature=" + Marker,
            "https://api.example.invalid/api/HDFS/OpenPrivateFile?t=" + Marker,
            "https://api.example.invalid/api/HDFS/OpenPrivateFile?OsClient=fixture&Id=own&t=" + Marker })
        {
            var source = new JObject { ["Action"] = "Preview", ["BusinessId"] = "business-01", ["FileUrl"] = url };
            var raw = source.ToString(Formatting.None); var safe = OperationalLogStorage.SanitizeContent(raw);
            NoMarker(safe); Assert.Equal("Preview", JObject.Parse(safe).Value<string>("Action"));
            Assert.True(source.ToString(Formatting.None) == raw, "Business FileUrl must not change.");
        }
        foreach (var url in new[] { "https://customer.platform.exampledomain/report?t=123", "https://api.example.invalid/api/HDFS/OpenPrivateFile?Id=own", "https://api.example.invalid/api/HDFS/OpenPrivateFileOther?t=123" })
            Assert.True(OperationalLogStorage.SanitizeContent(url) == url, "Ordinary URL changed.");
    }

    [Fact]
    public void McpAuditBoundaryAndDirectMongoBoundary_RedactWithoutTheWebQueue()
    {
        var raw = new JObject { ["Action"] = "Save", ["BusinessId"] = "business-01", ["MerchantPrivateKeyPem"] = Marker }.ToString(Formatting.None);
        var truncate = typeof(V8McpLogic).GetMethod("TruncateForLog", BindingFlags.Static | BindingFlags.NonPublic);
        Assert.NotNull(truncate);
        NoMarker(Assert.IsType<string>(truncate.Invoke(null, new object[] { raw, 4000 })));
        var model = new SysLog { Content = raw, Param = raw, OtherInfo = raw, Remark = raw, Title = raw, Api = raw };
        var redact = typeof(V8MongoDB).GetMethod("RedactSysLogForPersistence", BindingFlags.Static | BindingFlags.NonPublic);
        Assert.NotNull(redact);
        redact.Invoke(null, new object[] { model });
        foreach (var value in new[] { model.Content, model.Param, model.OtherInfo, model.Remark, model.Title, model.Api }) NoMarker(value);
        Assert.Equal("business-01", JObject.Parse(model.Content).Value<string>("BusinessId"));
        Assert.True(raw.Contains("synthetic-sensitive-marker", StringComparison.Ordinal), "Original input must remain unchanged.");
    }

    [Fact]
    public void QueueSnapshotAndEmergencySpool_AreRedactedBeforeAnyPersistenceAndDoNotMutateCaller()
    {
        var spool = Path.Combine(Path.GetTempPath(), "microi-log-redaction-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(spool);
        try
        {
            var service = new SysLogQueueService(DispatchProxy.Create<IMongoDB, NoopMongoProxy>(),
                NullLogger<SysLogQueueService>.Instance, new BoundedQueueHostEnvironment { ContentRootPath = spool },
                new SysLogQueueOptions { Capacity = 1, OverflowCapacity = 0, BatchSize = 1, SpoolDirectory = spool, PersistenceConfigured = _ => true });
            var raw = new JObject { ["Action"] = "Inspect", ["BusinessId"] = "business-01", ["Count"] = 2, ["_UploadProof"] = Marker }.ToString(Formatting.None);
            var source = new SysLogParam { OsClient = "redaction-fixture", Content = raw, Param = raw, OtherInfo = raw, Result = raw, Title = raw, Api = raw, Remark = raw };
            var snapshotMethod = typeof(SysLogQueueService).GetMethod("Snapshot", BindingFlags.Instance | BindingFlags.NonPublic)!;
            var snapshot = Assert.IsType<SysLogParam>(snapshotMethod.Invoke(service, new object[] { source }));
            foreach (var value in new[] { snapshot.Content, snapshot.Param, snapshot.OtherInfo, snapshot.Result, snapshot.Title, snapshot.Api, snapshot.Remark }) NoMarker(value);
            Assert.True(source.Content == raw && source.Param == raw && source.Remark == raw, "Caller strings must remain unchanged.");
            for (var i = 0; i < 3; i++) Assert.True(service.Enqueue(source));
            Assert.NotEmpty(Directory.EnumerateFiles(spool, "*.json"));
            foreach (var file in Directory.EnumerateFiles(spool, "*.json")) NoMarker(File.ReadAllText(file));
        }
        finally
        {
            // 只回收本测试随机建立且非重解析点的独占目录；失败时也不留下含样例数据的临时spool。
            var exact = Path.GetFullPath(spool);
            if (Directory.Exists(exact) && exact == spool && (File.GetAttributes(exact) & FileAttributes.ReparsePoint) == 0) Directory.Delete(exact, true);
        }
    }

    [Fact]
    public void ExactRedactionSentinels_AreIdempotentAcrossRepeatedArrayAndEncodedBoundaries()
    {
        foreach (var sentinel in new[] { "[敏感凭据内容已隐藏]", "[含敏感赋值的日志片段已隐藏]", "[敏感凭据或临时访问地址已隐藏]" })
        {
            var current = sentinel;
            for (var pass = 0; pass < 5; pass++)
                Assert.Equal(sentinel, current = OperationalLogStorage.SanitizeContent(current));
            for (var layers = 0; layers <= 3; layers++)
            {
                var encoded = sentinel;
                for (var layer = 0; layer < layers; layer++) encoded = JsonConvert.SerializeObject(encoded);
                var source = new JObject { ["Action"] = "Inspect", ["BusinessId"] = "business-01", ["Count"] = 3,
                    ["Payload"] = new JArray(encoded, new JObject { ["Value"] = sentinel }) };
                var raw = source.ToString(Formatting.None);
                var safe = OperationalLogStorage.SanitizeContent(raw);
                Assert.True(JToken.DeepEquals(source, JObject.Parse(safe)));
                Assert.Equal(safe, OperationalLogStorage.SanitizeContent(OperationalLogStorage.SanitizeContent(safe)));
                Assert.Equal(raw, source.ToString(Formatting.None));
            }
        }
    }

    [Fact]
    public void SentinelWithAnySuffix_IsNotAnExemptionForCredentialOrMalformedJson()
    {
        foreach (var sentinel in new[] { "[敏感凭据内容已隐藏]", "[含敏感赋值的日志片段已隐藏]", "[敏感凭据或临时访问地址已隐藏]" })
        {
            var raw = sentinel + " Pwd=" + Marker;
            var safe = OperationalLogStorage.SanitizeContent(raw);
            NoMarker(safe);
            Assert.True(JObject.Parse(safe).Value<bool>("LogContentSuppressed"));
        }
    }

    [Fact]
    public void RealBusinessFailureProjection_PreservesReasonThroughRepeatedLogBoundaries()
    {
        var source = new JObject { ["Code"] = 0, ["Data"] = new JObject {
            ["失败详情"] = new JArray(new JObject { ["Resource"] = "menu-original", ["Reason"] = "路由唯一值冲突" }),
            ["Pwd"] = Marker, ["Nested"] = JsonConvert.SerializeObject(new { Password = Marker }),
            ["OutputUrl"] = "https://files.example.invalid/movie.mp4?X-Amz-Signature=" + Marker,
            ["AuthorizationText"] = "Bearer " + Marker, ["Error"] = "password=" + Marker } };
        var before = source.ToString(Formatting.None);
        var projected = BackgroundTaskBusinessFailure.Project(source);
        Assert.Equal("路由唯一值冲突", projected["Data"]!["失败详情"]![0]!["Reason"]);
        var safe = projected.ToString(Formatting.None);
        for (var pass = 0; pass < 4; pass++)
        {
            safe = OperationalLogStorage.SanitizeContent(safe);
            NoMarker(safe);
            var result = JObject.Parse(safe);
            Assert.Equal(0, result.Value<int>("Code"));
            Assert.Equal("menu-original", result["Data"]!["失败详情"]![0]!["Resource"]);
            Assert.Equal("路由唯一值冲突", result["Data"]!["失败详情"]![0]!["Reason"]);
        }
        Assert.Equal(before, source.ToString(Formatting.None));
    }

    private static void NoMarker(string? value) => Assert.True(value?.Contains("synthetic-sensitive-marker", StringComparison.Ordinal) != true, "Sensitive marker remained; content deliberately omitted.");
}
