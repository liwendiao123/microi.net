using System.Formats.Tar;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Microi.Panel.Panel;

internal static partial class WorkloadImageArchive
{
    internal const long MaxBytes = 256L * 1024 * 1024;
    private const long MaxExpandedBytes = 768L * 1024 * 1024;
    private const int MaxMetadataBytes = 1024 * 1024;
    private const string BlobPrefix = "blobs/sha256/";

    [GeneratedRegex(@"\Ablobs/sha256/[a-f0-9]{64}\z", RegexOptions.CultureInvariant)]
    private static partial Regex BlobName();

    internal static async Task<string> Import(Stream body, long length, JavaWorkloadRelease release, string directory,
        DockerEngine docker, CancellationToken ct)
    {
        await using var input = TemporaryFile(directory);
        await body.CopyToAsync(input, ct);
        if (input.Length != length || length is <= 0 or > MaxBytes)
            throw new OpsException("镜像归档长度与发布请求不一致。", 400);

        input.Position = 0;
        var hash = await SHA256.HashDataAsync(input, ct);
        if (Convert.ToHexStringLower(hash) != release.ArtifactSha256)
            throw new OpsException("镜像归档与发布摘要不一致。", 409);

        await using var sanitized = TemporaryFile(directory);
        var target = "microi-managed/" + release.ContainerName() + ":artifact";
        try
        {
            await Normalize(input, sanitized, release.ImageId!, target, ct);
        }
        catch (Exception error) when (error is FormatException or System.Text.Json.JsonException
            or InvalidDataException or EndOfStreamException or InvalidOperationException)
        {
            throw new OpsException("镜像归档格式无效。", 400);
        }
        sanitized.Position = 0;
        return await docker.LoadWorkloadImage(sanitized, target, ct);
    }

