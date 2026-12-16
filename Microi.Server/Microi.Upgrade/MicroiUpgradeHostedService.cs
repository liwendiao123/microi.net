using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Dos.ORM;
using Microsoft.Extensions.Hosting;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;

namespace Microi.net
{
    /// <summary>
    /// 启动时枚举当前已加载租户；单租户的升级语义统一由 IMicroiUpgrade 协调器负责，
    /// 供启动流程、新租户开通和管理员手动补跑共同复用。
    /// </summary>
    internal sealed class MicroiUpgradeHostedService : BackgroundService
    {
        private readonly IMicroiUpgrade _upgrade;
        private readonly IHostApplicationLifetime _lifetime;

        public MicroiUpgradeHostedService(IMicroiUpgrade upgrade, IHostApplicationLifetime lifetime)
        {
            _upgrade = upgrade;
            _lifetime = lifetime;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            // BackgroundService 可早于 Kestrel 监听运行；回调只释放等待者，不在启动线程执行升级。
            var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            using var registration = _lifetime.ApplicationStarted.Register(() => started.TrySetResult());
            await started.Task.WaitAsync(stoppingToken).ConfigureAwait(false);
            using var maintenance = Database.BeginBackgroundMaintenance();
            if (ConfigHelper.GetRuntimeConfigurationBool("MicroiUpgrade:Disabled", false))
            {
                UpgradeProgress.WriteLine("Microi：【信息】服务器端自动升级已通过 SaaS 引擎后端运行配置禁用。");
                return;
            }

            UpgradeProgress.WriteLine("Microi：【信息】服务器端自动升级宿主服务已启动。");
            var tenantNames = OsClient.ClientList.Values
                .Where(item => item != null && !item.OsClient.DosIsNullOrWhiteSpace())
                .Select(item => item.OsClient)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            var configuredTenant = OsClient.GetConfigOsClient();
            if (configuredTenant.DosIsNullOrWhiteSpace()) configuredTenant = OsClientDefault.OsClient;
            tenantNames.RemoveAll(item => string.Equals(
                item, configuredTenant, StringComparison.OrdinalIgnoreCase));
            tenantNames.Insert(0, configuredTenant);

            var batch = new UpgradeProgress.Batch();
            var processed = 0;
            var pending = Enumerable.Range(0, tenantNames.Count).ToList();
            const int maxAttempts = 3;
            for (var attempt = 1; pending.Count > 0; attempt++)
            {
                // 先让全部租户获得一次机会，再退避重验暂时故障的租户。
                if (attempt > 1)
                    await Task.Delay(TimeSpan.FromSeconds(15 * (attempt - 1)), stoppingToken).ConfigureAwait(false);
                var deferred = new List<int>();
                foreach (var index in pending)
                {
                    stoppingToken.ThrowIfCancellationRequested();
                    if (index != 0)
                        await StartupMaintenance.WaitForHeadroomAsync(stoppingToken).ConfigureAwait(false);
                    var tenantName = tenantNames[index];
                    using var progress = UpgradeProgress.EnterTenant(tenantName, index + 1, tenantNames.Count, batch);
                    DosResult result;
                    try
                    {
                        result = await _upgrade.UpgradeTenantAsync(tenantName, null, stoppingToken).ConfigureAwait(false);
                    }
                    catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
                    {
                        // 单租户异常不能逃逸到 BackgroundService 并令宿主退出。
                        result = new DosResult(0, null, ex.GetType().Name)
                        {
                            DataAppend = new JObject { ["Retryable"] = IsTransientDependencyFailure(ex) }
                        };
                    }
                    if (attempt < maxAttempts && (result?.DataAppend as JObject)?.Value<bool>("Retryable") == true)
                    {
                        deferred.Add(index);
                        UpgradeProgress.WriteLine($"Microi：租户维护暂缓，将在下一轮重试（{attempt}/{maxAttempts}）。");
                        continue;
                    }
                    var success = result?.Code == 1;
                    UpgradeProgress.WriteLine(success ? "Microi：当前租户升级检查完成。"
                        : $"Microi：【Error异常】平台自动升级失败：{result?.Msg}");
                    UpgradeProgress.FinishTenant(success);
                    processed++;
                }
                pending = deferred;
            }
            UpgradeProgress.WriteBatchSummary(batch, tenantNames.Count, processed, stoppingToken.IsCancellationRequested);
        }

        internal static bool IsTransientDependencyFailure(Exception error)
        {
            if (Database.ClassifyConnectionFailure(error) is "DatabaseMaintenanceDeferred" or "DatabasePoolExhausted"
                or "DatabaseCapacityExceeded" or "DatabaseEndpointUnreachable" or "DatabaseHostInvalid") return true;
            for (var cause = error; cause != null; cause = cause.InnerException)
                if (cause is RedisConnectionException or RedisTimeoutException || cause.Message.Contains("[ErrorCode=UpgradeLeaseUnavailable]"))
                    return true;
            return false;
        }
    }
}
