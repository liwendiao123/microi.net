using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using Microi.License;
using Newtonsoft.Json.Linq;

namespace Dos.Common.Tests;

public class LicenseRuntimeStatusTests
{
    private const string OfficialIssuer = "https://api.microi.net";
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
    [InlineData("Enterprise", 90, true, true, "Enterprise")]
    [InlineData("Personal", 90, true, true, "Personal")]
    [InlineData("Enterprise", 90, false, true, "OpenSource")]
    [InlineData("Enterprise", -1, true, true, "OpenSource")]
    public void ActiveRecordControlsTermEditionAndReplacement(string edition, int remainingDays, bool sameGrant, bool foreignIssuer, string expected)
    {
        var type = KernelType("LicenseStatusDecision");
        var decision = JObject.FromObject(new { HID = Hid, Issuer, GrantId = Grant, Edition = "OpenSource" }).ToObject(type);
        var signed = new Microi.License.LicenseInfo { HID = Hid, Issuer = foreignIssuer ? "https://api.microi.net" : Issuer,
            ProductType = edition, ExpirationDate = Now.AddDays(remainingDays), UpdateExpirationDate = Now.AddDays(remainingDays) };
        var matched = (bool)type.GetMethod("MatchIssuedGrant", BindingFlags.NonPublic | BindingFlags.Instance)!
            .Invoke(decision, new object[] { signed, sameGrant ? Grant : Nonce, Now })!;
        Assert.Equal(sameGrant, matched);
        Assert.Equal(expected, type.GetProperty("Edition")!.GetValue(decision));
        if (matched) Assert.Equal(signed.ExpirationDate, type.GetProperty("ExpirationUtc")!.GetValue(decision));
    }

    [Theory]
    [InlineData(null, OfficialIssuer, true)]
    [InlineData("", Issuer, true)]
    [InlineData(Issuer, Issuer, true)]
    [InlineData(Issuer, OfficialIssuer, true)]
    [InlineData(OfficialIssuer, Issuer, true)]
    [InlineData(OfficialIssuer, OfficialIssuer, true)]
    [InlineData("https://invalid.example", OfficialIssuer, false)]
    [InlineData("https://api.chongstech.com.invalid.example", Issuer, false)]
    [InlineData(Issuer, "https://invalid.example", false)]
    [InlineData(null, "https://invalid.example", false)]
    [InlineData("https://invalid.example", "https://invalid.example", false)]
    public void ConfiguredAuthorityAcceptsBothOfficialSignersAndLegacyEvidenceOnly(
        string? signer, string deployment, bool expected)
    {
        var method = KernelType("LicenseStatusDecision").GetMethod("IssuedBy", BindingFlags.NonPublic | BindingFlags.Static)!;
        Assert.Equal(expected, (bool)method.Invoke(null, new object?[] { signer, deployment })!);
    }

    [Theory]
    [InlineData(Issuer, OfficialIssuer, false, OfficialIssuer)]
    [InlineData(OfficialIssuer, Issuer, false, Issuer)]
    [InlineData(OfficialIssuer, OfficialIssuer, false, null)]
    [InlineData(Issuer, null, false, OfficialIssuer)]
    [InlineData(OfficialIssuer, null, false, Issuer)]
    [InlineData(Issuer, null, true, null)]
    [InlineData(OfficialIssuer, Issuer, true, null)]
    public void OnlyTheSelectedAuthorityCanConsultItsPeerOnce(
        string deployment, string? source, bool localOnly, string? expected)
    {
        var request = new LicenseRuntimeRequest {
            HID = Hid, Challenge = Nonce, GrantId = source == null ? LegacyDocument().Grant : Grant,
            GrantIssuer = source, LocalOnly = localOnly
        };
        var route = typeof(LicenseRuntimeRequest).GetMethod("PeerForMissingGrant", BindingFlags.NonPublic | BindingFlags.Instance)!;
        Assert.Equal(expected, route.Invoke(request, new object[] { deployment }));
    }

