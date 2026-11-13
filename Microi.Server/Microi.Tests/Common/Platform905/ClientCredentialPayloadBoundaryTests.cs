using Microi.net;
using Newtonsoft.Json.Linq;

public sealed class ClientCredentialPayloadBoundaryTests
{
    [Theory]
    [InlineData("PwdEncode", "DES")]
    [InlineData("pwdencode", "PBKDF2")]
    [InlineData("PwdRevision", 0)]
    [InlineData("PWDREVISION", 99)]
    [InlineData("PwdChangeRequired", 0)]
    [InlineData("pWdChAnGeReQuIrEd", false)]
    public void ServerStillRejectsForgedAccountStateEvenWhenTheBrowserProjectionIsBypassed(string key, object value)
    {
        Assert.True(PasswordCredentialMutation.DeniesClientOperation("sys_user", true,
            new JObject { ["Id"] = "existing-user", ["Name"] = "ordinary-edit", [key] = JToken.FromObject(value) }));
    }
    [Fact]
    public void OrdinaryAccountEditAndControlledPasswordInputDoNotBecomeCredentialFormatWrites()
    {
        Assert.False(PasswordCredentialMutation.DeniesClientOperation("sys_user", true,
            new JObject { ["Id"] = "existing-user", ["Name"] = "ordinary-edit", ["Pwd"] = "candidate-password" }));
    }
    [Fact]
    public void ReadAndUnrelatedBusinessTableSemanticsStayUnchanged()
    {
        var row = new JObject { ["PwdEncode"] = "business-value" };
        Assert.False(PasswordCredentialMutation.DeniesClientOperation("other_table", true, row));
        Assert.False(PasswordCredentialMutation.DeniesClientOperation("sys_user", false, row));
    }
}
