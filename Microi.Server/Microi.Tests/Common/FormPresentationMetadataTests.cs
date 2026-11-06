using System.Reflection;
using Dos.Common;
using Dos.ORM;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>Exercise the real designer request, entity mapping and ORM write projection, without a tenant write.</summary>
public sealed class FormPresentationMetadataTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("auto")]
    [InlineData("left")]
    [InlineData("center")]
    [InlineData("right")]
    public void FieldAlignmentSurvivesRequestEntityAndOrmProjection(string? alignment)
    {
        var request = JsonConvert.DeserializeObject<DiyFieldParam>(new JObject
        {
            ["Id"] = "field-1", ["TableId"] = "table-1", ["TableAlign"] = alignment
        }.ToString())!;
        var entity = MapperHelper.Map<object, DiyField>(request);
        Assert.Equal(alignment, JObject.FromObject(entity)["TableAlign"]?.Value<string>());
        AssertProjected(entity, DiyField._.TableAlign, alignment);
        Assert.Equal("field-1", entity.Id);
        Assert.Equal("table-1", entity.TableId);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("inline")]
    [InlineData("tooltip")]
    public void DescriptionModeSurvivesRequestEntityAndOrmProjection(string? mode)
    {
        var request = JsonConvert.DeserializeObject<DiyTableParam>(new JObject
        {
            ["Id"] = "table-1", ["FieldDescriptionMode"] = mode
        }.ToString())!;
        var entity = MapperHelper.Map<object, DiyTable>(request);
        Assert.Equal(mode, JObject.FromObject(entity)["FieldDescriptionMode"]?.Value<string>());
        AssertProjected(entity, DiyTable._.FieldDescriptionMode, mode);
    }

    [Fact]
    public void DesignerBatchPatchPreservesOmissionAndAllowsExplicitClear()
    {
        var method = typeof(FormEngineExtend).GetMethod("NormalizeDiyFieldPatchForMerge", BindingFlags.NonPublic | BindingFlags.Static);
        Assert.NotNull(method);
        foreach (var patch in new[] { new JObject(), new JObject { ["TableAlign"] = "" }, new JObject { ["TableAlign"] = JValue.CreateNull() } })
        {
            var normalized = (JObject)method.Invoke(null, new object[] { patch })!;
            var current = JObject.FromObject(new DiyField { Id = "field-1", TableId = "table-1", TableAlign = "right" });
            current.Merge(normalized, new JsonMergeSettings { MergeNullValueHandling = MergeNullValueHandling.Merge });
            var entity = current.ToObject<DiyField>()!;
            Assert.Equal(patch.ContainsKey("TableAlign") ? patch["TableAlign"]?.Value<string>() : "right", entity.TableAlign);
            Assert.Equal("field-1", entity.Id);
        }
    }

    private static void AssertProjected(Entity entity, Field field, string? value)
    {
        var fields = entity.GetFields();
        var values = entity.GetValues();
        Assert.Equal(fields.Length, values.Length);
        var index = Array.IndexOf(fields, field);
        Assert.True(index >= 0, "Property must be a real ORM column, not just a JSON property.");
        Assert.Equal(value, values[index]);
    }
}
