using Microsoft.AspNetCore.Http.Features;

namespace Microi.Panel.Panel;

internal static class JavaWorkloadEndpoints
{
    internal static void MapJavaWorkloads(this WebApplication app)
    {
        // 独立机器凭据绑定节点登记的应用。面板浏览器会话和业务 DiyToken 不适用于这些端点。
        var routes = app.MapGroup("/java-workload/v1/{tenant}/{appKey}").RequireRateLimiting("java-workload");
        routes.AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(context);
        });
        routes.MapGet("/status", async (string tenant, string appKey, HttpContext context, JavaWorkloadRuntime runtime) =>
            Results.Ok(await runtime.Inspect(runtime.Authorize(context, tenant, appKey, publish: true), context.RequestAborted)));
        routes.MapPost("/publish/{version}", async (string tenant, string appKey, string version, HttpContext context, JavaWorkloadRuntime runtime) =>
        {
            var node = runtime.Authorize(context, tenant, appKey, publish: true);
            if (!context.Request.HasContentType("application/java-archive"))
                throw new OpsException("此端点接收 application/java-archive。", 415);

            var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
            if (limit is { IsReadOnly: false })
                limit.MaxRequestBodySize = JavaWorkloadRuntime.MaxArtifactBytes;

            var headers = context.Request.Headers;
            if (!Guid.TryParseExact(headers["X-Microi-Request-Id"], "D", out var requestId)
                || !long.TryParse(headers["X-Microi-Expected-Generation"], out var expectedGeneration))
                throw new OpsException("必须提供请求编号和目标环境基线。", 400);

            var release = new JavaWorkloadRelease(node.Tenant, appKey, version, headers["X-Microi-Source-Sha256"].ToString(),
                headers["X-Microi-Artifact-Sha256"].ToString(), requestId, expectedGeneration,
                headers["X-Microi-Source-Object"].ToString());
            return Results.Ok(await runtime.Publish(node, release, context.Request.Body,
                context.Request.ContentLength ?? -1, context.RequestAborted));
        });
        routes.MapPost("/rollback/{generation:long}", async (string tenant, string appKey, long generation, HttpContext context, JavaWorkloadRuntime runtime) =>
            Results.Ok(await runtime.Rollback(runtime.Authorize(context, tenant, appKey, publish: true), generation, context.RequestAborted)));
        routes.MapMethods("/invoke/{operation}", ["GET", "POST"], (string tenant, string appKey, string operation, HttpContext context, JavaWorkloadRuntime runtime) =>
            runtime.Invoke(runtime.Authorize(context, tenant, appKey, publish: false), operation, context.Request, context.RequestAborted));
    }

    private static bool HasContentType(this HttpRequest request, string mediaType) =>
        Microsoft.Net.Http.Headers.MediaTypeHeaderValue.TryParse(request.ContentType, out var actual)
        && string.Equals(actual.MediaType.Value, mediaType, StringComparison.OrdinalIgnoreCase);
}
