using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microi.net;

namespace Microi.Tests.Common;

public sealed class DiyTokenRequestSyntaxTests
{
    [Fact]
    public void NestedOpaqueAuthorizationProducesOneSyntaxAuditPerRequest()
    {
        var context = new DefaultHttpContext();
        for (var call = 0; call < 45; call++)
        {
            Assert.Null(DiyToken.ReadRequestJwtSyntax(context, "opaque-device-credential", true, out var failure));
            if (call == 0) Assert.False(string.IsNullOrWhiteSpace(failure));
            else Assert.Null(failure);
        }
        Assert.Null(DiyToken.ReadRequestJwtSyntax(new DefaultHttpContext(), "opaque-device-credential", true, out var otherRequest));
        Assert.NotNull(otherRequest);
    }

    [Fact]
    public void ChangedHeaderGetsASeparateParseAndSilentReadDoesNotConsumeAudit()
    {
        var context = new DefaultHttpContext();
        Assert.Null(DiyToken.ReadRequestJwtSyntax(context, "opaque-first", false, out var silent));
        Assert.Null(silent);
        Assert.Null(DiyToken.ReadRequestJwtSyntax(context, "opaque-first", true, out var report));
        Assert.NotNull(report);
        var jwt = new JwtSecurityToken(claims: new[] { new Claim("OsClient", "tenant-a") });
        var value = new JwtSecurityTokenHandler().WriteToken(jwt);
        var parsed = DiyToken.ReadRequestJwtSyntax(context, value, true, out var validFailure);
        Assert.Null(validFailure);
        Assert.Equal("tenant-a", parsed!.Claims.Single(claim => claim.Type == "OsClient").Value);
        Assert.Same(parsed, DiyToken.ReadRequestJwtSyntax(context, value, false, out _));
    }
}
