using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class VideoFlowDirectorCpuPolicyTests
{
    [Theory]
    [InlineData("null", 1)]
    [InlineData("1", 1)]
    [InlineData("2", 2)]
    [InlineData("4", 4)]
    [InlineData("\"2\"", 2)]
    public void CoordinatorStoredValuesAreStrictAndOldNullKeepsOne(string input, int expected)
    {
        Assert.Equal(expected, VideoFlowDirectorCpuPolicy.ReadConcurrency(new JObject {
            [VideoFlowDirectorCpuPolicy.Field] = JToken.Parse(input) }));
        Assert.Equal(1, VideoFlowDirectorCpuPolicy.ReadConcurrency(null!));
    }

    [Theory]
    [InlineData("0")]
    [InlineData("5")]
    [InlineData("-2")]
    [InlineData("2.0")]
    [InlineData("false")]
    [InlineData("\"02\"")]
    [InlineData("\" 2\"")]
    [InlineData("\"\"")]
    [InlineData("[]")]
    [InlineData("{}")]
    public void InvalidConfigurationCannotBecomeUnlimitedOrFallBackToOne(string input)
        => Assert.Throws<InvalidOperationException>(() => VideoFlowDirectorCpuPolicy.ReadConcurrency(new JObject {
            [VideoFlowDirectorCpuPolicy.Field] = JToken.Parse(input) }));
}
