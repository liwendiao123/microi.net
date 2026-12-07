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

    [Theory]
    [InlineData("HideFormFieldSearch")]
    [InlineData("HideFormRecordSearch")]
    [InlineData("HideFormRecordCount")]
    public void ToolbarPatchesAcceptNullableSwitchesAndLeaveOtherFlagsAlone(string name)
    {
        var patch = new JObject { [name] = true, ["Name"] = "模块" };
        Assert.Equal("", V8McpLogic.NormalizeModuleFormToolbarFlags(patch));
        Assert.Equal(1, patch.Value<int>(name));
        Assert.Equal(2, patch.Count);
        patch[name] = "0";
        Assert.Equal("", V8McpLogic.NormalizeModuleFormToolbarFlags(patch));
        Assert.Equal(0, patch.Value<int>(name));
        patch[name] = JValue.CreateNull();
        Assert.Equal("", V8McpLogic.NormalizeModuleFormToolbarFlags(patch));
        Assert.Equal(JTokenType.Null, patch[name]!.Type);
        patch[name] = 2;
        Assert.Contains(name, V8McpLogic.NormalizeModuleFormToolbarFlags(patch));
    }

    [Theory]
    [InlineData("MobileRowEditPosition")]
    [InlineData("MobileRowDeletePosition")]
    public void MobileRowPositionsNormalizeAndPreserveOmittedSettings(string name)
    {
        var patch = new JObject { [name] = " outside ", ["MoreBtns"] = "[]" };
        Assert.Empty(V8McpLogic.NormalizeMobileRowPositions(patch));
        Assert.Equal("Outside", patch.Value<string>(name));
        Assert.Equal("[]", patch.Value<string>("MoreBtns"));
        Assert.Equal(2, patch.Count);
        patch[name] = JValue.CreateNull();
        Assert.Empty(V8McpLogic.NormalizeMobileRowPositions(patch));
        Assert.Equal("More", patch.Value<string>(name));
        patch[name] = true;
        Assert.Contains(name, V8McpLogic.NormalizeMobileRowPositions(patch));
    }
}
