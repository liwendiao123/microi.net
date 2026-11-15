using System.Text;
using Elasticsearch.Net;
using Microi.net;
using Nest;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Dos.Common.Tests;

public class SearchManagementRuntimeTests
{
    [Fact]
    public async Task UnconfiguredStatusStillAllowsExplicitConsoleDiscoveryWithoutNetworkOrSecrets()
    {
        var runtime = new TestRuntime(new JObject
        {
            ["SearchEngineConsoleUrl"] = "https://search.example.test/kibana",
            ["MinIOConsoleUrl"] = "https://storage.example.test/console/",
            ["HDFS"] = "MinIO",
            ["MinIOSecretKey"] = "must-not-leak",
            ["MinIOEndPoint"] = "private.internal:9000"
        });
        var result = await runtime.ExecuteAsync("tenant_a", "Status", new JObject());
        var data = Body(result.Data);
        Assert.Equal(1, result.Code);
        Assert.False(data.Value<bool>("Configured"));
        Assert.False(data.Value<bool>("Reachable"));
        Assert.Equal("NotConfigured", data.Value<string>("Reason"));
        Assert.Equal("https://storage.example.test/console/", data["ConsoleUrls"]?["MinIO"]?.ToString());
        Assert.Equal("MinIO", data.Value<string>("StorageProvider"));
        Assert.Equal(0, runtime.ClientCreated);
        Assert.DoesNotContain("must-not-leak", data.ToString(Formatting.None));
        Assert.DoesNotContain("private.internal", data.ToString(Formatting.None));
    }

    [Theory]
    [InlineData("javascript:alert(1)")]
    [InlineData("//evil.example.test")]
    [InlineData("https://user:password@console.example.test/")]
    [InlineData("https://console.example.test/?token=secret")]
    [InlineData("https://console.example.test/#token=secret")]
    [InlineData("https://console.example.test/%0D%0Aheader")]
    [InlineData("https://console.example.test/\\evil")]
    public async Task UnsafeConsoleConfigurationIsNotEchoed(string url)
    {
        var runtime = new TestRuntime(new JObject { ["SearchEngineConsoleUrl"] = url, ["MinIOConsoleUrl"] = url });
        var result = await runtime.ExecuteAsync("tenant_a", "Status", new JObject());
        var data = Body(result.Data);
        Assert.Equal(1, result.Code);
        Assert.Equal("", data["ConsoleUrls"]?["SearchEngine"]?.ToString());
        Assert.Equal("", data["ConsoleUrls"]?["MinIO"]?.ToString());
        Assert.Equal("InvalidConsoleUrl", data["ConsoleReasons"]?["MinIO"]?.ToString());
        Assert.DoesNotContain(url, data.ToString(Formatting.None));
    }

    [Fact]
    public async Task StatusUsesBoundedReadOnlyPingAndDoesNotEchoClientErrors()
    {
        var connection = new RecordingConnection(200);
        var runtime = new TestRuntime(Configured(), connection);
        var result = await runtime.ExecuteAsync("tenant_a", "Status", new JObject { ["Host"] = "evil.example.test" });
        var data = Body(result.Data);
        Assert.True(data.Value<bool>("Configured"));
        Assert.True(data.Value<bool>("Reachable"));
        Assert.Equal("Ready", data.Value<string>("Reason"));
        Assert.NotEmpty(connection.Requests);
        Assert.All(connection.Requests, r => Assert.Equal("search.example.test", r.Uri.Host));
        Assert.All(connection.Requests, r => Assert.True(r.RequestTimeout <= TimeSpan.FromSeconds(3)));
    }

    [Fact]
    public async Task InvalidCredentialConfigurationReturnsOnlyFixedReason()
    {
        var runtime = new TestRuntime(Configured()) { ClientException = new InvalidOperationException("password=secret; 10.0.0.1") };
        var result = await runtime.ExecuteAsync("tenant_a", "Status", new JObject());
        var data = Body(result.Data);
        Assert.Equal(1, result.Code);
        Assert.True(data.Value<bool>("Configured"));
        Assert.False(data.Value<bool>("Reachable"));
        Assert.Equal("ConfigurationInvalid", data.Value<string>("Reason"));
        Assert.DoesNotContain("secret", data.ToString(Formatting.None));
        Assert.DoesNotContain("10.0.0.1", data.ToString(Formatting.None));
    }

    [Theory]
    [InlineData(401)]
    [InlineData(503)]
    public async Task UnavailableServiceDoesNotPretendToBeHealthy(int statusCode)
    {
        var runtime = new TestRuntime(Configured(), new RecordingConnection(statusCode));
        var result = await runtime.ExecuteAsync("tenant_a", "Status", new JObject());
        var data = Body(result.Data);
        Assert.Equal(1, result.Code);
        Assert.False(data.Value<bool>("Reachable"));
        Assert.Equal("ServiceUnavailable", data.Value<string>("Reason"));
    }

