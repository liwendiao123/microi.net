using System.Reflection;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class PublicResourceSizePolicyTests
{
    private static readonly string Source = new('a', 64);
    private static readonly string Revision = new('b', 64);
    private static JObject Config(object? value = null) => new() { [PublicResourceSizePolicy.Field] = value == null ? null : JToken.FromObject(value) };

    [Theory]
    [InlineData(104857599L, false)] [InlineData(104857600L, false)] [InlineData(104857601L, true)]
    public void ExactHundredMiBBoundaryUsesStrictGreaterThanWithoutTraffic(long size, bool expected)
    {
        var result = PublicResourceSizePolicy.Qualify(Config(100), Source, "models/scene.glb", size, Revision);
        Assert.Equal(expected, result != null);
        if (result != null) { Assert.Equal(104857600, result.Value<long>("ThresholdBytesAtAdmission")); Assert.Null(result["ConfirmedBytesLowerBound"]); }
    }

    [Theory]
    [InlineData(null)] [InlineData("")] [InlineData("0")] [InlineData(" ")]
    public void MissingEmptyOrZeroPreservesExistingTrafficOnlyPolicy(string? value)
    { Assert.Null(PublicResourceSizePolicy.ThresholdBytes(Config(value))); Assert.Null(PublicResourceSizePolicy.Qualify(Config(value), Source, "video.mp4", 200000000, Revision)); }

    [Theory]
    [InlineData("-1")] [InlineData("NaN")] [InlineData("Infinity")] [InlineData("true")] [InlineData("9007199254740991")]
    public void InvalidThresholdCannotAuthorizeCopy(string value)
    { Assert.Throws<InvalidOperationException>(() => PublicResourceSizePolicy.ThresholdBytes(Config(value))); }

    [Fact]
    public void ChangedDynamicThresholdAffectsNewAdmissionsWithoutBuild()
    {
        var config = Config(200);
        Assert.Null(PublicResourceSizePolicy.Qualify(config, Source, "video.mp4", 150 * PublicResourceSizePolicy.MiB, Revision));
        config[PublicResourceSizePolicy.Field] = 100;
        Assert.NotNull(PublicResourceSizePolicy.Qualify(config, Source, "video.mp4", 150 * PublicResourceSizePolicy.MiB, Revision));
        Assert.Equal(1, PublicResourceSizePolicy.ThresholdBytes(Config("0.0000001")));
    }

    [Fact]
    public void ApplicationQualifiesByOneMemberNotSumOfSmallFilesAndNeverByOtherSource()
    {
        var snapshot = new JObject { ["ConfiguredSourceBinding"] = Source, ["SourceRevision"] = Revision,
            ["Assets"] = new JArray(new JObject { ["ObjectKey"] = "itdos/micro-app/demo/v1/a.js", ["Size"] = 60 * PublicResourceSizePolicy.MiB },
                new JObject { ["ObjectKey"] = "itdos/micro-app/demo/v1/b.js", ["Size"] = 60 * PublicResourceSizePolicy.MiB }) };
        Assert.Null(PublicResourceSizePolicy.QualifyApplication(Config(100), Source, snapshot));
        snapshot["Assets"]![0]!["Size"] = 101 * PublicResourceSizePolicy.MiB;
        var proof = PublicResourceSizePolicy.QualifyApplication(Config(100), Source, snapshot);
        Assert.Equal("itdos/micro-app/demo/v1/a.js", proof!.Value<string>("ObjectKey"));
        Assert.Null(PublicResourceSizePolicy.QualifyApplication(Config(100), new string('c', 64), snapshot));
    }

    [Fact]
    public void SignedSizePreferenceSurvivesLowerTrafficAndThresholdChangeButNotSourceChange()
    {
        var type = typeof(PublicResourceOffloadRuntime);
        var binding = Activator.CreateInstance(type.GetNestedType("Binding", BindingFlags.NonPublic)!, true)!;
        var client = new OsClientSecret { OsClient = "itdos", OsClientModel = new JObject {
            ["AliOssPublicEndpoint"] = "oss-cn-beijing.aliyuncs.com", ["AliOssPublicBucketName"] = "public-fixture" } };
        void Set(string name, object value) => binding.GetType().GetField(name, BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(binding, value);
        Set("Client", client); Set("Config", Config(100));
        var actualSource = PublicResourceOffloadProtocol.Digest("Aliyun\noss-cn-beijing.aliyuncs.com\npublic-fixture");
        var proof = PublicResourceSizePolicy.Qualify(Config(100), actualSource, "video.mp4", 200000000, Revision);
        var state = new JObject { ["ConfiguredSourceBinding"] = actualSource };
        var admit = type.GetMethod("AdmitPersistentSizePreference", BindingFlags.Static | BindingFlags.NonPublic)!;
        var has = type.GetMethod("HasPersistentPreference", BindingFlags.Static | BindingFlags.NonPublic)!;
        admit.Invoke(null, new object?[] { binding, state, proof });
        Assert.True((bool)has.Invoke(null, new[] { binding, state })!);
        Assert.False(state.SelectToken("OffloadPreference.LowTrafficRevokesPreference")!.Value<bool>());
        Assert.Null(state.SelectToken("OffloadPreference.FirstQualification"));
        var wire = PublicResourceOffloadProtocol.Seal(state, "itdos", "fixture-secret-at-least-16");
        var restored = PublicResourceOffloadProtocol.Open(wire, "itdos", "fixture-secret-at-least-16")!;
        Set("Config", Config(1000));
        Assert.True((bool)has.Invoke(null, new[] { binding, restored })!);
        client.OsClientModel["AliOssPublicBucketName"] = "changed-fixture";
        Assert.False((bool)has.Invoke(null, new[] { binding, restored })!);
    }
}
