using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Grpc.Core;
using Microi.Grpc.V1;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using ApiEngineRpc = Microi.Grpc.V1.ApiEngine;
using ControllerRpc = Microi.Grpc.V1.Controller;
using FormEngineRpc = Microi.Grpc.V1.FormEngine;

namespace Microi.net.Api;

internal sealed class FormEngineGrpcService(PlatformGrpcDispatcher dispatcher) : FormEngineRpc.FormEngineBase
{
    public override Task<FormReply> GetFormData(FormRequest request, ServerCallContext call) =>
        Dispatch(nameof(FormEngineController.GetFormData), request, call);

    public override Task<FormReply> GetTableData(FormRequest request, ServerCallContext call) =>
        Dispatch(nameof(FormEngineController.GetTableData), request, call);

    public override Task<FormReply> GetTableDataCount(FormRequest request, ServerCallContext call) =>
        Dispatch(nameof(FormEngineController.GetTableDataCount), request, call);

    public override Task<FormReply> AddFormData(FormRequest request, ServerCallContext call) =>
        Dispatch(nameof(FormEngineController.AddFormData), request, call);

    public override Task<FormReply> UptFormData(FormRequest request, ServerCallContext call) =>
        Dispatch(nameof(FormEngineController.UptFormData), request, call);

    public override Task<FormReply> DelFormData(FormRequest request, ServerCallContext call) =>
        Dispatch(nameof(FormEngineController.DelFormData), request, call);

    private Task<FormReply> Dispatch(string action, FormRequest request, ServerCallContext call) =>
        dispatcher.Dispatch($"/api/FormEngine/{action}", HttpMethods.Post, request.Json, call,
            GrpcTarget.FormEngine, formAction: action);
}

internal sealed class ApiEngineGrpcService(PlatformGrpcDispatcher dispatcher) : ApiEngineRpc.ApiEngineBase
{
    public override Task<FormReply> Invoke(RouteRequest request, ServerCallContext call) =>
        dispatcher.Invoke(request, call, GrpcTarget.ApiEngine);

    public override Task<FormReply> Login(FormRequest request, ServerCallContext call) =>
        dispatcher.Dispatch("/api/SysUser/Login", HttpMethods.Post, request.Json, call, GrpcTarget.ApiEngine,
            requireDevice: true);

    public override Task<FormReply> RefreshToken(FormRequest request, ServerCallContext call) =>
        dispatcher.Dispatch("/api/SysUser/RefreshToken", HttpMethods.Post, request.Json, call, GrpcTarget.ApiEngine,
            requireDevice: true);

    public override Task<FormReply> Logout(FormRequest request, ServerCallContext call) =>
        dispatcher.Dispatch("/api/SysUser/Logout", HttpMethods.Post, request.Json, call, GrpcTarget.ApiEngine,
            requireDevice: true);
}

internal sealed class ControllerGrpcService(PlatformGrpcDispatcher dispatcher) : ControllerRpc.ControllerBase
{
    public override Task<FormReply> Invoke(RouteRequest request, ServerCallContext call) =>
        dispatcher.Invoke(request, call, GrpcTarget.Controller);
}

internal enum GrpcTarget { FormEngine, ApiEngine, Controller }

internal sealed partial class PlatformGrpcDispatcher(FormEngineGrpcHttpContextAccessor accessor, IHostEnvironment environment)
{
    internal const int RequestLimit = 1024 * 1024;
    internal const int ResponseLimit = 4 * 1024 * 1024;

    [GeneratedRegex(@"\A/[A-Za-z0-9_~-][A-Za-z0-9._~-]*(?:/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)*\z", RegexOptions.CultureInvariant)]
    private static partial Regex RoutePattern();

    [GeneratedRegex(@"\A[A-Za-z0-9_][A-Za-z0-9_.-]{0,199}\z", RegexOptions.CultureInvariant)]
    private static partial Regex EngineKeyPattern();

