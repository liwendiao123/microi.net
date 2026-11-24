using Jint;
using Microi.net.Api;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class LocalMediaLimitsRuntimeNumberTests
{
    [Fact]
    public void ManagedV8NumberParametersReachTheStrictConcurrencyValidatorAsIntegers()
    {
        var parameters = V8Numbers("""({ ImageConcurrency: 10, VideoConcurrency: 2, Unexpected: 7 })""");

        Assert.Equal(JTokenType.Float, parameters["ImageConcurrency"]!.Type);
        var normalized = LocalMediaLimitsRuntime.NormalizeIntegerParameters("Plan", parameters);

        Assert.Equal(JTokenType.Integer, normalized["ImageConcurrency"]!.Type);
        Assert.Equal(10, normalized.Value<int>("ImageConcurrency"));
        Assert.Equal(JTokenType.Integer, normalized["VideoConcurrency"]!.Type);
        Assert.Equal(2, normalized.Value<int>("VideoConcurrency"));
        Assert.Equal(JTokenType.Float, parameters["ImageConcurrency"]!.Type);
        Assert.Equal(JTokenType.Float, normalized["Unexpected"]!.Type);
    }

    [Fact]
    public void TimeoutNormalizerPreservesInvalidValuesForTheStrictValidatorToReject()
    {
        var parameters = V8Numbers("""
            ({ Timeouts: { ImageBaselineSeconds: 330, VideoBaselineSeconds: 1.5,
                ImageQueueTimeoutSeconds: 2147483648, VideoQueueTimeoutSeconds: "3600" } })
            """);

        var values = (JObject)LocalMediaLimitsRuntime.NormalizeIntegerParameters("SaveTimeouts", parameters)["Timeouts"]!;

        Assert.Equal(JTokenType.Integer, values["ImageBaselineSeconds"]!.Type);
        Assert.Equal(330, values.Value<int>("ImageBaselineSeconds"));
        Assert.Equal(JTokenType.Float, values["VideoBaselineSeconds"]!.Type);
        Assert.Equal(JTokenType.Float, values["ImageQueueTimeoutSeconds"]!.Type);
        Assert.Equal(JTokenType.String, values["VideoQueueTimeoutSeconds"]!.Type);
    }

    private static JObject V8Numbers(string script) => JObject.FromObject(new Engine().Evaluate(script).ToObject()!);
}
