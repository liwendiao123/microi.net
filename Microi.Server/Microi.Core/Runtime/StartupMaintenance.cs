using System;
using System.Threading;
using System.Threading.Tasks;

namespace Microi.net
{
    internal static class StartupMaintenance
    {
        internal const int SmallInstallation = 8;

        internal static bool IsBusy(RuntimeLatencySample sample, DateTime now, int processors, long queued)
        {
            if (queued >= Math.Max(8, processors * 2)) return true;
            if (sample == null || sample.EndedAtUtc > now || now - sample.EndedAtUtc > TimeSpan.FromSeconds(3))
                return false;
            return sample.ProcessCpuPercentRaw >= processors * 75
                || sample.HostCpu?.BusyPercent >= 85
                || sample.SamplerWakeDelayMs >= 250
                || (sample.WindowMs > 0 && sample.GcPauseMs >= sample.WindowMs * 0.2);
        }

        internal static async Task WaitForHeadroomAsync(CancellationToken cancellationToken)
        {
            for (var check = 0; check < 4; check++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var recent = RuntimeLatencySampler.GetRecent();
                if (!IsBusy(recent.Length == 0 ? null : recent[^1], DateTime.UtcNow,
                    Environment.ProcessorCount, ThreadPool.PendingWorkItemCount)) return;
                await Task.Delay(250, cancellationToken).ConfigureAwait(false);
            }
        }
    }
}
