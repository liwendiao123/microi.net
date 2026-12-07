using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Microi.HostDiskMaintenance;

internal static class UnixHttp
{
    internal const int MaxResponse = 8 * 1024 * 1024;

    internal sealed class Connection : IDisposable
    {
        private readonly Socket socket;
        private readonly BufferedStream stream;
        private bool reusable = true;

        internal Connection(string path, TimeSpan timeout)
        {
            socket = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified)
            {
                ReceiveTimeout = checked((int)timeout.TotalMilliseconds),
                SendTimeout = checked((int)timeout.TotalMilliseconds),
            };
            try
            {
                using var deadline = new CancellationTokenSource(timeout);
                socket.ConnectAsync(new UnixDomainSocketEndPoint(path), deadline.Token).GetAwaiter().GetResult();
                stream = new BufferedStream(new NetworkStream(socket, ownsSocket: true), 8192);
            }
            catch (Exception error) when (error is SocketException or IOException or OperationCanceledException)
            {
                socket.Dispose();
                throw new GuardException("无法连接本机 Unix 控制通道。", 503);
            }
        }

        private string Line()
        {
            Span<byte> line = stackalloc byte[8192];
            for (var offset = 0; offset < line.Length; offset++)
            {
                var current = stream.ReadByte();
                if (current < 0) throw new EndOfStreamException();
                if (current == '\n' && offset > 0 && line[offset - 1] == '\r')
                    return Encoding.ASCII.GetString(line[..(offset - 1)]);
                line[offset] = (byte)current;
            }
            throw new IOException("Unix HTTP 响应头超出预算。");
        }

        private byte[] ReadBody(int? size, bool chunked)
        {
            if (!chunked && size is { } length)
            {
                if (length < 0 || length > MaxResponse) throw new IOException("Unix HTTP 响应超出预算。");
                var bytes = new byte[length];
                stream.ReadExactly(bytes);
                return bytes;
            }
            using var body = new MemoryStream();
            var buffer = new byte[8192];
            if (!chunked)
            {
                reusable = false;
                int read;
                while ((read = stream.Read(buffer)) > 0)
                {
                    if (body.Length + read > MaxResponse) throw new IOException("Unix HTTP 响应超出预算。");
                    body.Write(buffer, 0, read);
                }
                return body.ToArray();
            }
            while (true)
            {
                var chunk = Line().Split(';', 2)[0];
                if (!int.TryParse(chunk, System.Globalization.NumberStyles.HexNumber, System.Globalization.CultureInfo.InvariantCulture, out var count)
                    || count < 0 || count + body.Length > MaxResponse)
                    throw new IOException("Unix HTTP 分块长度无效。");
                if (count == 0)
                {
                    for (var trailer = 0; trailer < 64; trailer++)
                    {
                        if (Line().Length == 0) return body.ToArray();
                    }
                    throw new IOException("Unix HTTP 响应尾部超出预算。");
                }
                while (count > 0)
                {
                    var part = Math.Min(buffer.Length, count);
                    stream.ReadExactly(buffer.AsSpan(0, part));
                    body.Write(buffer, 0, part);
                    count -= part;
                }
                if (stream.ReadByte() != '\r' || stream.ReadByte() != '\n')
                    throw new IOException("Unix HTTP 分块边界无效。");
            }
        }

        internal JsonNode? Request(HttpMethod method, string path, JsonObject? body, bool missing, bool control,
            CancellationToken cancellation)
        {
            if (!reusable || !path.StartsWith('/') || path.Any(character => character <= ' ' || character > '~'))
                throw new GuardException("Unix 控制连接或请求路径无效。", 503);
            cancellation.ThrowIfCancellationRequested();
            using var cancel = cancellation.Register(() => socket.Dispose());
            try
            {
                var payload = body is null ? [] : Encoding.UTF8.GetBytes(body.ToJsonString());
                if (payload.Length > 65536) throw new GuardException("维护请求过大。", 413);
                stream.Write(Encoding.ASCII.GetBytes($"{method.Method} {path} HTTP/1.1\r\nHost: localhost\r\n" +
                    $"Content-Length: {payload.Length}\r\nContent-Type: application/json\r\n\r\n"));
                stream.Write(payload);
                stream.Flush();
                var line = Line().Split(' ', 3);
                if (line.Length < 2 || line[0] is not ("HTTP/1.1" or "HTTP/1.0") || !int.TryParse(line[1], out var status))
                    throw new IOException("Unix HTTP 响应状态无效。");
                reusable = line[0] == "HTTP/1.1";
                var chunked = false;
                int? length = null;
                for (var index = 0; index < 64; index++)
                {
                    var header = Line();
                    if (header.Length == 0) break;
                    if (index == 63) throw new IOException("Unix HTTP 响应头超出预算。");
                    var parts = header.Split(':', 2);
                    if (parts.Length != 2) throw new IOException("Unix HTTP 响应头无效。");
                    var value = parts[1].Trim();
                    if (parts[0].Equals("Content-Length", StringComparison.OrdinalIgnoreCase))
                    {
                        if (length.HasValue || !int.TryParse(value, out var count)) throw new IOException("Unix HTTP 长度无效。");
                        length = count;
                    }
                    if (parts[0].Equals("Transfer-Encoding", StringComparison.OrdinalIgnoreCase))
                    {
                        if (chunked || !value.Equals("chunked", StringComparison.OrdinalIgnoreCase))
                            throw new IOException("Unix HTTP 传输编码无效。");
                        chunked = true;
                    }
                    if (parts[0].Equals("Connection", StringComparison.OrdinalIgnoreCase) && value.Equals("close", StringComparison.OrdinalIgnoreCase))
                        reusable = false;
                }
                if (chunked && length.HasValue) throw new IOException("Unix HTTP 响应边界不明确。");
                var bytes = status == 204 ? [] : ReadBody(length, chunked);
                if (missing && status == 404) return null;
                if (status < 200 || status >= 300)
                {
                    if (control && JsonNode.Parse(bytes) is JsonObject error)
                        throw new GuardException(error.StringOrEmpty("error"), status);
                    throw new GuardException($"Docker 未确认操作，HTTP {status}。", status == 409 ? 409 : 503);
                }
                return bytes.Length == 0 ? null : JsonNode.Parse(bytes);
            }
            catch (Exception error) when (error is IOException or SocketException or OperationCanceledException or JsonException
                or ObjectDisposedException)
            {
                reusable = false;
                throw new GuardException(control ? "无法确认宿主维护控制响应。" : "Docker 连接中断或清单不可确认。", 503);
            }
        }