    [Fact]
    public async Task DescribeResolvesTableInCurrentTenantAndIgnoresArbitraryCallerIndex()
    {
        var connection = new RecordingConnection(200);
        var runtime = new TestRuntime(Configured(), connection) { TableName = "Diy_Orders" };
        var result = await runtime.ExecuteAsync("tenant_a", "DescribeIndex", new JObject
        {
            ["TableId"] = "orders-id",
            ["IndexName"] = "other_tenant_secret",
            ["OsClient"] = "other_tenant"
        });
        var data = Body(result.Data);
        Assert.Equal(1, result.Code);
        Assert.Equal("tenant_a", runtime.ResolvedTenant);
        Assert.Equal("orders-id", runtime.ResolvedTableId);
        Assert.Equal("tenant_a_diy_orders", data.Value<string>("IndexName"));
        Assert.True(data.Value<bool>("Exists"));
        Assert.Equal(42, data.Value<long>("DocumentCount"));
        Assert.Equal("Ready", data.Value<string>("Reason"));
        Assert.Contains(connection.Requests, r => r.Uri.AbsolutePath == "/tenant_a_diy_orders/_count");
        Assert.DoesNotContain(connection.Requests, r => r.Uri.ToString().Contains("other_tenant"));
        Assert.DoesNotContain(connection.Requests, r => r.Uri.ToString().Contains("*"));
    }

    [Fact]
    public async Task UnknownOrMalformedTableNeverCreatesSearchClient()
    {
        var runtime = new TestRuntime(Configured());
        foreach (var id in new[] { "unknown-id", "*", "a/b", new string('x', 65) })
        {
            var result = await runtime.ExecuteAsync("tenant_a", "DescribeIndex", new JObject { ["TableId"] = id });
            Assert.Equal(0, result.Code);
        }
        Assert.Equal(0, runtime.ClientCreated);
    }

    [Fact]
    public async Task DescribeWithoutSearchConfigurationPreservesUnknownValues()
    {
        var runtime = new TestRuntime(new JObject()) { TableName = "Diy_Orders" };
        var result = await runtime.ExecuteAsync("tenant_a", "DescribeIndex", new JObject { ["TableId"] = "orders-id" });
        var data = Body(result.Data);
        Assert.Equal(1, result.Code);
        Assert.Equal("NotConfigured", data.Value<string>("Reason"));
        Assert.Equal(JTokenType.Null, data["Exists"]!.Type);
        Assert.Equal(JTokenType.Null, data["DocumentCount"]!.Type);
        Assert.Equal(0, runtime.ClientCreated);
    }

    [Fact]
    public async Task MissingIndexIsDistinctFromUnknownServiceState()
    {
        var runtime = new TestRuntime(Configured(), new RecordingConnection(200, 404)) { TableName = "Diy_Orders" };
        var result = await runtime.ExecuteAsync("tenant_a", "DescribeIndex", new JObject { ["TableId"] = "orders-id" });
        var data = Body(result.Data);
        Assert.Equal(1, result.Code);
        Assert.False(data.Value<bool>("Exists"));
        Assert.Equal(0, data.Value<long>("DocumentCount"));
        Assert.Equal("IndexMissing", data.Value<string>("Reason"));
    }

    [Fact]
    public async Task CountFailureDoesNotConvertUnknownCountToZero()
    {
        var runtime = new TestRuntime(Configured(), new RecordingConnection(200, 200, 503)) { TableName = "Diy_Orders" };
        var result = await runtime.ExecuteAsync("tenant_a", "DescribeIndex", new JObject { ["TableId"] = "orders-id" });
        var data = Body(result.Data);
        Assert.Equal(1, result.Code);
        Assert.True(data.Value<bool>("Exists"));
        Assert.Equal(JTokenType.Null, data["DocumentCount"]!.Type);
        Assert.Equal("ServiceUnavailable", data.Value<string>("Reason"));
    }

    [Fact]
    public async Task TimeoutKeepsStatusUnavailableWithoutExceptionText()
    {
        var runtime = new TestRuntime(Configured()) { ClientException = new OperationCanceledException("sensitive-endpoint") };
        var result = await runtime.ExecuteAsync("tenant_a", "Status", new JObject());
        var data = Body(result.Data);
        Assert.False(data.Value<bool>("Reachable"));
        Assert.Equal("ServiceUnavailable", data.Value<string>("Reason"));
        Assert.DoesNotContain("sensitive-endpoint", data.ToString(Formatting.None));
    }

