using Microi.net;

namespace Microi.Tests.Common;

public sealed class BackgroundTaskPayloadRecoveryTests
{
    [Theory]
    [InlineData("Pending", true)]
    [InlineData("Retrying", true)]
    [InlineData("Running", false)]
    [InlineData("Canceled", false)]
    [InlineData("Succeeded", false)]
    [InlineData("Failed", false)]
    public void OnlyUnleasedPendingWorkCanBeCompacted(string status, bool expected)
    {
        var record = Fixture();
        record.Status = status;
        Assert.Equal(expected, Eligible(record));
        record.LeaseOwner = "node";
        Assert.False(Eligible(record));
        record.LeaseOwner = "";
        record.LeaseExpiresAt = DateTime.Now.AddMinutes(-1);
        Assert.False(Eligible(record));
        record.LeaseExpiresAt = null;
        record.CancelRequested = true;
        Assert.False(Eligible(record));
    }

    [Fact]
    public void ChangesBetweenTheScanAndFullReadFailClosed()
    {
        foreach (var mutate in new Action<BackgroundTaskRecord>[]
        {
            row => row.UserKey = "another-user",
            row => row.Id = "other-task",
            row => row.OsClient = "other-tenant",
            row => row.RuntimeOsClientType = "",
            row => row.RuntimeOsClientNetwork = "External",
            row => row.FencingToken++,
            row => row.StoredParamJson = "already compacted",
            row => row.ParamJson = "{}"
        })
        {
            var record = Fixture();
            Assert.True(Eligible(record));
            mutate(record);
            Assert.False(Eligible(record));
        }
    }

    [Fact]
    public void OneSweepRunsAtATimeAndFailedSweepsBackOff()
    {
        var sweep = new BackgroundTaskPayloadRecovery.Sweep();
        int acquired = 0;
        Parallel.For(0, 50, index =>
        {
            if (sweep.TryEnter(100)) Interlocked.Increment(ref acquired);
        });
        Assert.Equal(1, acquired);
        Assert.False(sweep.TryEnter(60_000));
        sweep.Defer(60_000, TimeSpan.FromMinutes(5));
        Assert.False(sweep.TryEnter(359_999));
        Assert.True(sweep.TryEnter(360_000));
    }

    private static bool Eligible(BackgroundTaskRecord record)
        => BackgroundTaskPayloadRecovery.Eligible(record, "tenant", "Product", "Internal", "task", "user", 3);

    private static BackgroundTaskRecord Fixture() => new()
    {
        Id = "task", OsClient = "tenant", UserKey = "user", FencingToken = 3, Status = "Pending",
        RuntimeOsClientType = "Product", RuntimeOsClientNetwork = "Internal",
        ParamJson = "{\"data\":\"" + new string('图', 22_000) + "\"}"
    };
}
