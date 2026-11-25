using System.Text.Json;
using Google.Protobuf;
using Grpc.Core;
using Grpc.Net.Client;
using Microi.Grpc.V1;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls($"http://127.0.0.1:{Environment.GetEnvironmentVariable("DEMO_PORT") ?? "8081"}");
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 1024 * 1024);
using var channel = GrpcChannel.ForAddress(Environment.GetEnvironmentVariable("MICROI_GRPC_URL") ?? "http://127.0.0.1:5082");
var client = new FormEngine.FormEngineClient(channel);
var engine = new ApiEngine.ApiEngineClient(channel);
var controllers = new Controller.ControllerClient(channel);
var app = builder.Build();
app.MapGet("/readyz", () => Results.Ok(new { status = "ready" }));
app.MapPost("/form/{operation}", async (string operation, JsonElement payload, HttpContext context) =>
{
    Func<FormRequest, CallOptions, AsyncUnaryCall<FormReply>>? invoke = operation switch
    {
        "GetFormData" => client.GetFormDataAsync,
        "GetTableData" => client.GetTableDataAsync,
        "GetTableDataCount" => client.GetTableDataCountAsync,
        "AddFormData" => client.AddFormDataAsync,
        "UptFormData" => client.UptFormDataAsync,
        "DelFormData" => client.DelFormDataAsync,
        _ => null
    };
    if (invoke == null) return Results.NotFound();
    var request = new FormRequest { Json = payload.GetRawText() };
    return await Call(context, options => invoke(request, options));
});
app.MapPost("/engine/{operation}", (string operation, JsonElement payload, HttpContext context) =>
{
    var request = new FormRequest { Json = payload.GetRawText() };
    return operation switch
    {
        "Invoke" => InvokeRoute(payload, context, engine.InvokeAsync),
        "Login" => Call(context, options => engine.LoginAsync(request, options)),
        "RefreshToken" => Call(context, options => engine.RefreshTokenAsync(request, options)),
        "Logout" => Call(context, options => engine.LogoutAsync(request, options)),
        _ => Task.FromResult<IResult>(Results.NotFound())
    };
});
app.MapPost("/controller/Invoke", (JsonElement payload, HttpContext context) =>
    InvokeRoute(payload, context, controllers.InvokeAsync));
await app.RunAsync();

static Task<IResult> InvokeRoute(JsonElement payload, HttpContext context,
    Func<RouteRequest, CallOptions, AsyncUnaryCall<FormReply>> invoke)
{
    try
    {
        var request = JsonParser.Default.Parse<RouteRequest>(payload.GetRawText());
        return Call(context, options => invoke(request, options));
    }
    catch (IOException)
    {
        return Task.FromResult<IResult>(Results.BadRequest(new { error = "Invalid route request" }));
    }
}

static async Task<IResult> Call(HttpContext context, Func<CallOptions, AsyncUnaryCall<FormReply>> invoke)
{
    var metadata = new Metadata();
    foreach (var header in new[] { "authorization", "osclient", "did", "lang" })
        if (context.Request.Headers.TryGetValue(header, out var value)) metadata.Add(header, value.ToString());
    try
    {
        using var call = invoke(new CallOptions(metadata, DateTime.UtcNow.AddSeconds(10), context.RequestAborted));
        var reply = await call.ResponseAsync;
        var renewed = (await call.ResponseHeadersAsync).GetValue("authorization");
        if (renewed != null) context.Response.Headers.Authorization = renewed;
        return reply.HttpStatus == 204 ? Results.NoContent() : Results.Text(reply.Json, "application/json");
    }
    catch (RpcException error)
    {
        return Results.Json(new { grpcStatus = (int)error.StatusCode }, statusCode: 502);
    }
}
