using System.Data;
using System.Reflection;
using Dos.ORM;
using Microi.net;
using Newtonsoft.Json;
using Xunit;

namespace Microi.Tests.Common;

public sealed class EntityUtilsInheritedPropertyTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ActualWFWorkMapsEmptyAndOneRowWithoutLosingInheritedId(bool oneRow)
    {
        var table = new DataTable();
        table.Columns.Add("Id", typeof(string));
        table.Columns.Add("FlowId", typeof(string));
        table.Columns.Add("WorkState", typeof(string));
        table.Columns.Add("TableRowId", typeof(string));
        if (oneRow) table.Rows.Add("work-1", "flow-1", "Todo", "record-1");
        using var reader = table.CreateDataReader();
        var rows = EntityUtils.ReaderToEnumerable<WFWork>(reader).ToList();
        Assert.Equal(oneRow ? 1 : 0, rows.Count);
        if (!oneRow) return;
        var row = Assert.Single(rows);
        Assert.Equal("work-1", row.Id);
        Assert.Equal("flow-1", row.FlowId);
        Assert.Equal("Todo", row.WorkState);
        Assert.Equal("record-1", row.FormDataId);
        Assert.False(NativeInsert(row));
        Assert.False(row._TrustedServerInvocation);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ActualWFFlowMapsEmptyAndOneRowWithoutLosingInheritedId(bool oneRow)
    {
        var table = new DataTable();
        table.Columns.Add("Id", typeof(string));
        table.Columns.Add("FlowTitle", typeof(string));
        table.Columns.Add("FlowState", typeof(string));
        table.Columns.Add("SenderId", typeof(string));
        if (oneRow) table.Rows.Add("flow-1", "审批样本", "Running", "sender-1");
        using var reader = table.CreateDataReader();
        var rows = EntityUtils.ReaderToEnumerable<WFFlow>(reader).ToList();
        Assert.Equal(oneRow ? 1 : 0, rows.Count);
        if (!oneRow) return;
        var row = Assert.Single(rows);
        Assert.Equal("flow-1", row.Id);
        Assert.Equal("审批样本", row.FlowTitle);
        Assert.Equal("Running", row.FlowState);
        Assert.Equal("sender-1", row.SenderId);
        Assert.False(NativeInsert(row));
        Assert.False(row._TrustedServerInvocation);
    }

    [Fact]
    public void ActualDeserializerPreservesInheritedPrivateAndProtectedSettersAliasAndReadonly()
    {
        var table = new DataTable();
        table.Columns.Add("db_alias", typeof(string));
        table.Columns.Add("ProtectedCount", typeof(int));
        table.Columns.Add("ReadOnly", typeof(string));
        table.Columns.Add("Name", typeof(string));
        table.Rows.Add("aliased", 17, "must-not-replace", "child");
        using var reader = table.CreateDataReader();
        var row = Assert.Single(EntityUtils.ReaderToEnumerable<MappingChild>(reader));
        Assert.Equal("aliased", row.PrivateText);
        Assert.Equal(17, row.ProtectedCount);
        Assert.Equal("constant", row.ReadOnly);
        Assert.Equal("child", row.Name);
    }

    [Theory]
    [InlineData("NativeDiyFieldInsert")]
    [InlineData("nativeDiyFieldInsert")]
    public void NeitherExternalJsonBinderCanEnableNativeInsertOrTrustedServerInvocation(string key)
    {
        var json = "{\"Id\":\"external\",\"" + key + "\":true,\"_TrustedServerInvocation\":true}";
        var newtonsoft = JsonConvert.DeserializeObject<WFWork>(json)!;
        var systemText = System.Text.Json.JsonSerializer.Deserialize<WFWork>(json,
            new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
        foreach (var value in new[] { newtonsoft, systemText })
        {
            Assert.Equal("external", value.Id);
            Assert.False(NativeInsert(value));
            Assert.False(value._TrustedServerInvocation);
        }
        Assert.DoesNotContain("NativeDiyFieldInsert", JsonConvert.SerializeObject(newtonsoft), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("_TrustedServerInvocation", JsonConvert.SerializeObject(newtonsoft), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("NativeDiyFieldInsert", System.Text.Json.JsonSerializer.Serialize(systemText), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("_TrustedServerInvocation", System.Text.Json.JsonSerializer.Serialize(systemText), StringComparison.OrdinalIgnoreCase);
    }

    private static bool NativeInsert(BaseParam value) => (bool)typeof(BaseParam)
        .GetProperty("NativeDiyFieldInsert", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(value)!;

    public class MappingBase
    {
        [Field("db_alias")]
        public string? PrivateText { get; private set; }
        public int ProtectedCount { get; protected set; }
        public string ReadOnly => "constant";
        internal bool InternalMarker { get; set; }
    }

    public sealed class MappingChild : MappingBase
    {
        public string? Name { get; set; }
    }
}
