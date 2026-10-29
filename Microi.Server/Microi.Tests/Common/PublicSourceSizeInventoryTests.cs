using System.Reflection;
using Aliyun.OSS;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class PublicSourceSizeInventoryTests
{
    private static OsClientSecret Client() => new() { OsClient = "itdos", OsClientModel = new JObject {
        ["HDFS"] = "Aliyun", ["AliOssPublicEndpoint"] = "oss-cn-beijing.aliyuncs.com",
        ["AliOssPublicBucketName"] = "fixture-public", ["AliOssPrivateBucketName"] = "fixture-private",
        ["AliOssPublicAccessKeyId"] = "fixture-id", ["AliOssPublicAccessKeySecret"] = "fixture-secret" } };

    private static (AliyunPublicSourceObjectStore Store, MetadataOnlyOss Proxy) Store(ObjectListing page)
    {
        var oss = DispatchProxy.Create<IOss, MetadataOnlyOss>();
        var proxy = (MetadataOnlyOss)oss; proxy.Page = page;
        Func<string, string, string, IOss> factory = (endpoint, id, secret) => { Assert.Equal("https://oss-cn-beijing.aliyuncs.com", endpoint); return oss; };
        var ctor = typeof(AliyunPublicSourceObjectStore).GetConstructor(BindingFlags.NonPublic | BindingFlags.Instance,
            null, new[] { factory.GetType(), typeof(HttpClient) }, null)!;
        return ((AliyunPublicSourceObjectStore)ctor.Invoke(new object[] { factory, new HttpClient(new NoBodyHttp()) }), proxy);
    }

    private static ObjectListing Page(bool truncated = false, string? next = null)
    {
        var page = (ObjectListing)Activator.CreateInstance(typeof(ObjectListing), BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance,
            null, new object[] { "fixture-public" }, null)!;
        typeof(ObjectListing).GetProperty("IsTruncated")!.SetValue(page, truncated);
        typeof(ObjectListing).GetProperty("NextMarker")!.SetValue(page, next);
        var rows = (ICollection<OssObjectSummary>)page.ObjectSummaries;
        var member = (OssObjectSummary)Activator.CreateInstance(typeof(OssObjectSummary), true)!;
        typeof(OssObjectSummary).GetProperty("Key")!.SetValue(member, "models/a.glb");
        typeof(OssObjectSummary).GetProperty("Size")!.SetValue(member, 104857601L);
        rows.Add(member);
        return page;
    }

    [Fact]
    public async Task OnePageUsesOnlyCurrentPublicBucketAndDoesNotReadAnyObjectBodyOrAcl()
    {
        var (store, proxy) = Store(Page(true, "models/a.glb"));
        var page = await store.ListCurrentPublicBucketAsync(Client(), "models/0", 200, TestContext.Current.CancellationToken);
        Assert.Equal("models/a.glb", Assert.Single(page.Items).ObjectKey);
        Assert.True(page.Truncated); Assert.Equal("models/a.glb", page.NextMarker);
        var request = Assert.Single(proxy.Requests);
        Assert.Equal("fixture-public", request.BucketName); Assert.Equal("models/0", request.Marker); Assert.Equal(200, request.MaxKeys);
        Assert.Null(request.Delimiter);
    }

    [Theory]
    [InlineData(0)] [InlineData(201)]
    public async Task InvalidPageBudgetStartsNoSdkCall(int limit)
    {
        var (store, proxy) = Store(Page());
        await Assert.ThrowsAnyAsync<InvalidOperationException>(() => store.ListCurrentPublicBucketAsync(Client(), "", limit, TestContext.Current.CancellationToken));
        Assert.Empty(proxy.Requests);
    }

    [Fact]
    public async Task PrivateBucketBindingOrNonHttpsEndpointCannotReachSdk()
    {
        var (store, proxy) = Store(Page());
        var client = Client(); client.OsClientModel["AliOssPublicBucketName"] = "fixture-private";
        await Assert.ThrowsAnyAsync<InvalidOperationException>(() => store.ListCurrentPublicBucketAsync(client, "", 200, TestContext.Current.CancellationToken));
        client = Client(); client.OsClientModel["AliOssPublicEndpoint"] = "http://arbitrary.example";
        await Assert.ThrowsAnyAsync<InvalidOperationException>(() => store.ListCurrentPublicBucketAsync(client, "", 200, TestContext.Current.CancellationToken));
        Assert.Empty(proxy.Requests);
    }

    [Fact]
    public async Task RepeatedOrWrongCursorCannotProduceAnInfiniteMetadataScan()
    {
        foreach (var next in new[] { "same", "different" })
        {
            var (store, proxy) = Store(Page(true, next));
            await Assert.ThrowsAnyAsync<InvalidOperationException>(() => store.ListCurrentPublicBucketAsync(Client(), "same", 200, TestContext.Current.CancellationToken));
            Assert.Single(proxy.Requests);
        }
    }

    public class MetadataOnlyOss : DispatchProxy
    {
        public ObjectListing Page = null!;
        public readonly List<ListObjectsRequest> Requests = new();
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
        {
            Assert.Equal("ListObjects", targetMethod!.Name); // any GET/HEAD/ACL/write fails this test
            Requests.Add(Assert.IsType<ListObjectsRequest>(Assert.Single(args!)));
            return Page;
        }
    }
    private sealed class NoBodyHttp : HttpMessageHandler
    { protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) => throw new InvalidOperationException("Metadata enumeration cannot fetch bodies"); }
}
