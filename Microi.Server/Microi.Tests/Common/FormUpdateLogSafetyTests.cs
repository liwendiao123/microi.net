using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class FormUpdateLogSafetyTests
{
    [Fact]
    public void KeepsLiteralTextAndFalseButIgnoresEmptySelectionsAndTechnicalColumns()
    {
        var log = new FormUpdateLog("orders");
        foreach (var name in new[] { "Memo", "Active", "Source", "UpdateTime" })
            log.Include(new JObject { ["Name"] = name, ["Component"] = name == "Source" ? "Select" : "Text" });
        var content = log.Compare(JObject.Parse("""{"Memo":"","Active":true,"Source":null,"UpdateTime":"t1"}"""),
            JObject.Parse("""{"memo":"{}","active":false,"Source":"{ }","UpdateTime":"t2"}"""));
        var changes = JArray.Parse(content);
        Assert.Equal(2, changes.Count);
        Assert.Equal("{}", (string?)changes[0]!["NVal"]);
        Assert.False(changes[1]!["NVal"]!.Value<bool>());
    }

    [Fact]
    public void DoesNotPersistProtectedColumnsOrNestedSecretValues()
    {
        var log = new FormUpdateLog("orders");
        log.Include(new JObject { ["Name"] = "Settings", ["Component"] = "Text" });
        log.Include(new JObject { ["Name"] = "ProtectedValue", ["Encrypt"] = 1 });
        log.Include(new JObject { ["Name"] = "OwnerValue", ["Config"] = """{"TextShowPassword":true}""" });
        log.Include(new JObject { ["Name"] = "AccessToken" });
        var previous = JObject.Parse("""{"Settings":{"Color":"red","ApiKey":"old-private"},"ProtectedValue":"original-private","OwnerValue":"private","AccessToken":"old-private"}""");
        var current = JObject.Parse("""{"Settings":{"Color":"blue","ApiKey":"new-private"},"ProtectedValue":"changed-private","OwnerValue":"new-private","AccessToken":"new-private"}""");
        var content = log.Compare(previous, current);
        Assert.DoesNotContain("private", content);
        Assert.Equal("Settings", (string?)Assert.Single(JArray.Parse(content))["Name"]);
        Assert.Contains("blue", content);
        Assert.Contains("red", content);
    }
}
