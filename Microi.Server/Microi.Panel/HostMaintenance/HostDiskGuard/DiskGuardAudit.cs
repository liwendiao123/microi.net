using System.IO.Enumeration;
using System.Text;
using System.Text.Json.Nodes;

namespace Microi.HostDiskMaintenance;

internal sealed class DiskGuardAudit(string stateDirectory)
{
    private const int MaximumFiles = 4096;
    private const int MaximumEventBytes = 16 * 1024;
    private readonly string directory = Path.Combine(stateDirectory, "logs");

    /// <summary>宿主先提交可独立重放的事件文件，API 确认 MongoDB 写入后才回收文件。</summary>
    internal void Write(string action, bool success, string target = "", JsonObject? details = null)
    {
        var id = Guid.NewGuid().ToString("N");
        var destination = Path.Combine(directory, id + ".event.json");
        var temporary = Path.Combine(directory, id + ".tmp");
        var ownsTemporary = false;
        try
        {
            LinuxHost.Private(directory);
            var entries = new FileSystemEnumerable<bool>(directory, static (ref FileSystemEntry entry) => true);
            if (entries.Take(MaximumFiles).Count() >= MaximumFiles)
                throw new IOException("维护日志待传目录达到上限。");
            var entry = new JsonObject
            {
                ["schema"] = 1, ["id"] = id, ["occurredAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                ["node"] = Environment.MachineName, ["action"] = action, ["success"] = success,
                ["target"] = target, ["details"] = details ?? new JsonObject()
            };
            var body = Encoding.UTF8.GetBytes(entry.ToJsonString());
            if (body.Length > MaximumEventBytes) throw new IOException("维护日志超过单条事件上限。");
            using (var file = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                ownsTemporary = true;
                file.Write(body);
                file.Flush(flushToDisk: true);
            }
            File.Move(temporary, destination);
            ownsTemporary = false;
            LinuxHost.FlushDirectory(directory);
        }
        catch (Exception failure) when (failure is IOException or UnauthorizedAccessException or GuardException)
        {
            Console.Error.WriteLine($"Microi：宿主磁盘维护日志未确认落盘（{failure.GetType().Name}），动作={action}，对象={target}。");
        }
        finally
        {
            if (ownsTemporary)
            {
                try { File.Delete(temporary); }
                catch (Exception failure) when (failure is IOException or UnauthorizedAccessException)
                {
                    Console.Error.WriteLine("Microi：宿主磁盘维护日志临时文件未能回收。");
                }
            }
        }
    }

    internal void Capacity(string action, JsonObject capacity, string target = "")
    {
        Write(action, !capacity.Boolean("blockUpdates"), target, new JsonObject
        {
            ["storageHealthy"] = capacity.Boolean("storageHealthy"),
            ["blocked"] = capacity.Boolean("blockUpdates"),
            ["warningCount"] = Json.Array(capacity["warnings"]).Count,
            ["reasonCount"] = Json.Array(capacity["reasons"]).Count,
            ["requiredBytes"] = capacity.Integer("requiredAdditionalBytes"),
            ["filesystems"] = Json.Objects(Json.Array(capacity["disks"]).Take(8).Select(value =>
            {
                var sample = Json.Object(value);
                var path = sample.Text("path");
                sample = Json.Copy(sample);
                sample["path"] = path.Length > 120 ? path[..120] : path;
                return sample;
            }))
        });
    }

    internal void Cleanup(JsonObject job)
    {
        var state = job.Text("state");
        Write("CleanupFinished", state == "Succeeded", job.Text("id"), new JsonObject
        {
            ["state"] = state, ["mode"] = job.StringOrEmpty("mode"),
            ["removedImages"] = job["deleted"]?.DeepClone(),
            ["skippedCount"] = Json.ArrayOrEmpty(job["skipped"]).Count,
            ["volumeListUnchanged"] = job["volumeListUnchanged"]?.DeepClone(),
            ["remainingCandidates"] = job["remainingCandidates"]?.DeepClone(),
            ["pressureRemaining"] = job["pressureRemaining"]?.DeepClone(),
            ["uncertainImage"] = job["inFlight"]?.DeepClone()
        });
    }
}
