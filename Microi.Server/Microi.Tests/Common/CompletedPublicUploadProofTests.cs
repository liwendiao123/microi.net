using System.Security.Cryptography;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class CompletedPublicUploadProofTests
{
    [Fact]
    public async Task Media_proof_is_not_a_new_generic_http_or_mcp_action()
    {
        var result = await V8McpLogic.PrivateFileUpload("itdos", "CompletedPublicProof", new JObject(), null!);
        Assert.Equal(0, result.Code); Assert.Equal("PrivateUploadActionInvalid", result.Msg);
    }
    private sealed class Store : IPrivateFileUploadStore
    {
        public readonly Dictionary<string, byte[]> Objects = new();
        public Task<bool> ReadAsync(string key, Stream to, CancellationToken token) {
            if (!Objects.TryGetValue(key, out var bytes)) return Task.FromResult(false); to.Write(bytes); return Task.FromResult(true);
        }
        public async Task WriteAsync(string key, Stream from, long size, CancellationToken token) {
            using var bytes = new MemoryStream(); await from.CopyToAsync(bytes, token); Assert.Equal(size, bytes.Length); Objects[key] = bytes.ToArray();
        }
        public Task DeleteAsync(string key, CancellationToken token) { Objects.Remove(key); return Task.CompletedTask; }
    }
    private static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
    [Fact]
    public async Task Signed_completed_manifest_provides_actual_16MiB_blocks_and_rejects_other_owner_and_modified_original()
    {
        var store = new Store(); var binding = new string('a', 64); using var gate = new SemaphoreSlim(1);
        PrivateFileUploadProtocol Protocol(string user = "admin", string tenant = "itdos") => new(store, tenant, user, "BackupPublic", binding,
            "fixture-private-hmac-secret", async (fn, token) => { await gate.WaitAsync(token); try { return await fn(); } finally { gate.Release(); } }, () => Task.CompletedTask);
        var block1 = new byte[PrivateFileUploadProtocol.ChunkBytes]; RandomNumberGenerator.Fill(block1);
        var block2 = new byte[17]; RandomNumberGenerator.Fill(block2);
        using var full = SHA256.Create(); full.TransformBlock(block1, 0, block1.Length, null, 0); full.TransformFinalBlock(block2, 0, block2.Length);
        var sha = Convert.ToHexString(full.Hash!).ToLowerInvariant(); var hashes = new JArray(Hash(block1), Hash(block2));
        var p = Protocol(); var initiated = await p.InitiateAsync(new JObject { ["RequestId"] = "completed-proof-fixture-0001", ["PublishPublic"] = true,
            ["FileName"] = "trusted.mp4", ["TotalSize"] = block1.Length + block2.Length, ["Sha256"] = sha, ["PartSha256"] = hashes }, default);
        var id = initiated.Value<string>("SessionId")!;
        await p.UploadPartAsync(id, binding, 1, Hash(block1), new MemoryStream(block1, false), block1.Length, default);
        await p.UploadPartAsync(id, binding, 2, Hash(block2), new MemoryStream(block2, false), block2.Length, default);
        var completed = await p.CompleteAsync(id, binding, default);
        var proof = await Protocol().GetCompletedBlockProofAsync(id, binding, default);
        Assert.Equal(16777216, proof.Value<int>("BlockBytes")); Assert.True(JToken.DeepEquals(hashes, proof["BlockHashes"]));
        Assert.True(proof.Value<bool>("ReadbackVerifiedNow")); Assert.Equal(sha, proof.Value<string>("Sha256"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Protocol("other").GetCompletedBlockProofAsync(id, binding, default));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Protocol(tenant: "other").GetCompletedBlockProofAsync(id, binding, default));
        store.Objects[completed.Value<string>("FilePathName")!][0] ^= 1;
        await Assert.ThrowsAsync<InvalidOperationException>(() => Protocol().GetCompletedBlockProofAsync(id, binding, default));
    }

    [Fact]
    public async Task Real_ordinary_provider_entrypoints_reject_reserved_storage_before_any_sdk_client()
    {
        var hdfs = new MicroiHDFSMinIO();
        // ClientModel 故意不提供；只有入口首先拒绝受保护路径，才不会尝试配置解析或网络。
        HDFSParam Args() => new() { FileFullPath = "itdos/microi-explicit-publication/proof.json", DestPath = "itdos/ordinary" };
        var results = new[] { await hdfs.PutObject(Args()), await hdfs.DeleteObject(Args()), await hdfs.CopyObject(Args()), await hdfs.MoveObject(Args()), await hdfs.CreateFolder(Args()) };
        Assert.All(results, r => { Assert.Equal(0, r.Code); Assert.Equal("ExplicitPublicImportReservedStorage", r.Msg); });
    }
}
