using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Microi.HostDiskMaintenance;

internal static class NativeHash
{
    internal static string FileSha256(string file) => Sha256(file, null);

    private static string Sha256(string file, MemoryStream? payload)
    {
        var start = new ProcessStartInfo("/usr/bin/sha256sum")
        {
            UseShellExecute = false,
            RedirectStandardInput = payload is not null,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        start.ArgumentList.Add("--");
        start.ArgumentList.Add(file);
        using var process = Process.Start(start) ?? throw new GuardException("无法启动宿主 SHA-256 校验。", 503);
        if (payload is not null)
        {
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            try
            {
                var data = payload.GetBuffer().AsMemory(0, checked((int)payload.Length));
                process.StandardInput.BaseStream.WriteAsync(data, deadline.Token).AsTask().GetAwaiter().GetResult();
                process.StandardInput.Close();
            }
            catch
            {
                if (!process.HasExited) process.Kill();
                throw;
            }
        }
        if (!process.WaitForExit(10000))
        {
            process.Kill();
            throw new GuardException("宿主 SHA-256 校验超时。", 503);
        }
        var digest = process.StandardOutput.ReadLine()?.Split(' ', 2)[0];
        if (process.ExitCode != 0 || digest is null || !DiskGuard.ImageId().IsMatch("sha256:" + digest))
            throw new GuardException("无法确认宿主维护可执行文件的 SHA-256。", 503);
        return digest;
    }

    // 预览绑定策略版本及其精确候选；宿主已有的 coreutils SHA-256 不引入 TLS 运行时。
    internal static string Fingerprint(string engine, string revision, JsonArray images, IEnumerable<string> protectedImages)
    {
        using var state = new MemoryStream();
        using (var writer = new Utf8JsonWriter(state))
        {
            writer.WriteStartArray();
            writer.WriteStringValue(engine);
            writer.WriteStringValue(revision);
            images.WriteTo(writer);
            writer.WriteStartArray();
            foreach (var image in protectedImages.Order(StringComparer.Ordinal)) writer.WriteStringValue(image);
            writer.WriteEndArray();
            writer.WriteEndArray();
        }
        return Sha256("-", state);
    }
}
