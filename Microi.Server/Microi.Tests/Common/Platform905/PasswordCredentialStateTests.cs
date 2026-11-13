using System.Security.Claims;
using Microi.net;
using Newtonsoft.Json.Linq;

public class PasswordCredentialStateTests
{
    private static JObject State(object pending = null, object revision = null) => new JObject {
        ["PwdChangeRequired"] = pending == null ? JValue.CreateNull() : JToken.FromObject(pending),
        ["PwdRevision"] = revision == null ? JValue.CreateNull() : JToken.FromObject(revision) };
    private static Claim[] Claims(params string[] revisions) => revisions.Select(x => new Claim(PasswordCredentialState.RevisionClaim, x)).ToArray();

    [Fact] public void LegacyAccountAndLegacyJwtRemainCompatible()
    { var value = PasswordCredentialState.Read(new JObject { ["Id"] = "legacy" }); Assert.False(value.Installed); Assert.True(value.AllowsSession(Array.Empty<Claim>())); }

    [Fact] public void InstalledNullDefaultsDoNotForceExistingUsers()
    { var value = PasswordCredentialState.Read(State()); Assert.True(value.Installed); Assert.False(value.ChangeRequired); Assert.True(value.AllowsSession(Array.Empty<Claim>())); }

    [Fact] public void PendingAccountCannotUseAnyOldOrForgedRevision()
    { var value = PasswordCredentialState.Read(State(1, 7)); Assert.False(value.AllowsSession(Claims("7"))); Assert.False(value.AllowsSession(Array.Empty<Claim>())); }

    [Theory] [InlineData("8",true)] [InlineData("7",false)] [InlineData("9",false)] [InlineData("-8",false)] [InlineData("8.0",false)] [InlineData(" 8",false)]
    public void SignedRevisionMustExactlyMatchPrimary(string revision, bool allowed)
    { Assert.Equal(allowed, PasswordCredentialState.Read(State(0,8)).AllowsSession(Claims(revision))); }

    [Fact] public void ChangedAccountRejectsOldJwtWithoutRevisionAndDuplicateClaims()
    { var value = PasswordCredentialState.Read(State(0,8)); Assert.False(value.AllowsSession(Array.Empty<Claim>())); Assert.False(value.AllowsSession(Claims("8","8"))); }

    [Theory] [InlineData("PwdChangeRequired")] [InlineData("PwdRevision")]
    public void PartialInstallationFailsClosed(string key)
    { Assert.Throws<InvalidOperationException>(() => PasswordCredentialState.Read(new JObject { [key] = 0 })); }

    [Fact] public void CaseDuplicateFieldsCannotOverridePrimaryFlag()
    { var value = State(1,0); value["pwdchangerequired"] = 0; Assert.Throws<InvalidOperationException>(() => PasswordCredentialState.Read(value)); }

    [Theory] [InlineData(2,0)] [InlineData(-1,0)] [InlineData(0,-1)] [InlineData(0,2147483648L)]
    public void InvalidStateCannotSilentlyBecomeLegacy(long pending, long revision)
    { Assert.Throws<InvalidOperationException>(() => PasswordCredentialState.Read(State(pending,revision))); }

    [Fact] public void RevisionOverflowIsRejectedRatherThanResurrectingOldClaims()
    { Assert.Throws<OverflowException>(() => PasswordCredentialState.Read(State(0,int.MaxValue)).NextRevision()); }
}