    [Theory]
    [InlineData("Issued", 1, "")]
    [InlineData("Issued", 0, "broken")]
    [InlineData("Issued", 0, "")]
    [InlineData("Rejected", 0, "")]
    [InlineData("Pending", 0, "")]
    public async Task ExplicitDenialAndDamagedRecordsNeverTriggerPeerRecovery(string status, int revoked, string content)
    {
        var request = new LicenseRuntimeRequest { HID = Hid, Challenge = Nonce, GrantId = LegacyDocument().Grant };
        var row = JObject.FromObject(new { Status = status, Revoked = revoked, LicenseContent = content });
        var resolve = typeof(LicenseIssuerOperations).GetMethod("ResolveStatusAsync", BindingFlags.NonPublic | BindingFlags.Static)!;
        var response = (Task)resolve.Invoke(null, new object[] { request, row })!;
        Assert.True(response.IsCompletedSuccessfully);
        await response;
        var decision = JObject.FromObject(response.GetType().GetProperty("Result")!.GetValue(response)!);
        Assert.Equal("OpenSource", decision.Value<string>("Edition"));
        Assert.Null(decision.Value<DateTime?>("ExpirationUtc"));
        Assert.Equal(Nonce, decision.Value<string>("Challenge"));
    }

    [Fact]
    public async Task InvalidIssuerHintAndAnonymousPeerRequestsAreRejectedBeforeSending()
    {
        using var client = new HttpClient(new Handler(_ => throw new Xunit.Sdk.XunitException("Unexpected request")));
        foreach (var request in new[] {
            new LicenseRuntimeRequest { HID=Hid, Challenge=Nonce, GrantId=Grant, GrantIssuer="https://invalid.example" },
            new LicenseRuntimeRequest { HID=Hid, Challenge=Nonce, LocalOnly=true },
            new LicenseRuntimeRequest { HID=Hid, Challenge=Nonce, GrantIssuer=Issuer }
        }) {
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                QueryIssuer(request, OfficialIssuer, client, client, _ => throw new InvalidOperationException()));
        }
    }

    [Fact]
    public async Task PeerRequiresAnAuthenticatedRuntimeDecisionAndCannotFallBackToFileDownload()
    {
        var request = new LicenseRuntimeRequest { HID=Hid, Challenge=Nonce, GrantId=Grant, LocalOnly=true };
        using var modern = new HttpClient(new Handler(_ => new HttpResponseMessage(HttpStatusCode.NotFound)));
        using var legacy = new HttpClient(new Handler(_ => throw new InvalidOperationException("Unexpected file download")));
        await Assert.ThrowsAsync<HttpRequestException>(() =>
            QueryIssuer(request, Issuer, modern, legacy, _ => throw new InvalidOperationException()));
    }

    [Theory]
    [InlineData(OfficialIssuer)]
    [InlineData(Issuer)]
    public async Task OlderIssuerCanConfirmItsExistingSignedGrant(string issuer)
    {
        var document = LegacyDocument();
        var request = new LicenseRuntimeRequest { HID = Hid, Challenge = Nonce, GrantId = document.Grant };
        var paths = new List<string>();
        using var modern = new HttpClient(new Handler(uri =>
        {
            paths.Add(uri.AbsoluteUri);
            return new HttpResponseMessage(HttpStatusCode.NotFound);
        }));
        using var legacy = new HttpClient(new Handler(uri =>
        {
            paths.Add(uri.AbsoluteUri);
            return LegacyReply(document.Content);
        }));

        var result = await QueryIssuer(request, issuer, modern, legacy, content =>
        {
            Assert.Equal(document.Content, content);
            return LicenseValidationResult.Success(new LicenseInfo
            {
                HID = Hid, ProductType = "Enterprise", ExpirationDate = DateTime.UtcNow.AddYears(1),
                UpdateExpirationDate = DateTime.UtcNow.AddDays(30)
            });
        });

        Assert.Equal(new[] { issuer + "/api/License/RuntimeStatus", issuer + "/api/License/Check" }, paths);
        Assert.Equal("Enterprise", result.Value<string>("Edition"));
    }

    [Theory]
    [InlineData("different-grant")]
    [InlineData("foreign-issuer")]
    [InlineData("other-hardware")]
    [InlineData("expired")]
    [InlineData("revoked")]
    public async Task OlderIssuerDoesNotReactivateAnIneligibleGrant(string rejection)
    {
        var document = LegacyDocument();
        var request = new LicenseRuntimeRequest
        {
            HID = Hid, Challenge = Nonce, GrantId = rejection == "different-grant" ? Grant : document.Grant
        };
        using var modern = new HttpClient(new Handler(_ => new HttpResponseMessage(HttpStatusCode.NotFound)));
        using var legacy = new HttpClient(new Handler(_ => LegacyReply(document.Content, rejection == "revoked")));

        var result = await QueryIssuer(request, Issuer, modern, legacy, _ => LicenseValidationResult.Success(new LicenseInfo
        {
            HID = rejection == "other-hardware" ? Nonce : Hid,
            Issuer = rejection == "foreign-issuer" ? "https://invalid.example" : "",
            ProductType = "Enterprise",
            ExpirationDate = DateTime.UtcNow.AddDays(rejection == "expired" ? -1 : 30),
            UpdateExpirationDate = DateTime.UtcNow.AddDays(30)
        }));

        Assert.Equal("OpenSource", result.Value<string>("Edition"));
    }

    [Theory]
    [InlineData(HttpStatusCode.ServiceUnavailable, true)]
    [InlineData(HttpStatusCode.NotFound, false)]
    public async Task TransportFailureOrMissingLocalGrantCannotTryTheOldProtocol(HttpStatusCode code, bool hasGrant)
    {
        var request = new LicenseRuntimeRequest { HID = Hid, Challenge = Nonce, GrantId = hasGrant ? Grant : "" };
        using var modern = new HttpClient(new Handler(_ => new HttpResponseMessage(code)));
        using var legacy = new HttpClient(new Handler(_ => throw new InvalidOperationException("Unexpected legacy request")));
        await Assert.ThrowsAsync<HttpRequestException>(() =>
            QueryIssuer(request, Issuer, modern, legacy, _ => throw new InvalidOperationException()));
    }

    [Fact]
    public async Task AuthenticatingTheLegacyReplyStillRequiresItsSignature()
    {
        var document = LegacyDocument();
        var request = new LicenseRuntimeRequest { HID = Hid, Challenge = Nonce, GrantId = document.Grant };
        using var modern = new HttpClient(new Handler(_ => new HttpResponseMessage(HttpStatusCode.NotFound)));
        using var legacy = new HttpClient(new Handler(_ => LegacyReply(document.Content)));
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            QueryIssuer(request, Issuer, modern, legacy, _ => LicenseValidationResult.Fail("wrong signature")));
    }

    private static (string Content, string Grant) LegacyDocument()
    {
        const string signedData = """{"ProductType":"Enterprise"}""";
        return (JObject.FromObject(new { LicenseData = signedData, Signature = "fixture-signed-data" }).ToString(),
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(signedData))));
    }

    private static HttpResponseMessage LegacyReply(string content, bool revoked = false) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(JObject.FromObject(new
        {
            Code = 1, Data = new { Status = "Issued", Revoked = revoked, LicenseContent = content }
        }).ToString())
    };

    private static async Task<JObject> QueryIssuer(LicenseRuntimeRequest request, string issuer, HttpClient modern,
        HttpClient legacy, Func<string, LicenseValidationResult> verify)
    {
        var query = KernelType("LicenseRuntimeClient").GetMethod("QueryIssuerAsync",
            BindingFlags.NonPublic | BindingFlags.Static)!;
        var task = (Task)query.Invoke(null, new object[] { request, issuer, modern, legacy, verify })!;
        await task;
        return JObject.FromObject(task.GetType().GetProperty("Result")!.GetValue(task)!);
    }

    private sealed class Handler(Func<Uri, HttpResponseMessage> response) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(response(request.RequestUri!));
    }
}
