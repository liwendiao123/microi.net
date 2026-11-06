using System.Reflection;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class V8McpChildSaveOptionsTests
{
    private static string Normalize(JObject patch)
    {
        var method = typeof(V8McpLogic).GetMethod("NormalizeModuleChildSaveOptions", BindingFlags.NonPublic | BindingFlags.Static);
        Assert.NotNull(method);
        return (string)method!.Invoke(null, [patch])!;
    }

    [Theory]
    [InlineData("Auto", "Dialog")]
    [InlineData("Submit", "InTable")]
    [InlineData("submit", "intable")]
    public void NativeChildOptionsAreAcceptedAndNormalizedWithoutChangingOtherFields(string save, string add)
    {
        var patch = new JObject { ["SaveType"] = save, ["AddBtnType"] = add, ["SqlWhere"] = "retained", ["MoreBtns"] = "[]" };
        Assert.Equal("", Normalize(patch));
        Assert.Equal(save == "Auto" ? "Auto" : "Submit", patch["SaveType"]!.Value<string>());
        Assert.Equal(add == "Dialog" ? "Dialog" : "InTable", patch["AddBtnType"]!.Value<string>());
        Assert.Equal("retained", patch["SqlWhere"]!.Value<string>());
        Assert.Equal("[]", patch["MoreBtns"]!.Value<string>());
    }

    [Fact]
    public void OmittedAndClearedOptionsPreserveTheNativeDefaultAndInvalidTypesFail()
    {
        var omitted = new JObject(); Assert.Equal("", Normalize(omitted)); Assert.Empty(omitted.Properties());
        var cleared = new JObject { ["SaveType"] = JValue.CreateNull(), ["AddBtnType"] = "" };
        Assert.Equal("", Normalize(cleared)); Assert.Equal(JTokenType.Null, cleared["SaveType"]!.Type);
        foreach (var key in new[] { "SaveType", "AddBtnType" })
            foreach (var bad in new JToken[] { new JValue("unknown"), new JValue(0), new JValue(false), new JObject(), new JArray() })
                Assert.NotEmpty(Normalize(new JObject { [key] = bad }));
    }
}