        public void Dispose() => stream.Dispose();
    }

    internal static JsonNode? Request(string socket, TimeSpan timeout, HttpMethod method, string path, JsonObject? body = null,
        bool missing = false, bool control = false, CancellationToken cancellation = default)
    {
        using var connection = new Connection(socket, timeout);
        return connection.Request(method, path, body, missing, control, cancellation);
    }
}

internal interface IDockerDiskClient
{
    JsonObject Info();
    JsonObject? Container(string name);
    JsonObject? Image(string image);
    JsonArray Containers();
    JsonArray Images();
    string[] Volumes();
    void RemoveImage(string image, string engine, string[] tags, string[] digests);
}

internal sealed class DockerDiskClient(string path) : IDockerDiskClient
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(8);
    private string prefix = "";

    private JsonNode? Get(string resource, bool missing = false) =>
        UnixHttp.Request(path, Timeout, HttpMethod.Get, prefix + resource, missing: missing);

    internal static string ImagePath(string id) => "/images/" + Uri.EscapeDataString(id) + "/json";

    public JsonObject Info()
    {
        if (prefix.Length == 0)
        {
            var version = Json.Object(Get("/version"));
            var maxVersion = new Version(1, 53);
            if (!Version.TryParse(version.StringOrEmpty("ApiVersion"), out var api)
                || api < new Version(1, 41) || version.StringOrEmpty("Os") != "linux")
                throw new GuardException("宿主维护需要 Linux Docker Engine API 1.41+。", 503);
            prefix = "/v" + (api < maxVersion ? api : maxVersion).ToString(2);
        }
        return Json.Object(Get("/info"));
    }

    public JsonObject? Container(string name) => Get("/containers/" + Uri.EscapeDataString(name) + "/json", true)?.AsObject();
    public JsonObject? Image(string image) => Get(ImagePath(image), true)?.AsObject();
    public JsonArray Containers() => Json.Array(Get("/containers/json?all=1"));
    public JsonArray Images() => Json.Array(Get("/images/json?all=1"));
    public string[] Volumes() => Json.ArrayOrEmpty(Json.Object(Get("/volumes"))["Volumes"])
        .Select(volume => Json.Object(volume).Text("Name")).Order(StringComparer.Ordinal).ToArray();

    public void RemoveImage(string image, string engine, string[] tags, string[] digests)
    {
        if (!DiskGuard.ImageId().IsMatch(image)) throw new GuardException("只能按完整镜像 ID 回收。", 400);
        // 单连接绑定清单和删除，断连后的新 Engine 必须重新预览，不能由 HTTP 客户端重试写入。
        using var connection = new UnixHttp.Connection(path, Timeout);
        JsonNode? Read(string route, bool missing = false) =>
            connection.Request(HttpMethod.Get, prefix + route, null, missing, false, default);
        if (Json.Object(Read("/info")).Text("ID") != engine)
            throw new GuardException("Docker 引擎在回收前发生变化。");
        if (Json.Array(Read("/containers/json?all=1")).Any(container => Json.Object(container).Text("ImageID") == image))
            throw new GuardException("镜像新增容器引用，已跳过。");
        var actual = Json.Object(Read(ImagePath(image)));
        if (actual.Text("Id") != image || !DiskGuard.ImageReferences(actual, "RepoTags").SequenceEqual(tags)
            || !DiskGuard.ImageReferences(actual, "RepoDigests").SequenceEqual(digests))
            throw new GuardException("镜像身份或引用在回收前发生变化。");
        connection.Request(HttpMethod.Delete, prefix + "/images/" + Uri.EscapeDataString(image) + "?force=0&noprune=1", null, false, false, default);
        if (Read(ImagePath(image), missing: true) is not null)
            throw new GuardException("Docker 未确认镜像已移除。", 503);
    }

}
