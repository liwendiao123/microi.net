using System.Text;
using Dos.Common;
using Microi.net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class AliyunUploadConfigurationTests
{
    private static JObject BucketConfig(bool isPrivate, string endpoint)
    {
        var prefix = isPrivate ? "AliOssPrivate" : "AliOssPublic";
        return new JObject
        {
            [prefix + "BucketName"] = isPrivate ? "private" : "public",
            [prefix + "Endpoint"] = endpoint,
            [prefix + "AccessKeyId"] = "fixture-access",
            [prefix + "AccessKeySecret"] = "fixture-secret"
        };
    }

    private static HDFSParam UploadParam(JObject? config, bool? isPrivate, Stream body,
        bool preview = false, string origin = "") => new()
    {
        ClientModel = new OsClientSecret { OsClient = "fixture-tenant", OsClientModel = config },
        Limit = isPrivate,
        FileFullPath = "fixture-tenant/micro-app/fixture/assets/app.js",
        FileStream = body,
        Preview = preview,
        FileFullPathOrigin = origin
    };

    // 使用真实 OSS SDK 与本机 HTTP 夹具，观察真正访问的桶、字节和 MIME；不访问客户存储。
    private static async Task<(DosResult Result, (string Method, string Path, byte[] Bytes, string Mime)[] Seen)>
        Upload(bool? isPrivate, bool preview, string origin, bool includeOtherBucket, bool deny, int length)
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        await using var host = builder.Build();
        var seen = new List<(string Method, string Path, byte[] Bytes, string Mime)>();
        var payload = Encoding.UTF8.GetBytes("export default 1;").Take(length).ToArray();
        host.Run(async context =>
        {
            using var body = new MemoryStream();
            await context.Request.Body.CopyToAsync(body);
            seen.Add((context.Request.Method, context.Request.Path.Value!, body.ToArray(), context.Request.ContentType ?? ""));
            if (deny)
            {
                context.Response.StatusCode = 403;
                context.Response.ContentType = "application/xml";
                await context.Response.WriteAsync("<Error><Code>AccessDenied</Code><Message>AccessDenied</Message><RequestId>fixture</RequestId></Error>");
                return;
            }
            context.Response.Headers.ETag = "\"fixture-etag\"";
            if (context.Request.Method == "GET")
            {
                context.Response.ContentLength = payload.Length;
                await context.Response.Body.WriteAsync(payload);
            }
        });
        await host.StartAsync();
        try
        {
            var config = BucketConfig(isPrivate == true, host.Urls.Single());
            if (includeOtherBucket) config.Merge(BucketConfig(isPrivate != true, host.Urls.Single()));
            config["AliOssImgProcess"] = "image/resize,w_{0}";
            using var body = new MemoryStream(payload);
            var result = await Task.Run(() => new MicroiHDFSAliyun().PutObject(
                UploadParam(config, isPrivate, body, preview, origin)));
            return (result, seen.ToArray());
        }
        finally { await host.StopAsync(); }
    }

    [Theory]
    [InlineData(false, false, 17)]
    [InlineData(true, false, 17)]
    [InlineData(null, false, 17)]
    [InlineData(false, false, 0)]
    [InlineData(true, false, 0)]
    [InlineData(false, true, 17)]
    [InlineData(true, true, 17)]
    public async Task PlainUploadOnlyRequiresAndUsesDestinationBucket(bool? isPrivate, bool preview, int length)
    {
        var (result, seen) = await Upload(isPrivate, preview, "", false, false, length);
        Assert.True(result.Code == 1, result.Msg);
        var request = Assert.Single(seen);
        Assert.Equal("PUT", request.Method);
        Assert.Equal("/" + (isPrivate == true ? "private" : "public")
            + "/fixture-tenant/micro-app/fixture/assets/app.js", request.Path);
        Assert.Equal(Encoding.UTF8.GetBytes("export default 1;").Take(length).ToArray(), request.Bytes);
        Assert.Contains("javascript", request.Mime);
    }

    [Theory]
    [InlineData(false, "BucketName")]
    [InlineData(false, "Endpoint")]
    [InlineData(false, "AccessKeyId")]
    [InlineData(false, "AccessKeySecret")]
    [InlineData(true, "BucketName")]
    [InlineData(true, "Endpoint")]
    [InlineData(true, "AccessKeyId")]
    [InlineData(true, "AccessKeySecret")]
    public async Task MissingDestinationFieldFailsBeforeNetworkWithoutDemandingOtherBucket(bool isPrivate, string suffix)
    {
        var config = BucketConfig(isPrivate, "http://127.0.0.1:1");
        var missing = (isPrivate ? "AliOssPrivate" : "AliOssPublic") + suffix;
        config[missing] = " \t";
        using var body = new MemoryStream([1]);
        var result = await new MicroiHDFSAliyun().PutObject(UploadParam(config, isPrivate, body));
        Assert.Equal(0, result.Code);
        Assert.Contains("ErrorType=OBJECT_STORAGE_CONFIG_INCOMPLETE", result.Msg);
        Assert.Contains("缺失字段=" + missing + "；", result.Msg);
        Assert.Contains("StorageScope=" + (isPrivate ? "私有桶" : "公有桶"), result.Msg);
        Assert.DoesNotContain(isPrivate ? "AliOssPublic" : "AliOssPrivate", result.Msg);
        Assert.DoesNotContain("fixture-secret", result.Msg);
        Assert.DoesNotContain("fixture-access", result.Msg);
        Assert.Equal(0, body.Position);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task EmptyTenantConfigReportsOnlyRequiredBucket(bool isPrivate)
    {
        using var body = new MemoryStream([1]);
        var result = await new MicroiHDFSAliyun().PutObject(UploadParam(null, isPrivate, body));
        Assert.Equal(0, result.Code);
        var prefix = isPrivate ? "AliOssPrivate" : "AliOssPublic";
        foreach (var suffix in new[] { "BucketName", "Endpoint", "AccessKeyId", "AccessKeySecret" })
            Assert.Contains(prefix + suffix, result.Msg);
        Assert.DoesNotContain(isPrivate ? "AliOssPublic" : "AliOssPrivate", result.Msg);
    }

    [Fact]
    public async Task PublicPreviewStillRequiresPrivateOriginConfiguration()
    {
        using var body = new MemoryStream([1]);
        var param = UploadParam(BucketConfig(false, "http://127.0.0.1:1"), false, body,
            true, "fixture-tenant/img/_origin/photo.png");
        var result = await new MicroiHDFSAliyun().PutObject(param);
        Assert.Equal(0, result.Code);
        Assert.Contains("OBJECT_STORAGE_CONFIG_INCOMPLETE", result.Msg);
        Assert.Contains("AliOssPrivateAccessKeyId", result.Msg);
        Assert.Contains("StorageScope=公有桶+私有原图", result.Msg);
        Assert.DoesNotContain("AliOssPublicAccessKeyId", result.Msg);
        Assert.Equal(0, body.Position);
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task PreviewReadsPrivateOriginThenWritesOnlySelectedDestination(bool isPrivate, bool includeOtherBucket)
    {
        var (result, seen) = await Upload(isPrivate, true, "fixture-tenant/img/_origin/photo.png",
            includeOtherBucket, false, 17);
        Assert.True(result.Code == 1, result.Msg);
        Assert.Equal(2, seen.Length);
        Assert.Equal("GET", seen[0].Method);
        Assert.Equal("/private/fixture-tenant/img/_origin/photo.png", seen[0].Path);
        Assert.Equal("PUT", seen[1].Method);
        Assert.StartsWith("/" + (isPrivate ? "private" : "public") + "/", seen[1].Path);
        Assert.Equal(Encoding.UTF8.GetBytes("export default 1;"), seen[1].Bytes);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ExistingTwoBucketConfigurationRemainsCompatible(bool isPrivate)
    {
        var (result, seen) = await Upload(isPrivate, false, "", true, false, 17);
        Assert.True(result.Code == 1, result.Msg);
        Assert.Single(seen);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SelectedBucketDenialNeverFallsBackToOtherBucket(bool isPrivate)
    {
        var (result, seen) = await Upload(isPrivate, false, "", true, true, 17);
        Assert.Equal(0, result.Code);
        Assert.Contains("OBJECT_STORAGE_FORBIDDEN", result.Msg);
        Assert.Contains("AccessDenied", result.Msg);
        var request = Assert.Single(seen);
        Assert.StartsWith("/" + (isPrivate ? "private" : "public") + "/", request.Path);
    }
}
