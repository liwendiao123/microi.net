using System.Reflection;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class FormEngineFieldMergeTests
{
    [Theory]
    [InlineData("false", 0)]
    [InlineData("true", 1)]
    [InlineData("0", 0)]
    [InlineData("1", 1)]
    [InlineData("2", 2)]
    [InlineData("\"0\"", 0)]
    public void DesignerMetadataAndFormParams_AcceptBooleanAndIntegerIsDeleted(string value, int expected)
    {
        var json = $$"""{"Id":"table-id","FormEngineKey":"Diy_Table","IsDeleted":{{value}}}""";
        var row = JObject.Parse(json);
        var field = JObject.FromObject(new DiyField { Id = "field-id", IsDeleted = 1 });
        field.Merge(Normalize(row));

        var fieldModel = field.ToObject<DiyField>()!;
        var tableModel = row.ToObject<DiyTable>()!;
        var param = row.ToObject<DiyTableRowParam>(DiyCommon.GetJsonSerializer())!;
        Assert.Equal(expected, fieldModel.IsDeleted);
        Assert.Equal(expected, tableModel.IsDeleted);
        Assert.Equal(expected, param.IsDeleted);
        Assert.Equal("table-id", param.Id);
        Assert.Equal("Diy_Table", param.FormEngineKey);
        Assert.Equal(expected, JsonConvert.DeserializeObject<DiyTableRowParam>(json)!.IsDeleted);
        Assert.Equal(JTokenType.Integer, JObject.FromObject(fieldModel)["IsDeleted"]!.Type);
    }

    [Fact]
    public void IsDeletedBinding_PreservesNullAndRejectsInvalidValues()
    {
        Assert.Null(JObject.Parse("""{"IsDeleted":null}""").ToObject<DiyTableRowParam>()!.IsDeleted);
        Assert.Null(new JObject().ToObject<DiyTableRowParam>()!.IsDeleted);
        Assert.Null(Normalize(JObject.Parse("""{"IsDeleted":null}""")).Property("IsDeleted"));
        Assert.ThrowsAny<JsonException>(() => JObject.Parse("""{"IsDeleted":"invalid"}""").ToObject<DiyField>());
        Assert.ThrowsAny<JsonException>(() => JObject.Parse("""{"IsDeleted":[]}""").ToObject<DiyTableRowParam>());
    }

    [Fact]
    public void DesignerPatch_IgnoresNullForNonNullableValueTypes()
    {
        var patch = Normalize(new JObject
        {
            ["NotEmpty"] = JValue.CreateNull(),
            ["Visible"] = JValue.CreateNull(),
            ["FormWidth"] = JValue.CreateNull(),
            ["Description"] = JValue.CreateNull()
        });

        Assert.Null(patch.Property("NotEmpty"));
        Assert.Null(patch.Property("Visible"));
        Assert.Equal(JTokenType.Null, patch["FormWidth"]!.Type);
        Assert.Equal(JTokenType.Null, patch["Description"]!.Type);
    }

    private static JObject Normalize(JObject source)
    {
        var method = typeof(FormEngineExtend).GetMethod(
            "NormalizeDiyFieldPatchForMerge",
            BindingFlags.NonPublic | BindingFlags.Static);
        Assert.NotNull(method);
        return Assert.IsType<JObject>(method!.Invoke(null, new object[] { source }));
    }
}
