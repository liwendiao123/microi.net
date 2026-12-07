using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Microi.HostDiskMaintenance;

internal sealed partial class DiskGuard
{
    private JsonObject? startupObservation;

    internal JsonObject Status()
    {
        using var database = Open();
        var policy = Read(database, "policy");
        var snapshot = Volatile.Read(ref startupObservation)?.DeepClone() ?? database.Get("lastSnapshot");
        var now = clock();
        var fresh = snapshot is not null && snapshot.Number("observedAt") >= freshAfter
            && snapshot.Number("observedAt") <= now && now - snapshot.Number("observedAt") < 960;
        return new JsonObject
        {
            ["protocol"] = 1, ["runtime"] = "dotnet", ["sourceHash"] = sourceHash, ["pid"] = Environment.ProcessId,
            ["policy"] = policy, ["jobs"] = Json.Objects(database.Entries("SELECT id,body FROM jobs ORDER BY rowid DESC LIMIT 20")
                .Select(item => Json.Object(item.Body))),
            ["registrations"] = Json.Objects(Values(Read(database, "registrations"))),
            ["leases"] = Json.Objects(Values(Read(database, "leases"))), ["snapshot"] = snapshot, ["error"] = Volatile.Read(ref error),
            ["observedAt"] = now, ["startedAt"] = started, ["monitoringFresh"] = fresh,
            ["automaticCleanupEnabled"] = policy.Boolean("enabled"), ["volumesNeverDeleted"] = true,
        };
    }

    internal JsonObject Dispatch(string method, string path, JsonObject body)
    {
        if (method == "GET" && path == "/status") return Status();
        using var exclusive = MutationLock();
        RecoverPending();
        return (method, path) switch
        {
            ("GET", "/preview") => Preview(),
            ("PUT", "/policy") => SavePolicy(body),
            ("POST", "/enroll") => EnrollAndObserve(body),
            ("POST", "/run") => Enqueue(body, "manual", activate: true),
            ("POST", "/preflight") => Preflight(body),
            ("POST", "/complete") => ObserveAndComplete(body),
            ("POST", "/prepared") => Prepared(body),
            _ => throw new GuardException("不支持的固定维护动作。", 404),
        };
    }

    private JsonObject Preview()
    {
        var snapshot = Scan();
        using var database = Open();
        database.Set("lastSnapshot", snapshot);
        return snapshot;
    }

    private JsonObject EnrollAndObserve(JsonObject body)
    {
        var registration = Enroll(body);
        Scan();
        return registration;
    }

    private JsonObject SavePolicy(JsonObject body)
    {
        Json.RequireKeys(body, "expectedRevision", "policy");
        var updated = Json.Copy(Json.Object(body["policy"]));
        Json.RequireKeys(updated, PolicyNumbers.Select(value => value.Key).Append("enabled").ToArray());
        updated.Boolean("enabled");
        foreach (var (key, _, minimum, maximum) in PolicyNumbers)
        {
            var value = updated.Integer(key);
            if (value < minimum || value > maximum) throw new GuardException("维护参数超出范围：" + key, 400);
        }
        if (updated.Integer("pausePercent") <= updated.Integer("warningPercent")
            || updated.Integer("inodePausePercent") <= updated.Integer("inodeWarningPercent"))
            throw new GuardException("暂停阈值必须高于预警阈值。", 400);
        using var database = Open();
        if (body.Text("expectedRevision") != Read(database, "policy").Text("revision"))
            throw new GuardException("维护策略已被其它管理员修改，请刷新。");
        updated["revision"] = NewId();
        database.Set("policy", updated);
        audit.Write("PolicyChanged", true, updated.Text("revision"), Json.Copy(updated));
        return updated;
    }

    private static string OperationId(JsonObject body, string key)
    {
        var id = body.Text(key);
        return Name().IsMatch(id) ? id : throw new GuardException("维护任务编号无效。", 400);
    }

    private static string[] CheckedImages(JsonObject body)
    {
        var images = Json.ReadStrings(body["images"]);
        if (images.Length > 128) throw new GuardException("镜像保护清单超过主机预算。", 400);
        foreach (var image in images) Repository(image);
        return images.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
    }

