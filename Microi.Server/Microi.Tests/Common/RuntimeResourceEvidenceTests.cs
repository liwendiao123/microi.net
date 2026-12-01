using System.Text;
using Dos.Common;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

public sealed class RuntimeResourceEvidenceTests
{
    [Fact]
    public async Task ApiResourcesAreOnlyRequestedByAnAdmittedExecution()
    {
        var lockService = new ControlledLock();
        var calls = 0;
        Task<dynamic> Execute()
        {
            Interlocked.Increment(ref calls);
            return Task.FromResult<dynamic>(new DosResult(1, "payload", ""));
        }

        var denied = ApiEngineLockExecution.RunAsync(lockService, new MicroiLockParam(), Execute);
        Assert.Equal(0, calls);
        lockService.Decision.SetResult(false);
        Assert.Equal(0, ((DosResult)await denied).Code);
        Assert.Equal(0, calls);

        var allowed = new ControlledLock();
        var admitted = ApiEngineLockExecution.RunAsync(allowed, new MicroiLockParam(), Execute);
        Assert.Equal(0, calls);
        allowed.Decision.SetResult(true);
        Assert.Equal("payload", (string)((DosResult)await admitted).Data);
        Assert.Equal(1, calls);
    }

    [Theory]
    [InlineData("{\"Name\":\"doc\",\"FileByteBase64\":\"YWJj\"}", "doc")]
    [InlineData(" ", null)]
    public async Task LegacyUploadStreamsObjectAndKeepsCallerStreamOpen(string text, string? name)
    {
        using var body = new MemoryStream(Encoding.UTF8.GetBytes(text));
        var result = await V8McpEndpointService.ReadLegacyUploadBodyAsync(body, CancellationToken.None);
        Assert.Equal(name, result?.Value<string>("Name"));
        Assert.True(body.CanRead);
    }

    [Fact]
    public async Task LegacyUploadRejectsTrailingJsonAndPropagatesCancellation()
    {
        using var body = new MemoryStream(Encoding.UTF8.GetBytes("{} {}"));
        await Assert.ThrowsAsync<JsonReaderException>(() => V8McpEndpointService.ReadLegacyUploadBodyAsync(body, CancellationToken.None));
        using var cancelled = new CancellationTokenSource();
        cancelled.Cancel();
        body.Position = 0;
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => V8McpEndpointService.ReadLegacyUploadBodyAsync(body, cancelled.Token));
    }

    [Fact]
    public void RecordsApiAllocationAndIoAcrossTheInnerScriptWithoutLosingTheHttpSummary()
    {
        var key = Guid.NewGuid().ToString("N");
        using var request = RequestLatencyObservation.Begin();
        using (ExecutionObservation.Enter("ApiEngine", key))
        using (ExecutionObservation.Enter("V8", key))
        using (RequestLatencyObservation.Measure(RequestLatencyObservation.Part.DatabaseCommand))
        {
            var payload = new byte[16384];
            Thread.SpinWait(100_000);
            GC.KeepAlive(payload);
        }

        var row = Assert.Single(ExecutionObservation.Snapshot(top: 500).Recent.Where(item => item.Key == key && item.Kind == "ApiEngine"));
        Assert.True(row.ApiOwnedAllocatedBytes >= 16384);
        Assert.True(row.DatabaseCommandMs > 0);
        Assert.Contains(request.Capture().Parts, part => part.Part == "DatabaseCommand" && part.Count == 1);
        if (OperatingSystem.IsWindows() || (OperatingSystem.IsLinux() && Environment.Is64BitProcess))
            Assert.NotNull(row.ObservedCpuMs);
    }

    [Fact]
    public void ReadsOnlyTheChosenNodeAndBoundsExtraDiagnosticBytes()
    {
        const string node = "api-9999999999999999";
        var sample = FrameworkResourceTelemetryTests.Sample();
        sample["nodeId"] = node;
        Assert.Throws<ArgumentException>(() => FrameworkResourceTelemetry.ParseSample(sample.ToString(Formatting.None)));
        Assert.Equal(node, FrameworkResourceTelemetry.ParseSample(sample.ToString(Formatting.None), node).Value<string>("nodeId"));
        sample["runtimeDiagnostics"] = new JObject { ["processes"] = new string('x', FrameworkResourceTelemetry.MaximumSampleBytes), ["database"] = "pressure" };
        FrameworkResourceTelemetry.BoundDiagnostics(sample);
        Assert.Null(sample["runtimeDiagnostics"]?["processes"]);
        Assert.Equal("pressure", (string?)sample["runtimeDiagnostics"]?["database"]);
    }

    private sealed class ControlledLock : IMicroiLock
    {
        internal TaskCompletionSource<bool> Decision { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task<DosResult> ActionLockAsync(MicroiLockParam param, Func<Task> action)
        {
            if (!await Decision.Task) return new DosResult(0, null, "lock busy");
            await action();
            return new DosResult(1);
        }

        public Task<DosResult> ActionLockAsync(MicroiLockParam param, Func<IMicroiLockLease, Task> action)
            => throw new NotSupportedException();
    }
}
