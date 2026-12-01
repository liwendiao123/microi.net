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
    public async Task AutomaticMaintenanceLeavesCapacityForForegroundAndDoesNotQueueWhenFull()
    {
        var admission = new DatabaseConnectionAdmission(4);
        var foreground = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var held = new List<DatabaseConnectionAdmission.Lease>();
        var request = Task.Run(async () =>
        {
            await foreground.Task;
            var lease = await admission.AcquireAsync(TimeSpan.Zero, CancellationToken.None);
            Assert.Equal(4, admission.Admitted);
            lease.Release();
        });
        try
        {
            using (Database.BeginBackgroundMaintenance())
            {
                held.Add(admission.Acquire(TimeSpan.Zero));
                using (Database.BeginBackgroundMaintenance())
                    held.Add(await admission.AcquireAsync(TimeSpan.Zero, CancellationToken.None));
                held.Add(admission.Acquire(TimeSpan.Zero));
                var busy = await Assert.ThrowsAsync<TimeoutException>(() =>
                    admission.AcquireAsync(TimeSpan.FromMinutes(1), CancellationToken.None));
                Assert.Equal("DatabaseMaintenanceDeferred", Database.ClassifyConnectionFailure(busy));
                Assert.Equal(0, admission.Waiting);
                foreground.SetResult();
                await request;
            }
            var normal = admission.Acquire(TimeSpan.Zero);
            normal.Release();
        }
        finally
        {
            foreground.TrySetResult();
            foreach (var lease in held) lease.Release();
        }
        Assert.Equal(0, admission.Admitted);
    }

    [Fact]
    public void AbandonedConnectionReturnsItsPermitWithoutRevokingALiveBorrower()
    {
        var admission = new DatabaseConnectionAdmission(2);
        var live = admission.Acquire(TimeSpan.Zero);
        AbandonConnection(admission);
        GC.Collect();
        GC.WaitForPendingFinalizers();
        Assert.Equal(1, admission.Admitted);
        var replacement = admission.Acquire(TimeSpan.Zero);
        Assert.Throws<TimeoutException>(() => admission.Acquire(TimeSpan.Zero));
        replacement.Release();
        live.Release();
        Assert.Equal(0, admission.Admitted);
    }

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static void AbandonConnection(DatabaseConnectionAdmission admission)
    {
        var connection = new FaultFactory().CreateConnection();
        var lease = admission.Acquire(TimeSpan.Zero);
        lease.Bind(connection);
        connection.Open();
        // 模拟调用方遗弃整条连接对象图；不会触发提供程序的关闭事件。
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
    [InlineData(100)]
    [InlineData(500)]
    [InlineData(800)]
    [InlineData(2000)]
    public void RealServerSampleChangesAdmissionWithoutReplacingDriverPool(int configuredMax)
    {
        var database = new DbSession(DatabaseType.MySql,
            $"Server=127.0.0.1;Database=adaptive-admission;User ID=example;Max Pool Size={configuredMax}").Db;
        var originalString = database.ConnectionString;
        var originalPoolId = database.ConnectionPoolId;

        Assert.Equal(64, database.GetConnectionPoolSnapshot().EffectiveAdmissionLimit);
        database.ObserveConnectionServerCapacity(60, 59, 10);
        // 高占用时仍允许复用池里的空闲连接，拒绝计数增长才进一步缩容。
        Assert.Equal(54, database.GetConnectionPoolSnapshot().EffectiveAdmissionLimit);
        database.ObserveConnectionServerCapacity(60, 59, 11);

        var snapshot = database.GetConnectionPoolSnapshot();
        Assert.Equal(configuredMax, snapshot.MaximumPoolSize);
        Assert.Equal(40, snapshot.EffectiveAdmissionLimit);
        Assert.Equal(originalString, database.ConnectionString);
        Assert.Equal(originalPoolId, snapshot.PoolId);
        Assert.Equal(0, snapshot.Generation);
    }

    [Fact]
    public async Task ShrinkingWaitsForBorrowedConnectionsAndCancelsQueuedCallers()
    {
        var admission = new DatabaseConnectionAdmission(16);
        var leases = Enumerable.Range(0, 16).Select(_ => admission.Acquire(TimeSpan.Zero)).ToArray();
        var now = DateTime.UtcNow;
        admission.ObserveCapacityFailure(now);
        Assert.Equal(12, admission.Limit);
        Assert.Equal(16, admission.Admitted);

        using var cancellation = new CancellationTokenSource();
        var canceled = admission.AcquireAsync(TimeSpan.FromSeconds(5), cancellation.Token);
        Assert.Equal(1, admission.Waiting);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => canceled);
        Assert.Equal(0, admission.Waiting);

        var next = admission.AcquireAsync(TimeSpan.FromSeconds(5), CancellationToken.None);
        foreach (var lease in leases.Take(4)) lease.Release();
        Assert.False(next.IsCompleted);
        leases[4].Release();
        var admitted = await next;
        Assert.Equal(12, admission.Admitted);
        admitted.Release();
        admitted.Release();
        foreach (var lease in leases) lease.Release();
        Assert.Equal(0, admission.Admitted);
    }

    [Fact]
    public async Task FastOpenUnderDemandRecoversOnlyWithinConfiguredCeiling()
    {
        var admission = new DatabaseConnectionAdmission(68);
        var leases = Enumerable.Range(0, 64).Select(_ => admission.Acquire(TimeSpan.Zero)).ToArray();
        var next = admission.AcquireAsync(TimeSpan.FromSeconds(5), CancellationToken.None);
        var now = DateTime.UtcNow;
        admission.ObserveSuccessfulOpen(now, TimeSpan.FromMilliseconds(700));
        Assert.Equal(64, admission.Limit);
        admission.ObserveSuccessfulOpen(now, TimeSpan.FromMilliseconds(15));
        Assert.Equal(68, admission.Limit);
        (await next).Release();
        foreach (var lease in leases) lease.Release();
        Assert.Equal(0, admission.Admitted);
    }

    [Fact]
    public void GuardRetainsPermitUntilConnectionIsClosed()
    {
        var database = new DbSession(DatabaseType.MySql,
            "Server=127.0.0.1;Database=lease-life;Max Pool Size=1").Db;
        using var connection = new FaultFactory().CreateConnection();
        database.OpenConnectionWithGuard(connection);
        Assert.Equal(1, database.GetConnectionPoolSnapshot().AdmittedConnections);
        connection.Close();
        Assert.Equal(0, database.GetConnectionPoolSnapshot().AdmittedConnections);
        database.OpenConnectionWithGuard(connection);
        Assert.Equal(1, database.GetConnectionPoolSnapshot().AdmittedConnections);
        connection.Close();
        Assert.Equal(0, database.GetConnectionPoolSnapshot().AdmittedConnections);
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
