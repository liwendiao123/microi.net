using System.Data.SqlClient;
using System.Net;
using System.Net.Sockets;
using Dos.ORM;

namespace Dos.ORM.Tests.Db;

public class SqlServerOpenFailureTests
{
    [Theory]
    [InlineData(0, "A network-related or instance-specific error occurred", "SqlServerEndpointOpenFailed")]
    [InlineData(0, "连接超时", "DriverConnectTimeout")]
    [InlineData(0, "unspecified", "SqlServerOpenFailed")]
    [InlineData(10061, "", "TcpConnectionRefused")]
    [InlineData(18456, "", "AuthenticationRejected")]
    public void Open_reason_uses_driver_evidence(int number, string message, string expected)
        => Assert.Equal(expected, DatabaseConnectionFailureEvidence.SqlServerOpenReason(number, message));

    [Fact]
    public async Task Real_sqlclient_failed_open_preserves_provider_number_and_no_credentials()
    {
        // 已由本机占用的 TCP 端口没有 SQL 服务握手，走驱动真实的连接失败路径。
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        using var connection = new SqlConnection($"Server=tcp:127.0.0.1,{port};Initial Catalog=fixture;User Id=test;Password=fixture-secret;Pooling=false;Connect Timeout=1;ConnectRetryCount=0");
        var error = await Assert.ThrowsAsync<SqlException>(() => connection.OpenAsync(TestContext.Current.CancellationToken));
        var evidence = DatabaseConnectionFailureEvidence.FromException(error, DateTime.UtcNow, TimeSpan.FromMilliseconds(15008));
        Assert.Equal("SqlServer", evidence.Provider);
        Assert.NotNull(evidence.DriverNumber);
        Assert.NotEqual("OpenFailed", evidence.Reason);
        Assert.DoesNotContain("fixture-secret", evidence.ToLogMessage());
        Assert.DoesNotContain("127.0.0.1", evidence.ToLogMessage());
    }

    [Fact]
    public void Unknown_sql_open_failure_delays_only_that_circuit_and_preserves_the_reason()
    {
        var circuit = new DatabaseConnectionCircuit();
        var now = DateTime.UtcNow;
        var failure = new DatabaseConnectionFailureEvidence { ObservedAtUtc = now, ErrorCode = "DatabaseConnectionUnavailable", Reason = "SqlServerOpenFailed", DriverNumber = 0 };
        Assert.True(circuit.Fail(circuit.Begin(now), failure, 120, out var publish));
        Assert.True(publish);
        Assert.Throws<TimeoutException>(() => circuit.Begin(now.AddMilliseconds(10)));
        Assert.False(new DatabaseConnectionCircuit().Begin(now).IsProbe);
        Assert.True(circuit.Begin(now.AddMinutes(3)).IsProbe);
    }
}
