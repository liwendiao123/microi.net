using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class V8ExecutionAdmissionTests
{
    [Theory]
    [InlineData(2, 32, 128, 32, 16)]
    [InlineData(4, 4, 128, 32, 16)]
    [InlineData(4, 16, 192, 80, 64)]
    [InlineData(8, 32, 256, 96, 80)]
    [InlineData(16, 8, 192, 80, 64)]
    public void DefaultsUseTheResourceBudgetVisibleToTheProcess(
        int cores, int memoryGiB, int global, int tenant, int key)
    {
        Assert.Equal(new V8ConcurrencyDefaults(global, tenant, key),
            V8ConcurrencyDefaults.ForHost(cores, (long)memoryGiB << 30));
        Assert.Equal(V8ConcurrencyDefaults.Current.Tenant, new RequestPressureGuardOptions().V8TenantMaxConcurrentRequests);
    }

    [Fact]
    public async Task WaitingForTenantCapacityDoesNotReserveTheNestedKeyOrBlockAnotherTenant()
    {
        var tenant = "admission-" + Guid.NewGuid().ToString("N");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        using var cancelledRequest = CancellationTokenSource.CreateLinkedTokenSource(timeout.Token);
        Assert.True(OsClientExtend.ClientList.TryAdd(tenant, new OsClientSecret
        {
            OsClient = tenant,
            OsClientModel = new JObject { ["PressV8ExecMax"] = 1, ["PressV8KeyExecMax"] = 1 }
        }));
        try
        {
            using (var first = await V8Engine.TryAcquireV8ExecutionLease(tenant, "parent", null, timeout.Token))
            {
                Assert.NotNull(first);
                var queued = V8Engine.TryAcquireV8ExecutionLease(tenant, "child", null, cancelledRequest.Token).AsTask();
                Assert.False(queued.IsCompleted);
                try
                {
                    using var other = await V8Engine.TryAcquireV8ExecutionLease(tenant + "-other", "child", null, timeout.Token);
                    Assert.NotNull(other);
                    using var scope = MicroiV8ExecutionScope.Enter(tenant, "parent", null, timeout.Token);
                    using var child = await V8Engine.TryAcquireV8ExecutionLease(tenant, "child", null, timeout.Token);
                    Assert.NotNull(child);
                    using var sameKey = await V8Engine.TryAcquireV8ExecutionLease(tenant, "parent", null, timeout.Token);
                    Assert.NotNull(sameKey);
                }
                finally
                {
                    await cancelledRequest.CancelAsync();
                    await Assert.ThrowsAnyAsync<OperationCanceledException>(async () => await queued);
                }
            }
            using var next = await V8Engine.TryAcquireV8ExecutionLease(tenant, "child", null, timeout.Token);
            Assert.NotNull(next);
        }
        finally
        {
            OsClientExtend.ClientList.TryRemove(tenant, out _);
        }
    }

    [Fact]
    public async Task KeyWaitersReceiveAvailableSlotsInTurn()
    {
        var tenant = "admission-" + Guid.NewGuid().ToString("N");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        Assert.True(OsClientExtend.ClientList.TryAdd(tenant, new OsClientSecret
        {
            OsClient = tenant,
            OsClientModel = new JObject { ["PressV8KeyExecMax"] = 1 }
        }));
        try
        {
            using var first = await V8Engine.TryAcquireV8ExecutionLease(tenant, "same-key", null, timeout.Token);
            var second = V8Engine.TryAcquireV8ExecutionLease(tenant, "same-key", null, timeout.Token).AsTask();
            var third = V8Engine.TryAcquireV8ExecutionLease(tenant, "same-key", null, timeout.Token).AsTask();
            Assert.False(second.IsCompleted);
            Assert.False(third.IsCompleted);
            first!.Dispose();
            using (var secondLease = await second)
            {
                Assert.NotNull(secondLease);
                Assert.False(third.IsCompleted);
            }
            using var thirdLease = await third;
            Assert.NotNull(thirdLease);
        }
        finally
        {
            OsClientExtend.ClientList.TryRemove(tenant, out _);
        }
    }

    [Fact]
    public async Task AFullQueueRejectsAnotherRequestAndAcceptsNewWorkAfterCancellation()
    {
        const int maxPending = 2048;
        var tenant = "admission-" + Guid.NewGuid().ToString("N");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        using var abandon = CancellationTokenSource.CreateLinkedTokenSource(timeout.Token);
        Assert.True(OsClientExtend.ClientList.TryAdd(tenant, new OsClientSecret
        {
            OsClient = tenant,
            OsClientModel = new JObject { ["PressV8KeyExecMax"] = 1 }
        }));
        try
        {
            using var active = await V8Engine.TryAcquireV8ExecutionLease(tenant, "busy", null, timeout.Token);
            Assert.NotNull(active);
            var queued = Enumerable.Range(0, maxPending)
                .Select(_ => V8Engine.TryAcquireV8ExecutionLease(tenant, "busy", null, abandon.Token).AsTask()).ToArray();
            try
            {
                Assert.All(queued, waiter => Assert.False(waiter.IsCompleted));
                Assert.Null(await V8Engine.TryAcquireV8ExecutionLease(tenant, "busy", null, timeout.Token));
            }
            finally
            {
                await abandon.CancelAsync();
                await Assert.ThrowsAnyAsync<OperationCanceledException>(async () => await Task.WhenAll(queued));
            }
            var next = V8Engine.TryAcquireV8ExecutionLease(tenant, "busy", null, timeout.Token).AsTask();
            Assert.False(next.IsCompleted);
            active.Dispose();
            using var acquired = await next;
            Assert.NotNull(acquired);
        }
        finally
        {
            OsClientExtend.ClientList.TryRemove(tenant, out _);
        }
    }
}
