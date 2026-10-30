using System;
using System.Linq;
using System.Threading.Tasks;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

public sealed class PublicResourceCloudCollectionPolicyTests
{
    private static DateTimeOffset At(string value) => DateTimeOffset.Parse(value);
    private static JObject Proof(string start, long bytes, string binding = "a") => new JObject
    {
        ["ConfiguredSourceBinding"] = new string(binding[0], 64),
        ["WindowStartUtc"] = At(start).ToUnixTimeSeconds(),
        ["WindowEndUtc"] = At(start).AddDays(1).ToUnixTimeSeconds(),
        ["ConfirmedBytesLowerBound"] = bytes
    };

    [Theory]
    [InlineData("2026-10-27T15:59:59Z", "2026-10-25T16:00:00Z", "2026-10-24T16:00:00Z")]
    [InlineData("2026-10-27T16:00:00Z", "2026-10-26T16:00:00Z", "2026-10-25T16:00:00Z")]
    [InlineData("2026-10-28T12:00:00+08:00", "2026-10-26T16:00:00Z", "2026-10-25T16:00:00Z")]
    public void OnlyTwoFinishedBeijingDaysAreSelected(string now, string newest, string previous)
    {
        var windows = PublicResourceCloudCollectionPolicy.WindowStarts(At(now));
        Assert.Equal(new[] { At(newest), At(previous) }, windows);
        Assert.All(windows, start => Assert.True(GenericPublicResourcePlanner.CompleteDay(start, start.AddDays(1), At(now))));
        Assert.DoesNotContain(windows, start => start.AddDays(1) > At(now));
    }

    [Fact]
    public void AReportForOct27CanStillBeSelectedDuringOct29ButNotAfterTheBoundedHorizon()
    {
        Assert.Contains(At("2026-10-26T16:00:00Z"), PublicResourceCloudCollectionPolicy.WindowStarts(At("2026-10-29T07:00:00+08:00")));
        Assert.DoesNotContain(At("2026-10-26T16:00:00Z"), PublicResourceCloudCollectionPolicy.WindowStarts(At("2026-10-30T00:00:00+08:00")));
    }

    [Fact]
    public void ACancelledAttemptCanPreferTheOtherStillEligibleDayWithoutExtendingTheHorizon()
    {
        var now = At("2026-10-29T07:00:00+08:00");
        var older = At("2026-10-26T16:00:00Z");
        Assert.Equal(older, PublicResourceCloudCollectionPolicy.WindowStarts(now, older.ToUnixTimeSeconds())[0]);
        Assert.Equal(At("2026-10-27T16:00:00Z"), PublicResourceCloudCollectionPolicy.WindowStarts(now, older.AddDays(-1).ToUnixTimeSeconds())[0]);
    }

    [Fact]
    public void RepeatedBlocksCannotDoubleA600MiBSnapshotIntoOneGiB()
    {
        var snapshots = new PublicResourceCloudSnapshots(At("2026-10-26T16:00:00Z"));
        var total = snapshots.Add("file.example.com", "tenant/micro-app/app/assets/a.bin", 600L * 1024 * 1024, out var first);
        Assert.True(first);
        total += snapshots.Add("FILE.EXAMPLE.COM", "tenant/micro-app/app/assets/a.bin", 600L * 1024 * 1024, out first);
        Assert.False(first);
        Assert.False(PublicResourceOffloadProtocol.ReachedThreshold(total, 1m));
        total += snapshots.Add("file.example.com", "tenant/micro-app/app/assets/a.bin", 1073741824L, out _);
        Assert.True(PublicResourceOffloadProtocol.ReachedThreshold(total, 1m));
        Assert.Equal(0, snapshots.Add("file.example.com", "tenant/micro-app/app/assets/a.bin", 1, out _));
    }

    [Fact]
    public void DifferentDomainsDaysAndCaseSensitiveKeysAreNotDeduplicatedTogether()
    {
        var snapshots = new PublicResourceCloudSnapshots(At("2026-10-26T16:00:00Z"));
        Assert.Equal(7, snapshots.Add("one.example.com", "files/a.bin", 7, out _));
        Assert.Equal(7, snapshots.Add("two.example.com", "files/a.bin", 7, out _));
        Assert.Equal(7, snapshots.Add("one.example.com", "files/A.bin", 7, out _));
        var nextDay = new PublicResourceCloudSnapshots(At("2026-10-27T16:00:00Z"));
        Assert.Equal(7, nextDay.Add("one.example.com", "files/a.bin", 7, out _));
    }

