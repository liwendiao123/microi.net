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
            var archive = context.Request.HasContentType("application/vnd.microi.image-tar");
            var usesImage = context.Request.HasContentType("application/vnd.microi.image-id");
            if (!usesImage && !archive && !context.Request.HasContentType("application/java-archive"))
                throw new OpsException("此端点接收 JAR、已登记的镜像标识或获授权的镜像归档。", 415);
            string? imageId = null;
            if (usesImage && (node.ImageVersions == null || !node.ImageVersions.TryGetValue(version, out imageId)
                || !JavaWorkloadRelease.IsImageId(imageId)))
                throw new OpsException("此版本的镜像未完成节点登记。", 409);
            var headers = context.Request.Headers;
            if (archive)
            {
                imageId = headers["X-Microi-Image-Id"].ToString();
                if (!node.AllowImageArchive || !JavaWorkloadRelease.IsImageId(imageId))
                    throw new OpsException("节点未启用镜像归档发布，或镜像标识无效。", 409);
            }

            var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
            if (limit is { IsReadOnly: false })
                limit.MaxRequestBodySize = archive ? WorkloadImageArchive.MaxBytes : JavaWorkloadRuntime.MaxArtifactBytes;

            if (!Guid.TryParseExact(headers["X-Microi-Request-Id"], "D", out var requestId)
                || !long.TryParse(headers["X-Microi-Expected-Generation"], out var expectedGeneration))
                throw new OpsException("必须提供请求编号和目标环境基线。", 400);

            var release = new JavaWorkloadRelease(node.Tenant, appKey, version, headers["X-Microi-Source-Sha256"].ToString(),
                headers["X-Microi-Artifact-Sha256"].ToString(), requestId, expectedGeneration,
                headers["X-Microi-Source-Object"].ToString(), imageId, imageId != null && node.Grpc, archive);
            return Results.Ok(await runtime.Publish(node, release, context.Request.Body,
                context.Request.ContentLength ?? -1, context.RequestAborted));
        });
        routes.MapPost("/rollback/{generation:long}", async (string tenant, string appKey, long generation, HttpContext context, JavaWorkloadRuntime runtime) =>
            Results.Ok(await runtime.Rollback(runtime.Authorize(context, tenant, appKey, publish: true), generation, context.RequestAborted)));
        routes.MapMethods("/invoke/{operation}", ["GET", "POST"], (string tenant, string appKey, string operation, HttpContext context, JavaWorkloadRuntime runtime) =>
            runtime.Invoke(runtime.Authorize(context, tenant, appKey, publish: false), operation, context.Request, context.RequestAborted));

        var external = app.MapGroup(WorkloadHttpsListener.Prefix + "/{tenant}/{appKey}").RequireRateLimiting("java-workload");
        external.AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(context);
        });
        external.MapGet("/readyz", (string tenant, string appKey, HttpContext context, JavaWorkloadRuntime runtime) =>
            runtime.PublicReadiness(tenant, appKey, context.RequestAborted));
        external.MapMethods("/invoke/{operation}", ["GET", "POST"], (string tenant, string appKey, string operation, HttpContext context, JavaWorkloadRuntime runtime) =>
        {
            var node = runtime.Authorize(context, tenant, appKey, publish: false);
            if (!node.PublicHttps) return Task.FromResult<IResult>(Results.NotFound());
            return runtime.Invoke(node, operation, context.Request, context.RequestAborted);
        });
    }

    private static bool HasContentType(this HttpRequest request, string mediaType) =>
        Microsoft.Net.Http.Headers.MediaTypeHeaderValue.TryParse(request.ContentType, out var actual)
        && string.Equals(actual.MediaType.Value, mediaType, StringComparison.OrdinalIgnoreCase);
}
