using System;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Net.NetworkInformation;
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
        private readonly DiskIoObservation disk = new DiskIoObservation();
        private readonly WindowsDiskIoCounters windowsDisk = new WindowsDiskIoCounters();
        private NetworkReading previousNetwork;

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
                ["network"] = CaptureNetwork(),
                ["diskIo"] = CaptureDisk(),
                ["apiEngines"] = JArray.FromObject(ExecutionObservation.ResourceLeaders(now, 4)),
                ["apiEngineBoundary"] = "CPU 为归属执行线程累计时间，活跃执行在下一个边界更新。分配量为托管分配，I/O 为数据库和外部 HTTP 累计等待。最多保留各维度的高耗用样本。"
            };
        }

        private JObject CaptureDisk()
        {
            try
            {
                if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) return windowsDisk.Capture();
                if (RuntimeInformation.IsOSPlatform(OSPlatform.Linux))
                {
                    var snapshot = disk.CaptureWindow();
                    var devices = (JArray)snapshot["Devices"];
                    snapshot["DevicesTruncated"] = devices.Count > 16;
                    snapshot["Devices"] = new JArray(devices.Take(16));
                    return snapshot;
                }
            }
            catch (Exception error) when (!(error is OutOfMemoryException)) { }
            return new JObject { ["status"] = "Unavailable" };
        }

        private JObject CaptureNetwork()
        {
            try
            {
                var interfaces = NetworkInterface.GetAllNetworkInterfaces()
                    .Where(item => item.NetworkInterfaceType != NetworkInterfaceType.Loopback)
                    .OrderBy(item => item.Id, StringComparer.Ordinal).Take(65).ToArray();
                if (interfaces.Length == 0) return new JObject { ["status"] = "Unavailable" };
                var sampled = interfaces.Take(64).Select(item => item.GetIPStatistics()).ToArray();
                var current = new NetworkReading
                {
                    Sent = sampled.Sum(item => item.BytesSent), Received = sampled.Sum(item => item.BytesReceived),
                    Timestamp = Stopwatch.GetTimestamp(),
                    InterfaceSet = string.Join("\n", interfaces.Select(item => item.Id))
                };
                var previous = previousNetwork;
                previousNetwork = current;
                var seconds = previous == null ? 0 : (current.Timestamp - previous.Timestamp) / (double)Stopwatch.Frequency;
                var canCompare = seconds > 0 && previous.InterfaceSet == current.InterfaceSet
                    && current.Sent >= previous.Sent && current.Received >= previous.Received;
                return JObject.FromObject(new
                {
                    Scope = "VisibleNonLoopbackInterfaces", InterfaceCount = sampled.Length, Truncated = interfaces.Length > 64,
                    SentBytes = current.Sent, ReceivedBytes = current.Received,
                    WindowSeconds = canCompare ? Math.Round(seconds, 3) : (double?)null,
                    SendBytesPerSecond = canCompare ? Math.Round((current.Sent - previous.Sent) / seconds, 2) : (double?)null,
                    ReceiveBytesPerSecond = canCompare ? Math.Round((current.Received - previous.Received) / seconds, 2) : (double?)null
                });
            }
            catch (Exception error) when (!(error is OutOfMemoryException)) { return new JObject { ["status"] = "Unavailable" }; }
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
                if (pools[0].Provider != "MySql.Data")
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
                if (server.Value<long?>("max_connections") is long maximum
                    && server.Value<long?>("Threads_connected") is long connected)
                {
                    // 无池探针提供同实例的实际压力，采样不改变服务器变量或租户连接串。
                    write.ObserveConnectionServerCapacity(maximum, connected, server.Value<long?>("Connection_errors_max_connections"));
                    result["pools"][0].Replace(JObject.FromObject(write.GetConnectionPoolSnapshot()));
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
            catch (Exception error) when (!(error is OutOfMemoryException))
            { result["server"]["errorType"] = error.GetType().Name; }
            return result;
        }

        private sealed class NetworkReading
        {
            internal long Sent, Received, Timestamp;
            internal string InterfaceSet;
        }
    }
}
