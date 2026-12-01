using Microi.net;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Microi.Tests.Common;

public sealed class MongoSystemLogConfigurationTests
{
    public static bool HasMongoFixture => !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("MICROI_TEST_MONGO_CURRENT"));

    [Fact(Skip = "Requires the configured MongoDB test endpoint", SkipUnless = nameof(HasMongoFixture)), Trait("Category", "FullStack")]
    public async Task SharedClientPingsConfiguredMongoForBothDocumentTypes()
    {
        var host = new MongodbHost { Connection = Environment.GetEnvironmentVariable("MICROI_TEST_MONGO_CURRENT")!, DataBase = "admin" };
        var first = MongodbClient<SysLog>.MongodbDatabase(host);
        var second = MongodbClient<object>.MongodbDatabase(host);
        Assert.Same(first.Client, second.Client);
        foreach (var database in new[] { first, second })
        {
            var response = await database.RunCommandAsync<BsonDocument>(new BsonDocument("ping", 1), cancellationToken: TestContext.Current.CancellationToken);
            Assert.Equal(1.0, response["ok"].ToDouble());
        }
    }

    private static MongoClientSettings BuildSettings(string connection)
    {
        return MongodbClient<SysLog>.MongodbDatabase(new MongodbHost { Connection = connection, DataBase = "fixture" }).Client.Settings;
    }

    [Fact]
    public async Task ConcurrentDocumentTypesReuseClientAndRetainTenantDatabase()
    {
        var connection = "mongodb://127.0.0.1:27017/?appName=" + Guid.NewGuid().ToString("N");
        var handles = await Task.WhenAll(Enumerable.Range(0, 32).Select(i => Task.Run(() =>
        {
            var host = new MongodbHost { Connection = connection, DataBase = i % 2 == 0 ? "first" : "second" };
            return i % 2 == 0 ? MongodbClient<SysLog>.MongodbDatabase(host) : MongodbClient<object>.MongodbDatabase(host);
        })));
        Assert.All(handles, db => Assert.Same(handles[0].Client, db.Client));
        Assert.Equal(2, handles.Select(db => db.DatabaseNamespace.DatabaseName).Distinct().Count());
        Assert.NotSame(handles[0].Client, MongodbClient<SysLog>.MongodbDatabase(new MongodbHost {
            Connection = connection + "-rotated", DataBase = "first"
        }).Client);
    }

    [Fact]
    public void Legacy_mongo_timeouts_default_to_a_bounded_socket_window_that_tolerates_slow_operations()
    {
        var settings = BuildSettings("mongodb://127.0.0.1:27017/sys_log_demo");

        // 不可用端点继续快速失败，避免请求被不可达的 MongoDB 拖死。
        Assert.Equal(TimeSpan.FromSeconds(2), settings.ServerSelectionTimeout);
        Assert.Equal(TimeSpan.FromSeconds(2), settings.ConnectTimeout);
        // 旧版服务端的索引读取/正则扫描单次往返可能超过 2 秒，默认必须有更大上限。
        Assert.Equal(TimeSpan.FromSeconds(15), settings.SocketTimeout);
    }

    [Theory]
    [InlineData("socketTimeoutMS=45000", 45)]
    [InlineData("socketTimeoutMS=8000", 8)]
    [InlineData("SOCKETTIMEOUTMS=60000", 60)]
    public void Explicit_socket_timeout_from_the_tenant_connection_string_is_never_overridden(string option, int seconds)
    {
        var settings = BuildSettings($"mongodb://127.0.0.1:27017/sys_log_demo?{option}");

        Assert.Equal(TimeSpan.FromSeconds(seconds), settings.SocketTimeout);
    }

    [Fact]
    public void Explicit_server_selection_and_connect_timeouts_are_respected()
    {
        var settings = BuildSettings("mongodb://127.0.0.1:27017/sys_log_demo?serverSelectionTimeoutMS=9000&connectTimeoutMS=11000");

        Assert.Equal(TimeSpan.FromSeconds(9), settings.ServerSelectionTimeout);
        Assert.Equal(TimeSpan.FromSeconds(11), settings.ConnectTimeout);
        Assert.Equal(TimeSpan.FromSeconds(15), settings.SocketTimeout);
    }

    [Fact]
    public void MongodbClient_MissingConnectionExplainsMainTenantConfigurationAndRefresh()
    {
        var exception = Assert.Throws<InvalidOperationException>(() =>
            MongodbClient<SysLog>.MongodbDatabase(new MongodbHost
            {
                DataBase = "sys_log_junchi",
                Table = "log_202608"
            }));

        Assert.Contains("MongoDB连接字符串为空", exception.Message);
        Assert.Contains("主租户", exception.Message);
        Assert.Contains("刷新租户运行时配置", exception.Message);
    }

    [Fact]
    public void MongodbClient_MissingDatabaseNameReturnsActionableErrorBeforeOpeningAConnection()
    {
        var exception = Assert.Throws<InvalidOperationException>(() =>
            MongodbClient<SysLog>.MongodbDatabase(new MongodbHost
            {
                Connection = "mongodb://127.0.0.1:27017"
            }));

        Assert.Contains("MongoDB数据库名称为空", exception.Message);
    }
}
