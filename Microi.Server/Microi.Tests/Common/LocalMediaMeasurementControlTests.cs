using System.Security.Cryptography;
using System.Text;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>固定管理协议及签名边界；不把本地夹具当线上管理员或 GPU 容量回执。</summary>
public sealed class LocalMediaMeasurementControlTests
{
    private static JObject Request(string action) => action switch
    {
        "InspectMeasurement" => new(),
        "GetMeasurement" => new() { ["PlanId"] = new string('1', 32) },
        "CancelMeasurement" => new() { ["PlanId"] = new string('1', 32), ["ConfirmExecution"] = "cancel" },
        "ApproveMeasurement" => new() { ["PlanId"] = new string('1', 32), ["ExpectedRevision"] = new string('a', 64),
            ["ConfirmExecution"] = "approve" },
        _ => new() { ["RequestId"] = "isolated-measurement-original-request", ["ExpectedRevision"] = new string('a', 64),
            ["Items"] = new JArray(new JObject { ["BusinessId"] = "original-business", ["WorkerId"] = "image-1" }) }
    };

    public static IEnumerable<object[]> Actions => V8McpLogic.LocalMediaMeasurementPublicActions.Select(value => new object[] { value });

    [Theory]
    [MemberData(nameof(Actions))]
    public void PublicActionsAcceptOnlyTheirExplicitFieldsAndDoNotMutateInput(string action)
    {
        var request = Request(action);
        if (action == "StartMeasurement")
        {
            request["PlanSha256"] = new string('b', 64);
            request["ConfirmExecution"] = "start";
        }
        var before = request.ToString();
        V8McpLogic.ValidateMeasurementRequest(action, request);
        Assert.Equal(before, request.ToString());
        foreach (var extra in new[] { "OsClient", "CurrentUser", "Endpoint", "Approval", "MeasuredVramMiB",
            "Configuration", "ExpectedRevisionExtra" })
        {
            var forged = (JObject)request.DeepClone(); forged[extra] = "caller";
            Assert.Throws<ArgumentException>(() => V8McpLogic.ValidateMeasurementRequest(action, forged));
        }
    }

    [Theory]
    [InlineData("missing")] [InlineData("revision")] [InlineData("request-kind")]
    [InlineData("request-length")] [InlineData("array-kind")] [InlineData("duplicate-worker")]
    [InlineData("duplicate-business")] [InlineData("extra-item")] [InlineData("foreign-worker")]
    [InlineData("business-kind")] [InlineData("empty")] [InlineData("too-many")]
    public void PlanRejectsMalformedOrAmbiguousOriginalIdentity(string scenario)
    {
        var request = Request("PlanMeasurement");
        var items = (JArray)request["Items"]!;
        switch (scenario)
        {
            case "missing": request.Remove("ExpectedRevision"); break;
            case "revision": request["ExpectedRevision"] = new string('A', 64); break;
            case "request-kind": request["RequestId"] = 12; break;
            case "request-length": request["RequestId"] = "too-short"; break;
            case "array-kind": request["Items"] = new JObject(); break;
            case "duplicate-worker": items.Add(new JObject { ["BusinessId"] = "another", ["WorkerId"] = "image-1" }); break;
            case "duplicate-business": items.Add(new JObject { ["BusinessId"] = "original-business", ["WorkerId"] = "image-2" }); break;
            case "extra-item": items[0]!["MeasuredVramMiB"] = 500; break;
            case "foreign-worker": items[0]!["WorkerId"] = "http://caller"; break;
            case "business-kind": items[0]!["BusinessId"] = new JArray("original-business"); break;
            case "empty": items.Clear(); break;
            case "too-many": while (items.Count < 5) items.Add(items[0]!.DeepClone()); break;
        }
        Assert.Throws<ArgumentException>(() => V8McpLogic.ValidateMeasurementRequest("PlanMeasurement", request));
    }

    [Theory]
    [MemberData(nameof(Actions))]
    public async Task EveryMeasurementActionRejectsMissingForgedOrdinaryAndAccessKeyIdentity(string action)
    {
        var request = Request(action);
        foreach (var token in new object?[] { null,
            JObject.Parse("""{"OsClient":"main","CurrentUser":{"Level":9999,"Account":"admin"}}"""),
            new CurrentToken { OsClient = "foreign", CurrentUser = new JObject { ["Id"] = "ordinary", ["Level"] = 1 } },
            new CurrentToken { OsClient = "main", CurrentUser = new JObject
                { ["Id"] = "access-key", ["Level"] = 9999, ["_AccessKeySession"] = true } } })
        {
            var result = await V8McpLogic.ManageSaasLocalMediaLimits(action, request, token!, default);
            Assert.Equal(0, result.Code);
        }
    }

    [Fact]
    public void InternalPreparationActionIsNeverAnExternalApprovalShortcut()
    {
        Assert.DoesNotContain("PrepareMeasurementApproval", V8McpLogic.LocalMediaMeasurementPublicActions);
        Assert.Throws<ArgumentException>(() =>
            V8McpLogic.ValidateMeasurementRequest("PrepareMeasurementApproval", Request("ApproveMeasurement")));
    }

