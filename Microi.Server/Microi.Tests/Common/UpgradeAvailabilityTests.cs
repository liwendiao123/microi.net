using System.Net;
using Dos.Common;
using Microi.net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace Microi.Tests.Common;

public sealed class UpgradeAvailabilityTests
{
    [Fact]
    public async Task ListenerServesRequestsWhileTenantMaintenanceIsStillRunning()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddMicroiUpgrade();
        builder.Services.AddSingleton<IMicroiUpgrade, HeldUpgrade>();
        var holdStartup = new StartupBarrier();
        builder.Services.AddSingleton<IHostedService>(holdStartup);
        await using var app = builder.Build();
        app.MapGet("/business", () => "ok");
        var upgrade = (HeldUpgrade)app.Services.GetRequiredService<IMicroiUpgrade>();
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var starting = app.StartAsync(deadline.Token);
        try
        {
            await holdStartup.Entered.Task.WaitAsync(deadline.Token);
            await Task.WhenAny(upgrade.Entered.Task, Task.Delay(250, deadline.Token));
            holdStartup.Continue.TrySetResult();
            await starting;
            var alreadyListening = await upgrade.Entered.Task.WaitAsync(deadline.Token);
            var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!;
            using var client = new HttpClient { BaseAddress = new Uri(addresses.Addresses.Single()) };
            using var response = await client.GetAsync("/business", deadline.Token);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("ok", await response.Content.ReadAsStringAsync(deadline.Token));
            Assert.True(alreadyListening, "租户维护在 ApplicationStarted 之前开始。");
            Assert.False(upgrade.Finished.Task.IsCompleted);
        }
        finally
        {
            holdStartup.Continue.TrySetResult();
            await app.StopAsync(deadline.Token);
        }
        Assert.True(upgrade.Finished.Task.IsCompleted);
    }

    private sealed class StartupBarrier : IHostedService
    {
        internal readonly TaskCompletionSource Entered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal readonly TaskCompletionSource Continue = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public Task StartAsync(CancellationToken token)
        {
            Entered.TrySetResult();
            return Continue.Task.WaitAsync(token);
        }
        public Task StopAsync(CancellationToken token) => Task.CompletedTask;
    }

    private sealed class HeldUpgrade(IHostApplicationLifetime lifetime) : IMicroiUpgrade
    {
        internal readonly TaskCompletionSource<bool> Entered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal readonly TaskCompletionSource Finished = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task<DosResult> UpgradeTenantAsync(string tenant, string taskId = null!, CancellationToken cancellationToken = default)
        {
            Entered.TrySetResult(lifetime.ApplicationStarted.IsCancellationRequested);
            try { await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken); }
            finally { Finished.TrySetResult(); }
            return new DosResult(1);
        }
        public Task<DosResult> EnsureRuntimePhysicalPrerequisitesAsync(OsClientSecret tenant, CancellationToken token = default) => throw new NotSupportedException();
        public Task<DosResult> EnsureStartupDependenciesAsync(OsClientSecret tenant, CancellationToken token = default) => throw new NotSupportedException();
        public Task<DosResultList<MicroiUpgradeResult>> Upgrade(string version, OsClientSecret tenant) => throw new NotSupportedException();
    }
}
