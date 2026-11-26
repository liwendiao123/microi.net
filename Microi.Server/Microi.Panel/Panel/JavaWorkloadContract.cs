using System.Net;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Microi.Panel.Panel;

/// <summary>面板只接收 Java 制品身份，运行镜像、文件挂载、入口和网络由已登记的部署节点决定。</summary>
internal sealed partial record JavaWorkloadRelease(
    string Tenant,
    string AppKey,
    string Version,
    string SourceSha256,
    string ArtifactSha256,
    Guid RequestId,
    long ExpectedGeneration,
    string SourceObject = "",
    string? ImageId = null,
    bool Grpc = false,
    bool ImageArchive = false)
{
    private const long MaxArtifactBytes = 64 * 1024 * 1024;
    private const int ListenPort = 8080;

    [GeneratedRegex(@"\A[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?\z", RegexOptions.CultureInvariant)]
    private static partial Regex KeyPattern();

    [GeneratedRegex(@"\A(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}\z", RegexOptions.CultureInvariant)]
    private static partial Regex VersionPattern();

    [GeneratedRegex(@"\A[a-f0-9]{64}\z", RegexOptions.CultureInvariant)]
    private static partial Regex DigestPattern();

    internal static bool IsKey(string value) => KeyPattern().IsMatch(value ?? "");
    internal static bool IsImageId(string? value) => value is { Length: 71 }
        && value.StartsWith("sha256:", StringComparison.Ordinal) && DigestPattern().IsMatch(value[7..]);

    internal void Validate()
    {
        if (!KeyPattern().IsMatch(Tenant ?? "") || !KeyPattern().IsMatch(AppKey ?? "")
            || !VersionPattern().IsMatch(Version ?? "") || !DigestPattern().IsMatch(SourceSha256 ?? "")
            || !DigestPattern().IsMatch(ArtifactSha256 ?? "") || RequestId == Guid.Empty || ExpectedGeneration < 0
            || (ImageId != null && !IsImageId(ImageId)) || ((Grpc || ImageArchive) && ImageId == null)
            || (SourceObject ?? "").Length > 512 || (SourceObject ?? "").Any(character =>
                char.IsControl(character) || character is '?' or '#' or '\\'))
            throw new OpsException("租户、应用、版本、摘要或发布基线无效。", 400);
    }

    internal string ContainerName()
    {
        Validate();
        var nameBytes = System.Text.Encoding.UTF8.GetBytes($"{Tenant}\0{AppKey}\0{Version}\0{ArtifactSha256}");
        return (ImageId == null ? "mci-java-" : "mci-workload-") + Convert.ToHexStringLower(SHA256.HashData(nameBytes))[..32];
    }

    internal static async Task VerifyArtifact(Stream artifact, long length, string expectedSha256, CancellationToken ct)
    {
        if (!artifact.CanSeek || length is <= 0 or > MaxArtifactBytes || artifact.Length != length
            || expectedSha256 == null || !DigestPattern().IsMatch(expectedSha256))
            throw new OpsException("Java 制品长度或摘要无效。", 400);

        artifact.Position = 0;
        var hash = await SHA256.HashDataAsync(artifact, ct);
        if (!CryptographicOperations.FixedTimeEquals(hash, Convert.FromHexString(expectedSha256)))
            throw new OpsException("Java 制品字节与发布摘要不匹配。", 409);
        artifact.Position = 0;
    }

    internal JsonObject CreateContainer(string registeredRuntimeImage, string registeredNetworkId, string hostArtifactPath,
        string? resolvedImageId = null)
    {
        Validate();
        var digestOffset = registeredRuntimeImage.LastIndexOf("@sha256:", StringComparison.Ordinal);
        if (!DigestPattern().IsMatch(registeredNetworkId) || (ImageId == null &&
            (digestOffset <= 0 || !DigestPattern().IsMatch(registeredRuntimeImage[(digestOffset + 8)..])
             || !hostArtifactPath.StartsWith("/", StringComparison.Ordinal)
             || !hostArtifactPath.EndsWith($"/{ArtifactSha256}.jar", StringComparison.Ordinal)
             || hostArtifactPath.Split('/').Any(segment => segment is "." or ".."))))
            throw new OpsException("运行镜像、内网或制品路径尚未完成运维登记。", 409);

        var container = new JsonObject
        {
            ["Image"] = resolvedImageId ?? ImageId ?? registeredRuntimeImage,
            ["User"] = "65532:65532",
            ["Env"] = new JsonArray($"PORT={ListenPort}", "BIND_ADDRESS=0.0.0.0"),
            ["Labels"] = new JsonObject
            {
                ["io.microi.panel.java.tenant"] = Tenant,
                ["io.microi.panel.java.application"] = AppKey,
                ["io.microi.panel.java.version"] = Version,
                ["io.microi.panel.java.artifact"] = ArtifactSha256,
                ["io.microi.panel.java.source"] = SourceSha256,
                ["com.centurylinklabs.watchtower.enable"] = "false"
            },
            ["HostConfig"] = new JsonObject
            {
                ["Privileged"] = false,
                ["ReadonlyRootfs"] = true,
                ["CapDrop"] = new JsonArray("ALL"),
                ["SecurityOpt"] = new JsonArray("no-new-privileges:true"),
                ["NetworkMode"] = registeredNetworkId,
                ["Memory"] = 256L * 1024 * 1024,
                ["MemorySwap"] = 256L * 1024 * 1024,
                ["NanoCpus"] = 500_000_000,
                ["PidsLimit"] = 96,
                ["Tmpfs"] = new JsonObject { ["/tmp"] = "rw,noexec,nosuid,nodev,size=16777216" },
                ["LogConfig"] = new JsonObject
                {
                    ["Type"] = "json-file", ["Config"] = new JsonObject { ["max-size"] = "4m", ["max-file"] = "3" }
                },
                ["RestartPolicy"] = new JsonObject { ["Name"] = "unless-stopped" }
            }
        };
        if (ImageId == null)
        {
            container["Entrypoint"] = new JsonArray("java", "-jar", "/app/service.jar");
            container["WorkingDir"] = "/app";
            container["HostConfig"]!["Mounts"] = new JsonArray(new JsonObject
            {
                ["Type"] = "bind", ["Source"] = hostArtifactPath, ["Target"] = "/app/service.jar", ["ReadOnly"] = true
            });
        }
        else
        {
            container["Healthcheck"] = new JsonObject { ["Test"] = new JsonArray("NONE") };
        }
        return container;
    }

    internal static Uri ReadinessUri(string address)
    {
        if (!IPAddress.TryParse(address, out var ip) || ip.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork
            || IPAddress.IsLoopback(ip) || ip.Equals(IPAddress.Any))
            throw new OpsException("Docker 内网未分配有效候选实例地址。", 503);
        return new UriBuilder(Uri.UriSchemeHttp, ip.ToString(), ListenPort, "/readyz").Uri;
    }
}
