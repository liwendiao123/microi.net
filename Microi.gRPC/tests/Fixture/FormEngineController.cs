using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Microi.net.Api;

[Route("api/FormEngine/[action]")]
[TypeFilter(typeof(FixtureAuthorizationFilter))]
public sealed class FormEngineController : ControllerBase
{
    private static readonly ConcurrentDictionary<(string Tenant, string Id), string> Rows = new();

    [HttpPost]
    public IActionResult GetFormData([FromBody] JsonElement body) =>
        Rows.TryGetValue(Key(body), out var name)
            ? Ok(new { Code = 1, Data = new { Name = name } })
            : Ok(new { Code = 2 });

    [HttpPost]
    public IActionResult GetTableData([FromBody] JsonElement body) =>
        Ok(new { Code = 1, Data = Rows.Where(row => row.Key.Tenant == Tenant()).Select(row => new { Id = row.Key.Id, Name = row.Value }).ToArray() });

    [HttpPost]
    public IActionResult GetTableDataCount([FromBody] JsonElement body) =>
        Ok(new { Code = 1, Data = Rows.Count(row => row.Key.Tenant == Tenant()) });

    [HttpPost]
    public IActionResult AddFormData([FromBody] JsonElement body)
    {
        var id = Guid.NewGuid().ToString("N");
        Rows.TryAdd((Tenant(), id), body.GetProperty("Name").GetString()!);
        return Ok(new { Code = 1, Data = new { Id = id } });
    }

    [HttpPost]
    public IActionResult UptFormData([FromBody] JsonElement body)
    {
        var key = Key(body);
        return Ok(new { Code = Rows.TryGetValue(key, out var current)
            && Rows.TryUpdate(key, body.GetProperty("Name").GetString()!, current) ? 1 : 2 });
    }

    [HttpPost]
    public IActionResult DelFormData([FromBody] JsonElement body) =>
        Ok(new { Code = Rows.TryRemove(Key(body), out _) ? 1 : 2 });

    private string Tenant() => Request.Headers["osclient"].ToString();
    private (string, string) Key(JsonElement body) => (Tenant(), body.GetProperty("Id").GetString()!);
}

public sealed class FixtureAuthorizationFilter(IHttpContextAccessor accessor) : IAuthorizationFilter
{
    public void OnAuthorization(AuthorizationFilterContext context)
    {
        var request = context.HttpContext.Request;
        if (!ReferenceEquals(accessor.HttpContext, context.HttpContext)
            || request.Headers["did"] != "grpc-fixture-terminal")
        {
            context.Result = new StatusCodeResult(400);
            return;
        }
        var tenant = request.Headers["osclient"].ToString();
        if (request.Headers.Authorization != $"Bearer fixture-{tenant}")
        {
            context.Result = new StatusCodeResult(403);
            return;
        }
        context.HttpContext.Response.Headers.Authorization = $"Bearer fixture-{tenant}";
    }
}