    internal Task<FormReply> Invoke(RouteRequest request, ServerCallContext call, GrpcTarget target)
    {
        var key = target == GrpcTarget.ApiEngine && EngineKeyPattern().IsMatch(request.Route) ? request.Route : null;
        var path = key == null ? request.Route : $"/apiengine/{key}";
        if (path.Length > 512 || !RoutePattern().IsMatch(path)
            || path.Contains("--OsClient--", StringComparison.OrdinalIgnoreCase))
            throw Error(StatusCode.InvalidArgument, "Expected an existing route path or API Engine key.");
        var method = request.Method.Length == 0 ? HttpMethods.Post : request.Method.ToUpperInvariant();
        if (method is not ("GET" or "POST" or "PUT" or "PATCH" or "DELETE"))
            throw Error(StatusCode.InvalidArgument, "Unsupported request method.");
        return Dispatch(path, method, request.Json, call, target, request.Query, engineKey: key);
    }

    internal async Task<FormReply> Dispatch(string path, string method, string json, ServerCallContext call,
        GrpcTarget target, IEnumerable<KeyValuePair<string, string>>? query = null, string? formAction = null,
        string? engineKey = null, bool requireDevice = false)
    {
        var outer = call.GetHttpContext();
        if (!outer.Request.IsHttps && (!environment.IsDevelopment() || outer.Connection.RemoteIpAddress == null
            || !IPAddress.IsLoopback(outer.Connection.RemoteIpAddress)))
            throw Error(StatusCode.FailedPrecondition, "gRPC requires TLS outside loopback.");
        var authorization = ReadHeader(outer, "authorization");
        if ((authorization == null && target == GrpcTarget.FormEngine)
            || (authorization != null && (!authorization.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
                || string.IsNullOrWhiteSpace(authorization[7..]))))
            throw Error(StatusCode.Unauthenticated, "DiyToken bearer metadata is required.");
        var tenant = ReadHeader(outer, "osclient");
        if (string.IsNullOrWhiteSpace(tenant) || tenant.Length > 128)
            throw Error(StatusCode.InvalidArgument, "A single osclient metadata value is required.");
        var device = ReadHeader(outer, "did");
        if (requireDevice && string.IsNullOrWhiteSpace(device))
            throw Error(StatusCode.InvalidArgument, "Session RPCs require stable did metadata.");
        if (json.Length == 0 && !HttpMethods.IsGet(method) && target == GrpcTarget.ApiEngine) json = "{}";
        if (json.Length != 0 || target == GrpcTarget.FormEngine)
            ValidateJson(json, tenant, target != GrpcTarget.Controller);
        var queryString = BuildQuery(query, tenant);

        var transport = outer.Features.Get<FormEngineGrpcDispatch>()
            ?? throw Error(StatusCode.Internal, "FormEngine gRPC transport is unavailable.");
        await using var scope = outer.RequestServices.CreateAsyncScope();
        await using var body = new MemoryStream(Encoding.UTF8.GetBytes(json), writable: false);
        await using var response = new GrpcResponseBuffer(ResponseLimit);
        var inner = new DefaultHttpContext
        {
            RequestServices = scope.ServiceProvider,
            RequestAborted = call.CancellationToken,
            TraceIdentifier = outer.TraceIdentifier
        };
        inner.Features.Set(new FormEngineGrpcDispatch(transport.Pipeline, target, tenant, formAction, engineKey));
        inner.Features.Set<IHttpRequestBodyDetectionFeature>(new GrpcRequestBodyDetection(body.Length != 0));
        inner.Features.Set<IHttpMaxRequestBodySizeFeature>(new GrpcRequestBodyLimit(RequestLimit));
        inner.Connection.RemoteIpAddress = outer.Connection.RemoteIpAddress;
        inner.Connection.RemotePort = outer.Connection.RemotePort;
        inner.Connection.LocalIpAddress = outer.Connection.LocalIpAddress;
        inner.Connection.LocalPort = outer.Connection.LocalPort;
        inner.Request.Scheme = outer.Request.Scheme;
        inner.Request.Protocol = outer.Request.Protocol;
        inner.Request.Host = outer.Request.Host;
        inner.Request.PathBase = outer.Request.PathBase;
        inner.Request.Path = path;
        inner.Request.QueryString = queryString;
        inner.Request.Method = method;
        if (body.Length != 0) inner.Request.ContentType = "application/json";
        inner.Request.ContentLength = body.Length;
        inner.Request.Body = body;
        if (authorization != null) inner.Request.Headers.Authorization = authorization;
        inner.Request.Headers["osclient"] = tenant;
        if (device != null) inner.Request.Headers["did"] = device;
        var language = ReadHeader(outer, "lang");
        if (language != null) inner.Request.Headers["lang"] = language;
        if (path.StartsWith("/apiengine/", StringComparison.OrdinalIgnoreCase)) inner.Request.Headers["apiengine"] = "1";
        inner.Response.Body = response;
        try
        {
            await accessor.Dispatch(inner, transport.Pipeline);
        }
        catch (GrpcResponseLimitException)
        {
            throw Error(StatusCode.ResourceExhausted, "Result exceeds the gRPC response limit.");
        }
        var status = inner.Response.StatusCode;
        if (status is < 200 or >= 300)
            throw Error(MapStatus(status), "Microi rejected the request.");
        if (!FormEngineGrpcDispatch.IsJsonContent(inner.Response.ContentType)
            && !(status == StatusCodes.Status204NoContent && response.Length == 0))
            throw Error(StatusCode.FailedPrecondition, "The endpoint does not return unary JSON.");
        var responseJson = response.Length == 0 ? "null"
            : Encoding.UTF8.GetString(response.GetBuffer(), 0, checked((int)response.Length));
        if (inner.Response.Headers.TryGetValue("authorization", out var refreshed) && refreshed.Count == 1)
            await call.WriteResponseHeadersAsync(new Metadata { { "authorization", refreshed.ToString() } });
        return new FormReply { Json = responseJson, HttpStatus = status };
    }

