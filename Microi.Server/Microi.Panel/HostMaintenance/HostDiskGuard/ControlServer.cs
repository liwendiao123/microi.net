using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Microi.HostDiskMaintenance;

internal sealed class ControlServer(string socketPath, DiskGuard guard)
{
    private readonly SemaphoreSlim slots = new(8, 8);

    internal async Task Run(Func<bool> maintenanceEnabled, CancellationToken cancellation)
    {
        using var listener = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified);
        var previous = LinuxHost.Inspect(socketPath);
        if (previous is not null)
        {
            if (!previous.Value.Socket || previous.Value.Owner != 0)
                throw new GuardException("控制路径已被非托管 socket 占用。");
            File.Delete(socketPath);
        }
        listener.Bind(new UnixDomainSocketEndPoint(socketPath));
        var identity = LinuxHost.Inspect(socketPath);
        try
        {
            LinuxHost.ProtectSocket(socketPath);
            listener.Listen(8);
            using var stop = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            var worker = Task.Run(() => guard.Work(maintenanceEnabled, stop.Token));
            try
            {
                while (!cancellation.IsCancellationRequested)
                {
                    var socket = await listener.AcceptAsync(cancellation);
                    if (slots.Wait(0)) _ = Task.Run(() => Handle(socket, maintenanceEnabled, stop.Token));
                    else socket.Dispose();
                }
            }
            catch (OperationCanceledException) when (cancellation.IsCancellationRequested) { }
            finally
            {
                stop.Cancel();
                await worker.WaitAsync(TimeSpan.FromSeconds(30));
            }
        }
        finally
        {
            if (identity is { } bound && LinuxHost.Inspect(socketPath) is { Socket: true } current && current.Same(bound))
                File.Delete(socketPath);
        }
    }

    private async Task Handle(Socket socket, Func<bool> maintenanceEnabled, CancellationToken cancellation)
    {
        using var stream = new NetworkStream(socket, ownsSocket: true);
        using var readDeadline = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        readDeadline.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            JsonObject response;
            var status = 200;
            try
            {
                if (LinuxHost.PeerIsRoot(socket.Handle.ToInt32()) != 1)
                    throw new GuardException("仅允许本机 root 控制通道。", 403);
                var (method, path, body) = await Read(stream, readDeadline.Token);
                if ((method != "GET" || path != "/status") && !maintenanceEnabled())
                    throw new GuardException("宿主维护正在验证安装，暂不接受写入。", 503);
                response = guard.Dispatch(method, path, body);
            }
            catch (GuardException error)
            {
                status = error.Status;
                response = new JsonObject { ["error"] = error.Message };
            }
            catch (Exception error) when (error is JsonException or FormatException or InvalidOperationException)
            {
                status = 400;
                response = new JsonObject { ["error"] = "维护请求格式无效。" };
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                status = 503;
                response = new JsonObject { ["error"] = DiskGuard.SafeMessage(error) };
            }
            using var writeDeadline = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            writeDeadline.CancelAfter(TimeSpan.FromSeconds(5));
            await Respond(stream, status, response, writeDeadline.Token);
        }
        catch (Exception error) when (error is IOException or SocketException or OperationCanceledException) { }
        finally { slots.Release(); }
    }

    // 固定大小的 Unix HTTP 请求协议仅接受 Content-Length。未解析的请求不能进入维护写入。
    private static async Task<(string Method, string Path, JsonObject Body)> Read(NetworkStream stream, CancellationToken cancellation)
    {
        var header = new byte[8192];
        var bytes = 0;
        var separator = -1;
        while (bytes < header.Length && separator < 0)
        {
            var before = bytes;
            var received = await stream.ReadAsync(header.AsMemory(bytes), cancellation);
            if (received == 0) throw new GuardException("维护请求未完整接收。", 400);
            bytes += received;
            for (var offset = Math.Max(0, before - 3); offset <= bytes - 4; offset++)
            {
                if (header[offset] != '\r' || header[offset + 1] != '\n' || header[offset + 2] != '\r' || header[offset + 3] != '\n') continue;
                separator = offset;
                break;
            }
        }
        if (separator < 0) throw new GuardException("维护请求头过大。", 413);
        var lines = Encoding.ASCII.GetString(header, 0, separator).Split("\r\n");
        var requestLine = lines[0].Split(' ');
        if (requestLine.Length != 3 || requestLine[2] is not ("HTTP/1.0" or "HTTP/1.1"))
            throw new GuardException("维护请求行无效。", 400);

        int? length = null;
        foreach (var line in lines.Skip(1))
        {
            var delimiter = line.IndexOf(':');
            if (delimiter <= 0 || char.IsWhiteSpace(line[delimiter - 1]) || char.IsWhiteSpace(line[0]))
                throw new GuardException("维护请求头无效。", 400);
            var key = line[..delimiter];
            if (key.Equals("Transfer-Encoding", StringComparison.OrdinalIgnoreCase) || key.Equals("Expect", StringComparison.OrdinalIgnoreCase))
                throw new GuardException("维护通道仅接受定长请求。", 400);
            if (!key.Equals("Content-Length", StringComparison.OrdinalIgnoreCase)) continue;
            if (length.HasValue || !int.TryParse(line[(delimiter + 1)..].Trim(), System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out var size))
                throw new GuardException("维护请求长度无效。", 400);
            if (size > 65536) throw new GuardException("维护请求过大。", 413);
            length = size;
        }
        var remaining = length.GetValueOrDefault();
        var alreadyRead = bytes - separator - 4;
        if (alreadyRead > remaining) throw new GuardException("维护请求包含多余正文。", 400);
        if (remaining == 0) return (requestLine[0], requestLine[1], new JsonObject());
        var payload = new byte[remaining];
        Buffer.BlockCopy(header, separator + 4, payload, 0, alreadyRead);
        await stream.ReadExactlyAsync(payload.AsMemory(alreadyRead), cancellation);
        return (requestLine[0], requestLine[1], Json.Object(JsonNode.Parse(payload)));
    }

    private static async Task Respond(NetworkStream stream, int status, JsonObject body, CancellationToken cancellation)
    {
        var payload = Encoding.UTF8.GetBytes(body.ToJsonString());
        if (payload.Length > UnixHttp.MaxResponse)
        {
            status = 503;
            payload = """{"error":"维护响应超过预算。"}"""u8.ToArray();
        }
        var reason = status switch
        {
            200 => "OK", 400 => "Bad Request", 403 => "Forbidden", 404 => "Not Found",
            409 => "Conflict", 413 => "Content Too Large", _ => "Service Unavailable",
        };
        var header = Encoding.ASCII.GetBytes($"HTTP/1.1 {status} {reason}\r\nContent-Length: {payload.Length}\r\n" +
            "Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n");
        await stream.WriteAsync(header, cancellation);
        await stream.WriteAsync(payload, cancellation);
    }
}
