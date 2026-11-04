using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microi.net;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;
using Jint;

namespace Microi.Tests.Common;

public sealed class PrivateUploadOperationTests
{
    private static JObject Request(string operation = "Verify") => new()
    {
        ["Operation"] = operation, ["RequestId"] = "operation_test_1", ["Target"] = "BackupPublic",
        ["SessionId"] = "fup1-" + new string('1', 40), ["StorageBindingHash"] = new string('a', 64)
    };
    private static BackgroundTaskRecord Row(string status = "Pending", string operation = "Verify")
    {
        var request = Request(operation);
        var p = PrivateUploadBackgroundTaskService.Normalize(request, new string('b', 64), operation == "CompletedPublicProof");
        p["Fingerprint"] = PrivateUploadBackgroundTaskService.Fingerprint(p);
        return new BackgroundTaskRecord { Id = new string('c', 32), OsClient = "itdos", UserKey = "owner1",
            ApiEngineKey = PrivateUploadBackgroundTaskService.WorkerApiEngineKey, Status = status,
            ParamJson = p.ToString(Formatting.None), Result = new JObject { ["Code"] = 1, ["Data"] = new JObject { ["TotalSize"] = 123 } },
            EndTime = DateTime.Now.AddMinutes(-6), FencingToken = 3 };
    }

    [Theory]
    [InlineData("DiyToken")][InlineData("Url")][InlineData("Bucket")][InlineData("ApiEngineKey")][InlineData("CurrentUser")]
    public void Persistence_rejects_injected_secrets_or_executors(string key)
    {
        var request = Request(); request[key] = "must-not-persist";
        Assert.Throws<InvalidOperationException>(() => PrivateUploadBackgroundTaskService.Normalize(request, new string('b', 64)));
    }

    [Fact]
    public void Internal_proof_cannot_be_queued_via_public_contract()
    {
        Assert.Throws<InvalidOperationException>(() => PrivateUploadBackgroundTaskService.Normalize(Request("CompletedPublicProof"), new string('b', 64)));
        Assert.True(PrivateUploadBackgroundTaskService.Normalize(Request("CompletedPublicProof"), new string('b', 64), true).Value<bool>("InternalProof"));
    }

    [Fact]
    public void Public_write_requires_exact_boolean_intent_and_public_target()
    {
        var request = Request("PublishPublic");
        Assert.Throws<InvalidOperationException>(() => PrivateUploadBackgroundTaskService.Normalize(request, new string('b', 64)));
        request["PublishPublic"] = "true";
        Assert.Throws<InvalidOperationException>(() => PrivateUploadBackgroundTaskService.Normalize(request, new string('b', 64)));
        request["PublishPublic"] = true;
        Assert.NotNull(PrivateUploadBackgroundTaskService.Normalize(request, new string('b', 64)));
        request["Target"] = "BackupPrivate";
        Assert.Throws<InvalidOperationException>(() => PrivateUploadBackgroundTaskService.Normalize(request, new string('b', 64)));
    }

    [Fact]
    public void Same_request_id_is_owner_tenant_scoped_and_changed_payload_conflicts()
    {
        var row = Row(); var request = Request(); var p = PrivateUploadBackgroundTaskService.Normalize(request, new string('b',64));
        Assert.True(PrivateUploadBackgroundTaskService.Matches(row, "owner1", p, PrivateUploadBackgroundTaskService.Fingerprint(p)));
        request["Operation"] = "Complete"; p = PrivateUploadBackgroundTaskService.Normalize(request, new string('b',64));
        Assert.False(PrivateUploadBackgroundTaskService.Matches(row, "owner1", p, PrivateUploadBackgroundTaskService.Fingerprint(p)));
        Assert.NotEqual(PrivateUploadBackgroundTaskService.IdempotencyKey("itdos", "owner1", "same-request"),
            PrivateUploadBackgroundTaskService.IdempotencyKey("other", "owner1", "same-request"));
        Assert.NotEqual(PrivateUploadBackgroundTaskService.IdempotencyKey("itdos", "owner1", "same-request"),
            PrivateUploadBackgroundTaskService.IdempotencyKey("itdos", "owner2", "same-request"));
    }

    [Theory]
    [InlineData("Pending")][InlineData("Running")][InlineData("Retrying")]
    public void Pending_never_exposes_stale_success_body(string status)
    {
        var result = PrivateUploadBackgroundTaskService.Project(Row(status));
        Assert.Equal(2, result.Code); var data = Assert.IsType<JObject>(result.Data);
        Assert.Null(data["TotalSize"]); Assert.Equal(status, data.Value<string>("TaskStatus"));
        Assert.Equal("owner1", data.Value<string>("OwnerId")); Assert.Equal("operation_test_1", data.Value<string>("RequestId"));
    }

    [Theory]
    [InlineData("Failed")][InlineData("Canceled")]
    public void Failed_or_canceled_worker_cannot_replay_cached_success(string status)
    {
        Assert.Equal(0, PrivateUploadBackgroundTaskService.Project(Row(status)).Code);
    }

    [Fact]
    public void Terminal_preserves_original_proof_and_adds_separate_operation_metadata()
    {
        var result = PrivateUploadBackgroundTaskService.Project(Row("Succeeded"));
        Assert.Equal(1, result.Code); Assert.Equal(123, ((JObject)result.Data).Value<int>("TotalSize"));
        Assert.Equal("Succeeded", JObject.FromObject(result.DataAppend)["Operation"]!.Value<string>("TaskStatus"));
    }

