using System.Text.Json;
using System.Threading.Channels;
using Dos.Common;
using Microi.net;

namespace Microi.net.Api;

/// <summary>仅消费本机 Compose 挂载的宿主磁盘事件，并复用主租户 MongoDB 系统日志的持久化回执。</summary>
internal sealed class HostDiskAuditService(IMongoDB mongo, ILogger<HostDiskAuditService> logger) : BackgroundService
{
    internal const string MountDirectory = "/app/host-disk-guard-logs";
    internal const string Source = "Microi.HostDiskGuard";
    private const string Suffix = ".event.json";
    private const int BatchSize = 64;
    private const int MaximumEventBytes = 16 * 1024;
    private static readonly TimeSpan BatchInterval = TimeSpan.FromSeconds(1);
    private static readonly TimeSpan ReconcileInterval = TimeSpan.FromMinutes(5);
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        MaxDepth = 16
    };
    private static readonly EnumerationOptions EventFiles = new()
    {
        AttributesToSkip = FileAttributes.ReparsePoint | FileAttributes.Device,
        IgnoreInaccessible = false
    };

    private sealed record Event(int Schema, string Id, long OccurredAt, string Node, string Action, bool? Success,
        string Target, JsonElement Details);

    protected override Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!OperatingSystem.IsLinux() || !Directory.Exists(MountDirectory)
            || string.IsNullOrWhiteSpace(OsClientDefault.OsClient)) return Task.CompletedTask;
        var delivery = new Delivery(MountDirectory, OsClientDefault.OsClient, mongo.AddSysLogs, logger, TimeProvider.System);
        return MonitorAsync(MountDirectory, delivery.DeliverBatchAsync, logger, stoppingToken);
    }

    internal static async Task MonitorAsync(
        string directory, Func<CancellationToken, Task<DeliveryResult>> deliverBatch, ILogger logger, CancellationToken stoppingToken)
    {
        var wake = Channel.CreateBounded<bool>(new BoundedChannelOptions(1)
        {
            SingleReader = true, FullMode = BoundedChannelFullMode.DropWrite
        });
        using var watcher = new FileSystemWatcher(directory, "*" + Suffix) { NotifyFilter = NotifyFilters.FileName };
        watcher.Created += (_, _) => wake.Writer.TryWrite(true);
        watcher.Renamed += (_, _) => wake.Writer.TryWrite(true);
        watcher.Error += (_, _) => wake.Writer.TryWrite(true);
        try { watcher.EnableRaisingEvents = true; }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            logger.LogWarning("宿主维护日志目录监听暂不可用，将定期补扫。ErrorType={ErrorType}", error.GetType().Name);
        }

        // 先订阅再扫描。通知合并到一个唤醒信号，补扫覆盖监听溢出或不支持通知的挂载。
        while (!stoppingToken.IsCancellationRequested)
        {
            wake.Reader.TryRead(out _);
            var result = await deliverBatch(stoppingToken);
            if (result.RetryDelay is { } delay)
            {
                await Task.Delay(delay, stoppingToken);
                continue;
            }
            if (!result.MoreFiles)
            {
                using var reconcile = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                reconcile.CancelAfter(ReconcileInterval);
                try { await wake.Reader.ReadAsync(reconcile.Token); }
                catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested) { }
            }
            await Task.Delay(BatchInterval, stoppingToken);
        }
    }

    internal readonly record struct DeliveryResult(int ConfirmedCount, bool MoreFiles, TimeSpan? RetryDelay = null);
    private sealed record Batch(string[] Paths, SysLogParam[] Logs, bool MoreFiles);

    internal sealed class Delivery(string directory, string mainTenant,
        Func<IReadOnlyCollection<SysLogParam>, Task<DosResult>> persist, ILogger logger, TimeProvider clock)
    {
        private static readonly TimeSpan MinimumRetry = TimeSpan.FromSeconds(30);
        private static readonly TimeSpan MaximumRetry = TimeSpan.FromMinutes(5);
        private Batch? pending;
        private int failures;
        private int cleanupIndex;
        private bool mongoConfirmed;

        internal async Task<DeliveryResult> DeliverBatchAsync(CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                // 同一批失败时保留已解析的数据和原文件，退避期内的通知只合并信号。
                pending ??= ReadBatch(directory, mainTenant, logger, cancellationToken);
                if (pending.Logs.Length != 0 && !mongoConfirmed)
                {
                    var result = await persist(pending.Logs);
                    if (result.Code != 1)
                        return Defer(result.DataAppend as SysLogStorageRetry, "MongoNotConfirmed");
                    mongoConfirmed = true;
                }
                // Mongo 已确认后，遇到挂载权限或 I/O 故障只重试删除未清理的文件。
                while (cleanupIndex < pending.Paths.Length)
                {
                    File.Delete(pending.Paths[cleanupIndex]);
                    cleanupIndex++;
                }
                var delivered = new DeliveryResult(pending.Logs.Length, pending.MoreFiles);
                pending = null;
                mongoConfirmed = false;
                cleanupIndex = 0;
                failures = 0;
                return delivered;
            }
            catch (Exception error) when (!cancellationToken.IsCancellationRequested)
            {
                return Defer(null, error.GetType().Name);
            }
        }

        private DeliveryResult Defer(SysLogStorageRetry? hint, string reason)
        {
            if (failures == 0)
                logger.LogWarning("宿主维护日志交付暂停，映射目录中的未清理事件会保留。ErrorType={ErrorType}", reason);
            var delay = MinimumRetry * (1 << failures);
            failures = Math.Min(failures + 1, 4);
            if (hint != null)
            {
                var storageDelay = hint.NotBeforeUtc - clock.GetUtcNow().UtcDateTime;
                if (storageDelay > delay) delay = storageDelay;
            }
            return new DeliveryResult(0, false, delay > MaximumRetry ? MaximumRetry : delay);
        }
    }

    private static Batch ReadBatch(string directory, string mainTenant, ILogger logger, CancellationToken cancellationToken)
    {
        var paths = new List<string>();
        var logs = new List<SysLogParam>();
        var examined = 0;
        var invalid = 0;
        foreach (var file in new DirectoryInfo(directory).EnumerateFiles("*" + Suffix, EventFiles).Take(BatchSize))
        {
            examined++;
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                var row = Read(file, mainTenant);
                if (row == null)
                {
                    file.MoveTo(file.FullName + ".invalid");
                    invalid++;
                    continue;
                }
                paths.Add(file.FullName);
                logs.Add(row);
            }
            catch (FileNotFoundException) { }
        }
        if (invalid != 0)
            logger.LogWarning("已在原挂载目录保留 {Count} 条无效的宿主磁盘维护事件，等待检查。", invalid);
        return new Batch(paths.ToArray(), logs.ToArray(), examined == BatchSize);
    }

    private static SysLogParam? Read(FileInfo file, string mainTenant)
    {
        var id = file.Name[..^Suffix.Length];
        if (!Guid.TryParseExact(id, "N", out var guid) || id != guid.ToString("N")
            || file.Length is <= 0 or > MaximumEventBytes) return null;
        using var stream = file.Open(FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        if (stream.Length is <= 0 or > MaximumEventBytes) return null;
        var bytes = new byte[stream.Length];
        stream.ReadExactly(bytes);
        Event? entry;
        try { entry = JsonSerializer.Deserialize<Event>(bytes, JsonOptions); }
        catch (JsonException) { return null; }
        if (entry is not { Schema: 1, Success: bool success, Node.Length: > 0 and <= 255, Target.Length: <= 96 }
            || entry.Id != id || entry.OccurredAt <= 0 || entry.OccurredAt > DateTimeOffset.MaxValue.ToUnixTimeMilliseconds()
            || entry.Details.ValueKind != JsonValueKind.Object) return null;
        var title = entry.Action switch
        {
            "PolicyChanged" => "策略更新",
            "CleanupQueued" => "清理任务入队",
            "CleanupFinished" => "清理任务回执",
            "CapacityChecked" => "容量巡检",
            "UpdateBlocked" => "容量保护阻止更新",
            "MaintenanceFailed" => "维护执行失败",
            _ => null
        };
        if (title == null) return null;
        return new SysLogParam
        {
            OsClient = mainTenant,
            EventId = UserBehaviorAudit.DeterministicEventId($"{Source}|{mainTenant.ToLowerInvariant()}|{id}"),
            OccurredAt = DateTimeOffset.FromUnixTimeMilliseconds(entry.OccurredAt).LocalDateTime,
            Category = "Operations", Type = Source, Source = Source, ServiceName = Source,
            NodeId = entry.Node, TargetType = "HostDiskMaintenance", TargetId = entry.Target,
            Action = entry.Action, Success = success, Level = success ? 1 : 3,
            Title = $"宿主磁盘维护：{title}", Content = entry.Details.GetRawText(), OtherInfo = $"HostEventId={id}"
        };
    }
}
