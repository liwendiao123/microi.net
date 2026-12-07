using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Microi.HostDiskMaintenance;

internal sealed partial class DiskGuard
{
    internal const string StateDirectory = "/var/lib/microi-disk-guard";
    internal const string RuntimeDirectory = "/run/microi-disk-guard";
    internal const string DockerSocket = "/var/run/docker.sock";
    internal const long DefaultRequiredBytes = 2L * 1024 * 1024 * 1024;
    private const long GiB = 1024L * 1024 * 1024;
    private const string ConfirmText = "安全清理";
    private static readonly (string Key, int Default, int Min, int Max)[] PolicyNumbers =
    [
        ("warningPercent", 85, 50, 95), ("pausePercent", 90, 60, 98),
        ("minimumFreeGiB", 5, 1, 1024), ("inodeWarningPercent", 85, 50, 95),
        ("inodePausePercent", 90, 60, 98), ("idleDays", 7, 1, 365),
        ("rollbackVersions", 2, 2, 20), ("cleanupHour", 3, 0, 23), ("utcOffsetMinutes", 480, -720, 840)
    ];

    private readonly string root;
    private readonly string ledgerPath;
    private readonly DiskGuardAudit audit;
    private readonly IDockerDiskClient docker;
    private readonly Func<double> clock;
    private readonly Func<string, DiskSample?> disk;
    private readonly string sourceHash;
    private readonly double started;
    private readonly double freshAfter;
    private readonly SemaphoreSlim queued = new(0, 1);
    private string error = "";
    private JsonObject? job;
    private bool recoveryPending;

    internal DiskGuard(string root, IDockerDiskClient docker, string sourceHash, Func<double>? clock = null,
        Func<string, DiskSample?>? disk = null, bool initialize = false, bool recover = true)
    {
        this.root = root;
        this.docker = docker;
        this.sourceHash = sourceHash;
        this.clock = clock ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 1000.0);
        this.disk = disk ?? LinuxHost.Disk;
        started = this.clock();
        freshAfter = initialize ? started : 0;
        ledgerPath = Path.Combine(root, "maintenance.sqlite3");
        audit = new DiskGuardAudit(root);
        LinuxHost.Private(root);
        if (!initialize) return;