    private static string? ReadHeader(HttpContext context, string name)
    {
        if (!context.Request.Headers.TryGetValue(name, out var values)) return null;
        if (values.Count != 1 || values[0]?.Contains(',') == true)
            throw Error(StatusCode.InvalidArgument, $"A single {name} metadata value is required.");
        return values[0];
    }

    private static QueryString BuildQuery(IEnumerable<KeyValuePair<string, string>>? query, string tenant)
    {
        if (query == null) return QueryString.Empty;
        var values = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in query)
        {
            if (values.Count >= 64 || item.Key.Length is 0 or > 128 || !values.TryAdd(item.Key, item.Value))
                throw Error(StatusCode.InvalidArgument, "Invalid or duplicate query field.");
            if (IsTenantField(item.Key) && !string.Equals(item.Value, tenant, StringComparison.OrdinalIgnoreCase))
                throw Error(StatusCode.InvalidArgument, "The query tenant must match osclient metadata.");
        }
        return QueryString.Create(values);
    }

    private static bool IsTenantField(string name) => name.Equals("OsClient", StringComparison.OrdinalIgnoreCase)
        || name.Equals("_OsClient", StringComparison.OrdinalIgnoreCase);

    private static void ValidateJson(string json, string tenant, bool requireObject)
    {
        if (Encoding.UTF8.GetByteCount(json) > RequestLimit)
            throw Error(StatusCode.ResourceExhausted, "Request exceeds the gRPC request limit.");
        try
        {
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;
            if (requireObject && root.ValueKind != JsonValueKind.Object)
                throw Error(StatusCode.InvalidArgument, "A JSON object is required.");
            if (root.ValueKind == JsonValueKind.Array)
            {
                foreach (var row in root.EnumerateArray()) ValidateTenantFields(row, tenant);
            }
            else
            {
                ValidateTenantFields(root, tenant);
            }
        }
        catch (JsonException)
        {
            throw Error(StatusCode.InvalidArgument, "Invalid JSON.");
        }
    }

    private static void ValidateTenantFields(JsonElement value, string tenant)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            var fields = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var property in value.EnumerateObject())
            {
                if (!fields.Add(property.Name))
                    throw Error(StatusCode.InvalidArgument, "Duplicate JSON fields are not allowed.");
                if (IsTenantField(property.Name)
                    && (property.Value.ValueKind != JsonValueKind.String
                        || !string.Equals(property.Value.GetString(), tenant, StringComparison.OrdinalIgnoreCase)))
                    throw Error(StatusCode.InvalidArgument, "The JSON tenant must match osclient metadata.");
            }
        }
    }

    private static StatusCode MapStatus(int status) => status switch
    {
        400 => StatusCode.InvalidArgument,
        401 => StatusCode.Unauthenticated,
        403 => StatusCode.PermissionDenied,
        404 => StatusCode.NotFound,
        405 => StatusCode.Unimplemented,
        415 => StatusCode.FailedPrecondition,
        409 => StatusCode.Aborted,
        413 or 429 => StatusCode.ResourceExhausted,
        503 => StatusCode.Unavailable,
        _ => StatusCode.Internal
    };

    private static RpcException Error(StatusCode code, string detail) => new(new Status(code, detail));
}

