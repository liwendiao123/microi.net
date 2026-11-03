using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using Dos.Common;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class PublicImportPolicyTests
{
    private const string Bucket = "public-bucket", Sid = "MicroiExplicitPublicImportReadV1";
    private const string Binding = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private static readonly string Key = "itdos/public-import-objects/fup1-" + new string('a', 40) + "/原片.mp4";
    private static readonly string OtherKey = "itdos/public-import-objects/fup1-" + new string('b', 40) + "/keep.mp4";
    private static readonly Type Policy = typeof(MicroiHDFSMinIO).Assembly.GetType("Microi.net.PublicReplicaPolicy", true)!;
    private static object Change(string policy, string key, bool allow = true, string tenant = "itdos")
        => Policy.GetMethod("PrepareImportedObject", BindingFlags.Static | BindingFlags.NonPublic)!.Invoke(null, [policy, Bucket, tenant, key, allow])!;
    private static T Field<T>(object value, string field) => (T)value.GetType().GetProperty(field, BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(value)!;
    private static string Before() => new JObject { ["Version"] = "2012-10-17", ["Statement"] = new JArray(
        new JObject { ["Sid"] = "CustomerPolicy", ["Effect"] = "Deny", ["Principal"] = "*", ["Action"] = "s3:DeleteObject",
            ["Resource"] = "arn:aws:s3:::public-bucket/customer/*", ["Condition"] = new JObject { ["Bool"] = new JObject { ["aws:SecureTransport"] = false } } }) }.ToString();
    private static JObject Managed(string text) => ((JArray)JObject.Parse(text)["Statement"]!).OfType<JObject>().Single(s => s.Value<string>("Sid") == Sid);
    private static Task<DosResult> Update(string key, bool allow, Func<Task<string>> read, Func<string, Task> write, Func<Task>? lease = null)
        => (Task<DosResult>)typeof(MicroiHDFSMinIO).GetMethod("UpdateImportedObjectPolicyAsync", BindingFlags.Static | BindingFlags.NonPublic)!
            .Invoke(null, ["itdos", key, Bucket, allow, read, write, lease ?? (() => Task.CompletedTask), CancellationToken.None])!;

    [Fact]
    public void ExactGrantPreservesAllExistingStatements_AndIsIdempotent()
    {
        var before = Before(); var change = Change(before, Key); var after = Field<string>(change, "After");
        Assert.True(JToken.DeepEquals(JObject.Parse(before)["Statement"]![0], JObject.Parse(after)["Statement"]![0]));
        Assert.Equal(new JArray("s3:GetObject"), Managed(after)["Action"]);
        Assert.Equal(new JArray("arn:aws:s3:::" + Bucket + "/" + Key), Managed(after)["Resource"]);
        Assert.False(Field<bool>(Change(after, Key), "Changed"));
        var second = Field<string>(Change(after, OtherKey), "After");
        var removed = Field<string>(Change(second, Key, false), "After");
        Assert.Equal(new JArray("arn:aws:s3:::" + Bucket + "/" + OtherKey), Managed(removed)["Resource"]);
        Assert.True(JToken.DeepEquals(JObject.Parse(before)["Statement"]![0], JObject.Parse(removed)["Statement"]![0]));
    }

    [Theory]
    [InlineData("*")][InlineData("clip?.mp4")][InlineData("${aws:username}.mp4")][InlineData("../clip.mp4")]
    [InlineData("clip%2f.mp4")][InlineData("x\\clip.mp4")][InlineData(" clip.mp4")][InlineData("clip.mp4.")]
    public void AmbiguousOrWildcardFinalNameCannotBecomePolicyResource(string name)
        => Assert.Throws<TargetInvocationException>(() => Change(Before(), Key[..(Key.LastIndexOf('/') + 1)] + name));

    [Fact]
    public void CrossTenantOrPrivateNamespaceNeverGrants()
    {
        Assert.Throws<TargetInvocationException>(() => Change(Before(), Key, tenant: "other"));
        Assert.Throws<TargetInvocationException>(() => Change(Before(), Key.Replace("public-import-objects", ".microi-private-upload")));
    }

    [Theory]
    [InlineData("Condition")][InlineData("NotAction")][InlineData("NotResource")][InlineData("unexpected")][InlineData("Action")]
    public void ExistingManagedStatementWithChangedSemanticsIsRejected(string property)
    {
        var after = JObject.Parse(Field<string>(Change(Before(), Key), "After"));
        var managed = ((JArray)after["Statement"]!).OfType<JObject>().Single(s => s.Value<string>("Sid") == Sid);
        managed[property] = new JArray("s3:PutObject");
        Assert.Throws<TargetInvocationException>(() => Change(after.ToString(), Key));
    }

    [Fact]
    public void DuplicateManagedSidIsNeverSilentlyRepaired()
    {
        var after = JObject.Parse(Field<string>(Change(Before(), Key), "After"));
        ((JArray)after["Statement"]!).Add(Managed(after.ToString()).DeepClone());
        Assert.Throws<TargetInvocationException>(() => Change(after.ToString(), Key));
    }

    [Fact]
    public async Task AppliedSetThenLostReadbackReportsOnlyPotentialNewGrant_AndFreshRevokePreservesOthers()
    {
        var current = Before(); var writes = 0; var reads = 0;
        var failed = await Update(Key, true, () => ++reads <= 2 ? Task.FromResult(current) : throw new IOException("readback lost"),
            text => { current = text; writes++; return Task.CompletedTask; });
        Assert.Equal(0, failed.Code); Assert.True(JObject.FromObject(failed.Data).Value<bool>("MayHaveAddedGrant")); Assert.Equal(1, writes);
        var reverted = await Update(Key, false, () => Task.FromResult(current), text => { current = text; writes++; return Task.CompletedTask; });
        Assert.Equal(1, reverted.Code); Assert.True(JToken.DeepEquals(JObject.Parse(Before()), JObject.Parse(current)));
    }

    [Fact]
    public async Task ConcurrentPolicyChangeBeforeSetNeverWritesOrMarksAChange()
    {
        var original = Before(); var newer = JObject.Parse(original); newer["Statement"]!.First!["Sid"] = "SomeoneElsesNewPolicy";
        var reads = 0; var writes = 0;
        var failed = await Update(Key, true, () => Task.FromResult(++reads == 1 ? original : newer.ToString()), _ => { writes++; return Task.CompletedTask; });
        Assert.Equal(0, failed.Code); Assert.Equal(0, writes); Assert.False(JObject.FromObject(failed.Data).Value<bool>("MayHaveAddedGrant"));
    }

    [Fact]
    public async Task ExistingGrantReadbackFailureDoesNotClaimItWasAdded()
    {
        var existing = Field<string>(Change(Before(), Key), "After"); var reads = 0; var writes = 0;
        var failed = await Update(Key, true, () => ++reads == 1 ? Task.FromResult(existing) : throw new IOException(), _ => { writes++; return Task.CompletedTask; });
        Assert.Equal(0, failed.Code); Assert.Equal(0, writes); Assert.False(JObject.FromObject(failed.Data).Value<bool>("MayHaveAddedGrant"));
    }

    [Fact]
    public void NewAndExistingPolicyWritersShareUnchangedLockFingerprint()
    {
        var origin = "https://backup.example.test:1120"; var expected = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(origin + "\n" + Bucket + "\n" + origin))).ToLowerInvariant();
        Assert.Equal(expected, PublicResourcePolicyScope.Fingerprint(origin, Bucket, origin));
    }

    private sealed class Lease : IMicroiLockLease
    {
        public bool IsLost { get; set; } public string LossReason => "test lease"; public long FencingToken { get; init; }
        public void ThrowIfLost() { if (IsLost) throw new InvalidOperationException("LeaseLost"); }
        public Task EnsureHeldAsync() { ThrowIfLost(); return Task.CompletedTask; }
    }

    [Theory]
    [InlineData("success", true)][InlineData("late-code-zero", true)][InlineData("late-throw", true)][InlineData("late-cancel", true)]
    [InlineData("post-hash", true)][InlineData("probe-failure", true)][InlineData("probe-failure", false)]
    [InlineData("binding-change", true)][InlineData("grant-unknown", true)][InlineData("rollback-failure", true)]
    public async Task ActualPublicationCoordinatorNeverPromotesUnknownLockResult_AndRecoversOnlyItsNewGrant(string failure, bool newlyAdded)
    {
        var calls = new List<string>(); var original = new Lease { FencingToken = 1 }; var recovery = new Lease { FencingToken = 2 };
        var validations = 0;
        Func<Task> revalidate = () => { calls.Add("authorize"); if (++validations == 2 && failure == "binding-change") throw new InvalidOperationException("PrivateUploadStorageBindingChanged"); return Task.CompletedTask; };
        Func<bool, CancellationToken, Func<IMicroiLockLease, Task>, Task<DosResult>> locked = async (recover, token, fn) => {
            calls.Add(recover ? "recovery-lease" : "initial-lease"); await fn(recover ? recovery : original);
            if (!recover) {
                original.IsLost = true;
                if (failure == "late-throw") throw new IOException("lock result lost");
                if (failure == "late-cancel") throw new OperationCanceledException();
            }
            return new DosResult(!recover && failure == "late-code-zero" || recover && failure == "rollback-failure" ? 0 : 1);
        };
        Func<bool, IMicroiLockLease, CancellationToken, Task<DosResult>> policy = (allow, lease, _) => {
            calls.Add(allow ? "grant-exact" : "revoke-exact"); lease.ThrowIfLost();
            Assert.Same(allow ? original : recovery, lease);
            return Task.FromResult(new DosResult(allow && failure == "grant-unknown" ? 0 : 1,
                allow && failure == "grant-unknown" ? new { MayHaveAddedGrant = true } : (object)new { Changed = newlyAdded }));
        };
        Func<Task<JObject>> hash = () => { calls.Add("full-sha-after"); if (failure == "post-hash") throw new InvalidOperationException("PrivateUploadFinalChanged"); return Task.FromResult(new JObject { ["ReadbackVerifiedNow"] = true }); };
        Func<JObject, CancellationToken, Task<JObject>> probe = (_, _) => {
            calls.Add("anonymous-probe"); return Task.FromResult(failure is "probe-failure" or "rollback-failure"
                ? new JObject { ["PublicReadbackVerified"] = false, ["PublicReadbackError"] = "HeadNotPublicOrSizeMismatch" }
                : new JObject { ["PublicReadbackVerified"] = true, ["PublicUrl"] = "https://backup.example.test/exact" });
        };
        var method = typeof(V8McpLogic).GetMethod("RunPublicImportPublication", BindingFlags.NonPublic | BindingFlags.Static)!;
        var result = await (Task<JObject>)method.Invoke(null, [new JObject { ["ReadbackVerifiedNow"] = true }, revalidate, locked, policy, hash, probe, CancellationToken.None])!;
        if (failure == "success") { Assert.True(result.Value<bool>("PublicReadbackVerified")); Assert.DoesNotContain("revoke-exact", calls); }
        else {
            Assert.False(result.Value<bool>("PublicReadbackVerified")); Assert.Null(result["PublicUrl"]); Assert.False(result.Value<bool>("ReadbackVerifiedNow"));
            if (newlyAdded) { Assert.Contains("recovery-lease", calls); Assert.Contains("revoke-exact", calls); Assert.Equal(failure != "rollback-failure", result.Value<bool>("PublicPolicyRollbackConfirmed")); }
            else { Assert.DoesNotContain("revoke-exact", calls); Assert.True(result.Value<bool>("ExistingPublicGrantPreserved")); }
        }
        Assert.True(calls.IndexOf("authorize") < calls.IndexOf("grant-exact"));
        if (calls.Contains("anonymous-probe")) Assert.True(calls.IndexOf("full-sha-after") < calls.IndexOf("anonymous-probe"));
    }

    [Fact]
    public async Task AuthorizationFailureBeforePolicyReadDoesNotClaimAnExistingGrant()
    {
        var writes = 0; var recoveries = 0;
        Func<Task> revalidate = () => throw new InvalidOperationException("PrivateUploadStorageBindingChanged");
        Func<bool, CancellationToken, Func<IMicroiLockLease, Task>, Task<DosResult>> locked = async (recovery, _, fn) => {
            if (recovery) recoveries++; await fn(new Lease()); return new DosResult(1);
        };
        Func<bool, IMicroiLockLease, CancellationToken, Task<DosResult>> policy = (_, _, _) => { writes++; return Task.FromResult(new DosResult(1)); };
        Func<Task<JObject>> hash = () => throw new InvalidOperationException("ShouldNotRead");
        Func<JObject, CancellationToken, Task<JObject>> probe = (_, _) => throw new InvalidOperationException("ShouldNotProbe");
        var method = typeof(V8McpLogic).GetMethod("RunPublicImportPublication", BindingFlags.NonPublic | BindingFlags.Static)!;
        var result = await (Task<JObject>)method.Invoke(null, [new JObject(), revalidate, locked, policy, hash, probe, CancellationToken.None])!;
        Assert.False(result.Value<bool>("PublicReadbackVerified")); Assert.Null(result["PublicUrl"]);
        Assert.Null(result["ExistingPublicGrantPreserved"]); Assert.Null(result["PublicPolicyRollbackConfirmed"]);
        Assert.Equal(0, writes); Assert.Equal(0, recoveries);
    }

    private sealed class Store : IPrivateFileUploadStore
    {
        public Dictionary<string, byte[]> Bytes = new(); public int FinalReads;
        public Task<bool> ReadAsync(string key, Stream stream, CancellationToken token)
        { if (!Bytes.TryGetValue(key, out var bytes)) return Task.FromResult(false); if (key.Contains("/public-import-objects/")) FinalReads++; stream.Write(bytes); return Task.FromResult(true); }
        public async Task WriteAsync(string key, Stream stream, long size, CancellationToken token)
        { using var copy = new MemoryStream(); await stream.CopyToAsync(copy, token); Bytes[key] = copy.ToArray(); }
        public Task DeleteAsync(string key, CancellationToken token) { Bytes.Remove(key); return Task.CompletedTask; }
    }
    [Theory]
    [InlineData("valid")][InlineData("old-completed")][InlineData("tampered")][InlineData("incomplete")][InlineData("no-intent")][InlineData("wrong-binding")]
    public async Task SignedCompletedAndFullHashAreRequiredBeforeAnyPermissionCallback(string scenario)
    {
        var store = new Store(); var now = DateTimeOffset.UtcNow; byte[] raw = [1, 2, 3, 4];
        var hash = Convert.ToHexString(SHA256.HashData(raw)).ToLowerInvariant();
        var protocol = new PrivateFileUploadProtocol(store, "itdos", "admin", "BackupPublic", Binding, "test-publication-signing-secret",
            (fn, _) => fn(), () => Task.CompletedTask, () => now);
        var started = await protocol.InitiateAsync(new JObject { ["RequestId"] = "exact-public-import-test", ["FileName"] = "原片.mp4", ["TotalSize"] = raw.Length,
            ["Sha256"] = hash, ["PartSha256"] = new JArray(hash), ["PublishPublic"] = true }, default);
        var session = started.Value<string>("SessionId")!; var key = started.Value<string>("FilePathName")!;
        if (scenario != "incomplete") { await protocol.UploadPartAsync(session, Binding, 1, hash, new MemoryStream(raw), raw.Length, default); await protocol.CompleteAsync(session, Binding, default); }
        if (scenario == "tampered") store.Bytes[key][0] = 9;
        if (scenario == "old-completed") now = now.AddDays(30);
        var calls = 0; var baselineReads = store.FinalReads;
        Task<JObject> Publish() => protocol.PublishPublicAsync(session, scenario == "wrong-binding" ? new string('b', 64) : Binding, scenario != "no-intent", async (verified, verifyAgain, _) => {
            calls++; Assert.Equal(baselineReads + 1, store.FinalReads); Assert.True(verified.Value<bool>("ReadbackVerifiedNow"));
            Assert.Equal(key, verified.Value<string>("FilePathName")); var after = await verifyAgain(); Assert.Equal(baselineReads + 2, store.FinalReads); return after;
        }, default);
        if (scenario is "valid" or "old-completed") { Assert.True((await Publish()).Value<bool>("ReadbackVerifiedNow")); Assert.Equal(1, calls); }
        else { await Assert.ThrowsAsync<InvalidOperationException>(Publish); Assert.Equal(0, calls); }
    }
}