    private JsonObject Preflight(JsonObject body)
    {
        Json.RequireKeys(body, "operationId", "images", "requiredBytes");
        var id = OperationId(body, "operationId");
        var required = body.Integer("requiredBytes");
        if (required < 0 || required > 10 * 1024 * GiB) throw new GuardException("操作空间预算无效。", 400);
        var images = CheckedImages(body);
        var info = Engine();
        JsonObject policy;
        using (var database = Open())
        {
            policy = Read(database, "policy");
            var leases = Read(database, "leases");
            var prior = leases[id] as JsonObject;
            if (prior is null && leases.Count >= 128)
                throw new GuardException("待核对的维护保护任务过多，请先处理未结束任务。");
            if (prior is not null && !Json.ReadStrings(prior["images"]).SequenceEqual(images, StringComparer.Ordinal))
                throw new GuardException("同一维护任务不能替换原镜像保护清单。");
            leases[id] = new JsonObject { ["id"] = id, ["images"] = Json.Strings(images), ["createdAt"] = prior?.Number("createdAt") ?? clock() };
            database.Set("leases", leases);
        }

        var capacity = Capacity(info, required);
        if (policy.Boolean("enabled") && (capacity.Boolean("blockUpdates") || Json.Array(capacity["warnings"]).Count != 0)
            && capacity.Boolean("storageHealthy") && job is null)
        {
            var snapshot = Scan();
            if (Objects(snapshot["images"]).Any(item => item.Boolean("eligible")))
            {
                var cleanup = Enqueue(JobRequest("preflight", snapshot), "preflight", activate: false, snapshot);
                RunCleanup(cleanup, 8, CancellationToken.None);
                capacity = Capacity(Engine(), required);
            }
        }
        if (capacity.Boolean("blockUpdates"))
        {
            audit.Capacity("UpdateBlocked", capacity, id);
            throw new GuardException(string.Join('；', Json.ReadStrings(capacity["reasons"])));
        }
        return new JsonObject { ["ready"] = true, ["operationId"] = id, ["capacity"] = capacity };
    }

    private JsonObject ObserveAndComplete(JsonObject body)
    {
        Scan();
        return Complete(body);
    }

    private JsonObject Complete(JsonObject body)
    {
        Json.RequireKeys(body, "operationId", "verifiedContainers");
        var id = OperationId(body, "operationId");
        var names = Json.ReadStrings(body["verifiedContainers"]);
        if (names.Length > 64 || names.Any(name => !Name().IsMatch(name)))
            throw new GuardException("就绪回读清单无效。", 400);
        using var database = Open();
        var registered = Read(database, "registrations");
        foreach (var name in names)
        {
            var current = docker.Container(name);
            if (registered[name] is not JsonObject spec || current?["State"]?["Running"]?.GetValue<bool>() != true)
                throw new GuardException("无法确认完成任务的受管容器。");
            var entry = Objects(spec["history"]).FirstOrDefault(item => item.Text("id") == current.Text("Image"));
            if (entry is null) throw new GuardException("需要先回读当前镜像历史再登记验证。");
            entry["verification"] = "verified";
        }
        database.Transaction(() =>
        {
            if (names.Length != 0) database.Set("registrations", registered);
            var leases = Read(database, "leases");
            if (leases.Remove(id)) database.Set("leases", leases);
        });
        return new JsonObject { ["completed"] = true };
    }

    private JsonObject Prepared(JsonObject body)
    {
        Json.RequireKeys(body, "operationId", "images");
        var id = OperationId(body, "operationId");
        var requested = Json.Array(body["images"]);
        if (requested.Count > 64) throw new GuardException("预拉取镜像保护超过主机预算。", 400);
        Engine();
        using var database = Open();
        var registered = Read(database, "registrations");
        var prepared = Read(database, "prepared");
        foreach (var item in requested.Select(Json.Object))
        {
            Json.RequireKeys(item, "name", "imageId");
            var name = OperationId(item, "name");
            var image = item.Text("imageId");
            if (!ImageId().IsMatch(image)) throw new GuardException("预拉取镜像身份无效。", 400);
            if (registered[name] is not JsonObject spec || spec.Text("role") == "data"
                || docker.Image(image) is not { } actual || actual.Text("Id") != image
                || !Repositories(actual).Contains(spec.Text("repository"), StringComparer.Ordinal))
                throw new GuardException("预拉取镜像不属于登记服务。");
            prepared[name] = new JsonObject { ["imageId"] = image, ["preparedAt"] = clock() };
        }
        database.Transaction(() =>
        {
            database.Set("prepared", prepared);
            var leases = Read(database, "leases");
            if (leases.Remove(id)) database.Set("leases", leases);
        });
        return new JsonObject { ["completed"] = true };
    }

