using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class McpFormPresentationTests
{
    [Theory]
    [InlineData("TableAlign", "auto")]
    [InlineData("TableAlign", "left")]
    [InlineData("TableAlign", "center")]
    [InlineData("TableAlign", "right")]
    [InlineData("FieldDescriptionMode", "inline")]
    [InlineData("FieldDescriptionMode", "tooltip")]
    public void ExplicitPropertiesAreCanonicalAndOtherConfigurationIsPreserved(string name, string value)
    {
        var allowed = name == "TableAlign" ? McpFormPresentation.TableAlignValues : McpFormPresentation.DescriptionModeValues;
        var lower = char.ToLowerInvariant(name[0]) + name[1..];
        var input = new JObject { [lower] = value, ["Label"] = "原标签", ["Config"] = "{\"Keep\":false}" };
        var result = McpFormPresentation.NormalizePatch(input, name, allowed);
        Assert.Equal(value, result[name]!.Value<string>());
        Assert.Null(result.Property(lower)); Assert.NotNull(input.Property(lower));
        Assert.Equal(input["Config"]!.Value<string>(), result["Config"]!.Value<string>());
    }

    [Fact]
    public void OmittedNullAndEmptyRemainDistinctAndInvalidStructuresFailBeforeWrites()
    {
        foreach (var name in new[] { "TableAlign", "FieldDescriptionMode" })
        {
            var allowed = name == "TableAlign" ? McpFormPresentation.TableAlignValues : McpFormPresentation.DescriptionModeValues;
            Assert.Null(McpFormPresentation.NormalizePatch(new JObject(), name, allowed).Property(name));
            foreach (var value in new JToken[] { JValue.CreateNull(), new JValue("") })
                Assert.True(JToken.DeepEquals(value, McpFormPresentation.NormalizePatch(new JObject { [name] = value }, name, allowed)[name]));
            foreach (var value in new JToken[] { new JValue("unknown"), new JValue("RIGHT"), new JValue(0), new JValue(false), new JObject(), new JArray() })
                Assert.Throws<ArgumentException>(() => McpFormPresentation.NormalizePatch(new JObject { [name] = value }, name, allowed));
            var alias = char.ToLowerInvariant(name[0]) + name[1..];
            Assert.Throws<ArgumentException>(() => McpFormPresentation.NormalizePatch(new JObject { [name] = "", [alias] = "" }, name, allowed));
        }
    }
}
