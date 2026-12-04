using System.IdentityModel.Tokens.Jwt;
using Microsoft.AspNetCore.Mvc;
using Dos.Common;

namespace Microi.net.Api;

/// <summary>同域网关的入口发现、可信短票据及配置管理。角色与业务操作继续使用各自引擎。</summary>
[ApiController]
[Route("api/SaasPortal/[action]", Order = -101)]
public sealed class SaasPortalController : Controller
{
    public sealed record OpenInput(string Key);
    public sealed record ChangeInput(string Key, bool Enabled, string Title, string ExpectedRevision);

    [HttpGet]
    public async Task<IActionResult> Systems()
    {
        SetNoStore();
        var source = await MasterSession(interactive: true);
        if (source == null) return Unauthorized(new DosResult(1001, null, "请使用主租户 PC 登录会话。"));
        return Json(new DosResult(1, SaasPortalMountRuntime.ListFor(source.CurrentUser.Value<string>("Id"))));
    }

    [HttpPost]
    public async Task<IActionResult> Open([FromBody] OpenInput input)
    {
        SetNoStore();
        var source = await MasterSession(interactive: true);
        if (source == null) return Unauthorized(new DosResult(1001, null, "请使用主租户 PC 登录会话。"));
        if (!SaasPortalMountRuntime.ValidKey(input.Key)) return BadRequest(new DosResult(0, null, "子系统标识无效。"));
        return Json(await SaasPortalMountRuntime.Open(source, input.Key));
    }

    [HttpGet]
    public async Task<IActionResult> Inspect()
    {
        SetNoStore();
        var source = await MasterSession(interactive: false);
        if (!IsAdministrator(source)) return StatusCode(403, new DosResult(0, null, "需要当前部署的有效主租户管理员。"));
        return Json(new DosResult(1, SaasPortalMountRuntime.Inspect()));
    }

    [HttpPost]
    public async Task<IActionResult> Save([FromBody] ChangeInput input)
    {
        SetNoStore();
        var source = await MasterSession(interactive: false);
        if (!IsAdministrator(source)) return StatusCode(403, new DosResult(0, null, "需要当前部署的有效主租户管理员。"));
        return Json(SaasPortalMountRuntime.Change(source.CurrentUser.Value<string>("Id"),
            input.Key, input.Enabled, input.Title, input.ExpectedRevision));
    }

    private void SetNoStore() => Response.Headers.CacheControl = "no-store";

    private static bool IsAdministrator(CurrentToken source) =>
        source?.CurrentUser != null && PlatformAdministratorSecurity
            .IsCurrentPlatformAdministrator(source.OsClient, source.CurrentUser);

    private async Task<CurrentToken?> MasterSession(bool interactive)
    {
        // 此入口固定验主租户签名，再复核共享活动会话。请求的 OsClient、角色及网关短票据都不参与选主。
        var master = OsClientDefault.OsClient;
        var raw = DiyToken.NormalizeBearerToken(Request.Headers.Authorization.ToString());
        if (string.IsNullOrEmpty(raw) || raw.Length > 8192 || string.IsNullOrWhiteSpace(master)
            || !DiyFilter<dynamic>.HasValidJwtSignature(raw, DiyToken.ResolveJwtSigningKey(OsClientExtend.GetClient(master))))
            return null;
        var source = await DiyToken.GetCurrentToken(raw, master);
        if (source?.CurrentUser == null || UserAccessKeySecurity.IsSession(source.CurrentUser)) return null;
        var claims = new JwtSecurityTokenHandler().ReadJwtToken(raw).Claims;
        var kind = claims.FirstOrDefault(claim => claim.Type == "ClientType")?.Value;
        if (interactive && !string.Equals(kind, "PC", StringComparison.OrdinalIgnoreCase)) return null;
        return source;
    }
}