    private static JsonObject JobRequest(string origin, JsonObject snapshot) => new()
    {
        ["requestId"] = origin + "-" + NewId(), ["fingerprint"] = snapshot.Text("fingerprint"), ["confirm"] = ConfirmText,
    };

    private JsonObject Enqueue(JsonObject body, string mode, bool activate, JsonObject? snapshot = null)
    {
        Json.RequireKeys(body, "requestId", "fingerprint", "confirm");
        var request = OperationId(body, "requestId");
        var fingerprint = body.Text("fingerprint");
        if (body.Text("confirm") != ConfirmText) throw new GuardException("请刷新预览并确认安全清理。", 400);
        using var database = Open();
        if (database.Value("SELECT body FROM jobs WHERE request=?", request) is JsonObject previous)
        {
            if (previous.Text("fingerprint") != fingerprint) throw new GuardException("相同请求号不能用于不同预览。");
            return previous;
        }
        if (job is not null) throw new GuardException("已有清理任务，请等待其结果。");
        snapshot ??= Scan();
        if (snapshot.Text("fingerprint") != fingerprint) throw new GuardException("主机状态或策略已变化，请重新预览。");
        var admitted = new JsonObject
        {
            ["id"] = NewId(), ["requestId"] = request, ["fingerprint"] = fingerprint, ["state"] = "Queued",
            ["createdAt"] = clock(), ["deleted"] = new JsonArray(), ["skipped"] = new JsonArray(), ["error"] = "", ["mode"] = mode,
        };
        database.Transaction(() =>
        {
            database.Execute("INSERT INTO jobs(id,request,body) VALUES(?,?,?)", admitted.Text("id"), request, admitted.ToJsonString());
            database.Execute("DELETE FROM jobs WHERE id IN (SELECT id FROM jobs ORDER BY rowid DESC LIMIT -1 OFFSET 200)");
        });
        if (activate)
        {
            job = admitted;
            if (queued.CurrentCount == 0) queued.Release();
        }
        audit.Write("CleanupQueued", true, admitted.Text("id"), new JsonObject { ["mode"] = mode });
        return Json.Copy(admitted);
    }

    private void SaveJob(JsonObject value)
    {
        using var database = Open();
        database.Execute("UPDATE jobs SET body=? WHERE id=?", value.ToJsonString(), value.Text("id"));
    }

    private static bool SameReferences(JsonObject actual, JsonObject planned, string key) =>
        Json.ReadStrings(actual[key]).SequenceEqual(Json.ReadStrings(planned[key]), StringComparer.Ordinal);

