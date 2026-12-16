using System.Text;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class BackgroundTaskPayloadStorageTests
{
    [Fact]
    public void LargePayloadSchemaProbesAreRestrictedToTheCurrentTable()
    {
        var source = File.ReadAllText(Path.Combine(TestProjectPaths.ServerRoot(),
            "Microi.Core", "Runtime", "BackgroundTaskPayload.cs"));
        // MySQL 5.7 上跨元数据视图联查会扫描其它表，超过后台任务入队的命令预算。
        Assert.DoesNotMatch(@"(?i)JOIN\s+information_schema\.", source);
        foreach (var view in new[] { "tables", "columns" })
            Assert.Matches($@"(?i)FROM\s+information_schema\.{view}\s+WHERE\s+table_schema\s*=\s*DATABASE\(\)\s+AND\s+table_name\s*=\s*'mci_background_task_payload'", source);
        Assert.Contains("InnoDB", source);
        Assert.Contains("column_key='PRI'", source);
        Assert.Contains("character_maximum_length=64", source);
        Assert.Contains("data_type='longtext'", source);
        Assert.Contains("character_set_name='utf8mb4'", source);
    }

    [Fact]
    public void LargeReferenceImageStaysOutOfTheFrequentlyUpdatedRow()
    {
        var media = new string('x', 6 * 1024 * 1024);
        var json = new JObject
        {
            ["ApiEngineKey"] = AiLocalMediaBackgroundTaskService.VideoWorker1,
            ["BusinessId"] = "business-1", ["RequestHash"] = "original-hash",
            ["FrozenProfile"] = new JObject { ["Kind"] = "video", ["Other"] = media[..80000] },
            ["Request"] = new JObject { ["ReferenceImages"] = new JArray("data:image/png;base64," + media) }
        }.ToString(Formatting.None);
        var marker = BackgroundTaskPayload.Reference(json);
        var summary = JObject.Parse(marker);
        Assert.True(Encoding.UTF8.GetByteCount(marker) < 1024);
        Assert.Equal("video", summary["FrozenProfile"]!["Kind"]!.ToString());
        Assert.Equal("business-1", summary["BusinessId"]!.ToString());
        Assert.Equal("original-hash", summary["RequestHash"]!.ToString());
        Assert.Null(summary["Request"]);
        Assert.Equal(json, BackgroundTaskPayload.Verify(marker, json));
        Assert.Throws<InvalidDataException>(() => BackgroundTaskPayload.Verify(marker, null));
        Assert.Throws<InvalidDataException>(() => BackgroundTaskPayload.Verify(marker, json.Replace("business-1", "business-2")));
        Assert.Throws<InvalidDataException>(() => BackgroundTaskPayload.Verify(marker.Replace("video", "audio"), json));
        Assert.Throws<InvalidDataException>(() => BackgroundTaskPayload.Reference(marker));
    }

    [Fact]
    public void BoundaryIsUtf8AndOriginalTextSurvivesCheckpoints()
    {
        Assert.False(BackgroundTaskPayload.Large(new string('a', 65535)));
        Assert.True(BackgroundTaskPayload.Large(new string('a', 65536)));
        Assert.True(BackgroundTaskPayload.Large(new string('图', 22000)));
        var first = "{\"BusinessId\":\"2026-12-10T22:26:26Z\",\"_BackgroundTaskCheckpoint\":1,\"Package\":\""
            + new string('图', 22000) + "\"}";
        var second = first.Replace("Checkpoint\":1", "Checkpoint\":2");
        var reference = BackgroundTaskPayload.Reference(first);
        Assert.Equal(first, BackgroundTaskPayload.Verify(reference, first));
        Assert.NotEqual(reference, BackgroundTaskPayload.Reference(second));
        Assert.Throws<InvalidDataException>(() => BackgroundTaskPayload.Verify(reference, second));
    }

    [Fact]
    public void ChangingOnlyTheCursorDoesNotRewriteAMegabyteOfInput()
    {
        var task = new BackgroundTaskRecord { RuntimeOsClientType = "Product", RuntimeOsClientNetwork = "Internal" };
        var param = new JObject { ["Package"] = new string('a', 1_048_576), ["_BackgroundTaskCheckpoint"] = new JObject { ["offset"] = 0 } };
        var first = BackgroundTaskPayload.ContinuationBody(task, param, true);
        param["_BackgroundTaskCheckpoint"]!["offset"] = 150;
        var second = BackgroundTaskPayload.ContinuationBody(task, param, true);
        Assert.Equal(first, second);
        Assert.Equal(150, JObject.Parse(task.CheckpointJson)["offset"]!.Value<int>());
        Assert.Null(JObject.Parse(second)["_BackgroundTaskCheckpoint"]);
        Assert.Equal(param.ToString(Formatting.None), BackgroundTaskPayload.ContinuationBody(task, param, false));
    }

    [Fact]
    public void OwnershipCannotMoveAcrossTenantsWorkersUsersOrRuntimeBoundaries()
    {
        var row = new BackgroundTaskRecord
        {
            Id = "task", OsClient = "owner", UserKey = "u", ApiEngineKey = "test",
            RuntimeOsClientType = "Product", RuntimeOsClientNetwork = "Internal"
        };
        var keys = new HashSet<string> { BackgroundTaskPayload.OwnerKey(row) };
        row.OsClient = "another";
        keys.Add(BackgroundTaskPayload.OwnerKey(row));
        row.Id = "second";
        keys.Add(BackgroundTaskPayload.OwnerKey(row));
        row.UserKey = "other";
        keys.Add(BackgroundTaskPayload.OwnerKey(row));
        row.ApiEngineKey = "other";
        keys.Add(BackgroundTaskPayload.OwnerKey(row));
        row.RuntimeOsClientType = "Test";
        keys.Add(BackgroundTaskPayload.OwnerKey(row));
        row.RuntimeOsClientNetwork = "Internet";
        keys.Add(BackgroundTaskPayload.OwnerKey(row));
        Assert.Equal(7, keys.Count);
        row.Id = "";
        Assert.Throws<InvalidDataException>(() => BackgroundTaskPayload.OwnerKey(row));
    }
}