internal sealed class FormEngineGrpcHttpContextAccessor : IHttpContextAccessor
{
    private readonly HttpContextAccessor outer = new();
    private readonly AsyncLocal<DispatchContext?> dispatchContext = new();

    public HttpContext? HttpContext
    {
        get => dispatchContext.Value?.Context ?? outer.HttpContext;
        set => outer.HttpContext = value;
    }

    internal static void Register(IServiceCollection services)
    {
        services.AddSingleton<FormEngineGrpcHttpContextAccessor>();
        services.AddSingleton<IHttpContextAccessor>(provider => provider.GetRequiredService<FormEngineGrpcHttpContextAccessor>());
    }

    internal async Task Dispatch(HttpContext context, RequestDelegate pipeline)
    {
        var previous = dispatchContext.Value;
        var current = new DispatchContext { Context = context };
        dispatchContext.Value = current;
        try
        {
            await pipeline(context);
        }
        finally
        {
            current.Context = null;
            dispatchContext.Value = previous;
        }
    }

    private sealed class DispatchContext
    {
        public HttpContext? Context { get; set; }
    }
}

internal sealed record FormEngineGrpcDispatch(RequestDelegate Pipeline, GrpcTarget? Target = null,
    string? Tenant = null, string? FormAction = null, string? EngineKey = null)
{
    private static readonly string[] ServicePaths = ["/microi.formengine.v1.FormEngine",
        "/microi.formengine.v1.ApiEngine", "/microi.formengine.v1.Controller"];

    internal static IApplicationBuilder Capture(IApplicationBuilder app) => app.Use(next => context =>
    {
        if (ServicePaths.Any(path => context.Request.Path.StartsWithSegments(path)))
            context.Features.Set(new FormEngineGrpcDispatch(next));
        return next(context);
    });

    internal static Task RequireMappedController(HttpContext context, RequestDelegate next)
    {
        var dispatch = context.Features.Get<FormEngineGrpcDispatch>();
        if (dispatch?.Target == null)
            return next(context);
        if (!string.Equals(context.Request.Headers["osclient"], dispatch.Tenant, StringComparison.OrdinalIgnoreCase))
            return Reject(context, StatusCodes.Status403Forbidden);
        var endpoint = context.GetEndpoint();
        var descriptor = endpoint?.Metadata.GetMetadata<ControllerActionDescriptor>();
        if (descriptor == null)
            return Reject(context, endpoint?.DisplayName switch
            {
                "415 HTTP Unsupported Media Type" => 415,
                "405 HTTP Method Not Supported" => 405,
                _ => 404
            });
        if (endpoint!.Metadata.GetMetadata<IRequestSizeLimitMetadata>()?.MaxRequestBodySize is { } maxSize
            && context.Request.ContentLength > maxSize)
            return Reject(context, 413);
        if (descriptor.ControllerTypeInfo.AsType() == typeof(ApiEngineController))
            return MatchApiEngine(context, dispatch, descriptor.ActionName, next);
        if (descriptor.ControllerTypeInfo.AsType() == typeof(LegacyMobileCompatibilityController))
            return LegacyMobileCompatibilityController.IsBootstrapRoute(context.Request.Path)
                && (dispatch.EngineKey == null || LegacyMobileCompatibilityController.MatchesEngineKey(context.Request.Path, dispatch.EngineKey))
                ? next(context) : Reject(context, 404);
        if (dispatch.Target == GrpcTarget.ApiEngine
            || (dispatch.FormAction != null && !MatchesController(context, dispatch.FormAction)))
            return Reject(context, 404);
        return SupportsJsonAction(descriptor, endpoint) ? next(context) : Reject(context, 415);
    }

    private static Task MatchApiEngine(HttpContext context, FormEngineGrpcDispatch dispatch, string action, RequestDelegate next)
    {
        if (action == nameof(ApiEngineController.RouteUnavailable)) return next(context);
        if (!context.Items.TryGetValue(DynamicRoute.ResolvedApiEngineKeyItem, out var resolved)
            || resolved is not string resolvedKey
            || (dispatch.EngineKey != null && !string.Equals(dispatch.EngineKey, resolvedKey, StringComparison.OrdinalIgnoreCase)))
            return Reject(context, 404);
        return action is nameof(ApiEngineController.Run) or nameof(ApiEngineController.Run_Request_Get)
            or nameof(ApiEngineController.Run_FormData) or nameof(ApiEngineController.StopHttp) or nameof(ApiEngineController.NotEnable)
            ? next(context) : Reject(context, 415);
    }

    private static bool SupportsJsonAction(ControllerActionDescriptor descriptor, Endpoint endpoint)
    {
        if (endpoint.Metadata.GetMetadata<ConsumesAttribute>() is { } consumes
            && !consumes.ContentTypes.Any(IsJsonContent))
            return false;
        if (endpoint.Metadata.GetMetadata<ProducesAttribute>() is { } produces
            && !produces.ContentTypes.Any(IsJsonContent))
            return false;
        if (descriptor.Parameters.Any(parameter => parameter.BindingInfo?.BindingSource == BindingSource.Form
            || typeof(IFormFile).IsAssignableFrom(parameter.ParameterType)
            || typeof(IFormFileCollection).IsAssignableFrom(parameter.ParameterType)
            || typeof(Stream).IsAssignableFrom(parameter.ParameterType)))
            return false;
        var resultType = descriptor.MethodInfo.ReturnType;
        if (resultType.IsGenericType && (typeof(Task).IsAssignableFrom(resultType)
            || resultType.GetGenericTypeDefinition() == typeof(ValueTask<>)))
            resultType = resultType.GetGenericArguments()[0];
        return resultType != typeof(void) && resultType != typeof(Task) && resultType != typeof(ValueTask)
            && !typeof(FileResult).IsAssignableFrom(resultType) && !typeof(ContentResult).IsAssignableFrom(resultType)
            && !typeof(ViewResult).IsAssignableFrom(resultType) && !typeof(Stream).IsAssignableFrom(resultType)
            && !resultType.GetInterfaces().Append(resultType).Any(type => type.IsGenericType
                && type.GetGenericTypeDefinition() == typeof(IAsyncEnumerable<>));
    }

    internal static bool IsJsonContent(string? value)
    {
        var media = value?.Split(';', 2)[0].Trim();
        return string.Equals(media, "application/json", StringComparison.OrdinalIgnoreCase)
            || media?.EndsWith("+json", StringComparison.OrdinalIgnoreCase) == true;
    }

    private static Task Reject(HttpContext context, int status)
    {
        context.Response.StatusCode = status;
        return Task.CompletedTask;
    }

    internal static bool MatchesController(HttpContext context, string action)
    {
        var descriptor = context.GetEndpoint()?.Metadata.GetMetadata<ControllerActionDescriptor>();
        return descriptor?.ControllerTypeInfo.AsType() == typeof(FormEngineController)
            && descriptor.ActionName == action;
    }
}