    private void Clean(JsonObject currentJob, int maxImages, CancellationToken cancellation)
    {
        var before = Scan();
        if (!Json.Object(before["capacity"]).Boolean("storageHealthy"))
            throw new GuardException("文件系统状态未通过核对，停止清理。", 503);
        if (before.Text("fingerprint") != currentJob.Text("fingerprint"))
            throw new GuardException("排队后主机状态已变化，本次任务未删除镜像，请重新预览。");
        var volumes = docker.Volumes();
        currentJob["state"] = "Running";
        currentJob["startedAt"] = clock();
        currentJob["beforeCapacity"] = before["capacity"]!.DeepClone();
        SaveJob(currentJob);
        foreach (var candidate in Objects(before["images"]).Where(item => item.Boolean("eligible")).Take(maxImages))
        {
            cancellation.ThrowIfCancellationRequested();
            var id = candidate.Text("id");
            var current = Scan();
            if (!Json.Object(current["capacity"]).Boolean("storageHealthy"))
                throw new GuardException("清理期间文件系统健康状态变化，已停止后续回收。", 503);
            var fresh = Objects(current["images"]).FirstOrDefault(item => item.Text("id") == id);
            if (fresh is null || !fresh.Boolean("eligible") || !SameReferences(fresh, candidate, "tags")
                || !SameReferences(fresh, candidate, "digests")
                || Json.Object(current["policy"]).Text("revision") != Json.Object(before["policy"]).Text("revision"))
            {
                Json.Array(currentJob["skipped"]).Add((JsonNode)new JsonObject { ["id"] = id, ["reason"] = "身份、引用、保护或策略变化" });
                continue;
            }

            currentJob["inFlight"] = id;
            SaveJob(currentJob);
            try
            {
                docker.RemoveImage(id, current.Text("engineId"), Json.ReadStrings(fresh["tags"]), Json.ReadStrings(fresh["digests"]));
                if (docker.Image(id) is not null) throw new GuardException("删除后仍能读到镜像，结果未确认。", 503);
                Json.Array(currentJob["deleted"]).Add((JsonNode)new JsonObject { ["id"] = id, ["logicalBytes"] = candidate.Integer("size") });
            }
            catch (GuardException failure)
            {
                Json.Array(currentJob["skipped"]).Add((JsonNode)new JsonObject { ["id"] = id, ["reason"] = failure.Message });
                if (failure.Status >= 500) currentJob["uncertainResult"] = true;
            }
            currentJob.Remove("inFlight");
            SaveJob(currentJob);
        }
        var after = Scan();
        var unchanged = volumes.SequenceEqual(docker.Volumes(), StringComparer.Ordinal);
        var uncertain = currentJob["uncertainResult"]?.GetValue<bool>() == true;
        currentJob["state"] = unchanged && !uncertain ? "Succeeded" : "NeedsReview";
        currentJob["finishedAt"] = clock();
        currentJob["afterCapacity"] = after["capacity"]!.DeepClone();
        currentJob["volumeListUnchanged"] = unchanged;
        currentJob["volumeDeletionAttempted"] = false;
        currentJob["remainingCandidates"] = Objects(after["images"]).Count(item => item.Boolean("eligible"));
        currentJob["pressureRemaining"] = Json.Object(after["capacity"]).Boolean("blockUpdates");
        if (!unchanged) currentJob["error"] = "期间数据卷清单发生外部变化，需独立核对。";
        if (uncertain) currentJob["error"] = "部分镜像操作结果未确认，请核对本次回执后重新预览。";
        SaveJob(currentJob);
        audit.Cleanup(currentJob);
    }

    private void RunCleanup(JsonObject currentJob, int maximum, CancellationToken cancellation)
    {
        try { Clean(currentJob, maximum, cancellation); }
        catch (Exception failure)
        {
            var uncertain = currentJob.ContainsKey("inFlight") || currentJob["uncertainResult"]?.GetValue<bool>() == true;
            currentJob["state"] = uncertain ? "NeedsReview" : "Failed";
            currentJob["error"] = SafeMessage(failure);
            currentJob["finishedAt"] = clock();
            SaveJob(currentJob);
            audit.Cleanup(currentJob);
            throw;
        }
    }

    internal static string SafeMessage(Exception error) => error is GuardException guard
        ? guard.Message : "宿主维护未完成：" + error.GetType().Name;

    internal void Tick(bool allowCleanup)
    {
        if (!allowCleanup)
        {
            Volatile.Write(ref startupObservation, Scan(persist: false));
            Volatile.Write(ref error, "");
            return;
        }
        RecoverPending();
        LinuxHost.Reserve(root);
        var snapshot = Preview();
        Volatile.Write(ref startupObservation, null);
        var policy = Json.Object(snapshot["policy"]);
        var capacity = Json.Object(snapshot["capacity"]);
        audit.Capacity("CapacityChecked", capacity);
        Volatile.Write(ref error, "");
        if (!policy.Boolean("enabled") || job is not null) return;
        using var database = Open();
        var local = DateTimeOffset.FromUnixTimeSeconds((long)clock()).ToOffset(TimeSpan.FromMinutes(policy.Integer("utcOffsetMinutes")));
        var day = local.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        var daysMatch = database.Get("lastCleanupDay")?.GetValue<string>() == day;
        var warning = Json.Array(capacity["warnings"]).Count != 0;
        if ((warning || (local.Hour == policy.Integer("cleanupHour") && !daysMatch))
            && Objects(snapshot["images"]).Any(item => item.Boolean("eligible")))
        {
            Enqueue(JobRequest("auto", snapshot), "automatic", activate: true, snapshot);
            database.Set("lastCleanupDay", JsonValue.Create(day)!);
        }
    }

