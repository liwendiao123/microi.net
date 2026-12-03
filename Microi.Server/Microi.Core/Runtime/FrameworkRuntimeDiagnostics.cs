using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>补充节点历史样本。只采集固定指标及脱敏归因，容量和来源不可知时保留空值。</summary>
    internal sealed class FrameworkRuntimeDiagnostics
    {
        private const int LiveSampleCount = 61;
        private static readonly WindowsDiskIoCounters WindowsDisk = new WindowsDiskIoCounters();
        private static readonly object IoGate = new object();
        private static readonly Queue<(DateTime At, JObject Network, JObject Disk)> IoSamples = new();

        internal JObject CaptureNode()
        {
            var now = DateTime.UtcNow;
            using var process = Process.GetCurrentProcess();
            return new JObject
            {
                ["contract"] = "runtime-resource-evidence/v1",
                ["observedAtUtc"] = now.ToString("O", CultureInfo.InvariantCulture),
                ["bootId"] = ExecutionObservation.BootId,
                ["processId"] = process.Id,
                ["residentBytes"] = process.WorkingSet64,
                ["privateBytes"] = process.PrivateMemorySize64,
                ["managedHeapBytes"] = GC.GetTotalMemory(false),
                ["gen2Collections"] = GC.CollectionCount(2),
                ["runtimeIntervals"] = JArray.FromObject(RuntimeLatencySampler.GetRecent().TakeLast(5)),
                ["processes"] = ProcessResourceSampler.GetMemoryEvidenceSnapshot(),
                ["network"] = ReadLatestIo(true),
                ["diskIo"] = ReadLatestIo(false),
                ["apiEngines"] = JArray.FromObject(ExecutionObservation.ResourceLeaders(now, 4)),
                ["apiEngineBoundary"] = "CPU 为归属执行线程累计时间，活跃执行在下一个边界更新。分配量为托管分配，I/O 为数据库和外部 HTTP 累计等待。最多保留各维度的高耗用样本。"
            };
        }

        // Only the existing node collector calls this, irrespective of browser count.
        internal static void SampleIo()
        {
            var now = DateTime.UtcNow;
            var policy = ObservabilityCollectionPolicy.Current;
            var networkEnabled = policy.Enabled("NetworkInterfaces");
            var diskEnabled = policy.Enabled("DiskIo");
            if (networkEnabled) NetworkTrafficObservabilityService.SampleNetworkInterfaces();
            else NetworkTrafficObservabilityService.ResetInterfaceSamples();
            var network = NetworkTrafficObservabilityService.ReadInterfaceSample();
            var disk = diskEnabled ? CaptureDisk() : DisabledDisk();
            if (diskEnabled && disk["Status"] == null) disk["Status"] = "Observed";
            lock (IoGate)
            {
                IoSamples.Enqueue((now, network, disk));
                while (IoSamples.Count > LiveSampleCount) IoSamples.Dequeue();
            }
        }

        private static JObject DisabledDisk()
        {
            DiskIoObservation.Reset();
            WindowsDisk.Reset();
            return new JObject { ["Status"] = "Disabled" };
        }

        internal static JObject ReadLatestIo(bool network)
        {
            if (!ObservabilityCollectionPolicy.Current.Enabled(network ? "NetworkInterfaces" : "DiskIo"))
                return new JObject { ["Status"] = "Disabled" };
            lock (IoGate)
            {
                if (IoSamples.Count == 0) return new JObject { ["Status"] = "Unavailable" };
                var sample = IoSamples.Last();
                return (JObject)(network ? sample.Network : sample.Disk).DeepClone();
            }
        }

        internal static JObject ReadIoTrend(bool network, string device)
        {
            var last = ReadLatestIo(network);
            var source = last.Value<string>("Status");
            var devices = last["Devices"] as JArray ?? new JArray();
            var fields = network
                ? new[] { "ReceiveBytesPerSecond", "SendBytesPerSecond" }
                : new[] { "ReadBytesPerSecond", "WriteBytesPerSecond", "ReadIops", "WriteIops", "AwaitMs", "ReadAwaitMs", "WriteAwaitMs",
                    "MergedReadIops", "MergedWriteIops", "BusyPercent" };
            var points = new JArray();
            JObject selected = null;
            if (source == "Observed")
            {
                (DateTime At, JObject Network, JObject Disk)[] samples;
                lock (IoGate) samples = IoSamples.ToArray();
                foreach (var sample in samples)
                {
                    var root = network ? sample.Network : sample.Disk;
                    var row = string.IsNullOrEmpty(device)
                        ? root : (root["Devices"] as JArray)?.OfType<JObject>().FirstOrDefault(x => x.Value<string>("Device") == device);
                    var point = new JObject { ["AtUtc"] = sample.At };
                    foreach (var field in fields) point[field] = row?[field]?.DeepClone() ?? JValue.CreateNull();
                    points.Add(point);
                }
                selected = string.IsNullOrEmpty(device) ? last
                    : devices.OfType<JObject>().FirstOrDefault(x => x.Value<string>("Device") == device);
            }
            return new JObject
            {
                ["Status"] = source,
                ["Scope"] = last["Scope"]?.DeepClone(),
                ["AggregateScope"] = last["AggregateScope"]?.DeepClone(),
                ["SampledAtUtc"] = last["SampledAtUtc"]?.DeepClone(),
                ["Devices"] = new JArray(devices.Select(row => row.Value<string>("Device"))),
                ["Current"] = selected == null ? null
                    : new JObject(selected.Properties().Where(p => p.Name != "Devices").Select(p => new JProperty(p.Name, p.Value.DeepClone()))),
                ["Points"] = points,
                ["SampleIntervalSeconds"] = FrameworkResourceTelemetry.FastIntervalSeconds
            };
        }

        private static JObject CaptureDisk()
        {
            try
            {
                if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) return WindowsDisk.Capture();
                if (RuntimeInformation.IsOSPlatform(OSPlatform.Linux))
                {
                    var snapshot = DiskIoObservation.Capture();
                    var devices = (JArray)snapshot["Devices"];
                    snapshot["DevicesTruncated"] = devices.Count > 32;
                    snapshot["Devices"] = new JArray(devices.Take(32));
                    return snapshot;
                }
            }
            catch (Exception error) when (!(error is OutOfMemoryException)) { }
            return new JObject { ["Status"] = "Unavailable" };
        }

        internal static async Task<JObject> CaptureDatabaseAsync(string primary, CancellationToken cancellationToken)
        {
            var result = new JObject
            {
                ["observedAtUtc"] = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                ["scope"] = "PrimaryTenantWriteAndReadPools",
                ["server"] = new JObject { ["status"] = "Unavailable" }
            };
            try
            {
                // 从运行时缓存取已载入租户，事故期间的采集不能触发重新初始化。
                var client = OsClientExtend.ClientList.Values.FirstOrDefault(item =>
                    string.Equals(item?.OsClient, primary, StringComparison.OrdinalIgnoreCase));
                var write = client?.Db?.Db;
                if (write == null) return result;
                var pools = new[] { write, client.DbRead?.Db }.Where(item => item != null)
                    .GroupBy(item => item.ConnectionPoolId).Select(group => group.First().GetConnectionPoolSnapshot()).ToArray();
                result["pools"] = JArray.FromObject(pools);
                if (pools[0].Provider != "MySql.Data" && pools[0].Provider != "MySqlConnector")
                {
                    result["server"]["status"] = "UnsupportedProvider";
                    return result;
                }
                if (pools[0].CircuitState != "Closed")
                {
                    result["server"]["status"] = "PoolBackoff";
                    return result;
                }

                // 一次只使用一个短时无池只读探针。探针失败不改变业务池退避，也不会抢用已有池连接。
                using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                budget.CancelAfter(TimeSpan.FromSeconds(3));
                using var isolated = Database.BeginIsolatedConnections();
                using var connection = await write.CreateConnectionAsync(budget.Token).ConfigureAwait(false);
                using var command = connection.CreateCommand();
                command.CommandTimeout = 2;
                command.CommandText = "SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Threads_running','Max_used_connections','Connection_errors_max_connections','Aborted_connects')";
                var server = new JObject();
                using (var reader = await command.ExecuteReaderAsync(budget.Token).ConfigureAwait(false))
                    while (await reader.ReadAsync(budget.Token).ConfigureAwait(false))
                        if (long.TryParse(Convert.ToString(reader.GetValue(1), CultureInfo.InvariantCulture), out var value))
                            server[reader.GetString(0)] = value;
                command.CommandText = "SELECT @@GLOBAL.max_connections, @@GLOBAL.max_user_connections";
                using (var reader = await command.ExecuteReaderAsync(budget.Token).ConfigureAwait(false))
                    if (await reader.ReadAsync(budget.Token).ConfigureAwait(false))
                    {
                        server["max_connections"] = Convert.ToInt64(reader.GetValue(0), CultureInfo.InvariantCulture);
                        server["max_user_connections"] = Convert.ToInt64(reader.GetValue(1), CultureInfo.InvariantCulture);
                    }
                server["status"] = "Observed";
                result["server"] = server;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
            catch (Exception error) when (!(error is OutOfMemoryException))
            { result["server"]["errorType"] = error.GetType().Name; }
            return result;
        }

    }
}
