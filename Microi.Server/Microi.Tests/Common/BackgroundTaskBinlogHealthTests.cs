using System.Data;
using Microi.net;

namespace Microi.Tests.Common;

public sealed class BackgroundTaskBinlogHealthTests
{
    [Fact]
    public void SharedInstanceObservationsRemainInTheConfiguredOwner()
    {
        Assert.True(BackgroundTaskBinlogHealth.CanInspect("MAIN", "main", "Main"));
        Assert.False(BackgroundTaskBinlogHealth.CanInspect("child", "child", "main"));
        Assert.False(BackgroundTaskBinlogHealth.CanInspect("main", "child", "main"));
        Assert.False(BackgroundTaskBinlogHealth.CanInspect("", "", ""));
    }

    [Fact]
    public void ConcurrentScansShareOneHourlyCheck()
    {
        int accepted = 0;
        var window = new BackgroundTaskBinlogHealth.ProbeWindow();
        Parallel.For(0, 100, index =>
        {
            if (window.TryEnter(12345)) Interlocked.Increment(ref accepted);
        });
        Assert.Equal(1, accepted);
        Assert.False(window.TryEnter(12345 + 3_599_999));
        Assert.True(window.TryEnter(12345 + 3_600_000));
    }

    [Fact]
    public void CumulativeSizesUse64BitArithmeticWithoutExposingLogPaths()
    {
        using var table = new DataTable();
        table.Columns.Add("Log_name", typeof(string));
        table.Columns.Add("File_size", typeof(ulong));
        var reports = new List<(string Action, string Detail)>();
        void Probe() => BackgroundTaskBinlogHealth.Inspect(
            () => true, () => table.CreateDataReader(), (action, title, detail) => reports.Add((action, detail)));
        table.Rows.Add("private-name", 32UL << 30);
        Probe();
        Assert.Empty(reports);
        table.Rows.Add("private-name", 32UL << 30);
        Probe();
        var warning = Assert.Single(reports);
        Assert.Equal("BinlogSizeWarning", warning.Action);
        Assert.Contains("64.00 GiB", warning.Detail);
        Assert.DoesNotContain("private-name", warning.Detail);
    }

    [Fact]
    public void DisabledBinaryLoggingDoesNotReadTheIndexOrRaiseAnAlarm()
    {
        bool opened = false;
        bool notified = false;
        BackgroundTaskBinlogHealth.Inspect(() => false, () =>
        {
            opened = true;
            throw new InvalidOperationException();
        }, (action, title, detail) => notified = true);
        Assert.False(opened);
        Assert.False(notified);
    }

    [Fact]
    public void AccessDenialAndLoggingFailureNeverEscapeTheWorker()
    {
        var messages = new List<string>();
        BackgroundTaskBinlogHealth.Inspect(
            () => true,
            () => throw new UnauthorizedAccessException("sensitive-source"),
            (action, title, detail) =>
            {
                messages.Add(action + title + detail);
                throw new InvalidOperationException("queue unavailable");
            });
        var message = Assert.Single(messages);
        Assert.Contains("BinlogInspectionUnavailable", message);
        Assert.DoesNotContain("sensitive-source", message);
    }
}
