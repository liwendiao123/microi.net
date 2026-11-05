using System.Reflection;
using Microi.net;

namespace Microi.Tests.Common;

public sealed class ActivityEventCatalogTests
{
    [Fact]
    public void McpDiscoverySaveAndCodeVersionCatalogsAgreeOnTwelveRealTableEvents()
    {
        var mcp = typeof(V8McpLogic);
        var listed = (string[])mcp.GetField("V8EventFields", BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!;
        var saved = (string[])mcp.GetField("ValidEventTypes", BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!;
        var names = mcp.GetMethod("GetEventDisplayName", BindingFlags.Static | BindingFlags.NonPublic)!;
        var all = (IReadOnlyDictionary<string, IReadOnlyDictionary<string, string>>)typeof(V8CodeVersionService)
            .GetField("CodeFields", BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!;
        var events = (from kind in new[] { ("DataLog", "数据日志"), ("DataComment", "数据评论"), ("DataVersion", "数据版本") }
                      from stage in new[] { ("BeforeClient", "前端", "前"), ("BeforeServer", "后端", "前"), ("AfterServer", "后端", "后"), ("AfterClient", "前端", "后") }
                      select (Name: kind.Item1 + stage.Item1 + "V8", Label: stage.Item2 + kind.Item2 + "写入" + stage.Item3 + "V8事件")).ToArray();
        Assert.Equal(12, events.Length);
        var table = new DiyTable();
        foreach (var item in events)
        {
            Assert.InRange(item.Name.Length, 1, 29);
            Assert.Contains(item.Name, listed); Assert.Contains(item.Name, saved);
            Assert.Equal(item.Label, names.Invoke(null, new object[] { item.Name }));
            Assert.Equal(item.Label, all["diy_table"][item.Name]);
            var property = typeof(DiyTable).GetProperty(item.Name); Assert.NotNull(property);
            property.SetValue(table, "return { Code: 1 };");
            Assert.Contains(item.Name, table.GetModifyFieldsStr());
            Assert.Contains(table.GetFields(), field => field.PropertyName == item.Name);
            Assert.NotNull(typeof(DiyTableParam).GetProperty(item.Name));
        }
    }
}
