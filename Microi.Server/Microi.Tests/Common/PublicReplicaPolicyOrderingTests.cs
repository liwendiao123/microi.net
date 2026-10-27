using System;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

public sealed class PublicReplicaPolicyOrderingTests
{
    private const string Sid = "MicroiVerifiedHotspotReadV2";
    private const string Bucket = "public-bucket";
    private static readonly string Prefix = "_microi-hotspot/public/v2/itdos/app/" + new string('a', 64) + "/" + new string('b', 32) + "/";
    private static readonly string Target = "arn:aws:s3:::" + Bucket + "/" + Prefix + "*";
    private static Type PolicyType => typeof(MicroiHDFSMinIO).Assembly.GetType("Microi.net.PublicReplicaPolicy", true)!;
    private static MethodInfo Method(string name) => PolicyType.GetMethod(name, BindingFlags.Static | BindingFlags.NonPublic)!;
    private static bool Matches(string actual, string expected) => (bool)Method("Matches").Invoke(null, [actual, expected])!;
    private static JObject Policy() => new()
    {
        ["Version"] = "2012-10-17",
        ["Statement"] = new JArray(
            new JObject { ["Sid"] = "UserOwned", ["Effect"] = "Allow", ["Principal"] = new JObject { ["AWS"] = new JArray("*") },
                ["Action"] = new JArray("s3:GetObject"), ["Resource"] = new JArray("arn:aws:s3:::public-bucket/user/a", "arn:aws:s3:::public-bucket/user/b") },
            new JObject { ["Sid"] = Sid, ["Effect"] = "Allow", ["Principal"] = new JObject { ["AWS"] = new JArray("*") },
                ["Action"] = new JArray("s3:GetObject"), ["Resource"] = new JArray(Enumerable.Range(0, 7).Select(i => "arn:aws:s3:::public-bucket/existing/" + i + "/*")) })
    };
    private static JObject Managed(JObject policy) => ((JArray)policy["Statement"]!).OfType<JObject>().Single(row => row.Value<string>("Sid") == Sid);
    private static string Compact(JObject policy) => policy.ToString(Formatting.None);
    private static string Rotate(string policy, int offset)
    {
        var parsed = JObject.Parse(policy);
        foreach (var statement in ((JArray)parsed["Statement"]!).OfType<JObject>())
        {
            var resources = (JArray)statement["Resource"]!;
            var values = resources.Values<string>().ToArray();
            if (values.Length > 0) statement["Resource"] = new JArray(values.Skip(offset % values.Length).Concat(values.Take(offset % values.Length)));
        }
        return Compact(parsed);
    }
    private static object Grant(string before)
    {
        var after = JObject.Parse(before); ((JArray)Managed(after)["Resource"]!).Add(Target);
        var type = PolicyType.GetNestedType("Revocation", BindingFlags.NonPublic)!;
        var change = Activator.CreateInstance(type, true)!;
        type.GetProperty("Before", BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(change, before);
        type.GetProperty("After", BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(change, Compact(after));
        type.GetProperty("Changed", BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(change, true);
        return change;
    }
    private static string Field(object change, string name) => (string)change.GetType().GetProperty(name, BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(change)!;
    private static Task Apply(object change, Func<Task<string>> read, Func<string, Task> write, Func<Task>? lease = null, CancellationToken token = default)
        => (Task)Method("ApplyAsync").Invoke(null, [change, read, write, lease ?? (() => Task.CompletedTask), token])!;

    [Fact]
    public void ObservedSevenResourceRotationsCompareEqualWithoutMutatingInputs()
    {
        // Four observed MinIO GET permutations, with object names replaced by fixture names.
        var original = Compact(Policy());
        foreach (var first in new[] { 0, 2, 3, 5 })
        foreach (var second in new[] { 0, 2, 3, 5 })
            Assert.True(Matches(Rotate(original, first), Rotate(original, second)));
        Assert.Equal(original, Compact(Policy()));
    }

    [Fact]
    public async Task GrantUsesOneSetAndConfirmsReorderedReadbackWithoutRewritingUserPolicy()
    {
        var before = Compact(Policy()); var change = Grant(before); var current = before; var reads = 0; var sets = 0; string? written = null;
        await Apply(change, () => Task.FromResult(Rotate(current, ++reads)), value => { sets++; current = written = value; return Task.CompletedTask; });
        Assert.Equal(1, sets); Assert.Equal(Field(change, "After"), written);
        Assert.True(JToken.DeepEquals(JObject.Parse(written!)["Statement"]![0], JObject.Parse(before)["Statement"]![0]));
        Assert.Equal(8, ((JArray)Managed(JObject.Parse(current))["Resource"]!).Count);
    }

    [Fact]
    public async Task RevokeRemovesOnlyExactTargetAndConfirmsReorderedReadback()
    {
        var original = Policy(); ((JArray)Managed(original)["Resource"]!).Add(Target); var before = Compact(original);
        var change = Method("PrepareRevocation").Invoke(null, [before, Bucket, Prefix])!;
        var current = before; var reads = 0; var sets = 0;
        await Apply(change, () => Task.FromResult(Rotate(current, ++reads)), value => { sets++; current = value; return Task.CompletedTask; });
        Assert.Equal(1, sets); Assert.False(((JArray)Managed(JObject.Parse(current))["Resource"]!).Values<string>().Contains(Target));
        Assert.True(JToken.DeepEquals(JObject.Parse(current)["Statement"]![0], original["Statement"]![0]));
    }

    [Fact]
    public async Task UnknownSuccessfulSetIsReconciledReadOnlyDespiteOrderChanges()
    {
        var current = Compact(Policy()); var change = Grant(current); var sets = 0; var reads = 0;
        await Apply(change, () => Task.FromResult(Rotate(current, ++reads)), value => { sets++; current = value; throw new InvalidOperationException("UnknownResponse"); });
        Assert.Equal(1, sets); Assert.Equal(2, reads);
    }

    [Fact]
    public async Task UnknownFailedSetStillFailsAndNeverRetries()
    {
        var current = Compact(Policy()); var change = Grant(current); var sets = 0; var reads = 0;
        await Assert.ThrowsAsync<InvalidOperationException>(() => Apply(change, () => Task.FromResult(Rotate(current, ++reads)), value => { sets++; throw new InvalidOperationException("UnknownResponse"); }));
        Assert.Equal(1, sets);
    }

    [Theory]
    [InlineData("resource-added")]
    [InlineData("resource-removed")]
    [InlineData("resource-duplicate")]
    [InlineData("resource-case")]
    [InlineData("resource-scalar")]
    [InlineData("effect")]
    [InlineData("action")]
    [InlineData("principal")]
    [InlineData("condition")]
    [InlineData("condition-array-order")]
    [InlineData("unknown-field")]
    [InlineData("unknown-array-order")]
    [InlineData("user-policy-resource-added")]
    [InlineData("user-policy-condition")]
    [InlineData("statement-added")]
    [InlineData("statement-order")]
    [InlineData("version")]
    public void ResourceOrderFixNeverHidesPermissionOrUnknownFieldChanges(string mutation)
    {
        var before = Policy();
        Managed(before)["Condition"] = new JObject { ["StringEquals"] = new JObject { ["example:key"] = new JArray("first", "second") } };
        Managed(before)["Unknown"] = new JArray("first", "second");
        var after = JObject.Parse(Rotate(Compact(before), 3)); var managed = Managed(after); var resources = (JArray)managed["Resource"]!;
        switch (mutation)
        {
            case "resource-added": resources.Add("arn:aws:s3:::public-bucket/*"); break;
            case "resource-removed": resources[0].Remove(); break;
            case "resource-duplicate": resources.Add(resources[0].DeepClone()); break;
            case "resource-case": resources[0] = resources[0].Value<string>()!.ToUpperInvariant(); break;
            case "resource-scalar": managed["Resource"] = resources[0].DeepClone(); break;
            case "effect": managed["Effect"] = "Deny"; break;
            case "action": ((JArray)managed["Action"]!).Add("s3:PutObject"); break;
            case "principal": managed["Principal"]!["AWS"] = new JArray("different-principal"); break;
            case "condition": managed["Condition"]!["Bool"] = new JObject { ["aws:SecureTransport"] = "true" }; break;
            case "condition-array-order": managed["Condition"]!["StringEquals"]!["example:key"] = new JArray("second", "first"); break;
            case "unknown-field": managed["Unrecognized"] = true; break;
            case "unknown-array-order": managed["Unknown"] = new JArray("second", "first"); break;
            case "user-policy-resource-added": ((JArray)after["Statement"]![0]!["Resource"]!).Add("arn:aws:s3:::private-bucket/*"); break;
            case "user-policy-condition": after["Statement"]![0]!["Condition"] = new JObject { ["Bool"] = new JObject { ["aws:SecureTransport"] = "true" } }; break;
            case "statement-added": ((JArray)after["Statement"]!).Add(new JObject { ["Sid"] = "Concurrent" }); break;
            case "statement-order": after["Statement"] = new JArray(((JArray)after["Statement"]!).Reverse().Select(row => row.DeepClone())); break;
            case "version": after["Version"] = "2008-10-17"; break;
        }
        Assert.False(Matches(Compact(after), Compact(before)));
    }

    [Fact]
    public async Task ConcurrentPermissionChangeBeforeSetStillStopsWithoutWriting()
    {
        var before = Compact(Policy()); var change = Grant(before); var concurrent = Policy(); Managed(concurrent)["Effect"] = "Deny"; var sets = 0;
        await Assert.ThrowsAsync<InvalidOperationException>(() => Apply(change, () => Task.FromResult(Rotate(Compact(concurrent), 2)), value => { sets++; return Task.CompletedTask; }));
        Assert.Equal(0, sets);
    }

    [Fact]
    public async Task ConcurrentPermissionChangeAfterSetStillFailsReadback()
    {
        var current = Compact(Policy()); var change = Grant(current); var sets = 0;
        await Assert.ThrowsAsync<InvalidOperationException>(() => Apply(change, () => Task.FromResult(Rotate(current, 2)), value =>
        { sets++; var parsed = JObject.Parse(value); Managed(parsed)["Effect"] = "Deny"; current = Compact(parsed); return Task.CompletedTask; }));
        Assert.Equal(1, sets);
    }

    [Fact]
    public async Task LeaseLossBeforeSetStillStopsWithoutWriting()
    {
        var before = Compact(Policy()); var change = Grant(before); var sets = 0; var leases = 0;
        await Assert.ThrowsAsync<InvalidOperationException>(() => Apply(change, () => Task.FromResult(Rotate(before, 2)), value => { sets++; return Task.CompletedTask; },
            () => { if (++leases == 2) throw new InvalidOperationException("LeaseLost"); return Task.CompletedTask; }));
        Assert.Equal(0, sets);
    }

    [Fact]
    public void InvalidJsonDuplicatePropertiesAndNonStringResourceAreRejected()
    {
        var expected = Compact(Policy()); var invalid = Policy(); ((JArray)Managed(invalid)["Resource"]!).Add(1);
        Assert.False(Matches(Compact(invalid), expected));
        Assert.False(Matches("{\"Statement\":[],\"Statement\":[]}", "{\"Statement\":[]}"));
        Assert.False(Matches("{", expected));
    }
}
