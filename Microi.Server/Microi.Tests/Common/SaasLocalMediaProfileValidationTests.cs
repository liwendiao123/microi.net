using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class SaasLocalMediaProfileValidationTests
{
    [Fact]
    public void ValidationFailurePreservesOnlySafeProfileDiagnosticsAndExistingFailureState()
    {
        var source = new JObject
        {
            ["ReasonCode"] = "LocalMediaProfileModelProbeUnsupported",
            ["ProfileKey"] = "speech-custom",
            ["UnsupportedLoaderTypes"] = new JArray("MicroiQwenTTS", "UnknownModelLoader"),
            ["Endpoint"] = "http://private.invalid:8188/",
            ["ApiKey"] = "fixture-secret",
            ["RawBody"] = new JObject { ["private"] = "fixture-private-body" }
        };
        var original = source.ToString(Formatting.None);
        var result = V8McpLogic.ProjectLocalMediaProfileValidationFailure(source, false);
        Assert.Equal(0, result.Code);
        var data = JObject.FromObject(result.Data);
        Assert.Equal("LocalMediaProfileModelProbeUnsupported", data.Value<string>("ReasonCode"));
        Assert.False(data.Value<bool>("Persisted"));
        Assert.Equal("speech-custom", data.Value<string>("ProfileKey"));
        Assert.Equal(new[] { "MicroiQwenTTS", "UnknownModelLoader" },
            data["UnsupportedLoaderTypes"]!.Values<string>().ToArray());
        Assert.Equal(new[] { "Persisted", "ProfileKey", "ReasonCode", "UnsupportedLoaderTypes" },
            data.Properties().Select(item => item.Name).OrderBy(item => item, StringComparer.Ordinal).ToArray());
        Assert.Equal(original, source.ToString(Formatting.None));
    }

    [Fact]
    public void ValidationFailureRejectsUnsafeDiagnosticsDeduplicatesAndCapsLoaderTypes()
    {
        // 任意原子 Data 也不能越过 SaaS 边界；控制字符、URL、复合值及溢出列表均不回显。
        var unsafeProfiles = new JToken[]
        {
            new JValue("speech-custom\n"), new JValue("http://private.invalid/"),
            new JValue(new string('p', 97)), new JValue(7), new JObject { ["secret"] = "fixture-secret" }
        };
        foreach (var profile in unsafeProfiles)
        {
            var types = new JArray("Loader0", "Loader0", "BadLoader\n", "http://private.invalid/",
                "Invalid-Type", "1Invalid", new string('A', 97), 7, true, JValue.CreateNull(),
                new JObject { ["secret"] = "fixture-secret" }, new JArray("NestedLoader"));
            foreach (var index in Enumerable.Range(1, 20)) types.Add("Loader" + index);
            var source = new JObject
            {
                ["ReasonCode"] = "http://private.invalid/secret", ["ProfileKey"] = profile,
                ["UnsupportedLoaderTypes"] = types, ["Endpoint"] = "http://private.invalid/",
                ["ApiKey"] = "fixture-secret", ["RawBody"] = "fixture-private-body"
            };
            var result = V8McpLogic.ProjectLocalMediaProfileValidationFailure(source, true);
            Assert.Equal(0, result.Code);
            var data = JObject.FromObject(result.Data);
            Assert.Equal("LocalMediaProfileValidationFailed", data.Value<string>("ReasonCode"));
            Assert.True(data.Value<bool>("Persisted"));
            Assert.Null(data["ProfileKey"]);
            Assert.Equal(Enumerable.Range(0, 16).Select(index => "Loader" + index).ToArray(),
                data["UnsupportedLoaderTypes"]!.Values<string>().ToArray());
            Assert.Equal(new[] { "Persisted", "ReasonCode", "UnsupportedLoaderTypes" },
                data.Properties().Select(item => item.Name).OrderBy(item => item, StringComparer.Ordinal).ToArray());
        }

        var missing = JObject.FromObject(V8McpLogic.ProjectLocalMediaProfileValidationFailure(null!, false).Data);
        Assert.Equal("LocalMediaProfileValidationFailed", missing.Value<string>("ReasonCode"));
        Assert.False(missing.Value<bool>("Persisted"));
        Assert.Equal(2, missing.Count);

        var malformed = JObject.FromObject(V8McpLogic.ProjectLocalMediaProfileValidationFailure(new JObject
        {
            ["ReasonCode"] = new JObject { ["private"] = "fixture-secret" },
            ["UnsupportedLoaderTypes"] = "MicroiQwenTTS"
        }, false).Data);
        Assert.Equal("LocalMediaProfileValidationFailed", malformed.Value<string>("ReasonCode"));
        Assert.Null(malformed["UnsupportedLoaderTypes"]);
        Assert.Equal(2, malformed.Count);
    }
}
