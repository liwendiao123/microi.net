using System.Reflection;
using Dos.Common;
using Dos.ORM;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class LocalMediaAdmissionProtocolTests
{
    private static readonly JObject User = new() { ["Id"] = "native-owner" };

    [Fact]
    public async Task Real_native_Load_crosses_StopHttp_before_a_task_exists_and_keeps_the_owner_envelope()
    {
        var runner = new PolicyRunner();
        using var fixture = new Fixture(runner);
        // The old call sequence really is refused by the production invocation policy.
        using (LocalMediaDispatchContext.Enter("native-hook", "Load", "nz", "native-owner", "business", null, null, 0))
        {
            var rejected = await runner.RunBackgroundAsync(Input(), User, CancellationToken.None);
            Assert.Equal(0, ((DosResult)rejected).Code);
        }
        var result = await AiLocalMediaBackgroundTaskService.CallHookAsync("native-hook", "Load", "nz", User,
            "business", null!, null!, 0, null!, CancellationToken.None);
        Assert.Equal(1, result.Code);
        Assert.Null(runner.Last!["_BackgroundTaskId"]);
        Assert.Null(runner.Last["_BackgroundTaskFencingToken"]);
        Assert.False(ApiEngineInvocationSecurity.ShouldBlockStopHttp(true, "Server", false, Input()));
        Assert.True(ApiEngineInvocationSecurity.ShouldBlockStopHttp(true, "Client", true, Input()));
    }

    [Fact]
    public async Task Native_grant_restores_the_previous_scope_and_cannot_be_replayed_by_JSON()
    {
        using var fixture = new Fixture(new PolicyRunner());
        using (V8TrustedExecutionContext.EnterManagedProtocol("outer-hook", "nz"))
        {
            Assert.Equal(1, (await AiLocalMediaBackgroundTaskService.CallHookAsync("native-hook", "Load", "nz", User,
                "business", null!, null!, 0, new JObject { ["OsClient"] = "other", ["BusinessId"] = "other" }, CancellationToken.None)).Code);
            Assert.True(V8TrustedExecutionContext.IsManagedProtocolAuthorized("outer-hook", "nz"));
            Assert.False(V8TrustedExecutionContext.IsManagedProtocolAuthorized("native-hook", "nz"));
        }
        var replay = Input(); replay["_TrustedServerInvocation"] = true;
        Assert.True(ApiEngineInvocationSecurity.ShouldBlockStopHttp(true, "Client", true, replay));
        Assert.False(LocalMediaDispatchContext.Matches("native-hook", "nz", "native-owner", replay));
    }

    [Fact]
    public async Task Failed_runner_does_not_leave_a_protocol_grant_or_dispatch_identity()
    {
        using var fixture = new Fixture(new PolicyRunner { Throw = true });
        await Assert.ThrowsAsync<InvalidOperationException>(() => AiLocalMediaBackgroundTaskService.CallHookAsync(
            "native-hook", "Load", "nz", User, "business", null!, null!, 0, null!, CancellationToken.None));
        Assert.True(ApiEngineInvocationSecurity.ShouldBlockStopHttp(true, "Client", true, Input()));
        Assert.False(LocalMediaDispatchContext.Matches("native-hook", "nz", "native-owner", Input()));
    }

    private static JObject Input() => new() { ["ApiEngineKey"] = "native-hook", ["OsClient"] = "nz",
        ["Action"] = "Load", ["BusinessId"] = "business", ["_InvokeType"] = "Client", ["_TrustedServerInvocation"] = true };

    private sealed class PolicyRunner : IBackgroundTaskApiEngineRunner
    {
        public JObject? Last;
        public bool Throw;
        public Task<dynamic> RunBackgroundAsync(dynamic input, JObject user, DbTrans? transaction = null)
            => RunBackgroundAsync(input, user, CancellationToken.None, transaction);
        public async Task<dynamic> RunBackgroundAsync(dynamic input, JObject user, CancellationToken token, DbTrans? transaction = null)
        {
            await Task.Yield();
            Last = (JObject)((JObject)input).DeepClone();
            if (Throw) throw new InvalidOperationException("fixture runner failed");
            // Real public-call policy and real native proof atom; no mock permission result.
            if (ApiEngineInvocationSecurity.ShouldBlockStopHttp(true, "Client", true, Last))
                return new DosResult(0, null, "StopHttp");
            using var tenant = V8TenantContext.Enter("nz", "native-hook", aiApplicationUserId: user["Id"]!.ToString());
            return new V8Method().RequireLocalMediaDispatchContext(Last);
        }
    }
    private sealed class Fixture : IDisposable, IServiceProvider
    {
        private readonly object? _previous;
        private readonly PolicyRunner _runner;
        private static readonly FieldInfo Field = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.Static | BindingFlags.NonPublic)!;
        public Fixture(PolicyRunner runner) { _runner = runner; _previous = Field.GetValue(null); MicroiEngine.Init(this); }
        public object? GetService(Type type) => type == typeof(IBackgroundTaskApiEngineRunner) ? _runner : null;
        public void Dispose() => Field.SetValue(null, _previous);
    }
}
