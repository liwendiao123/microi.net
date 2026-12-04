using System.Security.Claims;
using System.Text.RegularExpressions;
using Dos.Common;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.Net.Http.Headers;
using Newtonsoft.Json;

namespace Microi.net.Api;

/// <summary>在 ASP.NET 路由前绑定已委托的目标租户，随后仍执行目标端点的正常授权与业务链路。</summary>
public sealed class SaasPortalGatewayMiddleware(RequestDelegate next, ILogger<SaasPortalGatewayMiddleware> logger)
{
    internal const string Prefix = "/subsystem-api";
    private static readonly SemaphoreSlim Admission = new(64, 64);
    private static readonly Regex PathPattern = new(@"^(/[a-zA-Z0-9_:.~-]+){1,6}$",
        RegexOptions.CultureInvariant | RegexOptions.Compiled);
    private static readonly HashSet<string> BlockedEngines = new(StringComparer.OrdinalIgnoreCase)
    {
        "platform-sys-user-session", "platform-sys-user-admin", "platform-first-password-change",
        "platform-enterprise-session", "platform-enterprise-directory", "platform-enterprise-directory-worker",
        "platform-user-access-key", "platform-external-login", "platform-identity-verification",
        "platform-runtime-custom-hook", "platform-create-tenant", "platform-tenant-runtime-registration",
        "platform-saas-promotion", "platform-saas-public-trial", "platform-saas-public-trial-worker",
        "microi-init", "import-microi-store-package", "export-microi-store-package"
    };
    private static readonly HashSet<string> FileActions = new(StringComparer.OrdinalIgnoreCase)
    {
        "Upload", "DownloadFilesZip", "GetOfficeFileMeta", "SaveOfficeDocument", "OpenPrivateFile"
    };
    private static readonly HashSet<string> FormActions = new(StringComparer.OrdinalIgnoreCase)
    {
        "GetSysMenu", "GetSysMenuModel", "GetLeftRightPageConfig", "GetDiyTable", "GetDiyTableModel",
        "GetDiyField", "GetDiyFieldList", "GetDiyFieldModel", "GetDiyFieldByDiyTables", "GetFieldData",
        "GetFieldsData", "GetFieldsDataFromBody", "GetDiyFieldSqlData", "GetDiyFieldSqlDataFromBody",
        "GetFormRelatedData", "AddFormComment", "GetTableDataCount", "GetTableDataTree", "GetTableTree",
        "AddFormDataBatch", "AddTableData", "UptFormDataBatch", "UptTableData", "DelFormDataBatch", "DelTableData",
        "GetImportDiyTableRowStep", "DelImportDiyTableRowStep", "ImportDiyTableRow", "ExportDiyTableRowFromBody"
    };