    [Theory]
    [InlineData(1, true)] [InlineData(0, true)] [InlineData(0, false)]
    public void ApprovalSaveSeparatesDatabasePersistenceFromCurrentNodeReload(int code, bool persisted)
    {
        var result = V8McpLogic.ProjectMeasurementApprovalSave(new string('1', 32),
            new Dos.Common.DosResult<object>(code, new JObject { ["Persisted"] = persisted,
                ["RuntimeVerified"] = code == 1, ["Configuration"] = new JObject { ["Endpoint"] = "private" } }));
        Assert.Equal(persisted, result.Value<bool>("ProductionApprovalCreated"));
        Assert.False(result.Value<bool>("ProductionEnabled"));
        Assert.Null(result["Configuration"]);
        Assert.DoesNotContain("private", result.ToString());
    }

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public void FailedStartNeverClaimsNoProviderExecutionAfterPersistenceBecameUncertain(bool mayHaveStarted)
    {
        var method = typeof(AiLocalMediaTaskRuntime).GetMethod("MeasurementFailure",
            System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!;
        var failure = Assert.IsType<Dos.Common.DosResult>(method.Invoke(null, new object[] { "fixture", mayHaveStarted }));
        var data = JObject.FromObject(failure.Data);
        Assert.Equal(mayHaveStarted, data.Value<bool>("RequiresReadback"));
        Assert.Equal(mayHaveStarted ? null : false, data.Value<bool?>("ProviderRequestsMade"));
        Assert.False(data.Value<bool>("ProductionApprovalCreated"));
    }

    [Theory]
    [InlineData("plan")] [InlineData("summary")] [InlineData("cancel")] [InlineData("mac")] [InlineData("key")]
    public void SignedReportRejectsAnyTamperOrForeignTenantKey(string scenario)
    {
        const string key = "isolated-fixture-tenant-auth-secret";
        var value = new JObject { ["Plan"] = new JObject { ["Tenant"] = "fixture" },
            ["Evidence"] = new JObject { ["SampleCount"] = 6 }, ["CancelRequested"] = false };
        using var mac = new HMACSHA256(Encoding.UTF8.GetBytes(key));
        value["Mac"] = Convert.ToHexString(mac.ComputeHash(Encoding.UTF8.GetBytes(value.ToString(Formatting.None)))).ToLowerInvariant();
        Assert.Null(LocalMediaMeasurementLedger.Verify(value, key)["Mac"]);
        switch (scenario)
        {
            case "plan": value["Plan"]!["Tenant"] = "foreign"; break;
            case "summary": value["Evidence"]!["SampleCount"] = 999; break;
            case "cancel": value["CancelRequested"] = true; break;
            case "mac": value["Mac"] = new string('a', 64); break;
        }
        Assert.Throws<InvalidOperationException>(() =>
            LocalMediaMeasurementLedger.Verify(value, scenario == "key" ? "another-fixture-tenant-secret" : key));
    }

    [Theory]
    [InlineData("ProfileKey")] [InlineData("ProfileHash")] [InlineData("Kind")] [InlineData("ResourceId")]
    [InlineData("WorkerId")] [InlineData("WorkerInstanceId")] [InlineData("RuntimeFingerprint")]
    [InlineData("TaskKey")] [InlineData("PromptId")] [InlineData("Fence")] [InlineData("PolicyRevision")]
    [InlineData("ReservedRamBytes")] [InlineData("ReservedVramMiB")]
    [InlineData("MeasuredImageConcurrency")] [InlineData("MeasuredVideoConcurrency")]
    public void MeasurementClaimTakeoverRejectsEveryFrozenFieldAndNeverAcceptsProductionBudgets(string field)
    {
        var worker = LocalMediaPoolPolicyTests.Policy().Workers[0];
        var config = new AiLocalMediaConfiguration { SchemaVersion = 2, OsClient = "fixture", ResourceId = "resource",
            Worker = worker, ExecutionProfileHash = new string('a', 64), ExecutionProfileKey = "profile-image",
            Measurement = new() { PlanId = new string('1', 32), PlanSha256 = new string('b', 64), BusinessId = "original" } };
        var prior = new AiLocalMediaPoolClaim { ResourceId = config.ResourceId, WorkerId = worker.Id,
            WorkerInstanceId = worker.InstanceId, RuntimeFingerprint = worker.RuntimeFingerprint, Kind = worker.Kind,
            TaskKey = new string('c', 64), PromptId = Guid.NewGuid().ToString("D"), Fence = 1,
            ProfileHash = config.ExecutionProfileHash, ProfileKey = config.ExecutionProfileKey,
            PolicyRevision = config.Measurement.PlanSha256 };
        Assert.True(AiLocalMediaMeasurementStore.MatchesFrozenClaim(prior, config, prior.TaskKey, prior.PromptId, 2));
        var forged = JObject.FromObject(prior);
        forged[field] = forged[field]!.Type == JTokenType.Integer ? JToken.FromObject(99) : JToken.FromObject("changed");
        Assert.False(AiLocalMediaMeasurementStore.MatchesFrozenClaim(forged.ToObject<AiLocalMediaPoolClaim>()!,
            config, prior.TaskKey, prior.PromptId, 2));
    }
}
