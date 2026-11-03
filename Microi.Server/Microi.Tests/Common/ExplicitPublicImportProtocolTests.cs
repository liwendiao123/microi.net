using System.Security.Cryptography;
using System.Text;
using Microi.net;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class ExplicitPublicImportProtocolTests
{
    private const string Tenant = "itdos", User = "admin-id", Origin = "https://file.test";
    private static readonly string Session = "fup1-" + new string('a', 40), SourceBinding = new('b', 64);
    private static readonly byte[] Content = Encoding.UTF8.GetBytes("verified original bytes");
    private static string Sha(byte[] data) => Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();
    private static JObject Config() => new() {
        ["MinIOExplicitPublicBucketName"] = "itdos-public-imports", ["MinIOPublicBucketName"] = "old-public", ["MinIOPrivateBucketName"] = "private",
        ["AuthSecret"] = "fixture-secret-at-least-sixteen", ["MinIOAccessKey"] = "fixture-key", ["MinIOSecretKey"] = "fixture-secret", ["MinIOEndPoint"] = "https://internal.test" };
    private static JObject Proof() => new() { ["SessionId"] = Session, ["Status"] = "Completed", ["Target"] = "BackupPublic", ["PublishPublic"] = true,
        ["ReadbackVerifiedNow"] = true, ["TotalSize"] = Content.Length, ["Sha256"] = Sha(Content), ["FileName"] = "D22_clip.mp4",
        ["FilePathName"] = Tenant + "/public-import-objects/" + Session + "/D22_clip.mp4", ["FirstPartSize"] = Content.Length, ["FirstPartSha256"] = Sha(Content) };
    private static Task<JObject> Anonymous(JObject _, CancellationToken token) => Task.FromResult(new JObject {
        ["PublicReadbackVerified"] = true, ["PublicReadbackBytes"] = Content.Length, ["PublicReadbackSha256"] = Sha(Content) });

    private sealed class Store : IExplicitImportBackend
    {
        public readonly HashSet<string> Buckets = ["old-public", "private"];
        public readonly Dictionary<string, byte[]> Objects = new();
        public readonly Dictionary<string, string> Policies = new();
        public readonly List<string> Writes = [];
        public bool CopyLosesResponse, CancelAfterCopy, CorruptSourceBeforeCopy, DeleteFails;
        public bool CreateFailsBeforeWrite, CreateLosesResponse;
        public Store() { Objects["old-public/" + Proof().Value<string>("FilePathName")] = Content.ToArray(); }
        public Task<bool> BucketExists(string b, CancellationToken t) => Task.FromResult(Buckets.Contains(b));
        public Task CreateBucket(string b, CancellationToken t) {
            if (CreateFailsBeforeWrite) { CreateFailsBeforeWrite = false; throw new IOException(); }
            Writes.Add("create"); Assert.True(Buckets.Add(b)); if (CreateLosesResponse) throw new IOException(); return Task.CompletedTask;
        }
        public Task<bool> BucketEmpty(string b, CancellationToken t) => Task.FromResult(!Objects.Keys.Any(k => k.StartsWith(b + "/")));
        public Task<string> ReadPolicy(string b, CancellationToken t) => Task.FromResult(Policies.GetValueOrDefault(b, "{\"Version\":\"2012-10-17\",\"Statement\":[]}"));
        public Task WritePolicy(string b, string p, CancellationToken t) { Writes.Add("policy"); Policies[b] = p; return Task.CompletedTask; }
        public Task<ExplicitImportObject> HashObject(string b, string k, long size, CancellationToken t) {
            if (!Objects.TryGetValue(b + "/" + k, out var bytes)) return Task.FromResult<ExplicitImportObject>(null!);
            return Task.FromResult(new ExplicitImportObject { Size = bytes.Length, ETag = Sha(bytes), Sha256 = Sha(bytes), VersionId = "v1" });
        }
        public Task Copy(string sb, string sk, ExplicitImportObject source, string b, string k, CancellationToken t) {
            if (CorruptSourceBeforeCopy) { Objects[sb + "/" + sk] = [7]; CorruptSourceBeforeCopy = false; }
            Assert.Equal(source.ETag, Sha(Objects[sb + "/" + sk]));
            Writes.Add("copy:" + b); Objects[b + "/" + k] = Objects[sb + "/" + sk].ToArray();
            if (CancelAfterCopy) { CancelAfterCopy = false; throw new OperationCanceledException(); }
            if (CopyLosesResponse) throw new IOException("fixture response lost"); return Task.CompletedTask;
        }
        public Task<byte[]> ReadSmall(string b, string k, CancellationToken t) => Task.FromResult(Objects.GetValueOrDefault(b + "/" + k)!);
        public Task WriteSmall(string b, string k, byte[] value, CancellationToken t) {
            Assert.Equal("private", b); Assert.True(ExplicitPublicImportScope.ReservedPrivatePath(k)); Writes.Add("proof"); Objects[b + "/" + k] = value.ToArray(); return Task.CompletedTask;
        }
        public Task DeleteOwnedStage(string b, string k, CancellationToken t) {
            Assert.Equal("private", b); Assert.Contains("/staging/", k); Writes.Add("delete-stage");
            if (DeleteFails) throw new IOException(); Objects.Remove(b + "/" + k); return Task.CompletedTask;
        }
    }
    private static ExplicitPublicImportProtocol Protocol(Store s, string user = User, JObject? proof = null, JObject? config = null, Func<Task>? guard = null)
        => new(s, config ?? Config(), Tenant, user, SourceBinding, Origin, proof ?? Proof(), guard ?? (() => Task.CompletedTask));

    [Fact] public async Task Publishes_only_verified_bytes_and_replay_does_not_copy_again()
    {
        var store = new Store(); var result = await Protocol(store).Publish(Anonymous, default);
        Assert.True(result.Value<bool>("PublicReadbackVerified")); Assert.True(result.Value<bool>("PublicationProofVerified"));
        Assert.True(result.Value<bool>("PromotionStageCleanupComplete")); Assert.Equal(2, store.Writes.Count(x => x.StartsWith("copy:")));
        Assert.Equal(1, store.Writes.Count(x => x == "policy"));
        var policy = JObject.Parse(store.Policies["itdos-public-imports"]);
        Assert.Equal("s3:GetObject", policy["Statement"]![0]!["Action"]![0]!.Value<string>());
        Assert.Equal("arn:aws:s3:::itdos-public-imports/public/v1/itdos/*", policy["Statement"]![0]!["Resource"]![0]!.Value<string>());
        await Protocol(store).Publish(Anonymous, default);
        Assert.Equal(2, store.Writes.Count(x => x.StartsWith("copy:"))); Assert.False(store.Policies.ContainsKey("old-public"));
    }
    [Fact] public async Task Unknown_existing_bucket_is_never_adopted()
    {
        var s = new Store(); s.Buckets.Add("itdos-public-imports");
        var error = await Assert.ThrowsAsync<ExplicitPublicImportProtocol.ExplicitImportFailure>(() => Protocol(s).Publish(Anonymous, default));
        Assert.Equal("UnknownExistingBucket", error.Reason); Assert.DoesNotContain("policy", s.Writes); Assert.DoesNotContain("copy:itdos-public-imports", s.Writes);
    }
    [Fact] public async Task Lost_copy_response_recovers_by_readback_without_repeat()
    {
        var s = new Store { CopyLosesResponse = true }; Assert.True((await Protocol(s).Publish(Anonymous, default)).Value<bool>("PublicReadbackVerified"));
        Assert.Equal(2, s.Writes.Count(x => x.StartsWith("copy:")));
    }
    [Fact] public async Task Missing_bucket_after_prewrite_failure_can_resume_original_creation_intent()
    {
        var s = new Store { CreateFailsBeforeWrite = true };
        await Assert.ThrowsAsync<IOException>(() => Protocol(s).Publish(Anonymous, default)); Assert.DoesNotContain(s.Writes, x => x.StartsWith("copy:"));
        Assert.True((await Protocol(s).Publish(Anonymous, default)).Value<bool>("PublicReadbackVerified")); Assert.Equal(1, s.Writes.Count(x => x == "create"));
    }
    [Fact] public async Task Unknown_bucket_creation_response_does_not_adopt_existing_bucket_on_retry()
    {
        var s = new Store { CreateLosesResponse = true };
        await Assert.ThrowsAsync<IOException>(() => Protocol(s).Publish(Anonymous, default));
        var error = await Assert.ThrowsAsync<ExplicitPublicImportProtocol.ExplicitImportFailure>(() => Protocol(s).Publish(Anonymous, default));
        Assert.Equal("BucketCreationNeedsReconciliation", error.Reason); Assert.DoesNotContain("policy", s.Writes); Assert.DoesNotContain(s.Writes, x => x.StartsWith("copy:"));
    }
    [Fact] public async Task Cancelled_copy_resumes_from_signed_intent_and_existing_bytes()
    {
        var s = new Store { CancelAfterCopy = true };
        await Assert.ThrowsAsync<OperationCanceledException>(() => Protocol(s).Publish(Anonymous, default));
        Assert.True((await Protocol(s).Publish(Anonymous, default)).Value<bool>("PublicReadbackVerified"));
        Assert.Equal(2, s.Writes.Count(x => x.StartsWith("copy:")));
    }
    [Fact] public async Task Source_change_before_conditional_copy_cannot_publish()
    {
        var s = new Store { CorruptSourceBeforeCopy = true };
        await Assert.ThrowsAsync<ExplicitPublicImportProtocol.ExplicitImportFailure>(() => Protocol(s).Publish(Anonymous, default));
        Assert.DoesNotContain("copy:itdos-public-imports", s.Writes);
    }
    [Fact] public async Task Source_whole_sha_failure_precedes_all_effects()
    {
        var s = new Store(); s.Objects["old-public/" + Proof().Value<string>("FilePathName")] = [1, 2];
        await Assert.ThrowsAsync<ExplicitPublicImportProtocol.ExplicitImportFailure>(() => Protocol(s).Publish(Anonymous, default)); Assert.Empty(s.Writes);
    }
    [Fact] public async Task Existing_different_target_is_not_overwritten()
    {
        var s = new Store(); await Protocol(s).Publish(Anonymous, default);
        var key = "itdos-public-imports/" + ExplicitPublicImportScope.PublicKey(Tenant, Proof()); s.Objects[key] = [4, 5]; s.Writes.Clear();
        await Assert.ThrowsAsync<ExplicitPublicImportProtocol.ExplicitImportFailure>(() => Protocol(s).Publish(Anonymous, default));
        Assert.Empty(s.Writes); Assert.Equal(new byte[] { 4, 5 }, s.Objects[key]);
    }
    [Fact] public async Task Administrator_policy_revoke_is_not_silently_repaired()
    {
        var s = new Store(); await Protocol(s).Publish(Anonymous, default); s.Policies.Clear(); s.Writes.Clear();
        await Assert.ThrowsAsync<ExplicitPublicImportProtocol.ExplicitImportFailure>(() => Protocol(s).Publish(Anonymous, default)); Assert.Empty(s.Writes);
    }
    [Fact] public async Task Probe_is_strictly_readonly_and_requires_private_proof()
    {
        var s = new Store(); await Assert.ThrowsAsync<ExplicitPublicImportProtocol.ExplicitImportFailure>(() => Protocol(s).Inspect(default)); Assert.Empty(s.Writes);
        await Protocol(s).Publish(Anonymous, default); s.Writes.Clear();
        Assert.True((await Protocol(s).Inspect(default)).Value<bool>("PublicationProofVerified")); Assert.Empty(s.Writes);
    }
    [Fact] public async Task Foreign_owner_cannot_replay_publication()
    {
        var s = new Store(); await Protocol(s).Publish(Anonymous, default); s.Writes.Clear();
        await Assert.ThrowsAsync<ExplicitPublicImportProtocol.ExplicitImportFailure>(() => Protocol(s, "other").Inspect(default)); Assert.Empty(s.Writes);
    }
    [Fact] public async Task Tampered_private_receipt_is_rejected()
    {
        var s = new Store(); await Protocol(s).Publish(Anonymous, default);
        var key = s.Objects.Keys.Single(x => x.EndsWith("/sessions/" + Session + ".json"));
        var body = JObject.Parse(Encoding.UTF8.GetString(s.Objects[key])); body["Payload"]!["OperatorId"] = "other";
        s.Objects[key] = Encoding.UTF8.GetBytes(body.ToString()); s.Writes.Clear();
        await Assert.ThrowsAsync<ExplicitPublicImportProtocol.ExplicitImportFailure>(() => Protocol(s, "other").Inspect(default)); Assert.Empty(s.Writes);
    }
    [Fact] public async Task Anonymous_failure_keeps_completed_bytes_and_allows_same_session_recovery()
    {
        var s = new Store(); var result = await Protocol(s).Publish((_, _) => Task.FromResult(new JObject { ["PublicReadbackVerified"] = false }), default);
        Assert.False(result.Value<bool>("PublicReadbackVerified")); Assert.False((await Protocol(s).Inspect(default)).Value<bool>("PublicationProofVerified"));
        Assert.True((await Protocol(s).Publish(Anonymous, default)).Value<bool>("PublicationProofVerified")); Assert.Equal(2, s.Writes.Count(x => x.StartsWith("copy:")));
    }
    [Fact] public async Task Failed_staging_cleanup_is_observable_and_retry_only_cleans_owned_stage()
    {
        var s = new Store { DeleteFails = true }; var unrelated = "private/other/keep"; s.Objects[unrelated] = [3];
        Assert.False((await Protocol(s).Publish(Anonymous, default)).Value<bool>("PromotionStageCleanupComplete"));
        s.DeleteFails = false; Assert.True((await Protocol(s).Publish(Anonymous, default)).Value<bool>("PromotionStageCleanupComplete")); Assert.True(s.Objects.ContainsKey(unrelated));
    }
    [Theory] [InlineData("itdos/microi-explicit-publication/x")] [InlineData("itdos/MICROI-EXPLICIT-PUBLICATION/x")]
    [InlineData("itdos%2fmicroi-explicit-publication%2fx")] [InlineData("itdos%252fmicroi-explicit-publication%252fx")]
    [InlineData("itdos\\microi-explicit-publication\\x")]
    public void Ordinary_write_and_copy_cannot_target_reserved_proofs(string path)
    {
        Assert.True(ExplicitPublicImportScope.OrdinaryWriteDenied(new HDFSParam { FileFullPath = path }));
        Assert.True(ExplicitPublicImportScope.OrdinaryWriteDenied(new HDFSParam { FileFullPath = "safe", DestPath = path }));
    }
    [Fact] public void Configuration_empty_preserves_legacy_and_cannot_reuse_ordinary_buckets()
    {
        Assert.False(ExplicitPublicImportScope.Configured(new JObject()));
        var config = Config(); config[ExplicitPublicImportScope.BucketField] = "old-public";
        Assert.Throws<InvalidOperationException>(() => ExplicitPublicImportScope.Bucket(config));
        Assert.True(ExplicitPublicImportScope.OrdinaryWriteDenied(new HDFSParam { ClientModel = new OsClientSecret { OsClientModel = config }, FileFullPath = "safe", Limit = false }));
    }
    [Fact] public void Existing_source_binding_does_not_change_when_explicit_destination_is_configured()
    {
        var c = Config(); c["MinIOEndPointInternet"] = Origin; c["MinIOEndPointSSL"] = 1;
        var system = new JObject { ["FileServerBak"] = Origin };
        var before = V8McpLogic.ValidatePrivateUploadConfiguration(Tenant, c, system, "BackupPublic");
        c[ExplicitPublicImportScope.BucketField] = "other-explicit";
        Assert.Equal(before.Value<string>("StorageBindingHash"), V8McpLogic.ValidatePrivateUploadConfiguration(Tenant, c, system, "BackupPublic").Value<string>("StorageBindingHash"));
        Assert.NotEqual(ExplicitPublicImportScope.Binding(Tenant, Config(), Origin), ExplicitPublicImportScope.Binding(Tenant, c, Origin));
    }
    [Theory] [InlineData("PublicationProofVerified")] [InlineData("PublicReadbackVerified")] [InlineData("ReadbackVerifiedNow")]
    public void Incomplete_proof_never_returns_v8_metadata(string missing)
    {
        var p = Proof(); p["PromotionReadbackVerifiedNow"] = true; p["PublicationProofVerified"] = true; p["PublicReadbackVerified"] = true;
        p["PublicStorageBindingHash"] = SourceBinding; p["PublicUrl"] = "https://file.test/bucket/key"; p["PublicObjectKey"] = "key";
        p["BlockBytes"] = PrivateFileUploadProtocol.ChunkBytes; p["BlockHashes"] = new JArray(Sha(Content)); p[missing] = false;
        Assert.Throws<InvalidOperationException>(() => V8McpLogic.ProjectCompletedPublicProof(p));
    }
    [Fact] public void Successful_v8_proof_exposes_trusted_block_hashes_without_policy_or_secrets()
    {
        var p = Proof(); p["PromotionReadbackVerifiedNow"] = true; p["PublicationProofVerified"] = true; p["PublicReadbackVerified"] = true;
        p["PublicStorageBindingHash"] = SourceBinding; p["PublicUrl"] = "https://file.test/bucket/key"; p["PublicObjectKey"] = "key";
        p["BlockBytes"] = PrivateFileUploadProtocol.ChunkBytes; p["BlockHashes"] = new JArray(Sha(Content)); p["secret"] = "must-not-leak";
        var result = V8McpLogic.ProjectCompletedPublicProof(p); Assert.Equal(16777216, result.Value<int>("BlockBytes"));
        Assert.Equal(Sha(Content), result["BlockHashes"]![0]!.Value<string>()); Assert.DoesNotContain("must-not-leak", result.ToString());
    }
    [Theory] [InlineData("code0")] [InlineData("throw")] [InlineData("cancel")]
    public async Task Late_lease_failure_never_exposes_successful_callback_url(string failure)
    {
        var calls = 0;
        var result = await V8McpLogic.RunDedicatedImportPublication(Proof(), async action => {
            await action(null!);
            if (failure == "throw") throw new IOException("sensitive-sdk-message");
            if (failure == "cancel") throw new OperationCanceledException();
            return new DosResult(0);
        }, _ => { calls++; return Task.FromResult(new JObject { ["PublicReadbackVerified"] = true, ["PublicUrl"] = "https://file.test/safe" }); });
        Assert.Equal(1, calls); Assert.False(result.Value<bool>("PublicReadbackVerified")); Assert.Null(result["PublicUrl"]);
        Assert.DoesNotContain("sensitive-sdk-message", result.ToString());
    }
    [Fact] public async Task Lease_rejection_before_callback_has_no_publication_effect()
    {
        var calls = 0; var result = await V8McpLogic.RunDedicatedImportPublication(Proof(), _ => Task.FromResult(new DosResult(0)),
            _ => { calls++; return Task.FromResult(new JObject()); });
        Assert.Equal(0, calls); Assert.False(result.Value<bool>("PublicReadbackVerified"));
    }
    [Fact] public void New_bucket_field_is_nonsecret_and_not_copied_or_inherited()
    {
        Assert.False(TenantConfigurationSecurity.IsSensitiveConfigurationField(ExplicitPublicImportScope.BucketField));
        Assert.False(TenantConfigurationSecurity.ShouldCopyFromMain(ExplicitPublicImportScope.BucketField));
        Assert.False(TenantConfigurationSecurity.IsSharedInfrastructureField(ExplicitPublicImportScope.BucketField));
        Assert.Null(TenantConfigurationSecurity.InheritMissingSharedInfrastructure(new JObject(), Config())[ExplicitPublicImportScope.BucketField]);
    }
}
