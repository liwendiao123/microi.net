using System.Net;
using System.Reflection;
using System.Text;
using Dos.Common;
using Microi.net;
using Minio;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class PublicImportPolicyDiagnosticsTests
{
    private const string Empty = "{\"Version\":\"2012-10-17\",\"Statement\":[]}";
    private const string Secret = "diagnostic-secret-do-not-return";
    private static readonly string Key = "itdos/public-import-objects/fup1-" + new string('a', 40) + "/clip.mp4";
    private static object Invoke(Type type, string method, params object?[] arguments)
        => type.GetMethod(method, BindingFlags.NonPublic | BindingFlags.Static)!.Invoke(null, arguments)!;
    private static Task<DosResult> Inspect(Func<Task<string>> read)
        => (Task<DosResult>)Invoke(typeof(MicroiHDFSMinIO), "InspectImportedObjectPolicyAsync", "itdos", Key, "public-bucket", read, CancellationToken.None);
    private static Task<DosResult> Update(Func<Task<string>> read, Func<string, Task> write, Func<Task>? lease = null)
        => (Task<DosResult>)Invoke(typeof(MicroiHDFSMinIO), "UpdateImportedObjectPolicyAsync", "itdos", Key, "public-bucket", true,
            read, write, lease ?? (() => Task.CompletedTask), CancellationToken.None);
    private static JObject Data(DosResult value) => JObject.FromObject(value.Data);

    private sealed class PolicyServer(HttpStatusCode status, string content) : HttpMessageHandler
    {
        public readonly List<string> Methods = [];
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Methods.Add(request.Method.Method);
            // 真 SDK 的 HTTP 边界必须只读；不能用纯 stub 冒充不写策略。
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Contains("policy", request.RequestUri!.Query);
            return Task.FromResult(new HttpResponseMessage(status) {
                Content = new StringContent(content, Encoding.UTF8, status == HttpStatusCode.OK ? "application/json" : "application/xml") });
        }
    }

    [Theory]
    [InlineData(200, "", true, null)]
    [InlineData(404, "NoSuchBucketPolicy", true, null)]
    [InlineData(403, "AccessDenied", false, "AccessDenied")]
    [InlineData(403, "SignatureDoesNotMatch", false, "SignatureRejected")]
    [InlineData(404, "NoSuchBucket", false, "NoSuchBucket")]
    [InlineData(403, "unknown-secret-code", false, "Unknown")]
    public async Task ActualSdkPolicyInspectionNeverWritesAndReturnsOnlyKnownCodes(int status, string code, bool ok, string? reason)
    {
        var payload = status == 200 ? Empty : $"<Error><Code>{code}</Code><BucketName>public-bucket</BucketName><Resource>/public-bucket</Resource><Message>{Secret} https://secret.example/key</Message></Error>";
        using var handler = new PolicyServer((HttpStatusCode)status, payload);
        using var http = new HttpClient(handler);
        using var sdk = new MinioClient().WithEndpoint("minio.test", 9000).WithCredentials("fixture-access", "fixture-secret")
            .WithRegion("us-east-1").WithHttpClient(http).Build();
        var result = await Inspect(() => (Task<string>)Invoke(typeof(MicroiHDFSMinIO), "ReadImportedObjectPolicyAsync", sdk, "public-bucket", CancellationToken.None));
        Assert.Equal(ok ? 1 : 0, result.Code);
        var data = Data(result); Assert.True(data.Value<bool>("ReadOnly")); Assert.False(data.Value<bool>("AttemptedWrite"));
        Assert.Equal(reason, data.Value<string>("ReasonCode")); Assert.NotEmpty(handler.Methods); Assert.All(handler.Methods, method => Assert.Equal("GET", method));
        Assert.DoesNotContain(Secret, data.ToString()); Assert.DoesNotContain("secret.example", data.ToString()); Assert.DoesNotContain("unknown-secret-code", data.ToString());
        if (!ok) Assert.Equal("ReadPolicy", data.Value<string>("FailureStage"));
    }

    [Theory]
    [InlineData("html", "PolicyInvalid")][InlineData("duplicate", "PolicyInvalid")]
    [InlineData("oversize", "PolicyInvalid")][InlineData("capacity", "PolicyCapacityReached")]
    [InlineData("managed-conflict", "ManagedStatementConflict")]
    public async Task ParsingAndCapacityAreSeparatedWithoutReturningPolicy(string kind, string expected)
    {
        var policy = kind switch {
            "html" => "<html>" + Secret + "</html>",
            "duplicate" => "{\"Statement\":[],\"Statement\":[]}",
            "oversize" => new string('x', 1048577),
            "capacity" => new JObject { ["Statement"] = new JArray(new JObject { ["Sid"] = new string('x', 21000) }) }.ToString(),
            _ => "{\"Statement\":[{\"Sid\":\"MicroiExplicitPublicImportReadV1\",\"Condition\":{}}]}"
        };
        var result = await Inspect(() => Task.FromResult(policy)); var data = Data(result);
        Assert.Equal(0, result.Code); Assert.Equal("ValidatePolicy", data.Value<string>("FailureStage")); Assert.Equal(expected, data.Value<string>("ReasonCode"));
        Assert.Equal(Encoding.UTF8.GetByteCount(policy), data.Value<int>("PolicyBytes")); Assert.Null(data["Policy"]); Assert.DoesNotContain(Secret, data.ToString());
        if (kind == "capacity") Assert.Equal(1, data.Value<int>("PolicyStatementCount"));
    }

    [Fact]
    public async Task ResourceCountsRemainAvailableWhenPolicyIsFullWithoutExposingResources()
    {
        var p = new JObject { ["Statement"] = new JArray(new JObject { ["Sid"] = new string('x', 21000),
            ["Resource"] = new JArray("arn:secret/object", "arn:secret/object", "arn:secret/other") }) };
        var data = Data(await Inspect(() => Task.FromResult(p.ToString())));
        Assert.Equal("PolicyCapacityReached", data.Value<string>("ReasonCode")); Assert.Equal(3, data.Value<int>("PolicyResourceCount"));
        Assert.Equal(1, data.Value<int>("PolicyDuplicateResourceCount")); Assert.DoesNotContain("arn:secret", data.ToString());
    }

    [Fact]
    public async Task UnknownSetResultStillReconcilesOnceAndSuccessfulReadbackWins()
    {
        var current = Empty; var writes = 0;
        var result = await Update(() => Task.FromResult(current), value => { current = value; writes++; throw new IOException(Secret); });
        Assert.Equal(1, result.Code); Assert.Equal(1, writes); Assert.True(Data(result).Value<bool>("PolicyReadbackVerified")); Assert.Null(Data(result)["FailureStage"]);
    }

    [Fact]
    public async Task FailedSetAndUnchangedReadbackKeepAttemptAndSafeTransportReason()
    {
        var writes = 0;
        var result = await Update(() => Task.FromResult(Empty), _ => { writes++; throw new IOException(Secret); });
        var data = Data(result); Assert.Equal(0, result.Code); Assert.Equal(1, writes);
        Assert.Equal("WritePolicy", data.Value<string>("FailureStage")); Assert.Equal("TransportUnavailable", data.Value<string>("ReasonCode"));
        Assert.True(data.Value<bool>("MayHaveAddedGrant")); Assert.True(data.Value<bool>("AttemptedWrite")); Assert.DoesNotContain(Secret, data.ToString());
    }

    [Fact]
    public async Task LeaseAndCasFailuresDoNotWriteAndHaveDistinctStages()
    {
        var writes = 0;
        var leaseResult = await Update(() => Task.FromResult(Empty), _ => { writes++; return Task.CompletedTask; }, () => throw new InvalidOperationException(Secret));
        Assert.Equal("LeaseBeforeRead", Data(leaseResult).Value<string>("FailureStage")); Assert.Equal("LeaseLost", Data(leaseResult).Value<string>("ReasonCode"));
        var reads = 0;
        var casResult = await Update(() => Task.FromResult(++reads == 1 ? Empty : "{\"Statement\":[{\"Sid\":\"other\"}]}"), _ => { writes++; return Task.CompletedTask; });
        Assert.Equal("CompareBeforeWrite", Data(casResult).Value<string>("FailureStage")); Assert.Equal("PolicyChanged", Data(casResult).Value<string>("ReasonCode")); Assert.Equal(0, writes);
    }

    [Fact]
    public async Task ThrowingDiagnosticObserverCannotChangePolicyApplyOrder()
    {
        var type = typeof(MicroiHDFSMinIO).Assembly.GetType("Microi.net.PublicReplicaPolicy", true)!;
        var change = Invoke(type, "PrepareImportedObject", Empty, "public-bucket", "itdos", Key, true);
        var current = Empty; var writes = 0;
        await (Task)Invoke(type, "ApplyWithDiagnosticsAsync", change, (Func<Task<string>>)(() => Task.FromResult(current)),
            (Func<string, Task>)(value => { writes++; current = value; return Task.CompletedTask; }),
            (Func<Task>)(() => Task.CompletedTask), CancellationToken.None, (Action<string>)(_ => throw new IOException(Secret)));
        Assert.Equal(1, writes); Assert.Contains("s3:GetObject", current);
    }

    [Fact]
    public void ProjectionRejectsMaliciousValuesInsideAllowedFieldNames()
    {
        var value = new JObject { ["FailureStage"] = "https://secret.example/" + Secret, ["ReasonCode"] = Secret, ["SdkCode"] = 9,
            ["ReadOnly"] = "true", ["AttemptedWrite"] = 1, ["PolicyBytes"] = -1, ["PolicyStatementCount"] = 100001,
            ["Policy"] = Secret, ["GrantPresent"] = true, ["PolicyValidationPassed"] = false };
        var result = (JObject)Invoke(typeof(V8McpLogic), "ProjectPublicPolicyDiagnostics", value);
        Assert.Equal("Unknown", result.Value<string>("FailureStage")); Assert.Equal("Unknown", result.Value<string>("ReasonCode")); Assert.Equal("Unknown", result.Value<string>("SdkCode"));
        Assert.Null(result["ReadOnly"]); Assert.Null(result["AttemptedWrite"]); Assert.Null(result["PolicyBytes"]); Assert.Null(result["PolicyStatementCount"]); Assert.Null(result["Policy"]);
        Assert.True(result.Value<bool>("GrantPresent")); Assert.False(result.Value<bool>("PolicyValidationPassed")); Assert.DoesNotContain(Secret, result.ToString());
    }

    private sealed class LegacyStore : IExplicitPublicObjectPolicyStore
    {
        public Task<DosResult> SetVerifiedImportedObjectReadAsync(OsClientSecret owner, string tenant, string key, bool allow, IMicroiLockLease lease, CancellationToken token)
            => throw new InvalidOperationException("Readonly probe must never invoke legacy writer");
    }

    [Theory]
    [InlineData("legacy", true)][InlineData("inspection-failure", true)][InlineData("inspection-throw", true)]
    [InlineData("policy-ready-anonymous-denied", false)][InlineData("hash-failure", false)]
    public async Task ReadonlyCoordinatorKeepsHashAuthorizationAndAnonymousEvidenceIndependent(string mode, bool anonymousOk)
    {
        var calls = new List<string>();
        Func<Task> authorize = () => { calls.Add("authorize"); return Task.CompletedTask; };
        Func<Task<JObject>> verify = () => { calls.Add("full-hash"); if (mode == "hash-failure") throw new InvalidOperationException("HashFailed"); return Task.FromResult(new JObject { ["ReadbackVerifiedNow"] = true }); };
        Func<JObject, CancellationToken, Task<DosResult>> inspect = (_, _) => {
            calls.Add("inspect");
            if (mode == "legacy") return (Task<DosResult>)Invoke(typeof(V8McpLogic), "InspectPublicImportPolicy", new LegacyStore(), null, "itdos", Key, CancellationToken.None);
            if (mode == "inspection-throw") throw new IOException(Secret);
            return Task.FromResult(new DosResult(mode == "inspection-failure" ? 0 : 1, new JObject { ["ReadOnly"] = true,
                ["PolicyValidationPassed"] = mode != "inspection-failure", ["GrantPresent"] = mode != "inspection-failure", ["ReasonCode"] = mode == "inspection-failure" ? "AccessDenied" : "Unknown" }));
        };
        Func<JObject, CancellationToken, Task<JObject>> probe = (_, _) => { calls.Add("anonymous"); return Task.FromResult(new JObject { ["PublicReadbackVerified"] = anonymousOk }); };
        Task<JObject> Run() => (Task<JObject>)Invoke(typeof(V8McpLogic), "RunPublicImportProbe", authorize, verify, inspect, probe, CancellationToken.None);
        if (mode == "hash-failure") { await Assert.ThrowsAsync<InvalidOperationException>(Run); Assert.Equal(new[] { "authorize", "full-hash" }, calls); return; }
        var result = await Run(); Assert.Equal(anonymousOk, result.Value<bool>("PublicReadbackVerified"));
        Assert.Equal(new[] { "authorize", "full-hash", "authorize", "inspect", "authorize", "anonymous" }, calls);
        if (mode == "legacy") Assert.Equal("UnsupportedDiagnostics", result["PublicPolicyDiagnostics"]!.Value<string>("ReasonCode"));
        Assert.DoesNotContain(Secret, result.ToString());
    }

    private sealed class Lease : IMicroiLockLease
    {
        public bool IsLost => false; public string LossReason => ""; public long FencingToken => 1;
        public void ThrowIfLost() { } public Task EnsureHeldAsync() => Task.CompletedTask;
    }

    [Theory]
    [InlineData("no-callback", "LeaseAcquire", false)][InlineData("authorization", "Scope", false)][InlineData("adapter-throw", "Unknown", null)]
    public async Task PublicationDoesNotInventWriteOrLeaseFacts(string mode, string stage, bool? attempted)
    {
        Func<Task> authorize = () => mode == "authorization" ? throw new InvalidOperationException("PrivateUploadStorageBindingChanged") : Task.CompletedTask;
        Func<bool, CancellationToken, Func<IMicroiLockLease, Task>, Task<DosResult>> locked = async (_, _, action) => { if (mode != "no-callback") await action(new Lease()); return new DosResult(0); };
        Func<bool, IMicroiLockLease, CancellationToken, Task<DosResult>> policy = (_, _, _) => throw new InvalidOperationException("PrivateUpload" + Secret);
        Func<Task<JObject>> verify = () => throw new InvalidOperationException("not-reached");
        Func<JObject, CancellationToken, Task<JObject>> probe = (_, _) => throw new InvalidOperationException("not-reached");
        var result = await (Task<JObject>)Invoke(typeof(V8McpLogic), "RunPublicImportPublication", new JObject(), authorize, locked, policy, verify, probe, CancellationToken.None);
        var diagnostics = (JObject)result["PublicPolicyDiagnostics"]!;
        Assert.Equal(stage, diagnostics.Value<string>("FailureStage")); Assert.Equal(attempted, diagnostics.Value<bool?>("AttemptedWrite"));
        Assert.False(result.Value<bool>("PublicReadbackVerified")); Assert.DoesNotContain(Secret, result.ToString());
    }
}