        using var exclusive = MutationLock();
        LinuxHost.Reserve(root);
        using var database = Open();
        List<JsonObject> interrupted = [];
        database.Transaction(() =>
        {
            database.Initialize();
            var defaults = new JsonObject { ["enabled"] = true, ["revision"] = NewId() };
            foreach (var value in PolicyNumbers) defaults[value.Key] = value.Default;
            database.Set("policy", defaults, missingOnly: true);
            foreach (var key in new[] { "registrations", "leases", "prepared" })
                database.Set(key, new JsonObject(), missingOnly: true);
            if (recover) interrupted = Recover(database);
        });
        foreach (var recovered in interrupted) audit.Cleanup(recovered);
        recoveryPending = !recover;
    }

    private static List<JsonObject> Recover(Ledger database)
    {
        var interrupted = new List<JsonObject>();
        foreach (var (id, body) in database.Entries("SELECT id,body FROM jobs"))
        {
            var previous = Json.Object(body);
            if (previous.Text("state") is not ("Queued" or "Running")) continue;
            previous["state"] = "NeedsReview";
            previous["error"] = "宿主维护曾中断，请刷新预览后提交新任务。";
            database.Execute("UPDATE jobs SET body=? WHERE id=?", previous.ToJsonString(), id);
            interrupted.Add(previous);
        }
        return interrupted;
    }

    private void RecoverPending()
    {
        if (!recoveryPending) return;
        using var database = Open();
        List<JsonObject> interrupted = [];
        database.Transaction(() => interrupted = Recover(database));
        recoveryPending = false;
        foreach (var recovered in interrupted) audit.Cleanup(recovered);
    }
    private Ledger Open() => new(ledgerPath);
    internal IDisposable MutationLock() => LinuxHost.Lock(Path.Combine(root, "mutation.lock"));
    private static string NewId() => Guid.NewGuid().ToString("N");
    private static JsonObject Read(Ledger database, string key) => Json.Object(database.Get(key));

    [GeneratedRegex(@"\Asha256:[a-f0-9]{64}\z", RegexOptions.CultureInvariant)]
    internal static partial Regex ImageId();
    [GeneratedRegex(@"\A[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\z", RegexOptions.CultureInvariant)]
    private static partial Regex Name();
    [GeneratedRegex(@"\A[a-f0-9]{12,64}\z", RegexOptions.CultureInvariant)]
    private static partial Regex ShortImageId();
    [GeneratedRegex(@"\A[a-zA-Z0-9./_:@-]{1,500}\z", RegexOptions.CultureInvariant)]
    private static partial Regex Reference();

    internal static string? Repository(string reference)
    {
        if (!Reference().IsMatch(reference)) throw new GuardException("镜像引用格式无效。", 400);
        if (ImageId().IsMatch(reference)) return null;
        var repository = reference.Split('@', 2)[0];
        var tag = repository.LastIndexOf(':');
        return tag > repository.LastIndexOf('/') ? repository[..tag] : repository;
    }

    internal static string[] ImageReferences(JsonObject image, string key) =>
        Json.ArrayOrEmpty(image[key]).Select(item => item!.GetValue<string>())
            .Where(value => !value.StartsWith("<none>", StringComparison.Ordinal)).Order(StringComparer.Ordinal).ToArray();

    private static IEnumerable<string> Repositories(JsonObject image) =>
        ImageReferences(image, "RepoTags").Concat(ImageReferences(image, "RepoDigests"))
            .Select(Repository).OfType<string>();

    private JsonObject Engine()
    {
        var info = docker.Info();
        var id = info.Text("ID");
        if (id.Length == 0) throw new GuardException("无法确认 Docker Engine 身份。", 503);
        using var database = Open();
        var old = database.Get("engine")?.GetValue<string>();
        if (!string.IsNullOrEmpty(old) && old != id) throw new GuardException("Docker Engine 已变化，停止维护写入。");
        if (old is null) database.Set("engine", JsonValue.Create(id)!);
        return info;
    }

    private static string Project(JsonObject container) =>
        container["Config"]?["Labels"]?["com.docker.compose.project"]?.GetValue<string>() ?? "";

    private JsonObject Enroll(JsonObject body)
    {
        if (!Json.HasKeys(body, "name", "role") && !Json.HasKeys(body, "name", "role", "expectedRepository"))
            throw new GuardException("登记请求字段无效。", 400);
        var name = body.Text("name");
        var role = body.Text("role");
        if (!Name().IsMatch(name) || role is not ("api" or "web" or "data"))
            throw new GuardException("只登记明确的应用或只读监测的数据服务。", 400);
        var expectedReference = body.StringOrEmpty("expectedRepository");
        var expected = expectedReference.Length == 0 ? null : Repository(expectedReference)
            ?? throw new GuardException("登记需要可核对的仓库，不能只给镜像 ID。", 400);
        Engine();
        var container = docker.Container(name);
        if (container is null || container.Text("Name").TrimStart('/') != name)
            throw new GuardException("登记目标容器不存在。", 404);
        var imageId = container.Text("Image");
        var image = docker.Image(imageId);
        if (image is null || image.Text("Id") != imageId || !ImageId().IsMatch(imageId))
            throw new GuardException("无法从实际容器确认镜像身份。");
        var configuredImage = Json.Object(container["Config"]).Text("Image");
        var repo = ShortImageId().IsMatch(configuredImage) ? null : Repository(configuredImage);
        if (repo is null)
        {
            var matches = Repositories(image).Distinct(StringComparer.Ordinal).Take(2).ToArray();
            if (matches.Length == 1) repo = matches[0];
            else if (role == "data" && expected is null) repo = "data-only";
        }
        if (repo is null || (expected is not null && repo != expected))
            throw new GuardException("实际镜像仓库与部署清单不同或无法核验，停止登记。");

        var spec = new JsonObject
        {
            ["name"] = name, ["role"] = role, ["repository"] = role == "data" ? "data-only" : repo,
            ["composeProject"] = Project(container), ["initialImage"] = imageId, ["enrolledAt"] = clock(), ["history"] = new JsonArray(),
        };
        using var database = Open();
        var registered = Read(database, "registrations");
        if (registered[name] is JsonObject previous)
        {
            if (new[] { "name", "role", "repository", "composeProject" }.Any(key => spec.Text(key) != previous.Text(key)))
                throw new GuardException("已有登记与本次目标不同，保留原清理范围。");
            return previous;
        }
        if (registered.Count >= 64) throw new GuardException("登记服务超过主机维护预算。");
        registered[name] = Json.Copy(spec);
        database.Set("registrations", registered);
        return spec;
    }

    private JsonObject Capacity(JsonObject info, JsonObject policy, JsonObject registered,
        IReadOnlyDictionary<string, JsonObject?> containers, long required = 0)
    {
        var dockerRoot = info.Text("DockerRootDir");
        if (!Path.IsPathFullyQualified(dockerRoot)) throw new GuardException("Docker 数据目录不是本机路径。", 503);
        var paths = new SortedSet<string>(StringComparer.Ordinal) { dockerRoot, root };
        foreach (var (name, _) in registered)
        {
            foreach (var entry in Json.ArrayOrEmpty(containers[name]?["Mounts"]))
            {
                var mount = Json.Object(entry);
                var source = mount.StringOrEmpty("Source");
                if (mount.StringOrEmpty("Type") == "bind" && mount["RW"]?.GetValue<bool>() == true
                    && Path.IsPathFullyQualified(source)) paths.Add(source);
            }
        }
        var observations = new JsonArray();
        var warnings = new JsonArray();
        var blocked = new JsonArray();
        var healthy = true;
        var minimum = policy.Integer("minimumFreeGiB") * GiB;
        foreach (var path in paths)
        {
            try
            {
                var sample = disk(path);
                if (sample is null)
                {
                    if (path == dockerRoot || path == root) throw new IOException("主数据盘路径类型无效。");
                    continue;
                }
                if (sample.ReadOnly)
                {
                    healthy = false;
                    blocked.Add((JsonNode?)("文件系统只读：" + path));
                }
                if (sample.UsedPercent >= policy.Integer("warningPercent") || sample.AvailableBytes < minimum)
                    warnings.Add((JsonNode?)("磁盘空间预警：" + path));
                if (sample.InodeUsedPercent >= policy.Integer("inodeWarningPercent")) warnings.Add((JsonNode?)("inode 预警：" + path));
                var additional = path == dockerRoot ? required : 0;
                if (sample.UsedPercent >= policy.Integer("pausePercent") || sample.AvailableBytes < minimum + additional)
                    blocked.Add((JsonNode?)("本次操作空间预算不足：" + path));
                if (sample.InodeUsedPercent >= policy.Integer("inodePausePercent")) blocked.Add((JsonNode?)("inode 余量不足：" + path));
                observations.Add((JsonNode)new JsonObject
                {
                    ["path"] = sample.Path, ["totalBytes"] = sample.TotalBytes, ["availableBytes"] = sample.AvailableBytes,
                    ["usedPercent"] = sample.UsedPercent, ["inodeUsedPercent"] = sample.InodeUsedPercent, ["readOnly"] = sample.ReadOnly,
                });
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or GuardException or OverflowException)
            {
                healthy = false;
                blocked.Add((JsonNode?)("无法确认文件系统容量：" + path));
            }
        }
        return new JsonObject
        {
            ["disks"] = observations, ["warnings"] = warnings, ["blockUpdates"] = blocked.Count != 0, ["reasons"] = blocked,
            ["storageHealthy"] = healthy, ["requiredAdditionalBytes"] = required, ["checkedAt"] = clock(),
        };
    }

    private Dictionary<string, JsonObject?> InspectRegistrations(JsonObject registered) =>
        registered.ToDictionary(entry => entry.Key, entry => docker.Container(entry.Key), StringComparer.Ordinal);

    private JsonObject Capacity(JsonObject info, long required = 0)
    {
        using var database = Open();
        var registered = Read(database, "registrations");
        return Capacity(info, Read(database, "policy"), registered, InspectRegistrations(registered), required);
    }

    private static IEnumerable<JsonObject> Objects(JsonNode? nodes) => Json.Array(nodes).Select(Json.Object);
    private static IEnumerable<JsonObject> Values(JsonObject map) => map.Select(entry => Json.Object(entry.Value));

    private static void ProtectHistory(JsonObject spec, int keep, HashSet<string> protectedImages)
    {
        var history = Objects(spec["history"]).ToArray();
        protectedImages.UnionWith(history.Take(keep).Select(entry => entry.Text("id")));
        protectedImages.UnionWith(history.Where(entry => entry.StringOrEmpty("verification") == "verified")
            .Take(keep).Select(entry => entry.Text("id")));
        if (history.Length < keep && spec["baselineRollback"] is { } baseline)
            protectedImages.UnionWith(Json.ReadStrings(baseline));
    }

    private static JsonObject ImageRecord(string id, string repository, double now) =>
        new() { ["id"] = id, ["firstSeen"] = now, ["unusedSince"] = null, ["repository"] = repository };

    private static void TrackActiveImages(JsonObject registered, IReadOnlyDictionary<string, JsonObject?> containers,
        Dictionary<string, JsonObject> catalog, Dictionary<string, JsonObject> known,
        HashSet<string> protectedImages, int keep, double now)
    {
        foreach (var (name, value) in registered)
        {
            var spec = Json.Object(value);
            if (spec.Text("role") == "data") continue;
            ProtectHistory(spec, keep, protectedImages);
            var current = containers[name];
            if (current is null)
            {
                protectedImages.Add(spec.Text("initialImage"));
                continue;
            }
            if (Project(current) != spec.Text("composeProject")) throw new GuardException("受管容器 Compose 归属变化：" + name);
            var imageId = current.Text("Image");
            var repository = spec.Text("repository");
            if (!catalog.TryGetValue(imageId, out var image)) throw new GuardException("容器镜像清单不完整，停止清理。");
            if (imageId != spec.Text("initialImage") && !Repositories(image).Contains(repository, StringComparer.Ordinal))
                throw new GuardException("受管容器的实际镜像仓库无法确认：" + name);

            var history = Objects(spec["history"]).ToArray();
            if (history.FirstOrDefault()?.Text("id") != imageId)
            {
                var previous = history.FirstOrDefault(entry => entry.Text("id") == imageId);
                var currentEntry = new JsonObject
                {
                    ["id"] = imageId, ["observedAt"] = now, ["verification"] = previous?.StringOrEmpty("verification") is { Length: > 0 } verification
                        ? verification : "observed",
                };
                var ordered = history.Where(entry => entry.Text("id") != imageId).Prepend(currentEntry).ToArray();
                spec["history"] = Json.Objects(ordered.Take(97).Concat(ordered.Skip(97)
                    .Where(entry => entry.StringOrEmpty("verification") == "verified").Take(3)));
            }
            if (!spec.ContainsKey("baselineRollback"))
            {
                var historic = catalog.Where(entry => entry.Key != imageId && Repositories(entry.Value).Contains(repository, StringComparer.Ordinal))
                    .OrderByDescending(entry => entry.Value["Created"] is null ? 0 : entry.Value.Integer("Created"))
                    .ThenByDescending(entry => entry.Key, StringComparer.Ordinal).Take(keep - 1).Select(entry => entry.Key);
                spec["baselineRollback"] = Json.Strings(historic);
            }
            ProtectHistory(spec, keep, protectedImages);
            known.TryAdd(imageId, ImageRecord(imageId, repository, now));
        }
    }

    private static JsonObject Candidate(string id, JsonObject image, JsonObject record, string[] tags, string[] digests,
        bool used, HashSet<string> protectedImages, HashSet<string> managedRepos, double now, long idleDays)
    {
        if (used) record["unusedSince"] = null;
        else if (record["unusedSince"] is null) record["unusedSince"] = now;
        var reason = "";
        if (used) reason = "容器引用（含停止容器）";
        else if (protectedImages.Contains(id) || tags.Concat(digests).Any(protectedImages.Contains)) reason = "回滚或维护任务保护";
        else if (tags.Concat(digests).Any(reference => Repository(reference) is not { } repo || !managedRepos.Contains(repo)))
            reason = "共享镜像仓库引用，保留";
        else if (tags.Length > 1) reason = "多个标签，保留并待人工核对";
        else if (now - record.Number("unusedSince") < idleDays * 86400) reason = "连续闲置时间未达保留期";
        return new JsonObject
        {
            ["id"] = id, ["tags"] = Json.Strings(tags), ["digests"] = Json.Strings(digests),
            ["size"] = image["Size"] is null ? 0L : image.Integer("Size"), ["unusedSince"] = record["unusedSince"]?.DeepClone(),
            ["eligible"] = reason.Length == 0, ["reason"] = reason.Length == 0 ? "满足安全回收条件" : reason,
        };
    }

    internal JsonObject Scan(bool persist = true)
    {
        var info = Engine();
        var images = docker.Images();
        var containers = docker.Containers();
        if (images.Count > 10000 || containers.Count > 5000)
            throw new GuardException("主机清单超过维护预算，停止本次清理。", 503);
        var catalog = images.Select(Json.Object).ToDictionary(item => item.Text("Id"), StringComparer.Ordinal);
        if (catalog.Keys.Any(id => !ImageId().IsMatch(id))) throw new GuardException("Docker 返回了无效镜像 ID。", 503);
        var referenced = containers.Select(item => Json.Object(item).Text("ImageID")).ToHashSet(StringComparer.Ordinal);
        using var database = Open();
        var registered = Read(database, "registrations");
        var beforeRegistration = registered.ToJsonString();
        var policy = Read(database, "policy");
        var leases = Read(database, "leases");
        var stored = database.Entries("SELECT id,body FROM images").ToDictionary(entry => entry.Key, entry => Json.Object(entry.Body), StringComparer.Ordinal);
        var priorRows = stored.ToDictionary(entry => entry.Key, entry => entry.Value.ToJsonString(), StringComparer.Ordinal);
        var protectedImages = Values(leases).SelectMany(lease => Json.ReadStrings(lease["images"])).ToHashSet(StringComparer.Ordinal);
        protectedImages.UnionWith(Values(Read(database, "prepared")).Select(item => item.Text("imageId")));
        var managedRepos = Values(registered).Where(spec => spec.Text("role") is "api" or "web")
            .Select(spec => spec.Text("repository")).ToHashSet(StringComparer.Ordinal);
        var inspected = InspectRegistrations(registered);
        var now = clock();
        TrackActiveImages(registered, inspected, catalog, stored, protectedImages, checked((int)policy.Integer("rollbackVersions") + 1), now);
        var rows = new JsonArray();
        var changed = new List<(string Id, string Body)>();
        foreach (var (id, image) in catalog.OrderBy(entry => entry.Key, StringComparer.Ordinal))
        {
            var tags = ImageReferences(image, "RepoTags");
            var digests = ImageReferences(image, "RepoDigests");
            if (!stored.TryGetValue(id, out var record))
            {
                var repo = Repositories(image).FirstOrDefault(managedRepos.Contains);
                if (repo is null) continue;
                record = ImageRecord(id, repo, now);
            }
            rows.Add((JsonNode)Candidate(id, image, record, tags, digests, referenced.Contains(id), protectedImages, managedRepos, now, policy.Integer("idleDays")));
            var serialized = record.ToJsonString();
            if (priorRows.GetValueOrDefault(id) != serialized) changed.Add((id, serialized));
        }
        var stale = priorRows.Keys.Where(id => !catalog.ContainsKey(id)).ToArray();
        var registrationsChanged = beforeRegistration != registered.ToJsonString();
        if (persist && (registrationsChanged || changed.Count != 0 || stale.Length != 0))
        {
            database.Transaction(() =>
            {
                if (registrationsChanged) database.Set("registrations", registered);
                foreach (var (id, record) in changed) database.Execute("INSERT OR REPLACE INTO images(id,body) VALUES(?,?)", id, record);
                foreach (var id in stale) database.Execute("DELETE FROM images WHERE id=?", id);
            });
        }
        var engine = info.Text("ID");
        return new JsonObject
        {
            ["engineId"] = engine, ["policy"] = policy, ["images"] = rows,
            ["capacity"] = Capacity(info, policy, registered, inspected),
            ["registrations"] = Json.Objects(Values(registered)), ["leases"] = Json.Objects(Values(leases)), ["observedAt"] = now,
            ["fingerprint"] = NativeHash.Fingerprint(engine, policy.Text("revision"), rows, protectedImages),
        };
    }
}