    [Fact]
    public void Reading_task_rejects_changed_storage_session_or_internal_purpose()
    {
        var row = Row(); var request = Request();
        Assert.True(PrivateUploadBackgroundTaskService.ScopeMatches(row, request, new string('b',64), false));
        Assert.False(PrivateUploadBackgroundTaskService.ScopeMatches(row, request, new string('d',64), false));
        Assert.False(PrivateUploadBackgroundTaskService.ScopeMatches(row, request, new string('b',64), true));
        request["SessionId"] = "fup1-" + new string('2',40);
        Assert.False(PrivateUploadBackgroundTaskService.ScopeMatches(row, request, new string('b',64), false));
    }

    [Fact]
    public void Proof_refresh_only_accepts_expired_success_of_same_frozen_native_purpose()
    {
        var row = Row("Succeeded", "CompletedPublicProof"); var fingerprint = JObject.Parse(row.ParamJson).Value<string>("Fingerprint")!;
        Assert.True(PrivateUploadBackgroundTaskService.CanRefreshProof(row, fingerprint, DateTime.Now.AddMinutes(-5)));
        Assert.False(PrivateUploadBackgroundTaskService.CanRefreshProof(row, "different", DateTime.Now.AddMinutes(-5)));
        row.EndTime = DateTime.Now; Assert.False(PrivateUploadBackgroundTaskService.CanRefreshProof(row, fingerprint, DateTime.Now.AddMinutes(-5)));
        row.EndTime = DateTime.Now.AddMinutes(-6); row.Status = "Running";
        Assert.False(PrivateUploadBackgroundTaskService.CanRefreshProof(row, fingerprint, DateTime.Now.AddMinutes(-5)));
        row.Status = "Succeeded"; row.CancelRequested = true;
        Assert.False(PrivateUploadBackgroundTaskService.CanRefreshProof(row, fingerprint, DateTime.Now.AddMinutes(-5)));
        Assert.False(PrivateUploadBackgroundTaskService.CanRefreshProof(Row("Succeeded"), fingerprint, DateTime.Now.AddMinutes(-5)));
    }

    [Fact]
    public void Failed_readonly_proof_can_resume_after_cooldown_without_republishing_or_losing_failure_trace()
    {
        var row = Row("Failed", "CompletedPublicProof"); row.Result = new JObject { ["Code"] = 0, ["Msg"] = "PrivateUploadPublicationProofUnavailable" };
        var fingerprint = JObject.Parse(row.ParamJson).Value<string>("Fingerprint")!;
        Assert.True(PrivateUploadBackgroundTaskService.CanRefreshProof(row, fingerprint, DateTime.Now.AddSeconds(-15)));
        Assert.Contains("Failed fence=3", PrivateUploadBackgroundTaskService.ProofRefreshLog(row));
        row.EndTime = DateTime.Now;
        Assert.False(PrivateUploadBackgroundTaskService.CanRefreshProof(row, fingerprint, DateTime.Now.AddSeconds(-15)));
        Assert.False(PrivateUploadBackgroundTaskService.CanRefreshProof(Row("Failed", "Verify"), fingerprint, DateTime.Now.AddSeconds(-15)));
    }

    [Fact]
    public async Task Publication_revalidation_observes_task_fence_before_any_identity_or_storage_access()
    {
        var method = typeof(V8McpLogic).GetMethod("RevalidatePublicImport", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!;
        var called = 0;
        Func<Task> guard = () => { called++; throw new OperationCanceledException("PrivateUploadOperationLeaseLost"); };
        await Assert.ThrowsAsync<OperationCanceledException>(() => (Task)method.Invoke(null, new object?[] { "not-a-tenant", null, "not-a-binding", true, guard })!);
        Assert.Equal(1, called);
    }

    [Fact]
    public async Task Runtime_rejects_forged_task_before_any_database_or_storage_operation()
    {
        var runtime = new PrivateUploadTaskRuntime();
        var result = await runtime.RunAsync(new string('c',32), 1, "itdos", new JObject { ["Id"] = "owner1" }, new JObject(), CancellationToken.None);
        Assert.Equal(0, result.Code); Assert.Equal("PrivateUploadOperationLeaseLost", result.Msg);
    }

    [Fact]
    public void Native_registration_is_single_and_unsupported_nodes_do_not_claim_worker()
    {
        var services = new ServiceCollection(); services.AddMicroiMcp(); services.AddMicroiMcp();
        Assert.Single(services.Where(x => x.ServiceType == typeof(IPrivateUploadTaskRuntime)));
        Assert.True(BackgroundTaskService.IsReservedNativeWorkerKey(PrivateUploadBackgroundTaskService.WorkerApiEngineKey));
        Assert.Contains(PrivateUploadBackgroundTaskService.WorkerApiEngineKey, PrivateUploadBackgroundTaskService.ExcludeUnsupportedWorkers(Array.Empty<string>(), false));
        Assert.Empty(PrivateUploadBackgroundTaskService.ExcludeUnsupportedWorkers(Array.Empty<string>(), true));
    }

    [Theory]
    [InlineData(typeof(PrivateUploadBackgroundTaskService), "Queue")]
    [InlineData(typeof(BackgroundTaskService), "StartApiEngine")]
    [InlineData(typeof(IPrivateUploadTaskRuntime), "RunAsync")]
    [InlineData(typeof(V8McpLogic), "PrivateFileUpload")]
    [InlineData(typeof(ICompletedPublicUploadProofProvider), "ReadAsync")]
    public void Editable_v8_cannot_call_native_queue_or_worker_with_forged_owner(Type type, string member)
    {
        using var engine = new V8Engine().CreateEngine();
        engine.SetValue("typePath", type.AssemblyQualifiedName);
        engine.Execute("var nativeType=importNamespace('')[typePath];");
        Assert.True(engine.Evaluate("nativeType." + member).IsUndefined());
    }
}
