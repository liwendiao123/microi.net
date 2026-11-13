using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class PasswordPolicyRulesTests
{
    private static TenantPasswordPolicy Strong() => PasswordPolicyRules.Resolve(new JObject {
        ["PwdShortestLength"] = 8, ["PwdContainNumber"] = 1, ["PwdContainUpperLower"] = true
    });

    [Theory]
    [InlineData("Onlylower1", true)]
    [InlineData("ONLYUPPER1", false)]
    [InlineData("onlylower1", false)]
    [InlineData("Upperlower", false)]
    [InlineData("Upperlower１", false)]
    [InlineData("ＵＰＰＥＲlower1", false)]
    [InlineData("UPPER小写字母1", false)]
    [InlineData("Abc1", false)]
    public void UpperLowerAndNumber_AreAllRequiredAtServer(string password, bool expected)
        => Assert.Equal(expected, PasswordPolicyRules.Validate(password, Strong()) == "");

    [Fact]
    public void DynamicPolicies_AreIndependentAndDoNotCachePreviousTenantFlags()
    {
        var relaxed = PasswordPolicyRules.Resolve(new JObject { ["PwdShortestLength"] = 8 });
        Assert.Equal("", PasswordPolicyRules.Validate("onlylower", relaxed));
        Assert.NotEqual("", PasswordPolicyRules.Validate("onlylower", Strong()));
        Assert.Equal("", PasswordPolicyRules.Validate("onlylower", relaxed));
    }

    [Fact]
    public void ExistingLengthAndSpecialSemantics_ArePreserved()
    {
        var legacy = PasswordPolicyRules.Resolve(null);
        Assert.Equal("", PasswordPolicyRules.Validate("abcdef", legacy));
        Assert.NotEqual("", PasswordPolicyRules.Validate(new string('a', 21), legacy));
        var explicitLength = PasswordPolicyRules.Resolve(new JObject { ["PwdShortestLength"] = 8, ["PwdContainSpecial"] = 1 });
        Assert.Equal("", PasswordPolicyRules.Validate(new string('a', 100) + "！?", explicitLength));
        Assert.NotEqual("", PasswordPolicyRules.Validate("abcdefgh", explicitLength));
        Assert.NotEqual("", PasswordPolicyRules.Validate(null, explicitLength));
    }

    [Theory]
    [InlineData("{\"PwdContainNumber\":{\"secret\":true}}")]
    [InlineData("{\"PwdContainUpperLower\":2}")]
    [InlineData("{\"PwdShortestLength\":-1}")]
    [InlineData("{\"PwdShortestLength\":2.5}")]
    [InlineData("{\"PwdShortestLength\":999999999999}")]
    [InlineData("{\"PwdContainNumber\":1,\"pwdcontainnumber\":0}")]
    public void InvalidOrDuplicatePolicy_FailsClosed(string json)
        => Assert.Throws<InvalidOperationException>(() => PasswordPolicyRules.Resolve(JObject.Parse(json)));

    [Fact]
    public void NewFirstChangeFlag_IsTypedAndDefaultFalse()
    {
        Assert.False(PasswordPolicyRules.Resolve(new JObject()).ForceFirstPasswordChange);
        Assert.True(PasswordPolicyRules.Resolve(new JObject { ["PwdForceFirstChange"] = "1" }).ForceFirstPasswordChange);
    }
}
