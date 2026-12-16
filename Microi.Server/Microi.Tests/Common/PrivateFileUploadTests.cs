using System.Security.Cryptography;
using System.Text;
using System.Reflection;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using System.Net;
using System.Net.Sockets;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class PrivateFileUploadTests
{
    private const string Binding = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private static string Hash(byte[] value) => Convert.ToHexString(SHA256.HashData(value)).ToLowerInvariant();
    private sealed class Store : IPrivateFileUploadStore
    {
        public readonly Dictionary<string, byte[]> Objects = new();
        public int FinalWrites;
        public bool FailCleanup;
        public Task<bool> ReadAsync(string key, Stream destination, CancellationToken token)
        {
            if (!Objects.TryGetValue(key, out var value)) return Task.FromResult(false);
            destination.Write(value); return Task.FromResult(true);
        }
        public async Task WriteAsync(string key, Stream source, long size, CancellationToken token)
        {
            using var memory = new MemoryStream(); await source.CopyToAsync(memory, token);
            Assert.Equal(size, memory.Length); Objects[key] = memory.ToArray();
            if (key.Contains("/private-upload-objects/") || key.Contains("/public-import-objects/")) FinalWrites++;
        }
        public Task DeleteAsync(string key, CancellationToken token)
        {
            if (FailCleanup) throw new IOException("fixture cleanup outage");
            Objects.Remove(key); return Task.CompletedTask;
        }
    }
    private sealed class Fixture
    {
        public readonly Store Store = new();
        public readonly SemaphoreSlim Gate = new(1);
        public DateTimeOffset Now = DateTimeOffset.UtcNow;
        public bool Lost;
        public PrivateFileUploadProtocol Protocol(string tenant = "itdos", string user = "admin", string binding = Binding)
            => new(Store, tenant, user, "BackupPrivate", binding, "unit-private-upload-signing-key", async (fn, token) =>
            { await Gate.WaitAsync(token); try { return await fn(); } finally { Gate.Release(); } },
                () => Lost ? Task.FromException(new InvalidOperationException("PrivateUploadLeaseLost")) : Task.CompletedTask, () => Now);
        public JObject Input(byte[] bytes, string request = "test-request-0001") => new() {
            ["RequestId"] = request, ["FileName"] = "客户原片.mp4", ["TotalSize"] = bytes.Length,
            ["Sha256"] = Hash(bytes), ["PartSha256"] = new JArray(Hash(bytes)) };
        public async Task<JObject> Uploaded(byte[] bytes)
        {
            var p = Protocol(); var m = await p.InitiateAsync(Input(bytes), default);
            await p.UploadPartAsync(m.Value<string>("SessionId")!, Binding, 1, Hash(bytes), new MemoryStream(bytes), bytes.Length, default); return m;
        }
    }

    [Fact]
    public async Task ResumeAcrossProtocolInstances_ConcurrentCompletion_WritesOnePrivateFinalObject()
    {
        var f = new Fixture(); var bytes = Encoding.UTF8.GetBytes("真实原始字节 fixture"); var m = await f.Uploaded(bytes); var id = m.Value<string>("SessionId")!;
        var resumed = await f.Protocol().StatusAsync(id, Binding, default);
        Assert.Single((JArray)resumed["Parts"]!);
        var outputs = await Task.WhenAll(f.Protocol().CompleteAsync(id, Binding, default), f.Protocol().CompleteAsync(id, Binding, default));
        Assert.All(outputs, r => { Assert.Equal("Completed", r.Value<string>("Status")); Assert.True(r.Value<bool>("CleanupComplete")); Assert.Equal(Hash(bytes), r.Value<string>("VerifiedSha256")); });
        Assert.Equal(1, f.Store.FinalWrites);
        Assert.Equal(bytes, f.Store.Objects[outputs[0].Value<string>("FilePathName")!]);
        Assert.DoesNotContain(f.Store.Objects.Keys, k => k.Contains("/parts/"));
        Assert.True((await f.Protocol().VerifyAsync(id, Binding, default)).Value<bool>("ReadbackVerifiedNow"));
    }

    [Fact]
    public async Task TruncatedOrTamperedPart_DoesNotAcknowledgeOrPublish()
    {
        var f = new Fixture(); var raw = new byte[] { 1, 2, 3, 4 }; var m = await f.Protocol().InitiateAsync(f.Input(raw), default);
        var id = m.Value<string>("SessionId")!;
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol().UploadPartAsync(id, Binding, 1, Hash(raw), new MemoryStream(new byte[] { 1 }), raw.Length, default));
        Assert.Empty((JArray)(await f.Protocol().StatusAsync(id, Binding, default))["Parts"]!);
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol().CompleteAsync(id, Binding, default));
        Assert.Equal(0, f.Store.FinalWrites);
    }

    [Fact]
    public async Task ReusingRequestForChangedBytes_IsRejected()
    {
        var f = new Fixture(); await f.Protocol().InitiateAsync(f.Input(new byte[] { 1 }), default);
        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol().InitiateAsync(f.Input(new byte[] { 2 }), default));
        Assert.Equal("PrivateUploadRequestConflict", exception.Message);
    }

    [Fact]
    public async Task CrossUserTenantBindingAndTamperedProof_FailClosed()
    {
        var f = new Fixture(); var m = await f.Uploaded(new byte[] { 1, 2 }); var id = m.Value<string>("SessionId")!;
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol(user: "other").StatusAsync(id, Binding, default));
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol(tenant: "other").StatusAsync(id, Binding, default));
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol(binding: new string('b', 64)).StatusAsync(id, Binding, default));
        var key = f.Store.Objects.Keys.Single(k => k.EndsWith("manifest.json"));
        var envelope = JObject.Parse(Encoding.UTF8.GetString(f.Store.Objects[key])); envelope["Payload"] = envelope.Value<string>("Payload")!.Replace("客户原片", "篡改录像");
        f.Store.Objects[key] = Encoding.UTF8.GetBytes(envelope.ToString());
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol().StatusAsync(id, Binding, default));
    }

    [Fact]
    public async Task ExpiredOrCancelledSession_CleansOnlyOwnedStaging_PreservesOtherObjects()
    {
        var f = new Fixture(); var m = await f.Uploaded(new byte[] { 1, 2 }); var id = m.Value<string>("SessionId")!;
        f.Store.Objects["itdos/customer/keep.mp4"] = new byte[] { 9 };
        f.Now = f.Now.AddDays(8);
        Assert.Equal("Expired", (await f.Protocol().StatusAsync(id, Binding, default)).Value<string>("Status"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol().CompleteAsync(id, Binding, default));
        Assert.Equal("Cancelled", (await f.Protocol().AbortAsync(id, Binding, default)).Value<string>("Status"));
        Assert.Contains("itdos/customer/keep.mp4", f.Store.Objects.Keys);
        Assert.DoesNotContain(f.Store.Objects.Keys, k => k.Contains("/parts/"));
    }

    [Fact]
    public async Task CleanupFailure_IsReportedAndReplayedWithoutReuploadingFinal()
    {
        var f = new Fixture(); var m = await f.Uploaded(new byte[] { 1, 2 }); var id = m.Value<string>("SessionId")!;
        f.Store.FailCleanup = true;
        var result = await f.Protocol().CompleteAsync(id, Binding, default);
        Assert.Equal("Completed", result.Value<string>("Status")); Assert.False(result.Value<bool>("CleanupComplete"));
        f.Store.FailCleanup = false;
        Assert.True((await f.Protocol().CompleteAsync(id, Binding, default)).Value<bool>("CleanupComplete")); Assert.Equal(1, f.Store.FinalWrites);
    }

    [Fact]
    public async Task AbortCleanupFailure_IsVisibleAndRetryCleansOnlyOwnParts()
    {
        var f = new Fixture(); var m = await f.Uploaded(new byte[] { 1, 2 }); var id = m.Value<string>("SessionId")!;
        f.Store.Objects["itdos/customer/keep.mp4"] = new byte[] { 9 }; f.Store.FailCleanup = true;
        var failed = await f.Protocol().AbortAsync(id, Binding, default);
        Assert.Equal("Cancelled", failed.Value<string>("Status")); Assert.False(failed.Value<bool>("CleanupComplete"));
        Assert.Contains(f.Store.Objects.Keys, key => key.Contains("/parts/"));
        f.Store.FailCleanup = false;
        Assert.True((await f.Protocol().AbortAsync(id, Binding, default)).Value<bool>("CleanupComplete"));
        Assert.DoesNotContain(f.Store.Objects.Keys, key => key.Contains("/parts/"));
        Assert.Contains("itdos/customer/keep.mp4", f.Store.Objects.Keys); Assert.Equal(0, f.Store.FinalWrites);
    }

    [Fact]
    public async Task LostLease_DoesNotWriteFinalOrCompletion()
    {
        var f = new Fixture(); var m = await f.Uploaded(new byte[] { 1, 2 }); f.Lost = true;
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol().CompleteAsync(m.Value<string>("SessionId")!, Binding, default));
        Assert.Equal(0, f.Store.FinalWrites); Assert.DoesNotContain(f.Store.Objects.Keys, k => k.EndsWith("completed.json"));
    }

    [Fact]
    public async Task IndependentVerification_DetectsFinalObjectChange()
    {
        var f = new Fixture(); var m = await f.Uploaded(new byte[] { 1, 2 }); var id = m.Value<string>("SessionId")!;
        var complete = await f.Protocol().CompleteAsync(id, Binding, default);
        f.Store.Objects[complete.Value<string>("FilePathName")!] = new byte[] { 2, 1 };
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol().VerifyAsync(id, Binding, default));
    }

    [Fact]
    public async Task ExplicitPublicImport_OnlyFinalKeyIsPublic_ProofsStayPrivateAndCannotCrossTargets()
    {
        var f = new Fixture(); var raw = Encoding.UTF8.GetBytes("explicit public fixture");
        var p = new PrivateFileUploadProtocol(f.Store, "itdos", "admin", "BackupPublic", Binding, "unit-private-upload-signing-key",
            async (fn, token) => await fn(), () => Task.CompletedTask);
        var input = f.Input(raw);
        Assert.Equal("PrivateUploadPublicIntentRequired", (await Assert.ThrowsAsync<InvalidOperationException>(() => p.InitiateAsync(input, default))).Message);
        Assert.Empty(f.Store.Objects); input["PublishPublic"] = true;
        var created = await p.InitiateAsync(input, default); var id = created.Value<string>("SessionId")!;
        Assert.False(created.Value<bool>("Private")); Assert.True(created.Value<bool>("StagingPrivate"));
        await p.UploadPartAsync(id, Binding, 1, Hash(raw), new MemoryStream(raw), raw.Length, default);
        Assert.All(f.Store.Objects.Keys, key => Assert.False(PrivateFileUploadProtocol.IsPublicFinalObject("itdos", "BackupPublic", key)));
        var completed = await p.CompleteAsync(id, Binding, default);
        var destination = completed.Value<string>("FilePathName")!;
        Assert.True(PrivateFileUploadProtocol.IsPublicFinalObject("itdos", "BackupPublic", destination));
        Assert.Equal(raw, f.Store.Objects[destination]); Assert.Null(completed["PublicUrl"]);
        Assert.Single(f.Store.Objects.Keys.Where(key => PrivateFileUploadProtocol.IsPublicFinalObject("itdos", "BackupPublic", key)));
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol().StatusAsync(id, Binding, default));
        Assert.Throws<InvalidOperationException>(() => PrivateFileUploadProtocol.IsPublicFinalObject("itdos", "BackupPrivate", destination));
        Assert.Throws<InvalidOperationException>(() => PrivateFileUploadProtocol.IsPublicFinalObject("other", "BackupPublic", destination));
        Assert.Throws<InvalidOperationException>(() => PrivateFileUploadProtocol.IsPublicFinalObject("itdos", "BackupPublic", "itdos/public-import-objects/" + id + "/../secret"));
        Assert.Equal("Completed", (await p.AbortAsync(id, Binding, default)).Value<string>("Status"));
        Assert.Equal(raw, f.Store.Objects[destination]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task PublicFinalAlreadyExists_ResumesExactBytesOrRejectsConflictWithoutOverwrite(bool corrupt)
    {
        var f = new Fixture(); byte[] raw = [8, 7, 6, 5];
        PrivateFileUploadProtocol Public() => new(f.Store, "itdos", "admin", "BackupPublic", Binding, "unit-private-upload-signing-key",
            async (fn, token) => { await f.Gate.WaitAsync(token); try { return await fn(); } finally { f.Gate.Release(); } }, () => Task.CompletedTask);
        var input = f.Input(raw); input["PublishPublic"] = true;
        var created = await Public().InitiateAsync(input, default); var id = created.Value<string>("SessionId")!;
        var destination = created.Value<string>("FilePathName")!;
        await Public().UploadPartAsync(id, Binding, 1, Hash(raw), new MemoryStream(raw), raw.Length, default);
        // Simulate a process ending after final object persistence but before completion acknowledgement.
        f.Store.Objects[destination] = corrupt ? [1, 2, 3, 4] : raw.ToArray();
        if (corrupt)
        {
            var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Public().CompleteAsync(id, Binding, default));
            Assert.Equal("PrivateUploadDestinationConflict", error.Message);
            Assert.Equal(new byte[] { 1, 2, 3, 4 }, f.Store.Objects[destination]);
            Assert.DoesNotContain(f.Store.Objects.Keys, key => key.EndsWith("completed.json"));
        }
        else
        {
            var results = await Task.WhenAll(Public().CompleteAsync(id, Binding, default), Public().CompleteAsync(id, Binding, default));
            Assert.All(results, result => Assert.Equal("Completed", result.Value<string>("Status")));
            Assert.Equal("Completed", (await Public().InitiateAsync(input, default)).Value<string>("Status"));
            Assert.True((await Public().VerifyAsync(id, Binding, default)).Value<bool>("ReadbackVerifiedNow"));
            f.Store.Objects[destination][0] = 99;
            Assert.Equal("PrivateUploadFinalChanged", (await Assert.ThrowsAsync<InvalidOperationException>(() => Public().VerifyAsync(id, Binding, default))).Message);
        }
        Assert.Equal(0, f.Store.FinalWrites);
    }

    [Fact]
    public async Task PublicSessionCannotBeReadOrCompletedByAnotherTenantOrOperator()
    {
        var f = new Fixture();
        PrivateFileUploadProtocol Public(string tenant, string user) => new(f.Store, tenant, user, "BackupPublic", Binding, "unit-private-upload-signing-key",
            async (fn, _) => await fn(), () => Task.CompletedTask);
        var input = f.Input([1, 2]); input["PublishPublic"] = true;
        var result = await Public("itdos", "admin").InitiateAsync(input, default); var id = result.Value<string>("SessionId")!;
        var count = f.Store.Objects.Count;
        foreach (var actor in new[] { Public("itdos", "other"), Public("other", "admin") })
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => actor.StatusAsync(id, Binding, default));
            await Assert.ThrowsAsync<InvalidOperationException>(() => actor.CompleteAsync(id, Binding, default));
        }
        Assert.Equal(count, f.Store.Objects.Count); Assert.Equal(0, f.Store.FinalWrites);
    }

    [Theory]
    [InlineData("../private.mp4")][InlineData("D:\\secret.mp4")][InlineData("folder/private.mp4")][InlineData("CON.mp4")][InlineData("file.mp4 ")][InlineData("file.mp4\n")]
    public void TraversalAndAmbiguousFileNames_AreRejected(string name) => Assert.Throws<InvalidOperationException>(() => PrivateFileUploadProtocol.FileName(name));

    [Fact]
    public async Task SizeAndPartCountLimits_AreEnforcedBeforeStorageWrites()
    {
        var f = new Fixture(); var input = f.Input(new byte[] { 1 }); input["TotalSize"] = PrivateFileUploadProtocol.MaximumBytes + 1;
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Protocol().InitiateAsync(input, default)); Assert.Empty(f.Store.Objects);
    }

    [Fact]
    public void BackupBinding_UsesCurrentSaasPrivateBucket_AndDoesNotChangeHdfs()
    {
        var config = new JObject { ["HDFS"] = "Aliyun", ["AuthSecret"] = "test-long-auth-secret", ["MinIOPrivateBucketName"] = "private",
            ["MinIOPublicBucketName"] = "public", ["MinIOEndPointInternet"] = "https://backup.example.test", ["MinIOEndPoint"] = "http://internal.example.test" };
        var system = new JObject { ["FileServerBak"] = "https://backup.example.test" };
        var result = V8McpLogic.ValidatePrivateUploadConfiguration("itdos", config, system, "BackupPrivate");
        Assert.Equal("MinIO", result.Value<string>("Provider")); Assert.Equal("Aliyun", config.Value<string>("HDFS"));
        config["MinIOPrivateBucketName"] = "public";
        Assert.Throws<InvalidOperationException>(() => V8McpLogic.ValidatePrivateUploadConfiguration("itdos", config, system, "BackupPrivate"));
        config["MinIOPrivateBucketName"] = "private"; system["FileServerBak"] = "https://other.example.test";
        Assert.Throws<InvalidOperationException>(() => V8McpLogic.ValidatePrivateUploadConfiguration("itdos", config, system, "BackupPrivate"));
        Assert.Throws<InvalidOperationException>(() => V8McpLogic.ValidatePrivateUploadConfiguration("itdos", config, system, "https://attacker.test"));
    }

    [Fact]
    public void OrdinaryUser_CannotEnterUploadProtocol()
    {
        Assert.False(V8McpLogic.PrivateUploadOperatorAllowed(new JObject { ["CurrentUser"] = new JObject { ["Id"] = "u", ["Level"] = 10 } }));
        Assert.False(V8McpLogic.PrivateUploadOperatorAllowed(null!));
        Assert.False(V8McpLogic.PrivateUploadOperatorAllowed(new JObject { ["CurrentUser"] = new JObject { ["Id"] = "u", ["Level"] = 9999, ["_AccessKeySession"] = true } }));
        Assert.True(V8McpLogic.PrivateUploadOperatorAllowed(new JObject { ["CurrentUser"] = new JObject { ["Id"] = "u", ["Level"] = 9999 } }));
    }

    [Theory]
    [InlineData("backup.example.test:1120", 1, true)]
    [InlineData("https://backup.example.test:1120", 0, true)]
    [InlineData("backup.example.test:1120", 0, false)]
    [InlineData("http://backup.example.test:1120", 1, false)]
    [InlineData(null, 1, false)]
    [InlineData("other.example.test:1120", 1, false)]
    [InlineData("backup.example.test:1120/private", 1, false)]
    public void BackupInternetBinding_RespectsExistingSaasEndpointSslFormat_WithoutNullOrHttpFallback(string? endpoint, int ssl, bool allowed)
    {
        var config = new JObject { ["HDFS"] = "Aliyun", ["AuthSecret"] = "test-long-auth-secret", ["MinIOPrivateBucketName"] = "private",
            ["MinIOPublicBucketName"] = "public", ["MinIOEndPointInternet"] = endpoint, ["MinIOEndPointSSL"] = ssl,
            ["MinIOEndPoint"] = "http://internal.example.test:9010" };
        var system = new JObject { ["FileServerBak"] = "https://backup.example.test:1120" };
        if (allowed) Assert.Equal("MinIO", V8McpLogic.ValidatePrivateUploadConfiguration("itdos", config, system, "BackupPrivate").Value<string>("Provider"));
        else Assert.Throws<InvalidOperationException>(() => V8McpLogic.ValidatePrivateUploadConfiguration("itdos", config, system, "BackupPrivate"));
        Assert.Equal("Aliyun", config.Value<string>("HDFS"));
    }

    [Fact]
    public async Task ArbitraryEndpointAndCrossTenantInputs_AreRejectedBeforeResolvingStorage()
    {
        var admin = new JObject { ["CurrentUser"] = new JObject { ["Id"] = "admin", ["Level"] = 9999 } };
        var arbitrary = await V8McpLogic.PrivateFileUpload("itdos", "Initiate", new JObject { ["Endpoint"] = "https://attacker.invalid" }, admin);
        Assert.Equal(0, arbitrary.Code); Assert.Equal("PrivateUploadUnknownParameter", arbitrary.Msg);
        var other = await V8McpLogic.PrivateFileUpload("itdos", "Initiate", new JObject { ["OsClient"] = "other" }, admin);
        Assert.Equal(0, other.Code); Assert.Equal("PrivateUploadTenantMismatch", other.Msg);
    }

    [Theory]
    [InlineData("", true)]
    [InlineData("{\"Statement\":[]}", true)]
    [InlineData("{\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":\"*\"}]}", false)]
    [InlineData("{\"Statement\":[{\"Effect\":\"Allow\",\"Condition\":{}}]}", false)]
    [InlineData("{\"Statement\":[{\"Effect\":\"Deny\"}]}", true)]
    [InlineData("malformed", false)]
    public void BucketPolicy_DoesNotConfuseAnonymousOrConditionalAllowWithPrivate(string policy, bool expected)
        => Assert.Equal(expected, MicroiHDFSMinIO.IsPrivateUploadBucketPolicy(policy));

    [Fact]
    public void PrivateTemporaryFile_IsDeletedWhenClosed()
    {
        var factory = typeof(PrivateFileUploadProtocol).GetMethod("TemporaryFile", BindingFlags.Static | BindingFlags.NonPublic)!;
        string name;
        using (var file = (FileStream)factory.Invoke(null, new object[] { 64L })!)
        { name = file.Name; file.Write(Encoding.UTF8.GetBytes("private fixture")); Assert.True(File.Exists(name)); }
        Assert.False(File.Exists(name));
    }

    [Fact]
    public void PrivateTemporaryFile_DeniesConcurrentHandles_AndUses0600OnLinux()
    {
        var factory = typeof(PrivateFileUploadProtocol).GetMethod("TemporaryFile", BindingFlags.Static | BindingFlags.NonPublic)!;
        using var file = (FileStream)factory.Invoke(null, new object[] { 64L })!;
        Assert.Throws<IOException>(() => { using var other = new FileStream(file.Name, FileMode.Open, FileAccess.Read, FileShare.ReadWrite); });
        // Windows 实测独占句柄，不冒充 POSIX 权限证据；同一用例在 Linux 强制检查 0600。
        // 本次独立 Linux .NET10 运行的权限回执另归档，常规跨平台门禁无需伪造 Skip 通过。
        if (OperatingSystem.IsLinux()) Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(file.Name));
    }

    [Fact]
    public void McpUploadAndAssetPublish_DoNotReserveRedisDailyQuota()
    {
        // 检查实际编译的 MCP 程序集，覆盖分片回调和新旧资产发布的异步状态机。
        using var assembly = File.OpenRead(typeof(V8McpLogic).Assembly.Location);
        using var reader = new PEReader(assembly);
        var metadata = reader.GetMetadataReader();
        var methods = metadata.MemberReferences.Select(handle =>
            metadata.GetString(metadata.GetMemberReference(handle).Name)).ToHashSet();
        Assert.Contains(nameof(FileUploadSecurity.ValidatePayload), methods);
        Assert.DoesNotContain(nameof(FileUploadSecurity.ReserveDailyQuotaAsync), methods);
    }

    [Fact]
    public async Task CustomHostBudget_IsChargedForNewPartsOnly_AndDenialStopsStorageWrite()
    {
        var f = new Fixture(); long reserved = 0; var denied = false;
        var p = new PrivateFileUploadProtocol(f.Store, "itdos", "admin", "BackupPrivate", Binding, "unit-private-upload-signing-key",
            async (fn, token) => await fn(), () => Task.CompletedTask,
            reserveQuota: (length, token) => { if (denied) throw new InvalidOperationException("PrivateUploadDailyQuotaUnavailableOrExceeded"); reserved += length; return Task.CompletedTask; }, maximumBytes: 20);
        var bytes = new byte[] { 1, 2, 3 }; var m = await p.InitiateAsync(f.Input(bytes), default); var id = m.Value<string>("SessionId")!;
        await p.UploadPartAsync(id, Binding, 1, Hash(bytes), new MemoryStream(bytes), bytes.Length, default);
        await p.UploadPartAsync(id, Binding, 1, Hash(bytes), new MemoryStream(bytes), bytes.Length, default);
        Assert.Equal(3, reserved);
        denied = true;
        var next = await p.InitiateAsync(f.Input(bytes, "second-request-0001"), default);
        await Assert.ThrowsAsync<InvalidOperationException>(() => p.UploadPartAsync(next.Value<string>("SessionId")!, Binding, 1, Hash(bytes), new MemoryStream(bytes), bytes.Length, default));
        Assert.Empty((JArray)(await p.StatusAsync(next.Value<string>("SessionId")!, Binding, default))["Parts"]!);
        var oversize = f.Input(bytes, "oversize-request-001"); oversize["TotalSize"] = 21;
        await Assert.ThrowsAsync<InvalidOperationException>(() => p.InitiateAsync(oversize, default));
    }

    [Fact]
    public async Task LoweredTenantSizeLimit_StopsExistingPartsAndUnfinishedCompletion_ButAllowsReadAndCleanup()
    {
        var f = new Fixture(); var raw = new byte[] { 1, 2, 3 }; var receipt = await f.Uploaded(raw); var id = receipt.Value<string>("SessionId")!;
        var lowered = new PrivateFileUploadProtocol(f.Store, "itdos", "admin", "BackupPrivate", Binding, "unit-private-upload-signing-key",
            async (fn, token) => await fn(), () => Task.CompletedTask, maximumBytes: 2);
        Assert.Equal("PrivateUploadSizeLimit", (await Assert.ThrowsAsync<InvalidOperationException>(() =>
            lowered.UploadPartAsync(id, Binding, 1, Hash(raw), new MemoryStream(raw), raw.Length, default))).Message);
        Assert.Equal("PrivateUploadSizeLimit", (await Assert.ThrowsAsync<InvalidOperationException>(() => lowered.CompleteAsync(id, Binding, default))).Message);
        Assert.Equal(0, f.Store.FinalWrites);
        Assert.Equal("Uploading", (await lowered.StatusAsync(id, Binding, default)).Value<string>("Status"));
        // 已完成文件不因后续调低上传额度变成无法校验或清理的孤儿。
        await f.Protocol().CompleteAsync(id, Binding, default);
        Assert.True((await lowered.VerifyAsync(id, Binding, default)).Value<bool>("ReadbackVerifiedNow"));
        Assert.Equal("Completed", (await lowered.CompleteAsync(id, Binding, default)).Value<string>("Status"));
        Assert.Equal("Completed", (await lowered.AbortAsync(id, Binding, default)).Value<string>("Status"));
    }

    [Theory]
    [InlineData(404, "NoSuchBucketPolicy", 1)]
    [InlineData(403, "AccessDenied", 0)]
    [InlineData(404, "NoSuchBucket", 0)]
    public async Task MinioActualSdk_DistinguishesAbsentPolicyFromDeniedAndUnknownErrors(int status, string code, int expected)
    {
        // 用本机独占 HTTP 夹具执行真实 MinIO SDK 错误解析；不伪造异常类型，也不连接客户存储。
        var portLease = new TcpListener(IPAddress.Loopback, 0); portLease.Start();
        var port = ((IPEndPoint)portLease.LocalEndpoint).Port; portLease.Stop();
        var origin = $"http://127.0.0.1:{port}/";
        using var listener = new HttpListener(); listener.Prefixes.Add(origin); listener.Start();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var requests = new List<string>();
        var server = Task.Run(async () => {
            try {
                while (!timeout.IsCancellationRequested) {
                    var context = await listener.GetContextAsync().WaitAsync(timeout.Token);
                    lock (requests) requests.Add(context.Request.HttpMethod + " " + context.Request.RawUrl);
                    if (context.Request.HttpMethod == "HEAD") context.Response.StatusCode = 200;
                    else {
                        context.Response.StatusCode = status; context.Response.ContentType = "application/xml";
                        var xml = Encoding.UTF8.GetBytes($"<Error><Code>{code}</Code><Message>fixture</Message><BucketName>private-fixture</BucketName><Resource>/private-fixture</Resource><RequestId>fixture</RequestId></Error>");
                        context.Response.ContentLength64 = xml.Length; await context.Response.OutputStream.WriteAsync(xml, timeout.Token);
                    }
                    context.Response.Close();
                }
            } catch (Exception e) when (timeout.IsCancellationRequested || e is HttpListenerException || e is ObjectDisposedException) { }
        });
        try {
            var tenant = new OsClientSecret { OsClient = "fixture", OsClientModel = new JObject {
                ["MinIOEndPoint"] = origin, ["MinIOPrivateBucketName"] = "private-fixture", ["MinIOPublicBucketName"] = "public-fixture",
                ["MinIOAccessKey"] = "fixture-access", ["MinIOSecretKey"] = "fixture-secret", ["MinIORegion"] = "us-east-1" } };
            var result = await new MicroiHDFSMinIO().VerifyPrivateStoragePolicyAsync(tenant, timeout.Token);
            Assert.Equal(expected, result.Code);
            Assert.Contains(requests, request => request.Contains("?policy"));
        } finally { timeout.Cancel(); listener.Stop(); await server; }
    }
}
