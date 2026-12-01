using System.Net;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Text.Json;
using Dos.ORM;
using static Dos.ORM.Tests.Db.ConnectionOwnershipTests;

namespace Dos.ORM.Tests.Db;

public sealed class DatabaseConnectionResilienceTests
{
    [Fact]
    public async Task MySql1045PreventsASecondNetworkOpenForTheSameCredentials()
    {
        using var listener = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        listener.Start();
        var port = ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
        var db = Microi.net.MicroiORMExtensions.CreateDbSession(
            $"Server=127.0.0.1;Port={port};Database=fixture;User ID=test;Pooling=false", DatabaseType.MySql).Db;
        var token = TestContext.Current.CancellationToken;
        async Task Reject()
        {
            using var socket = await listener.AcceptTcpClientAsync(token);
            // 握手阶段由本地夹具返回标准 MySQL ERR 1045，无需真实账号或向业务数据库发送错误口令。
            var reason = System.Text.Encoding.ASCII.GetBytes("#28000Access denied for user");
            var reply = new byte[7 + reason.Length];
            reply[0] = (byte)(reason.Length + 3);
            reply[4] = 0xff; reply[5] = 0x15; reply[6] = 0x04;
            reason.CopyTo(reply, 7);
            await socket.GetStream().WriteAsync(reply, token);
        }
        var rejecting = Reject();
        await Assert.ThrowsAsync<MySqlConnector.MySqlException>(() => db.CreateConnectionAsync());
        await rejecting.WaitAsync(TimeSpan.FromSeconds(5), token);
        var snapshot = db.GetConnectionPoolSnapshot();
        Assert.Equal(1045, snapshot.FirstConnectionFailure.DriverNumber);
        Assert.Equal("DatabaseCredentialsRejected", snapshot.FailureCode);
        Assert.Equal(0, snapshot.PressureFailures);
        await Assert.ThrowsAsync<TimeoutException>(() => db.CreateConnectionAsync());
        Assert.False(listener.Pending());
    }

    [Fact]
    public void RejectedCredentialsBackOffPerPoolUntilOneRecoveryProbe()
    {
        var circuit = new DatabaseConnectionCircuit();
        var now = DateTime.UtcNow;
        var error = DatabaseConnectionFailureEvidence.FromException(
            new Exception("Access denied for user"), now, TimeSpan.FromMilliseconds(3));
        Assert.True(circuit.Fail(circuit.Begin(now), error, 120, out var publish));
        Assert.True(publish);
        Assert.Equal("DatabaseCredentialsRejected", Database.ClassifyConnectionFailure(
            Assert.Throws<TimeoutException>(() => circuit.Begin(now.AddSeconds(1)))));
        var other = new DatabaseConnectionCircuit();
        Assert.False(other.Begin(now).IsProbe);
        var probeAt = now.AddMinutes(3);
        var attempt = circuit.Begin(probeAt);
        Assert.True(attempt.IsProbe);
        Assert.Throws<TimeoutException>(() => circuit.Begin(probeAt));
        circuit.Complete(attempt, probeAt);
        var snapshot = new ConnectionPoolSnapshot();
        circuit.Capture(snapshot, probeAt);
        Assert.Equal("Closed", snapshot.CircuitState);
        Assert.Null(snapshot.LastPressureFailureUtc);
    }

    [Fact]
    public async Task AutomaticMaintenanceReservesOnlyItsShareAndForegroundNeverQueuesInOrm()
    {
        var admission = new DatabaseConnectionAdmission(4);
        using var held = new CancellationTokenSource();
        var foreground = Task.Run(async () =>
        {
            try { await Task.Delay(Timeout.InfiniteTimeSpan, held.Token); }
            catch (OperationCanceledException) when (held.IsCancellationRequested) { }
            Assert.Null(admission.ReserveMaintenance(4, 0));
        });
        using (Database.BeginBackgroundMaintenance())
        {
            var first = admission.ReserveMaintenance(0, 0);
            var second = admission.ReserveMaintenance(1, 0);
            var third = admission.ReserveMaintenance(2, 0);
            try
            {
                var busy = Assert.Throws<TimeoutException>(() => admission.ReserveMaintenance(3, 0));
                Assert.Equal("DatabaseMaintenanceDeferred", Database.ClassifyConnectionFailure(busy));
                held.Cancel();
                await foreground;
                first.Release();
                Assert.Throws<TimeoutException>(() => admission.ReserveMaintenance(3, 1));
                admission.ReserveMaintenance(0, 0).Release();
            }
            finally { first.Release(); second.Release(); third.Release(); }
        }
        Assert.Null(admission.ReserveMaintenance(int.MaxValue, int.MaxValue));
    }