    [Fact]
    public void LateOlderOrRepeatedLowerProofCannotDowngradeANewerQualification()
    {
        var now = At("2026-10-29T04:00:00+08:00");
        var newer = Proof("2026-10-27T16:00:00Z", 1100000000);
        var older = Proof("2026-10-26T16:00:00Z", 1900000000);
        Assert.False(PublicResourceCloudCollectionPolicy.ShouldReplaceQualification(newer, older, now));
        Assert.False(PublicResourceCloudCollectionPolicy.ShouldReplaceQualification(newer, (JObject)newer.DeepClone(), now));
        Assert.False(PublicResourceCloudCollectionPolicy.ShouldReplaceQualification(newer, Proof("2026-10-27T16:00:00Z", 1090000000), now));
        Assert.True(PublicResourceCloudCollectionPolicy.ShouldReplaceQualification(newer, Proof("2026-10-27T16:00:00Z", 1200000000), now));
        Assert.True(PublicResourceCloudCollectionPolicy.ShouldReplaceQualification(older, newer, now));
    }

    [Fact]
    public void ChangedSourceDoesNotShareAnOldQualificationAndInvalidWindowsAreRejected()
    {
        var now = At("2026-10-29T04:00:00+08:00");
        var proof = Proof("2026-10-27T16:00:00Z", 1100000000);
        Assert.True(PublicResourceCloudCollectionPolicy.ShouldReplaceQualification(proof, Proof("2026-10-27T16:00:00Z", 1100000000, "b"), now));
        var currentPartial = Proof("2026-10-28T16:00:00Z", 1100000000);
        Assert.Throws<InvalidOperationException>(() => PublicResourceCloudCollectionPolicy.ShouldReplaceQualification(proof, currentPartial, now));
        var tooOld = Proof("2026-10-24T16:00:00Z", 1100000000);
        Assert.Throws<InvalidOperationException>(() => PublicResourceCloudCollectionPolicy.ShouldReplaceQualification(proof, tooOld, now));
    }
    private static JObject Observation(string binding = "a") => new JObject
    {
        ["ConfiguredSourceBinding"] = new string(binding[0], 64), ["ObservedSinceUtc"] = 1L
    };
    private static JObject SdkResult() => new JObject { ["ObservedObjectKeys"] = 4, ["QualifiedPublicObjectKeys"] = 1 };
    private static JObject DayResult(DateTimeOffset start) => new JObject
    {
        ["WindowStartUtc"] = start.ToUnixTimeSeconds(), ["WindowEndUtc"] = start.AddDays(1).ToUnixTimeSeconds(),
        ["State"] = "ObservedPositiveLowerBounds", ["ReportsRead"] = 1,
        ["QualifiedGroups"] = new JArray(), ["UnresolvedThresholdGroups"] = new JArray()
    };