    private static async Task Normalize(Stream input, Stream output, string imageId, string target, CancellationToken ct)
    {
        var identityName = BlobPrefix + imageId[7..];
        input.Position = 0;
        var files = new HashSet<string>(StringComparer.Ordinal);
        JsonNode? manifest = null;
        JsonNode? identity = null;
        using (var reader = new TarReader(input, leaveOpen: true))
        {
            var count = 0;
            while (await reader.GetNextEntryAsync(cancellationToken: ct) is { } entry)
            {
                if (++count > 256)
                    throw new OpsException("镜像归档条目超出限制。", 400);
                if (entry.EntryType == TarEntryType.Directory && entry.Name is "blobs/" or "blobs/sha256/")
                    continue;
                if (entry.EntryType is not (TarEntryType.RegularFile or TarEntryType.V7RegularFile)
                    || !files.Add(entry.Name) || entry.Length is <= 0 or > MaxBytes || entry.DataStream == null
                    || (entry.Name is not ("manifest.json" or "index.json" or "oci-layout" or "repositories")
                        && !BlobName().IsMatch(entry.Name)))
                    throw new OpsException("镜像归档包含不受支持或重复的条目。", 400);
                if (entry.Name != "manifest.json" && entry.Name != identityName)
                    continue;
                if (entry.Length > MaxMetadataBytes)
                    throw new OpsException("镜像元数据超出限制。", 400);
                var bytes = new byte[(int)entry.Length];
                await entry.DataStream.ReadExactlyAsync(bytes, ct);
                if (entry.Name == "manifest.json")
                    manifest = JsonNode.Parse(bytes);
                else
                {
                    RequireDigest(identityName, SHA256.HashData(bytes));
                    identity = JsonNode.Parse(bytes);
                }
            }
        }

        if (manifest is not JsonArray { Count: 1 } || manifest[0]?["Layers"] is not JsonArray { Count: > 0 and <= 64 } layers
            || manifest[0]?["Config"]?.GetValue<string>() is not { } configName || !BlobName().IsMatch(configName)
            || !files.Contains(configName) || identity == null)
            throw new OpsException("归档必须包含一个与镜像 ID 匹配的平台镜像。", 400);
        JsonNode? config = identity;
        if (identityName != configName)
        {
            if (identity["schemaVersion"]?.GetValue<int>() != 2
                || identity["config"]?["digest"]?.GetValue<string>() != "sha256:" + configName[BlobPrefix.Length..]
                || identity["layers"] is not JsonArray platformLayers || platformLayers.Count != layers.Count
                || !platformLayers.Select(layer => layer?["digest"]?.GetValue<string>()).SequenceEqual(
                    layers.Select(layer => BlobName().IsMatch(layer?.GetValue<string>() ?? "")
                        ? "sha256:" + layer!.GetValue<string>()[BlobPrefix.Length..] : "")))
                throw new OpsException("镜像 manifest 摘要与归档配置或层清单不一致。", 409);
            input.Position = 0;
            using var configReader = new TarReader(input, leaveOpen: true);
            while (await configReader.GetNextEntryAsync(cancellationToken: ct) is { } entry)
            {
                if (entry.Name != configName) continue;
                if (entry.Length > MaxMetadataBytes) throw new OpsException("镜像元数据超出限制。", 400);
                var bytes = new byte[(int)entry.Length];
                await entry.DataStream!.ReadExactlyAsync(bytes, ct);
                RequireDigest(configName, SHA256.HashData(bytes));
                config = JsonNode.Parse(bytes);
                break;
            }
        }
        if (config?["os"]?.GetValue<string>() != "linux" || config?["config"]?["Volumes"] is JsonObject { Count: > 0 }
            || config?["rootfs"]?["diff_ids"] is not JsonArray diffIds || diffIds.Count != layers.Count)
            throw new OpsException("归档必须包含一个匹配镜像 ID 的 Linux 镜像，且不得声明卷。", 400);

        var expected = new Dictionary<string, string>(StringComparer.Ordinal);
        for (var index = 0; index < layers.Count; index++)
        {
            var layer = layers[index]?.GetValue<string>() ?? "";
            var diffId = diffIds[index]?.GetValue<string>();
            if (layer == configName || !BlobName().IsMatch(layer) || !files.Contains(layer)
                || !JavaWorkloadRelease.IsImageId(diffId) || !expected.TryAdd(layer, diffId!))
                throw new OpsException("镜像归档层清单无效。", 400);
        }

        input.Position = 0;
        long expanded = 0;
        using var secondReader = new TarReader(input, leaveOpen: true);
        await using var writer = new TarWriter(output, TarEntryFormat.Pax, leaveOpen: true);
        while (await secondReader.GetNextEntryAsync(cancellationToken: ct) is { } entry)
        {
            if (entry.Name != configName && !expected.ContainsKey(entry.Name))
                continue;
            var content = entry.DataStream!;
            RequireDigest(entry.Name, await SHA256.HashDataAsync(content, ct));
            content.Position = 0;
            if (expected.TryGetValue(entry.Name, out var diffId))
            {
                var signature = new byte[2];
                await content.ReadExactlyAsync(signature, ct);
                content.Position = 0;
                using var gzip = signature.AsSpan().SequenceEqual(new byte[] { 31, 139 })
                    ? new GZipStream(content, CompressionMode.Decompress, leaveOpen: true) : null;
                var layer = (Stream?)gzip ?? content;
                using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                var buffer = new byte[65536];
                int read;
                while ((read = await layer.ReadAsync(buffer, ct)) > 0)
                {
                    expanded += read;
                    if (expanded > MaxExpandedBytes)
                        throw new OpsException("镜像归档的解压总量超出限制。", 413);
                    hash.AppendData(buffer.AsSpan(0, read));
                }
                if ("sha256:" + Convert.ToHexStringLower(hash.GetHashAndReset()) != diffId)
                    throw new OpsException("镜像层解压摘要与镜像配置不匹配。", 409);
                content.Position = 0;
            }
            await writer.WriteEntryAsync(new PaxTarEntry(TarEntryType.RegularFile, entry.Name) { DataStream = content }, ct);
        }
        var cleanManifest = new JsonArray(new JsonObject
        {
            ["Config"] = configName, ["Layers"] = layers.DeepClone(), ["RepoTags"] = new JsonArray(target)
        });
        await using var manifestStream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(cleanManifest.ToJsonString()));
        await writer.WriteEntryAsync(new PaxTarEntry(TarEntryType.RegularFile, "manifest.json") { DataStream = manifestStream }, ct);
    }

    private static void RequireDigest(string path, byte[] hash)
    {
        if (BlobPrefix + Convert.ToHexStringLower(hash) != path)
            throw new OpsException("镜像内容与归档中的 SHA-256 路径不一致。", 409);
    }

    private static FileStream TemporaryFile(string directory) =>
        new(Path.Combine(directory, ".image-" + Guid.NewGuid().ToString("N")), FileMode.CreateNew,
            FileAccess.ReadWrite, FileShare.None, 65536, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
}
