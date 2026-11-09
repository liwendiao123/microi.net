using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class OperationalLogRedactionTests
{
    [Theory]
    [InlineData("fixture-value")]
    [InlineData("fixture with spaces")]
    [InlineData("fixture\\\"quoted\\slashes")]
    [InlineData("fixture,comma;&end")]
    public void JsonAndEscapedJsonNeverRetainSecretValues(string secret)
    {
        var json = new JObject { ["password"] = secret, ["safe"] = "visible", ["nested"] = new JArray(new JObject { ["AccessToken"] = secret }) }.ToString(Formatting.None);
        foreach (var input in new[] { json, JsonConvert.SerializeObject(json), new JObject { ["payload"] = json }.ToString(Formatting.None) })
        {
            var result = OperationalLogStorage.SanitizeContent(input);
            Assert.DoesNotContain("fixture", result);
            Assert.Contains("visible", result);
            Assert.Contains("***", result);
        }
    }

    [Theory]
    [InlineData("request={\\\"password\\\":\\\"fixture with spaces\\\"}")]
    [InlineData("password=fixture with spaces")]
    [InlineData("{\"token\":\"fixture truncated")]
    public void MalformedOrOpaqueSensitiveAssignmentsFailClosed(string input)
    {
        Assert.DoesNotContain("fixture", OperationalLogStorage.SanitizeContent(input));
    }

    [Fact]
    public void OrdinaryDiagnosticsRemainReadable()
    {
        const string text = "Order quantity mismatch, expected 10 actual 8";
        Assert.Equal(text, OperationalLogStorage.SanitizeContent(text));
        Assert.Equal("", OperationalLogStorage.SanitizeContent(""));
    }

    [Theory]
    [InlineData("AccessKeyId")]
    [InlineData("access_key_secret")]
    [InlineData("Cookie")]
    [InlineData("SmsCode")]
    [InlineData("_SmsCaptchaValue")]
    public void ProviderAndOneTimeCredentialsAreAlsoRedacted(string key)
    {
        var json=new JObject{[key]="fixture value"}.ToString();
        Assert.DoesNotContain("fixture",OperationalLogStorage.SanitizeContent(json));
        Assert.DoesNotContain("fixture",OperationalLogStorage.SanitizeContent(key+"=fixture value"));
    }
}
