using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class SaasLocalMediaProfileConfigurationTests
{
    internal static JObject Profile(string key = "image-new", bool enabled = false) => new()
    {
        ["Key"] = key, ["Name"] = "批准图像档位", ["Kind"] = "image", ["Version"] = "1", ["Enabled"] = enabled,
        ["GraphFile"] = "approved-v1.api.json", ["GraphSha256"] = new string('a', 64),
        ["Width"] = 1024, ["Height"] = 1024, ["Frames"] = 1, ["ReferenceCount"] = 0,
        ["MinimumFreeVramMiB"] = 16384, ["OutputNode"] = "7", ["OutputKey"] = "images",
        ["Bindings"] = new JArray(new JObject { ["Node"] = "2", ["Input"] = "text", ["Value"] = "Prompt" })
    };

    internal static JObject Row() => new()
    {
        ["Id"] = "fixture", ["OsClient"] = "main", ["OsClientType"] = "Product", ["OsClientNetwork"] = "Internal",
        ["AiLocalMediaRuntime"] = new JObject
        {
            ["Enabled"] = true, ["OsClient"] = "main", ["CoordinatorTenant"] = "main",
            ["ResourceId"] = "fixture-gpu", ["Endpoint"] = "http://fixed:8188/", ["WorkflowRoot"] = "/approved",
            ["AdmissionApiEngine"] = "fixed-hook", ["MinimumIdleFreeVramMiB"] = 65536,
            ["Profiles"] = new JArray(Enumerable.Range(1, 18).Select(i => Profile("old-" + i)))
        }.ToString(Formatting.None)
    };

    [Fact]
    public void ProfileMergePreservesAllOldProfilesAndRootFieldsWithoutMutatingInput()
    {
        var row = Row(); var before = row.ToString();
        var profile = Profile(); var patch = new JObject { ["profiles"] = new JArray(profile) };
        var updated = V8McpLogic.ApplyLocalMediaPatch(row, patch, "main");
        var runtime = JObject.Parse(updated.Value<string>("AiLocalMediaRuntime")!);
        var oldRuntime = JObject.Parse(row.Value<string>("AiLocalMediaRuntime")!);
        Assert.Equal(19, runtime["Profiles"]!.Count());
        Assert.True(JToken.DeepEquals(new JArray(runtime["Profiles"]!.Take(18)), oldRuntime["Profiles"]));
        Assert.Equal(before, row.ToString()); Assert.False(profile.Value<bool>("Enabled"));
        Assert.Equal(updated.ToString(), V8McpLogic.ApplyLocalMediaPatch(updated, patch, "main").ToString());
        oldRuntime.Remove("Profiles"); runtime.Remove("Profiles");
        Assert.True(JToken.DeepEquals(oldRuntime, runtime));
    }

    [Theory]
    [InlineData(32, true)]
    [InlineData(63, true)]
    [InlineData(64, true)]
    [InlineData(69, true)]
    [InlineData(127, true)]
    [InlineData(128, false)]
    public void CatalogCanGrowBeyondLegacyLimitWithoutReplacingExistingProfiles(int count, bool accepts)
    {
        var row = Row();
        var runtime = JObject.Parse(row.Value<string>("AiLocalMediaRuntime")!);
        var profiles = new JArray(Enumerable.Range(1, count).Select(index => Profile("old-" + index)));
        runtime["Profiles"] = profiles;
        row["AiLocalMediaRuntime"] = runtime.ToString(Formatting.None);
        var patch = new JObject { ["profiles"] = new JArray(Profile()) };

        if (!accepts)
        {
            Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(row, patch, "main"));
            return;
        }

        var updated = V8McpLogic.ApplyLocalMediaPatch(row, patch, "main");
        var json = updated.Value<string>("AiLocalMediaRuntime")!;
        var saved = (JArray)JObject.Parse(json)["Profiles"]!;
        Assert.Equal(count + 1, saved.Count);
        Assert.True(JToken.DeepEquals(profiles, new JArray(saved.Take(count))));
        Assert.Equal(count + 1, AiLocalMediaConfiguration.ParseConfiguration(json, "main", true).Profiles.Count);
    }

    [Fact]
    public void ExistingProfileAcceptsOnlyEnableToggleAndRejectsSilentIdentityReplacement()
    {
        var row = Row();
        var enabled = V8McpLogic.ApplyLocalMediaPatch(row, new JObject
            { ["profiles"] = new JArray(new JObject { ["Key"] = "old-1", ["Enabled"] = true }) }, "main");
        var profiles = JObject.Parse(enabled.Value<string>("AiLocalMediaRuntime")!)["Profiles"]!;
        Assert.Equal(18, profiles.Count()); Assert.True(profiles[0]!.Value<bool>("Enabled"));
        Assert.True(JToken.DeepEquals(new JArray(profiles.Skip(1)),
            new JArray(JObject.Parse(row.Value<string>("AiLocalMediaRuntime")!)["Profiles"]!.Skip(1))));
        var changed = Profile("old-1"); changed["GraphSha256"] = new string('b', 64);
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(row,
            new JObject { ["profiles"] = new JArray(changed) }, "main"));
    }

    [Theory]
    [InlineData("GraphFile", "../graph.json")] [InlineData("GraphFile", "a\\graph.json")]
    [InlineData("GraphFile", "https://upstream/graph.json")] [InlineData("GraphSha256", "bad")]
    [InlineData("Kind", "arbitrary")] [InlineData("OutputNode", "../node")]
    [InlineData("OutputKey", "audio")] [InlineData("Endpoint", "http://caller")]
    [InlineData("ApiKey", "secret")] [InlineData("Version", "0")]
    [InlineData("Key", "image-new\n")] [InlineData("GraphFile", "approved-v1.api.json\n")]
    [InlineData("OutputNode", "7\n")] [InlineData("Kind", "image\n")] [InlineData("Version", "1\n")]
    public void ProfileMergeRejectsUnknownFieldsPathsAndShape(string field, string value)
    {
        var profile = Profile(); profile[field] = value;
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(),
            new JObject { ["profiles"] = new JArray(profile) }, "main"));
    }

    [Theory]
    [InlineData("Width", -1)] [InlineData("Width", 2049)] [InlineData("Height", 1)]
    [InlineData("Frames", 0)] [InlineData("Frames", 2)] [InlineData("ReferenceCount", 3)]
    [InlineData("MinimumFreeVramMiB", 8191)] [InlineData("AudioReferenceCount", 1)]
    public void ProfileMergeRejectsOutOfRangeAndInconsistentImageFields(string field, int value)
    {
        var profile = Profile(); profile[field] = value;
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(),
            new JObject { ["profiles"] = new JArray(profile) }, "main"));
    }

    [Theory]
    [InlineData("images")]
    [InlineData("videos")]
    [InlineData("gifs")]
    public void ProfileMergePreservesActualComfyVideoOutputBucket(string outputKey)
    {
        var profile = Profile("h3-i2v-portrait");
        profile["Kind"] = "video";
        profile["Width"] = 720;
        profile["Height"] = 1280;
        profile["Frames"] = 124;
        profile["OutputKey"] = outputKey;

        var updated = V8McpLogic.ApplyLocalMediaPatch(Row(),
            new JObject { ["profiles"] = new JArray(profile) }, "main");
        var saved = JObject.Parse(updated.Value<string>("AiLocalMediaRuntime")!)["Profiles"]!.Last;
        Assert.Equal("video", saved!.Value<string>("Kind"));
        Assert.Equal(outputKey, saved.Value<string>("OutputKey"));
        Assert.False(saved.Value<bool>("Enabled"));

        profile["OutputKey"] = "audio";
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(),
            new JObject { ["profiles"] = new JArray(profile) }, "main"));
    }

    [Theory]
    [InlineData(3)]
    [InlineData(9)]
    [InlineData(10)]
    public void VideoProfileRequiresDistinctBindingsForEveryImageReference(int count)
    {
        var profile = Profile("h3-ref2va");
        profile["Kind"] = "video";
        profile["Frames"] = 124;
        profile["ReferenceCount"] = count;
        var bindings = (JArray)profile["Bindings"]!;
        for (var index = 0; index < count; index++)
            bindings.Add(new JObject { ["Node"] = (15 + index).ToString(), ["Input"] = "image", ["Value"] = $"Reference{index}" });
        var patch = new JObject { ["profiles"] = new JArray(profile) };

        if (count == 10)
        {
            Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(), patch, "main"));
            return;
        }

        Assert.NotNull(V8McpLogic.ApplyLocalMediaPatch(Row(), patch, "main"));
        bindings.Last!["Node"] = "15";
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(), patch, "main"));
    }

    [Fact]
    public void ProfileMergeRejectsCoercionDuplicatesMissingBindingsAndOverflow()
    {
        foreach (var mutation in new Action<JObject>[]
        {
            p => p["Enabled"] = "false", p => p["Width"] = 1024.0, p => p["ReferenceCount"] = "0",
            p => p["Width"] = JToken.Parse("999999999999999999999999"),
            p => p["Bindings"] = new JArray(),
            p => p["Bindings"]![0]!["Value"] = "Endpoint",
            p => p["Bindings"]![0]!["Input"] = "../text",
            p => p["Bindings"]![0]!["Input"] = "text\n",
            p => p["GraphSha256"] = new string('a', 64) + "\n",
            p => ((JArray)p["Bindings"]!).Add(p["Bindings"]![0]!.DeepClone()),
            p => p["ReferenceCount"] = 1,
        })
        {
            var profile = Profile(); mutation(profile);
            Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(),
                new JObject { ["profiles"] = new JArray(profile) }, "main"));
        }
        foreach (var patch in new JToken[] { JValue.CreateNull(), new JArray(), new JArray(Profile(), Profile()) })
            Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(),
                new JObject { ["profiles"] = patch }, "main"));
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(),
            new JObject { ["profiles"] = new JArray(Enumerable.Range(1, 33).Select(i => Profile("new-" + i))) }, "main"));
    }

    [Theory]
    [InlineData(3)]
    [InlineData(9)]
    [InlineData(10)]
    public void VideoProfileRequiresEveryDeclaredImageBindingWithinTheNineImageLimit(int count)
    {
        var profile = Profile("h3-ref2va-fixture");
        profile["Kind"] = "video";
        profile["Frames"] = 124;
        profile["ReferenceCount"] = count;
        var bindings = (JArray)profile["Bindings"]!;
        for (var index = 0; index < count; index++)
            bindings.Add(new JObject { ["Node"] = (20 + index).ToString(), ["Input"] = "image", ["Value"] = "Reference" + index });
        if (count > 9)
        {
            Assert.Throws<ArgumentException>(() => V8McpLogic.ValidateLocalMediaProfile(profile));
            return;
        }
        V8McpLogic.ValidateLocalMediaProfile(profile);

        var reuse = (JObject)profile.DeepClone();
        ((JArray)reuse["Bindings"]!).Add(new JObject { ["Node"] = "40", ["Input"] = "image", ["Value"] = "Reference2" });
        Assert.Throws<ArgumentException>(() => V8McpLogic.ValidateLocalMediaProfile(reuse));
        var mixed = (JObject)profile.DeepClone();
        mixed["AudioReferenceCount"] = 1;
        mixed["AudioDurationLimitMs"] = 5000;
        ((JArray)mixed["Bindings"]!).Add(new JObject { ["Node"] = "40", ["Input"] = "audio", ["Value"] = "AudioReference" });
        Assert.Throws<ArgumentException>(() => V8McpLogic.ValidateLocalMediaProfile(mixed));

        bindings.RemoveAt(bindings.Count - 1);
        Assert.Throws<ArgumentException>(() => V8McpLogic.ValidateLocalMediaProfile(profile));
    }
}