    internal async Task Work(Func<bool> maintenanceEnabled, CancellationToken cancellation)
    {
        var nextScan = 0.0;
        var enabledPreviously = false;
        var lastFailureType = "";
        var nextFailureAudit = 0.0;
        while (!cancellation.IsCancellationRequested)
        {
            var waitSeconds = 1.0;
            IDisposable? exclusive = null;
            try { exclusive = MutationLock(); }
            catch (GuardException) { }
            try
            {
                if (exclusive is not null)
                {
                    using (exclusive)
                    {
                        var enabled = maintenanceEnabled();
                        if (clock() >= nextScan || (enabled && !enabledPreviously))
                        {
                            Tick(enabled);
                            nextScan = clock() + 900;
                            enabledPreviously = enabled;
                            lastFailureType = "";
                        }
                        if (enabled && job is not null)
                        {
                            try { RunCleanup(job, 64, cancellation); }
                            finally { job = null; }
                        }
                        if (enabled) waitSeconds = Math.Clamp(nextScan - clock(), 1, 900);
                    }
                }
            }
            catch (Exception failure) when (!cancellation.IsCancellationRequested)
            {
                Volatile.Write(ref error, SafeMessage(failure));
                var now = clock();
                var failureType = failure.GetType().Name;
                if (now >= nextFailureAudit || failureType != lastFailureType)
                {
                    audit.Write("MaintenanceFailed", false, details: new JsonObject { ["errorType"] = failureType });
                    lastFailureType = failureType;
                    nextFailureAudit = now + 900;
                }
                nextScan = now + 60;
                waitSeconds = 60;
            }
            catch (Exception) when (cancellation.IsCancellationRequested) { return; }
            try { await queued.WaitAsync(TimeSpan.FromSeconds(waitSeconds), cancellation); }
            catch (OperationCanceledException) { return; }
        }
    }

    internal async Task<int> Guarded(JsonObject request, string[] command, CancellationToken cancellation)
    {
        using var exclusive = MutationLock();
        var snapshot = Scan();
        var pinned = CheckedImages(request).ToHashSet(StringComparer.Ordinal);
        foreach (var spec in Objects(snapshot["registrations"]).Where(spec => spec.Text("role") is "api" or "web"))
        {
            if (docker.Container(spec.Text("name")) is { } container) pinned.Add(container.Text("Image"));
        }
        foreach (var reference in pinned.ToArray())
        {
            if (docker.Image(reference) is { } actual) pinned.Add(actual.Text("Id"));
        }
        request["images"] = Json.Strings(pinned.Order(StringComparer.Ordinal));
        Preflight(request);
        var start = new ProcessStartInfo(command[0]) { UseShellExecute = false };
        foreach (var argument in command.Skip(1)) start.ArgumentList.Add(argument);
        using var process = Process.Start(start) ?? throw new GuardException("无法启动本次维护客户端。", 503);
        try
        {
            var exited = process.WaitForExitAsync();
            while (!process.HasExited)
            {
                if (await Task.WhenAny(exited, Task.Delay(TimeSpan.FromSeconds(2), cancellation)) == exited) break;
                cancellation.ThrowIfCancellationRequested();
                var capacity = Capacity(Engine());
                if (capacity.Boolean("blockUpdates"))
                {
                    audit.Capacity("UpdateBlocked", capacity, request.Text("operationId"));
                    throw new GuardException("下载或编排期间容量达到保护线，已停止本次客户端：" + string.Join('；', Json.ReadStrings(capacity["reasons"])));
                }
            }
            cancellation.ThrowIfCancellationRequested();
            if (process.ExitCode == 0)
                Complete(new JsonObject { ["operationId"] = request.Text("operationId"), ["verifiedContainers"] = new JsonArray() });
            return process.ExitCode;
        }
        finally
        {
            if (!process.HasExited)
            {
                try { process.Kill(entireProcessTree: true); }
                catch (InvalidOperationException) when (process.HasExited) { }
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                await process.WaitForExitAsync(timeout.Token);
            }
        }
    }
}
