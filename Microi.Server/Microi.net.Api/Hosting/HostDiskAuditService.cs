using System.Text.Json;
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

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!OperatingSystem.IsLinux() || !Directory.Exists(MountDirectory)) return;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        do
        {
            try
            {
                while (!stoppingToken.IsCancellationRequested &&
                    await DeliverBatchAsync(MountDirectory, OsClientDefault.OsClient, mongo.AddSysLogs, logger, stoppingToken) == BatchSize) { }
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("宿主磁盘维护日志暂未补传，等待重试。ErrorType={ErrorType}", error.GetType().Name);
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    internal static async Task<int> DeliverBatchAsync(
        string directory, string mainTenant, Func<IReadOnlyCollection<SysLogParam>, Task<DosResult>> persist,
        ILogger logger, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(mainTenant)) return 0;
        var batch = new List<(string Path, SysLogParam Log)>(BatchSize);
        foreach (var file in new DirectoryInfo(directory).EnumerateFiles("*" + Suffix, EventFiles).Take(BatchSize))
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                var row = Read(file, mainTenant);
                if (row == null)
                {
                    file.MoveTo(file.FullName + ".invalid");
                    logger.LogWarning("无效的宿主磁盘维护事件已保存在原挂载目录，等待检查。");
                    continue;
                }
                batch.Add((file.FullName, row));
            }
            catch (FileNotFoundException) { }
        }
        if (batch.Count == 0) return 0;

        cancellationToken.ThrowIfCancellationRequested();
        // 数据库失败或 API 退出时，已刷盘的原文件就是故障暂存。Mongo 确认前不删除或写入容器临时层。
        var result = await persist(batch.Select(item => item.Log).ToArray());
        if (result.Code != 1)
        {
            logger.LogWarning("MongoDB 未确认宿主磁盘维护日志，保留映射目录中的 {Count} 条待补传事件。", batch.Count);
            return 0;
        }
        foreach (var item in batch) File.Delete(item.Path);
        return batch.Count;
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