    public async Task InvokeAsync(HttpContext context)
    {
        if (!context.Request.Path.StartsWithSegments(Prefix, out var remaining))
        {
            await next(context);
            return;
        }
        if (!TryParse(remaining.Value, out var key, out var path))
        {
            await Deny(context, 404, "子系统请求路径无效。");
            return;
        }

        // 沙箱的 Origin 为 null。只给专用网关开放这类预检，且实际请求始终需要有效短票据。
        if (context.Request.Headers.Origin.ToString() == "null")
        {
            context.Response.OnStarting(() =>
            {
                context.Response.Headers[HeaderNames.AccessControlAllowOrigin] = "null";
                context.Response.Headers.AppendCommaSeparatedValues(HeaderNames.Vary, HeaderNames.Origin);
                context.Response.Headers[HeaderNames.AccessControlExposeHeaders] = "Content-Disposition, Content-Range";
                return Task.CompletedTask;
            });
            if (HttpMethods.IsOptions(context.Request.Method))
            {
                context.Response.StatusCode = StatusCodes.Status204NoContent;
                context.Response.Headers[HeaderNames.AccessControlAllowMethods] = "GET, HEAD, POST, PUT, PATCH, DELETE";
                context.Response.Headers[HeaderNames.AccessControlAllowHeaders] =
                    "Authorization, Content-Type, OsClient, OsClientType, OsClientNetwork, Lang, Did, MacAddress, X-Token, Range, X-Requested-With";
                return;
            }
        }
        if (!AllowedMethod(context.Request.Method))
        {
            await Deny(context, 405, "子系统请求方式不受支持。");
            return;
        }
        var grant = DiyToken.NormalizeBearerToken(context.Request.Headers.Authorization.ToString());
        if (!SaasPortalMountRuntime.ValidGrant(grant))
        {
            await Deny(context, 401, "请从主工作台打开子系统。");
            return;
        }
        if (!await Admission.WaitAsync(0, context.RequestAborted))
        {
            await Deny(context, 503, "子系统鉴权繁忙，请稍后重试。");
            return;
        }
        SaasPortalMountRuntime.RequestIdentity? identity;
        try
        {
            identity = await SaasPortalMountRuntime.Resolve(key, grant);
        }
        catch (InvalidOperationException)
        {
            identity = null;
        }
        catch (Exception error) when (!context.RequestAborted.IsCancellationRequested)
        {
            logger.LogWarning("SaaS 子系统 {Key} 鉴权依赖不可用（{ErrorType}）", key, error.GetType().Name);
            await Deny(context, 503, "子系统鉴权暂不可用。");
            return;
        }
        finally
        {
            Admission.Release();
        }
        if (identity == null)
        {
            await Deny(context, 403, "子系统会话或成员授权已失效，请重新打开。");
            return;
        }
        await ForwardAuthorizedAsync(context, key, path, identity, next);
    }

    internal static async Task ForwardAuthorizedAsync(HttpContext context, string key, string path,
        SaasPortalMountRuntime.RequestIdentity identity, RequestDelegate dispatch)
    {
        if (!BindCoordinates(context, identity.Tenant))
        {
            await Deny(context, 403, "请求租户与子系统不一致。");
            return;
        }

        // 目标 SDK 只接收业务响应。凭据、Cookie 与顶层跳转不能穿过此网关。
        context.Response.OnStarting(() =>
        {
            foreach (var header in new[] { "Authorization", "Token", "Set-Cookie", "Location" })
                context.Response.Headers.Remove(header);
            context.Response.Headers.CacheControl = "no-store";
            context.Response.Headers[HeaderNames.XContentTypeOptions] = "nosniff";
            return Task.CompletedTask;
        });
        var request = context.Request;
        var originalPath = request.Path;
        var originalBase = request.PathBase;
        var originalPrincipal = context.User;
        try
        {
            context.Features.Set(identity);
            context.User = new ClaimsPrincipal(new ClaimsIdentity(new[]
            {
                new Claim("UserId", identity.TargetUser.Value<string>("Id")!),
                new Claim("OsClient", identity.Tenant)
            }, "Microi.SaasPortal"));
            request.PathBase = originalBase.Add(new PathString(Prefix + "/" + key));
            request.Path = path;
            await dispatch(context);
        }
        finally
        {
            context.Features.Set<SaasPortalMountRuntime.RequestIdentity>(null);
            context.User = originalPrincipal;
            request.Path = originalPath;
            request.PathBase = originalBase;
        }
    }

    internal static async Task RequireAllowedEndpoint(HttpContext context, RequestDelegate next)
    {
        var identity = context.Features.Get<SaasPortalMountRuntime.RequestIdentity>();
        if (identity == null)
        {
            await next(context);
            return;
        }
        var action = context.GetEndpoint()?.Metadata.GetMetadata<ControllerActionDescriptor>();
        var engine = context.Items[DynamicRoute.ResolvedApiEngineKeyItem]?.ToString();
        var path = context.Request.Path.Value ?? "";
        // 复核真正选中的控制器与引擎。客户定义的别名不能被用来转入登录、系统切换或管理面协议。
        if (action == null || !IsAllowedEndpoint(path, action.ControllerName, action.ActionName, engine))
        {
            await Deny(context, 404, "该应用入口没有发布此子系统接口。");
            return;
        }
        NetworkTrafficObservabilityService.AnnotateIdentity(context, identity.TargetUser.Value<string>("Id"),
            identity.TargetUser.Value<string>("Account"), identity.TargetUser.Value<string>("Name"), identity.Tenant, "SaasPortal");
        await next(context);
    }

