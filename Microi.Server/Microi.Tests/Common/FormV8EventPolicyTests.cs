using System.Reflection;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class FormV8EventPolicyTests
{
    [Theory]
    [InlineData(null)] [InlineData("")] [InlineData("0")] [InlineData("false")]
    [InlineData(" FALSE ")] [InlineData("1")] [InlineData("true")]
    public void ClientServerEventsAreMandatory(string? flag)
    {
        var param = new DiyTableRowParam
        {
            FormEngineKey = "business_records", _InvokeType = "Client", _RunV8Event = flag
        };
        Assert.True(CoreFormV8EventPolicy.ShouldRunClientEvents(param));
        Assert.True(CoreFormV8EventPolicy.ShouldRunClientEvents(param, isInsert: true));
    }

    [Theory]
    [InlineData("0", false)] [InlineData("false", false)] [InlineData(" FALSE ", false)]
    [InlineData(null, true)] [InlineData("", true)] [InlineData("1", true)]
    public void TrustedServerExplicitClientModeKeepsItsEventChoice(string? flag, bool expected)
    {
        var param = new DiyTableRowParam
        {
            _InvokeType = "Client", _TrustedServerInvocation = true, _RunV8Event = flag
        };
        Assert.Equal(expected, CoreFormV8EventPolicy.ShouldRunClientEvents(param));
        param._InvokeType = "Server";
        Assert.False(CoreFormV8EventPolicy.ShouldRunClientEvents(param));
    }

    [Fact]
    public void NativeMetadataInsertSuppressionDoesNotGrantAuthorization()
    {
        var marker = typeof(BaseParam).GetProperty("NativeDiyFieldInsert", BindingFlags.NonPublic | BindingFlags.Instance)!;
        var native = new DiyTableRowParam { FormEngineKey = "diy_field", _InvokeType = "Client", _RunV8Event = "0" };
        marker.SetValue(native, true); // Core AddDiyField owns this internal marker.
        var target = new DiyTableRowParam { FormEngineKey = "diy_field", _InvokeType = "Client", _RunV8Event = "0" };
        CoreFormV8EventPolicy.PreserveNativeContext(native, target);
        Assert.False(target._TrustedServerInvocation);
        Assert.False(CoreFormV8EventPolicy.ShouldRunClientEvents(target, isInsert: true));
        Assert.True(CoreFormV8EventPolicy.ShouldRunClientEvents(target)); // Update/delete cannot reuse the exception.
        target.FormEngineKey = "business_records";
        Assert.True(CoreFormV8EventPolicy.ShouldRunClientEvents(target, isInsert: true));
    }

    [Fact]
    public void JsonBindersCannotSupplyServerProvenanceOrNativeMetadataMarker()
    {
        const string json = """{"_InvokeType":"Client","_RunV8Event":"0","_TrustedServerInvocation":true,"NativeDiyFieldInsert":true,"FormEngineKey":"diy_field"}""";
        var values = new[]
        {
            JsonConvert.DeserializeObject<DiyTableRowParam>(json)!,
            System.Text.Json.JsonSerializer.Deserialize<DiyTableRowParam>(json)!
        };
        foreach (var value in values)
        {
            Assert.False(value._TrustedServerInvocation);
            Assert.True(CoreFormV8EventPolicy.ShouldRunClientEvents(value, isInsert: true));
        }
        var target = new DiyTableRowParam { _InvokeType = "Client", FormEngineKey = "diy_field", _RunV8Event = "0" };
        CoreFormV8EventPolicy.PreserveNativeContext(JObject.Parse(json), target);
        Assert.True(CoreFormV8EventPolicy.ShouldRunClientEvents(target, isInsert: true));
    }
}