    [Fact]
    public void AbandonedMaintenanceLeaseRecoversWithoutRevokingLiveMaintenanceConnections()
    {
        var admission = new DatabaseConnectionAdmission(3);
        using var maintenance = Database.BeginBackgroundMaintenance();
        var live = admission.ReserveMaintenance(0, 0);
        AbandonConnection(admission);
        GC.Collect();
        GC.WaitForPendingFinalizers();
        var replacement = admission.ReserveMaintenance(0, 0);
        Assert.Throws<TimeoutException>(() => admission.ReserveMaintenance(0, 0));
        replacement.Release();
        live.Release();
        admission.ReserveMaintenance(0, 0).Release();
    }

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static void AbandonConnection(DatabaseConnectionAdmission admission)
    {
        var connection = new FaultFactory().CreateConnection();
        var lease = admission.ReserveMaintenance(0, 0);
        lease.Bind(connection);
        connection.Open();
    }

    [Fact]
    public void UnknownFailureDuringReconnectKeepsBackoffUntilOneProbeSucceeds()
    {
        var circuit = new DatabaseConnectionCircuit();
        var now = DateTime.UtcNow;
        var outage = DatabaseConnectionFailureEvidence.FromException(
            new Exception("driver", new TimeoutException()), now, TimeSpan.FromSeconds(10));
        Assert.Equal("DriverConnectTimeout", outage.Reason);
        Assert.True(circuit.Fail(circuit.Begin(now), outage, 120, out _));
        var probeAt = now.AddSeconds(3);
        var unknown = DatabaseConnectionFailureEvidence.FromException(new Exception("private detail"), probeAt, TimeSpan.FromSeconds(58));
        Assert.True(circuit.Fail(circuit.Begin(probeAt), unknown, 120, out _));
        Assert.Throws<TimeoutException>(() => circuit.Begin(probeAt.AddSeconds(1)));
        var recovered = now.AddMinutes(3);
        var probe = circuit.Begin(recovered);
        Assert.True(probe.IsProbe);
        Assert.Throws<TimeoutException>(() => circuit.Begin(recovered));
        circuit.Complete(probe, recovered);
        var snapshot = new ConnectionPoolSnapshot();
        circuit.Capture(snapshot, recovered);
        Assert.Equal("Closed", snapshot.CircuitState);
        Assert.Equal(outage.DiagnosticId, snapshot.FirstConnectionFailure.DiagnosticId);
        Assert.Equal(recovered, snapshot.LastConnectionRecoveryUtc);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(65)]
    [InlineData(100)]
    [InlineData(500)]
    [InlineData(800)]
    [InlineData(2000)]
    public void ServerSamplesNeverReduceConfiguredPoolCapacity(int configuredMax)
    {
        var db = new DbSession(DatabaseType.MySql,
            $"Server=127.0.0.1;Database=fixed-admission;User ID=example;Max Pool Size={configuredMax}").Db;
        var poolId = db.ConnectionPoolId;
        Assert.Equal(configuredMax, db.GetConnectionPoolSnapshot().EffectiveAdmissionLimit);
        db.ObserveConnectionServerCapacity(60, 59, 10);
        db.ObserveConnectionServerCapacity(60, 60, 1000);
        var snapshot = db.GetConnectionPoolSnapshot();
        Assert.Equal(configuredMax, snapshot.MaximumPoolSize);
        Assert.Equal(configuredMax, snapshot.EffectiveAdmissionLimit);
        Assert.Equal(poolId, snapshot.PoolId);
        Assert.Equal(0, snapshot.Generation);
    }