    internal static bool TryParse(string? remaining, out string key, out string path)
    {
        key = path = "";
        if (remaining == null || remaining.Length > 500 || !PathPattern.IsMatch(remaining)) return false;
        var segments = remaining.Split('/');
        if (segments.Length < 4 || segments.Any(part => part == "." || part == "..")
            || remaining.Contains("--osclient", StringComparison.OrdinalIgnoreCase)) return false;
        key = segments[1];
        path = "/" + string.Join("/", segments.Skip(2));
        if (!SaasPortalMountRuntime.ValidKey(key)) return false;
        return path.StartsWith("/apiengine/", StringComparison.OrdinalIgnoreCase) && segments.Length == 4
            || path.StartsWith("/api/FormEngine/", StringComparison.OrdinalIgnoreCase) && segments.Length == 5
            || path.StartsWith("/api/HDFS/", StringComparison.OrdinalIgnoreCase) && segments.Length is 5 or 6
            || path.Equals("/api/MicroApp/Resolve", StringComparison.OrdinalIgnoreCase);
    }

    internal static bool IsAllowedEndpoint(string path, string controller, string action, string? engine)
    {
        if (path.StartsWith("/apiengine/", StringComparison.OrdinalIgnoreCase))
            return controller == "ApiEngine" && !string.IsNullOrEmpty(engine) && !BlockedEngines.Contains(engine)
                && !engine.StartsWith("sso_", StringComparison.OrdinalIgnoreCase);
        if (controller == "FormEngine")
            return !action.Contains("Anonymous", StringComparison.OrdinalIgnoreCase)
                && (FormActions.Contains(action) || UserAccessKeySecurity.TryGetTableOperation(path, out _, out _));
        return controller == "HDFS" && FileActions.Contains(action)
            || controller == "MicroApp" && action == "Resolve";
    }

    internal static bool AllowedMethod(string method) => HttpMethods.IsGet(method) || HttpMethods.IsHead(method)
        || HttpMethods.IsPost(method) || HttpMethods.IsPut(method) || HttpMethods.IsPatch(method) || HttpMethods.IsDelete(method);

    private static bool BindCoordinates(HttpContext context, string tenant)
    {
        var request = context.Request;
        foreach (var selector in new[] { "OsClient", "_OsClient", "OsClientType", "OsClientNetwork", "access_token" })
        {
            var expected = selector switch
            {
                "OsClient" or "_OsClient" => tenant,
                "OsClientType" => OsClientDefault.OsClientType,
                "OsClientNetwork" => OsClientDefault.OsClientNetwork,
                _ => ""
            };
            foreach (var values in new[] { request.Query[selector], request.Headers[selector] })
            {
                if (values.Count > 1 || (values.Count == 1 && !string.IsNullOrEmpty(values[0])
                    && !string.Equals(values[0], expected, StringComparison.OrdinalIgnoreCase))) return false;
            }
        }
        request.Headers.Remove("Authorization");
        request.Headers.Remove("X-Token");
        request.Headers.Remove("Cookie");
        request.Headers["osclient"] = tenant;
        request.Headers["osclienttype"] = OsClientDefault.OsClientType;
        request.Headers["osclientnetwork"] = OsClientDefault.OsClientNetwork;
        return true;
    }

    private static async Task Deny(HttpContext context, int status, string message)
    {
        context.Response.StatusCode = status;
        context.Response.Headers.CacheControl = "no-store";
        context.Response.ContentType = "application/json; charset=utf-8";
        await context.Response.WriteAsync(JsonConvert.SerializeObject(new DosResult(status == 401 ? 1001 : 0, null, message)),
            context.RequestAborted);
    }
}