internal sealed class GrpcRequestBodyDetection(bool canHaveBody) : IHttpRequestBodyDetectionFeature
{
    public bool CanHaveBody => canHaveBody;
}

internal sealed class GrpcRequestBodyLimit(long limit) : IHttpMaxRequestBodySizeFeature
{
    public bool IsReadOnly => false;
    public long? MaxRequestBodySize { get; set; } = limit;
}

internal sealed class GrpcResponseLimitException : IOException;

internal sealed class GrpcResponseBuffer(int limit) : MemoryStream
{
    private void Check(int count)
    {
        if (Position + count > limit) throw new GrpcResponseLimitException();
    }

    public override void Write(byte[] buffer, int offset, int count)
    {
        Check(count);
        base.Write(buffer, offset, count);
    }

    public override void Write(ReadOnlySpan<byte> buffer)
    {
        Check(buffer.Length);
        base.Write(buffer);
    }

    public override void WriteByte(byte value)
    {
        Check(1);
        base.WriteByte(value);
    }

    public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        Write(buffer, offset, count);
        return Task.CompletedTask;
    }

    public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        Write(buffer.Span);
        return ValueTask.CompletedTask;
    }

    public override void SetLength(long value)
    {
        if (value > limit) throw new GrpcResponseLimitException();
        base.SetLength(value);
    }
}
