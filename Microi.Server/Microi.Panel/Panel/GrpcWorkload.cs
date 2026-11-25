using System.Buffers.Binary;
using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Microi.Panel.Panel;

internal static partial class GrpcWorkload
{
    private const int MaxMessageBytes = 12000;

    [GeneratedRegex(@"\A/[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/[A-Za-z_][A-Za-z0-9_]*\z",
        RegexOptions.CultureInvariant)]
    private static partial Regex MethodPath();

    internal static bool IsMethodPath(string path) => path is { Length: <= 256 } && MethodPath().IsMatch(path);

    internal static async Task<bool> Ready(HttpClient client, Uri uri, CancellationToken ct)
    {
        var target = new UriBuilder(uri) { Path = "/grpc.health.v1.Health/Check" }.Uri;
        var response = await Send(client, target, [], ct);
        return response.AsSpan().SequenceEqual(new byte[] { 8, 1 });
    }

    internal static async Task<IResult> Invoke(HttpClient client, Uri target, HttpRequest request, CancellationToken ct)
    {
        if (request.ContentLength is not (>= 1 and <= 16384))
            throw new OpsException("gRPC 请求大小无效。", 413);

        byte[] payload;
        try
        {
            using var document = await JsonDocument.ParseAsync(request.Body, cancellationToken: ct);
            if (document.RootElement.ValueKind != JsonValueKind.Object
                || !document.RootElement.TryGetProperty("messageBase64", out var message)
                || message.ValueKind != JsonValueKind.String)
                throw new OpsException("gRPC 请求必须提供 messageBase64。", 400);
            payload = message.GetBytesFromBase64();
        }
        catch (Exception error) when (error is JsonException or FormatException)
        {
            throw new OpsException("gRPC 请求不是有效的 protobuf Base64 消息。", 400);
        }
        if (payload.Length > MaxMessageBytes)
            throw new OpsException("gRPC protobuf 消息超过大小限制。", 413);

        try
        {
            var reply = await Send(client, target, payload, ct);
            return Results.Json(new { messageBase64 = Convert.ToBase64String(reply) });
        }
        catch (Exception error) when (!ct.IsCancellationRequested && error is HttpRequestException or OperationCanceledException)
        {
            throw new OpsException("gRPC 服务不可达或超过调用时限。", 502);
        }
    }

    private static async Task<byte[]> Send(HttpClient client, Uri target, byte[] payload, CancellationToken ct)
    {
        var frame = new byte[5 + payload.Length];
        BinaryPrimitives.WriteInt32BigEndian(frame.AsSpan(1, 4), payload.Length);
        payload.CopyTo(frame, 5);
        using var request = new HttpRequestMessage(HttpMethod.Post, target)
        {
            Version = HttpVersion.Version20,
            VersionPolicy = HttpVersionPolicy.RequestVersionExact,
            Content = new ByteArrayContent(frame)
        };
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/grpc");
        request.Headers.TE.Add(new TransferCodingWithQualityHeaderValue("trailers"));
        request.Headers.Add("grpc-timeout", "2500m");
        using var response = await client.SendAsync(request, ct);
        var mediaType = response.Content.Headers.ContentType?.MediaType;
        if (response.StatusCode != HttpStatusCode.OK || response.Version != HttpVersion.Version20
            || mediaType is not ("application/grpc" or "application/grpc+proto"))
            throw new OpsException("gRPC 服务返回无效的 HTTP/2 响应。", 502);

        var received = await response.Content.ReadAsByteArrayAsync(ct);
        var hasStatus = response.TrailingHeaders.TryGetValues("grpc-status", out var statuses);
        if (!hasStatus || !statuses!.SequenceEqual(new[] { "0" })
            || received.Length is < 5 or > MaxMessageBytes + 5
            || received[0] != 0 || BinaryPrimitives.ReadInt32BigEndian(received.AsSpan(1, 4)) != received.Length - 5)
            throw new OpsException("gRPC 服务未返回成功的单条 protobuf 响应。", 502);
        return received[5..];
    }
}