    [Fact]
    public async Task ActualBatchPersistsOtherDayBeforeSdkCancellationAndResumesThatDay()
    {
        var now = At("2026-10-29T07:00:00+08:00");
        var starts = PublicResourceCloudCollectionPolicy.WindowStarts(now);
        var saves = new System.Collections.Generic.List<JObject>();
        var sdkDays = new System.Collections.Generic.List<DateTimeOffset>();
        var subscriptionCalls = 0;
        using var cancellation = new System.Threading.CancellationTokenSource();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => PublicResourceOffloadRuntime.CollectWindowBatchAsync(
            now, new string('a', 64), Observation(), null,
            (progress, ct) => { saves.Add((JObject)progress.DeepClone()); return Task.CompletedTask; },
            (start, ct) =>
            {
                Assert.Single(saves);
                Assert.Equal(starts[1].ToUnixTimeSeconds(), saves[0].Value<long>("NextWindowStartUtc"));
                sdkDays.Add(start); cancellation.Cancel(); return Task.FromCanceled<JObject>(ct);
            },
            ct => { subscriptionCalls++; return Task.FromResult(new JObject()); },
            (start, content, ct) => Task.FromResult(DayResult(start)), cancellation.Token));
        Assert.Single(sdkDays); Assert.Equal(0, subscriptionCalls);
        var checkpoint = (JObject)saves.Last().DeepClone();
        sdkDays.Clear();
        await PublicResourceOffloadRuntime.CollectWindowBatchAsync(now, new string('a', 64), Observation(), checkpoint,
            (progress, ct) => Task.CompletedTask,
            (start, ct) => { sdkDays.Add(start); return Task.FromResult(SdkResult()); },
            ct => Task.FromResult(new JObject()),
            (start, content, ct) => Task.FromResult(DayResult(start)), System.Threading.CancellationToken.None);
        Assert.Equal(new[] { starts[1], starts[0] }, sdkDays);
    }

    [Fact]
    public async Task ActualSubscriptionFailureStillCollectsSdkForBothDaysAndDoesNotInventCloudZeros()
    {
        var sdkDays = new System.Collections.Generic.List<DateTimeOffset>();
        var subscriptionCalls = 0; var cloudCalls = 0; var saves = 0;
        var result = await PublicResourceOffloadRuntime.CollectWindowBatchAsync(At("2026-10-29T07:00:00+08:00"),
            new string('a', 64), Observation(), null,
            (progress, ct) => { saves++; return Task.CompletedTask; },
            (start, ct) => { Assert.True(saves > sdkDays.Count); sdkDays.Add(start); return Task.FromResult(SdkResult()); },
            ct => { subscriptionCalls++; return Task.FromException<JObject>(new InvalidOperationException("CloudReadCredentialsMissing")); },
            (start, content, ct) => { cloudCalls++; return Task.FromResult(DayResult(start)); }, System.Threading.CancellationToken.None);
        Assert.Equal(2, sdkDays.Count); Assert.Equal(1, subscriptionCalls); Assert.Equal(0, cloudCalls);
        Assert.Equal(2, result.Value<int>("FailedWindowCount"));
        Assert.All((JArray)result["WindowEvaluations"], row =>
        {
            Assert.True(row.Value<bool>("SdkPrecollectionCompleted"));
            Assert.Equal(4, row.Value<int>("SdkObservedObjectKeys"));
            Assert.Equal(1, row.Value<int>("SdkQualifiedPublicObjectKeys"));
            Assert.Equal(JTokenType.Null, row["ReportsRead"].Type);
            Assert.Equal(JTokenType.Null, row["QualifiedGroupCount"].Type);
            Assert.Equal("CloudReadCredentialsMissing", row.Value<string>("ErrorCode"));
        });
    }

    [Fact]
    public async Task ActualFencedCheckpointFailureStartsNoSdkOrCloudWork()
    {
        var work = 0;
        await Assert.ThrowsAsync<InvalidOperationException>(() => PublicResourceOffloadRuntime.CollectWindowBatchAsync(
            At("2026-10-29T07:00:00+08:00"), new string('a', 64), Observation(), null,
            (progress, ct) => Task.FromException(new InvalidOperationException("ReplicaLeaseLost")),
            (start, ct) => { work++; return Task.FromResult(SdkResult()); },
            ct => { work++; return Task.FromResult(new JObject()); },
            (start, content, ct) => { work++; return Task.FromResult(DayResult(start)); }, System.Threading.CancellationToken.None));
        Assert.Equal(0, work);
    }

    [Fact]
    public async Task ActualBatchIgnoresOldSourceCursorAndRejectsMismatchedCurrentObservation()
    {
        var now = At("2026-10-29T07:00:00+08:00");
        var starts = PublicResourceCloudCollectionPolicy.WindowStarts(now);
        var previous = Observation("b"); previous["NextWindowStartUtc"] = starts[1].ToUnixTimeSeconds();
        var seen = new System.Collections.Generic.List<DateTimeOffset>();
        await PublicResourceOffloadRuntime.CollectWindowBatchAsync(now, new string('a', 64), Observation(), previous,
            (progress, ct) => Task.CompletedTask,
            (start, ct) => { seen.Add(start); return Task.FromResult(SdkResult()); },
            ct => Task.FromResult(new JObject()), (start, content, ct) => Task.FromResult(DayResult(start)), System.Threading.CancellationToken.None);
        Assert.Equal(starts[0], seen[0]);
        var callbacks = 0;
        await Assert.ThrowsAsync<InvalidOperationException>(() => PublicResourceOffloadRuntime.CollectWindowBatchAsync(
            now, new string('a', 64), Observation("b"), previous,
            (progress, ct) => { callbacks++; return Task.CompletedTask; },
            (start, ct) => { callbacks++; return Task.FromResult(SdkResult()); },
            ct => { callbacks++; return Task.FromResult(new JObject()); },
            (start, content, ct) => { callbacks++; return Task.FromResult(DayResult(start)); }, System.Threading.CancellationToken.None));
        Assert.Equal(0, callbacks);
    }

    [Fact]
    public async Task ActualBatchRetainsOtherDayAfterSdkFailure()
    {
        var now = At("2026-10-29T07:00:00+08:00"); var sdkCalls = 0; var cloudCalls = 0;
        var result = await PublicResourceOffloadRuntime.CollectWindowBatchAsync(now, new string('a', 64), Observation(), null,
            (progress, ct) => Task.CompletedTask,
            (start, ct) => ++sdkCalls == 1 ? Task.FromException<JObject>(new InvalidOperationException("SdkObservationUnavailable")) : Task.FromResult(SdkResult()),
            ct => Task.FromResult(new JObject()),
            (start, content, ct) => { cloudCalls++; return Task.FromResult(DayResult(start)); }, System.Threading.CancellationToken.None);
        Assert.Equal(2, sdkCalls); Assert.Equal(1, cloudCalls); Assert.Equal(1, result.Value<int>("FailedWindowCount"));
        var windows = (JArray)result["WindowEvaluations"];
        Assert.Equal("CollectionFailed", windows[0].Value<string>("State"));
        Assert.False(windows[0].Value<bool>("SdkPrecollectionCompleted"));
        Assert.Equal(JTokenType.Null, windows[0]["SdkObservedObjectKeys"].Type);
        Assert.Equal("ObservedPositiveLowerBounds", windows[1].Value<string>("State"));
    }

    [Fact]
    public void ActualStatusProjectionPreservesSmallDetailsAndBoundsTwoDayHistoryWithoutFakeZeros()
    {
        var starts = PublicResourceCloudCollectionPolicy.WindowStarts(At("2026-10-29T07:00:00+08:00"));
        var pending = new JObject { ["WindowStartUtc"] = starts[1].ToUnixTimeSeconds(), ["State"] = "PendingCollection" };
        var newest = DayResult(starts[0]); newest["QualifiedGroups"] = new JArray(new JObject { ["AppKey"] = "known" });
        var small = PublicResourceOffloadRuntime.CollectionWindowsSnapshot(new JArray(newest, pending), Observation(), starts[1]);
        Assert.False(small.Value<bool>("ObservationDetailsTruncated"));
        Assert.Equal("known", small["QualifiedGroups"][0].Value<string>("AppKey"));
        Assert.Equal(JTokenType.Null, small["WindowEvaluations"][1]["ReportsRead"].Type);
        Assert.Equal(JTokenType.Null, small["WindowEvaluations"][1]["QualifiedGroupCount"].Type);
        var rows = new JArray(Enumerable.Range(0, 6000).Select(i => new JObject {
            ["SourceTenant"] = new string('t', 64), ["AppKey"] = new string('a', 150) + i,
            ["ConfiguredSourceBinding"] = new string('a', 64), ["Metric"] = new string('m', 128),
            ["ConfirmedBytesLowerBound"] = 1073741824L, ["WindowStartUtc"] = starts[0].ToUnixTimeSeconds(),
            ["WindowEndUtc"] = starts[0].AddDays(1).ToUnixTimeSeconds(), ["QualificationState"] = "ThresholdConfirmed" }));
        newest["QualifiedGroups"] = rows;
        var older = DayResult(starts[1]); older["QualifiedGroups"] = rows.DeepClone();
        var result = PublicResourceOffloadRuntime.CollectionWindowsSnapshot(new JArray(newest, older), Observation(), starts[1]);
        Assert.True(result.Value<bool>("ObservationDetailsTruncated"));
        Assert.Equal(6000, result.Value<int>("QualifiedGroupsTotal"));
        Assert.Equal(100, ((JArray)result["QualifiedGroups"]).Count);
        Assert.True(System.Text.Encoding.UTF8.GetByteCount(result.ToString(Newtonsoft.Json.Formatting.None)) <= 3 * 1024 * 1024);
        Assert.All((JArray)result["WindowEvaluations"], row =>
        {
            Assert.Equal(6000, row.Value<int>("QualifiedGroupCount"));
            Assert.Null(row["QualifiedGroups"]);
        });
    }

}