    [Fact]
    public async Task AllFiveHundredForegroundBorrowsPassBothOpenPathsWithoutASecondPool()
    {
        var db = new DbSession(DatabaseType.MySql,
            "Server=127.0.0.1;Database=foreground500;Max Pool Size=500").Db;
        var connections = new List<System.Data.Common.DbConnection>();
        try
        {
            for (var index = 0; index < 500; index++)
            {
                var connection = new FaultFactory().CreateConnection();
                connections.Add(connection);
                if (index % 2 == 0) db.OpenConnectionWithGuard(connection);
                else await db.OpenConnectionWithGuardAsync(connection, TestContext.Current.CancellationToken);
            }
            Assert.All(connections, connection => Assert.Equal(System.Data.ConnectionState.Open, connection.State));
            var snapshot = db.GetConnectionPoolSnapshot();
            Assert.Equal(500, snapshot.EffectiveAdmissionLimit);
            Assert.Equal(0, snapshot.WaitingForAdmission);
            Assert.Equal(0, snapshot.AdmissionDenials);
            using var cancelled = new CancellationTokenSource();
            cancelled.Cancel();
            using var extra = new FaultFactory().CreateConnection();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => db.OpenConnectionWithGuardAsync(extra, cancelled.Token));
        }
        finally { foreach (var connection in connections) connection.Dispose(); }
    }

    [Theory]
    [InlineData(SocketError.ConnectionRefused, "DatabaseEndpointUnreachable", "TcpConnectionRefused")]
    [InlineData(SocketError.TimedOut, "DatabaseEndpointUnreachable", "TcpConnectionTimeout")]
    [InlineData(SocketError.HostNotFound, "DatabaseHostInvalid", "NameResolutionFailed")]
    [InlineData(SocketError.NetworkUnreachable, "DatabaseEndpointUnreachable", "NetworkUnreachable")]
    public void FirstFailureSeparatesSocketCausesWithoutSerializingRawException(
        SocketError socketError, string code, string reason)
    {
        var error = new Exception("Unable to connect to any of the specified MySQL hosts; Password=sample-secret",
            new SocketException((int)socketError));
        var evidence = DatabaseConnectionFailureEvidence.FromException(error, DateTime.UtcNow, TimeSpan.FromMilliseconds(63));
        Assert.Equal(code, evidence.ErrorCode);
        Assert.Equal(reason, evidence.Reason);
        Assert.Equal(socketError.ToString(), evidence.SocketError);
        Assert.Equal(63, evidence.OpenDurationMilliseconds);
        Assert.DoesNotContain("sample-secret", JsonSerializer.Serialize(evidence));
    }

    [Fact]
    public void CircuitKeepsFirstCauseAndLetsOnlyOneProbeRecover()
    {
        var circuit = new DatabaseConnectionCircuit();
        var now = DateTime.UtcNow;
        var firstAttempt = circuit.Begin(now);
        var concurrentAttempt = circuit.Begin(now);
        var refused = DatabaseConnectionFailureEvidence.FromException(
            new SocketException((int)SocketError.ConnectionRefused), now, TimeSpan.Zero);
        Assert.True(circuit.Fail(firstAttempt, refused, 120, out var publish));
        Assert.True(publish);
        var blocked = Assert.Throws<TimeoutException>(() => circuit.Begin(now.AddSeconds(1)));
        Assert.Contains($"DiagnosticId={refused.DiagnosticId}", blocked.Message);
        var later = DatabaseConnectionFailureEvidence.FromException(
            new AuthenticationException("certificate-private-name"), now.AddSeconds(1), TimeSpan.Zero);
        Assert.False(circuit.Fail(concurrentAttempt, later, 120, out _));

        var probeAt = now.AddSeconds(3);
        var probe = circuit.Begin(probeAt);
        Assert.True(probe.IsProbe);
        Assert.Throws<TimeoutException>(() => circuit.Begin(probeAt));
        circuit.Cancel(probe);
        var retried = circuit.Begin(probeAt);
        Assert.True(retried.IsProbe);
        circuit.Complete(retried, probeAt);

        var snapshot = new ConnectionPoolSnapshot();
        circuit.Capture(snapshot, probeAt);
        Assert.Equal("Closed", snapshot.CircuitState);
        Assert.Equal(probeAt, snapshot.LastConnectionRecoveryUtc);
        Assert.Equal("TcpConnectionRefused", snapshot.FirstConnectionFailure.Reason);
    }

    [Fact]
    public async Task MySqlDriverOpenFailureReturnsPermitAndRecordsIncident()
    {
        // 使用本机临时 TCP 端口验证驱动错误，测试不会连接任何业务数据库。
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        var database = new DbSession(DatabaseType.MySql,
            $"Server=127.0.0.1;Port={port};Database=example;User ID=example;Connection Timeout=1;SslMode=Disabled;Max Pool Size=100").Db;
        await Assert.ThrowsAnyAsync<Exception>(() => database.CreateConnectionAsync(CancellationToken.None));
        var snapshot = database.GetConnectionPoolSnapshot();
        Assert.Equal("Open", snapshot.CircuitState);
        Assert.Equal(0, snapshot.AdmittedConnections);
        Assert.Equal(0, snapshot.Opening);
        Assert.NotNull(snapshot.FirstConnectionFailure);
        Assert.Equal("DatabaseEndpointUnreachable", snapshot.FirstConnectionFailure.ErrorCode);
        Assert.Matches("^[0-9a-f]{32}$", snapshot.FirstConnectionFailure.DiagnosticId);
    }
}
