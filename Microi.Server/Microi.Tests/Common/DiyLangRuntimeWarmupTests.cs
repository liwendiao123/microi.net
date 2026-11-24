using Microi.net;

namespace Microi.Tests.Common;

public class DiyLangRuntimeWarmupTests
{
    [Fact]
    public async Task ColdMenuAndBundleRequestsShareTheTenantRead()
    {
        var loader = new DiyLangRuntimeWarmup();
        var release = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        var ready = false;
        async Task<bool> Reload(string _)
        {
            Interlocked.Increment(ref calls);
            ready = await release.Task;
            return ready;
        }

        var menu = loader.EnsureAsync("tenant", _ => ready, Reload);
        var bundle = loader.EnsureAsync("TENANT", _ => ready, Reload);
        Assert.Equal(1, calls);
        release.SetResult(true);
        Assert.True(await menu);
        Assert.True(await bundle);
        Assert.True(await loader.EnsureAsync("tenant", _ => ready, Reload));
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task FailureBackoffDoesNotBlockAnotherTenant()
    {
        var loader = new DiyLangRuntimeWarmup();
        var calls = 0;
        Task<bool> Reload(string tenant)
        {
            ++calls;
            if (tenant == "failed") throw new InvalidOperationException();
            return Task.FromResult(true);
        }

        Assert.False(await loader.EnsureAsync("failed", _ => false, Reload));
        Assert.False(await loader.EnsureAsync("failed", _ => false, Reload));
        Assert.True(await loader.EnsureAsync("other", _ => false, Reload));
        Assert.Equal(2, calls);
    }
}
