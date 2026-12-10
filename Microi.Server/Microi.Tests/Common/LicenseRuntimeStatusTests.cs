using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using Microi.License;
using Newtonsoft.Json.Linq;

namespace Dos.Common.Tests;

public class LicenseRuntimeStatusTests
{
    private const string Issuer = "https://api.chongstech.com";
    private const string Hid = "11111111111111111111111111111111";
    private const string Nonce = "22222222222222222222222222222222";
    private const string Grant = "33333333333333333333333333333333";
    private static readonly DateTime Now = new(2026,11,29,12,0,0,DateTimeKind.Utc);
    private static Type KernelType(string name) => typeof(MicroiLicense).Assembly.GetType("Microi.License."+name,true)!;

    [Theory]
    [InlineData("", true)]
    [InlineData("HID", false)]
    [InlineData("Issuer", false)]
    [InlineData("Challenge", false)]
    [InlineData("GrantId", false)]
    [InlineData("Edition", false)]
    [InlineData("CheckedAtUtc", false)]
    public void StateIsBoundToRequestAndIssuer(string change, bool expected)
    {
        var request = new LicenseRuntimeRequest { HID=Hid, Challenge=Nonce, GrantId=Grant };
        var json = JObject.FromObject(new { HID=Hid, Issuer, Challenge=Nonce, GrantId=Grant, Edition="Enterprise",
            CheckedAtUtc=Now, ExpirationUtc=Now.AddDays(7), UpdateExpirationUtc=Now.AddDays(7) });
        if (change.Length > 0) json[change] = change=="CheckedAtUtc" ? new JValue(Now.AddHours(-1)) : new JValue("changed");
        var type = KernelType("LicenseStatusDecision");
        Assert.Equal(expected,(bool)type.GetMethod("Matches",BindingFlags.NonPublic|BindingFlags.Instance)!
            .Invoke(json.ToObject(type),new object[] { request,Issuer,Now })!);
    }

    [Fact]
    public void ForeignKeyCannotAttestRuntimeState()
    {
        var envelopeType = KernelType("LicenseStatusEnvelope");
        var payload = "{\"Edition\":\"Enterprise\"}";
        var message = (byte[])envelopeType.GetMethod("SigningBytes",BindingFlags.NonPublic|BindingFlags.Static)!.Invoke(null,new object[]{payload})!;
        Assert.NotEqual(Encoding.UTF8.GetBytes(payload),message);
        using var otherKey = RSA.Create(2048);
        var envelope = JObject.FromObject(new { Payload=payload, Signature=Convert.ToBase64String(
            otherKey.SignData(message,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1)) }).ToObject(envelopeType);
        Assert.False((bool)typeof(LicenseValidator).GetMethod("VerifyStatus",BindingFlags.NonPublic|BindingFlags.Instance)!
            .Invoke(new LicenseValidator(),new[]{envelope})!);
    }

    [Fact]
    public async Task ManagementRequiresAnAuthenticatedIssuerRequest()
    {
        Assert.False(await LicenseIssuerOperations.IsManagementRequestAsync());
        Assert.NotEqual(1,(await LicenseIssuerOperations.OverviewAsync(new LicenseOverviewQuery())).Code);
        Assert.NotEqual(1,(await LicenseIssuerOperations.ChangeAsync(new LicenseChangeRequest { Action="revoke" })).Code);
    }

    [Theory]
    [InlineData(1, 23, true)]
    [InlineData(1, 24, false)]
    [InlineData(0, 2, false)]
    [InlineData(-1, 2, false)]
    public void PaidConfirmationRequiresBothClocks(int remainingDays, int elapsedHours, bool expected)
    {
        var check = typeof(MicroiLicense).GetMethod("IsConfirmationCurrent", BindingFlags.NonPublic | BindingFlags.Static)!;
        Assert.Equal(expected, (bool)check.Invoke(null, new object[] { Now.Ticks, Now.AddDays(remainingDays).Ticks, TimeSpan.FromHours(elapsedHours) })!);
    }

    [Theory]
    [InlineData("00000000000000000000000000000000", "", true)]
    [InlineData("00000000000000000000000000000000", Grant, false)]
    [InlineData(Hid, "", false)]
    public void IssuerProbesCannotCarryCustomerIdentity(string hid, string grant, bool expected)
    {
        var query = new LicenseRuntimeRequest { HID = hid, Challenge = Nonce, GrantId = grant, ReadinessProbe = true };
        Assert.Equal(expected, (bool)typeof(LicenseRuntimeRequest).GetProperty("Valid", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(query)!);
    }

    [Theory]
    [InlineData("Personal", 3, true, false, "Personal")]
    [InlineData("Enterprise", 90, true, false, "Enterprise")]
    [InlineData("Enterprise", -1, true, false, "OpenSource")]
    [InlineData("Enterprise", 90, false, false, "OpenSource")]
    [InlineData("Enterprise", 90, true, true, "OpenSource")]
    public void ActiveRecordControlsTermEditionAndReplacement(string edition, int remainingDays, bool sameGrant, bool foreignIssuer, string expected)
    {
        var type = KernelType("LicenseStatusDecision");
        var decision = JObject.FromObject(new { HID = Hid, Issuer, GrantId = Grant, Edition = "OpenSource" }).ToObject(type);
        var signed = new Microi.License.LicenseInfo { HID = Hid, Issuer = foreignIssuer ? "https://api.microi.net" : Issuer,
            ProductType = edition, ExpirationDate = Now.AddDays(remainingDays), UpdateExpirationDate = Now.AddDays(remainingDays) };
        var matched = (bool)type.GetMethod("MatchIssuedGrant", BindingFlags.NonPublic | BindingFlags.Instance)!
            .Invoke(decision, new object[] { signed, sameGrant ? Grant : Nonce, Now })!;
        Assert.Equal(sameGrant && !foreignIssuer, matched);
        Assert.Equal(expected, type.GetProperty("Edition")!.GetValue(decision));
        if (matched) Assert.Equal(signed.ExpirationDate, type.GetProperty("ExpirationUtc")!.GetValue(decision));
    }

    [Theory]
    [InlineData(null, "https://api.microi.net", true)]
    [InlineData("", Issuer, false)]
    [InlineData(Issuer, Issuer, true)]
    [InlineData(Issuer, "https://api.microi.net", false)]
    [InlineData("https://api.microi.net", Issuer, false)]
    [InlineData("https://invalid.example", "https://invalid.example", false)]
    public void AGrantHasOneRevocationAuthority(string? signer, string deployment, bool expected)
    {
        var method = KernelType("LicenseStatusDecision").GetMethod("IssuedBy", BindingFlags.NonPublic | BindingFlags.Static)!;
        Assert.Equal(expected, (bool)method.Invoke(null, new object?[] { signer, deployment })!);
    }
}
