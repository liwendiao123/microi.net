using Dos.Common;
using Dos.ORM;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class FormActivityClientMetadataTests
{
    [Fact]
    public void OrdinaryClientGetsFrontendScriptsWithoutMutatingAuthoritativeMetadata()
    {
        var table = new JObject { ["Id"] = "parent", ["Name"] = "Orders", ["EnableDataComment"] = 1 };
        foreach (var name in FormActivityEventMetadata.AllFields) table[name] = "return '" + name + "';";
        foreach (var name in FormActivityEventMetadata.ServerFields)
            table[name.ToLowerInvariant()] = "server-secret";
        foreach (var name in new[] { "ServerDataV8", "DataFilterV8", "SubmitBeforeServerV8", "SubmitAfterServerV8" })
            table[name] = "legacy-server-secret";
        var before = table.ToString(Formatting.None);

        var client = FormActivityEventMetadata.CreateClientProjection(table);

        foreach (var name in FormActivityEventMetadata.ClientFields) Assert.Equal(table[name], client[name]);
        foreach (var name in FormActivityEventMetadata.ServerFields)
        {
            Assert.Null(client.Property(name));
            Assert.Null(client.Property(name.ToLowerInvariant()));
        }
        Assert.DoesNotContain("server-secret", client.ToString());
        Assert.Equal("Orders", client["Name"]!.Value<string>());
        Assert.Equal(1, client["EnableDataComment"]!.Value<int>());
        Assert.Equal(before, table.ToString(Formatting.None));
        Assert.NotSame(table, client);
    }

    [Fact]
    public void EveryActivityStageSurvivesTypedMetadataAndRealOrmProjection()
    {
        Assert.Equal(12, FormActivityEventMetadata.AllFields.Distinct().Count());
        Assert.Equal(6, FormActivityEventMetadata.ClientFields.Count);
        Assert.Equal(6, FormActivityEventMetadata.ServerFields.Count);
        foreach (var kind in new[] { "DataLog", "DataComment", "DataVersion" })
            Assert.Equal(4, FormActivityEventMetadata.AllFields.Count(name => name.StartsWith(kind, StringComparison.Ordinal)));

        foreach (var name in FormActivityEventMetadata.AllFields)
        {
            Assert.InRange(name.Length, 1, 30);
            foreach (var code in new string?[] { null, "", "return { Code: 0, Msg: '字数不够！' };" })
            {
                var request = new JObject { ["Id"] = "parent", ["Name"] = "Orders", [name] = code }.ToObject<DiyTableParam>()!;
                var model = MapperHelper.Map<object, DiyTable>(request);
                Assert.Equal(code, JObject.FromObject(model)[name]?.Value<string>());
                var column = (Field)typeof(DiyTable._).GetField(name)!.GetValue(null)!;
                var index = Array.IndexOf(model.GetFields(), column);
                Assert.True(index >= 0);
                Assert.Equal(model.GetFields().Length, model.GetValues().Length);
                Assert.Equal(code, model.GetValues()[index]);
            }
        }
    }
}