    [Fact]
    public async Task PartialConfigurationIsDistinctFromMissingConfiguration()
    {
        var runtime = new TestRuntime(new JObject { ["SearchEngineHost"] = "configured.example.test" });
        var result = await runtime.ExecuteAsync("tenant_a", "Status", new JObject());
        var data = Body(result.Data);
        Assert.False(data.Value<bool>("Configured"));
        Assert.Equal("ConfigurationInvalid", data.Value<string>("Reason"));
        Assert.Equal(0, runtime.ClientCreated);
    }

    [Fact]
    public async Task FailedRuntimeConfigurationReadIsNotMisreportedAsUnconfigured()
    {
        var runtime = new TestRuntime(new JObject()) { ModelException = new InvalidOperationException("secret connection detail") };
        var result = await runtime.ExecuteAsync("tenant_a", "Status", new JObject());
        var data = Body(result.Data);
        Assert.Equal(1, result.Code);
        Assert.Equal("ConfigurationUnavailable", data.Value<string>("Reason"));
        Assert.Equal(0, runtime.ClientCreated);
        Assert.DoesNotContain("secret connection detail", data.ToString(Formatting.None));
    }

    [Fact]
    public void ConsoleFieldsStayHiddenFromOrdinaryV8AndAreNeverCopiedFromMainTenant()
    {
        var model = new JObject { ["SearchEngineConsoleUrl"] = "https://search.example.test", ["MinIOConsoleUrl"] = "https://storage.example.test" };
        var projection = TenantConfigurationSecurity.CreateV8Projection(model);
        Assert.Null(projection["SearchEngineConsoleUrl"]);
        Assert.Null(projection["MinIOConsoleUrl"]);
        Assert.False(TenantConfigurationSecurity.ShouldCopyFromMain("SearchEngineConsoleUrl"));
        Assert.False(TenantConfigurationSecurity.ShouldCopyFromMain("MinIOConsoleUrl"));
    }

    private static JObject Configured() => new()
    {
        ["SearchEngineHost"] = "search.example.test",
        ["SearchEnginePort"] = 9200,
        ["SearchEnginePassword"] = "hidden-credential"
    };

    private static JObject Body(object value) => value as JObject ?? JObject.FromObject(value);

    private sealed class TestRuntime : MicroiElasticSearchHelper
    {
        private readonly JObject model;
        private readonly RecordingConnection connection;
        public string? TableName { get; set; }
        public string? ResolvedTenant { get; private set; }
        public string? ResolvedTableId { get; private set; }
        public int ClientCreated { get; private set; }
        public Exception? ClientException { get; set; }
        public Exception? ModelException { get; set; }

        public TestRuntime(JObject model, RecordingConnection? connection = null)
        {
            this.model = model;
            this.connection = connection ?? new RecordingConnection(200);
        }

        protected override JObject ResolveManagementTenantModel(string tenant)
        {
            if (ModelException != null) throw ModelException;
            return model;
        }
        protected override ElasticClient CreateManagementClient(string tenant)
        {
            ClientCreated++;
            if (ClientException != null) throw ClientException;
            return new ElasticClient(new ConnectionSettings(new SingleNodeConnectionPool(new Uri("https://search.example.test")), connection)
                .RequestTimeout(TimeSpan.FromSeconds(3)).MaximumRetries(0).DisableDirectStreaming());
        }
        protected override Task<string> ResolveManagementTableNameAsync(string tenant, string tableId)
        {
            ResolvedTenant = tenant;
            ResolvedTableId = tableId;
            return Task.FromResult(TableName!);
        }
    }

    private sealed class RecordingConnection : InMemoryConnection
    {
        public List<RequestData> Requests { get; } = new();
        private readonly int indexStatus;
        private readonly int countStatus;
        private const string ResponseBody = "{\"name\":\"test-node\",\"cluster_name\":\"test\",\"version\":{\"number\":\"7.17.5\",\"build_flavor\":\"default\"},\"tagline\":\"You Know, for Search\",\"count\":42,\"_shards\":{\"total\":1,\"successful\":1,\"failed\":0}}";
        public RecordingConnection(int statusCode, int? indexStatus = null, int? countStatus = null)
            : base(Encoding.UTF8.GetBytes(ResponseBody), statusCode)
        {
            this.indexStatus = indexStatus ?? statusCode;
            this.countStatus = countStatus ?? statusCode;
        }
        public override Task<TResponse> RequestAsync<TResponse>(RequestData requestData, CancellationToken cancellationToken)
        {
            Requests.Add(requestData);
            if (requestData.Uri.AbsolutePath != "/")
            {
                var status = requestData.Uri.AbsolutePath.EndsWith("/_count", StringComparison.Ordinal) ? countStatus : indexStatus;
                return new InMemoryConnection(Encoding.UTF8.GetBytes(ResponseBody), status)
                    .RequestAsync<TResponse>(requestData, cancellationToken);
            }
            return base.RequestAsync<TResponse>(requestData, cancellationToken);
        }
    }
}
