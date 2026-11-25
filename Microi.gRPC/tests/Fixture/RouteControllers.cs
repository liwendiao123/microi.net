using System.Text.Json;
using Microsoft.AspNetCore.Mvc;

namespace Microi.net.Api;

internal static class DynamicRoute
{
    public const string ResolvedApiEngineKeyItem = "__MicroiResolvedApiEngineKey";
}

public sealed class ApiEngineController : ControllerBase
{
    [HttpPost("/fixture/echo"), HttpPost("/apiengine/fixture-echo"), HttpPost("/apiengine/fixture-private"),
        HttpPost("/apiengine/fixture-key-conflict"), HttpPost("/api/ApiEngine/Run")]
    public IActionResult Run([FromBody] JsonElement request)
    {
        var key = HttpContext.Items[DynamicRoute.ResolvedApiEngineKeyItem]?.ToString();
        var tenant = Request.Headers["osclient"].ToString();
        if (key == "fixture-private" && Request.Headers.Authorization != $"Bearer fixture-{tenant}")
            return Unauthorized();
        return Ok(new { Code = 1, Data = new { Key = key, Tenant = tenant, Body = request } });
    }

    [HttpGet("/fixture/echo")]
    public IActionResult Run_Request_Get() => Ok(new { Code = 1, Data = Request.Query["name"].ToString() });

    public IActionResult Run_FormData() => throw new InvalidOperationException();

    [HttpPost("/apiengine/fixture-stopped")]
    public IActionResult StopHttp() => Ok(new { Code = 0, Msg = "HTTP disabled" });

    [HttpPost("/apiengine/fixture-disabled")]
    public IActionResult NotEnable() => Ok(new { Code = 0, Msg = "Engine disabled" });

    [HttpPost("/apiengine/fixture-unavailable")]
    public IActionResult RouteUnavailable() => StatusCode(503);

    [HttpPost("/apiengine/fixture-file")]
    public IActionResult Run_Response_File() => throw new InvalidOperationException("Ineligible engine was called.");
}

public sealed class LegacyMobileCompatibilityController : ControllerBase
{
    private static readonly HashSet<string> Sessions = new(StringComparer.OrdinalIgnoreCase)
    {
        "/api/SysUser/Login", "/api/SysUser/RefreshToken", "/api/SysUser/Logout",
        "/apiengine/platform-sys-user-session"
    };

    internal static bool IsBootstrapRoute(string path) => Sessions.Contains(path);

    internal static bool MatchesEngineKey(string path, string engineKey) =>
        IsBootstrapRoute(path) && engineKey == "platform-sys-user-session";

    [HttpPost("/api/SysUser/Login"), HttpPost("/api/SysUser/RefreshToken"), HttpPost("/api/SysUser/Logout"),
        HttpPost("/apiengine/platform-sys-user-session")]
    public IActionResult Run([FromBody] JsonElement input)
    {
        var tenant = Request.Headers["osclient"];
        var token = $"fixture-{tenant}";
        var action = Request.Path.Value!.Split('/').Last();
        if (action == "platform-sys-user-session")
            action = input.GetProperty("Action").GetString();
        if (action == "Login")
        {
            if (input.GetProperty("Account").GetString() != "fixture-user"
                || input.GetProperty("Pwd").GetString() != "fixture-password")
                return Ok(new { Code = 0 });
            Response.Headers.Authorization = $"Bearer {token}";
            return Ok(new { Code = 1, Data = new { Token = token } });
        }
        if (Request.Headers.Authorization != $"Bearer {token}") return Unauthorized();
        return Ok(new { Code = 1, Data = action });
    }
}

[TypeFilter(typeof(FixtureAuthorizationFilter))]
public sealed class ProtocolController : ControllerBase
{
    [HttpGet("/api/Protocol/Details")]
    public JsonResult Details([FromQuery] string name) => new(new { Code = 1, Data = name });

    [HttpPost("/api/Protocol/Batch")]
    public JsonResult Batch([FromBody] JsonElement[] rows) => new(new { Code = 1, Data = rows.Length });

    [HttpPost("/api/Protocol/Limited"), RequestSizeLimit(64)]
    public JsonResult Limited([FromBody] JsonElement item) => throw new InvalidOperationException("Oversized action was called.");

    [HttpPost("/api/Protocol/Raw"), Consumes("application/octet-stream")]
    public JsonResult Raw() => throw new InvalidOperationException("Raw action was called.");

    [HttpGet("/api/Protocol/File")]
    public FileResult Download() => throw new InvalidOperationException("File action was called.");
}
