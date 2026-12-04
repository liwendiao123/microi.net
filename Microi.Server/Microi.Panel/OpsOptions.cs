using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Net;

namespace Microi.Panel;

public sealed class OpsOptions
{
    public string AdminUsername { get; init; } = "";
    public string AdminPassword { private get; init; } = "";
    public string DataDir { get; init; } = "";
    public string LogDir { get; init; } = "";
    public int LogRetentionDays { get; init; } = 30;
    public Uri PublicUrl { get; init; } = null!;
    public string[] FrameOrigins { get; init; } = [];
    public IPAddress[] TrustedProxyIps { get; init; } = [];
    public string DockerSocket { get; init; } = "/var/run/docker.sock";
    public string RegistryConfigFile { get; init; } = "";
    public string PlatformCertificateFile { get; init; } = "";
    public string TlsCertificateFile { get; init; } = "";
    public string TlsPasswordFile { get; init; } = "";
    public string WorkloadHttpsUrl { get; init; } = "";
    public DeploymentSpec Deployment { get; init; } = new();
    public string CredentialVersion => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(AdminUsername + "\0" + AdminPassword)));
    private readonly byte[] salt = RandomNumberGenerator.GetBytes(32);
    private byte[]? passwordHash;

    public bool ValidatePassword(string account, string password)
    {
        passwordHash ??= Rfc2898DeriveBytes.Pbkdf2(AdminPassword, salt, 210000, HashAlgorithmName.SHA512, 64);
        var actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, 210000, HashAlgorithmName.SHA512, 64);
        return CryptographicOperations.FixedTimeEquals(actual, passwordHash) & string.Equals(account, AdminUsername, StringComparison.Ordinal);
    }

    public static OpsOptions Load()
    {
        static string Env(string key, string fallback = "") => Environment.GetEnvironmentVariable(key)?.Trim() ?? fallback;
        var password = Environment.GetEnvironmentVariable("OPS_ADMIN_PASSWORD") ?? "";
        var passwordFile = Env("OPS_ADMIN_PASSWORD_FILE");
        if (password.Length > 0 && passwordFile.Length > 0) throw new InvalidOperationException("OPS_ADMIN_PASSWORD 与 OPS_ADMIN_PASSWORD_FILE 只能配置一个。");
        if (passwordFile.Length > 0) password = File.ReadAllText(passwordFile).TrimEnd('\r', '\n');
        var account = Env("OPS_ADMIN_USERNAME");
        if (account.Length is < 1 or > 80 || password.Length is < 12 or > 512)
            throw new InvalidOperationException("请配置独立运维账号和至少 12 位密码；不提供默认密码。");
        var publicUrl = SafeUrl(Env("OPS_PUBLIC_URL", "http://localhost:61880"));
        var deploymentFile = Env("OPS_DEPLOYMENT_FILE", "/etc/microi-ops/deployment.json");
        var spec = File.Exists(deploymentFile)
            ? JsonSerializer.Deserialize<DeploymentSpec>(File.ReadAllText(deploymentFile), JsonDefaults.Options) ?? new()
            : new DeploymentSpec();
        spec.Validate();
        var frames = Env("OPS_ALLOWED_FRAME_ORIGINS").Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(x => SafeUrl(x).GetLeftPart(UriPartial.Authority)).Distinct().ToArray();
        return new()
        {
            AdminUsername = account, AdminPassword = password, PublicUrl = publicUrl,
            DataDir = Absolute(Env("OPS_DATA_DIR", "/microi/ops/data")),
            LogDir = Absolute(Env("OPS_LOG_DIR", "/microi/logs/ops")),
            LogRetentionDays = Math.Clamp(int.TryParse(Env("OPS_LOG_RETENTION_DAYS"), out var days) ? days : 30, 1, 365),
            DockerSocket = Env("OPS_DOCKER_SOCKET", "/var/run/docker.sock"), FrameOrigins = frames,
            TrustedProxyIps = Env("OPS_TRUSTED_PROXY_IPS").Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(IPAddress.Parse).ToArray(),
            Deployment = spec, PlatformCertificateFile = Env("OPS_PLATFORM_CERTIFICATE_FILE"), RegistryConfigFile = Env("OPS_REGISTRY_CONFIG_FILE"),
            TlsCertificateFile = Env("OPS_TLS_CERTIFICATE_FILE"), TlsPasswordFile = Env("OPS_TLS_PASSWORD_FILE"),
            WorkloadHttpsUrl = Env("OPS_WORKLOAD_HTTPS_URL")
        };
    }

    private static string Absolute(string path) => Path.IsPathFullyQualified(path)
        ? Path.GetFullPath(path) : throw new InvalidOperationException("Ops 数据和日志目录必须为绝对路径。");

    public static Uri SafeUrl(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) || uri.UserInfo.Length > 0 || uri.Fragment.Length > 0 || uri.Query.Length > 0
            || (uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback)))
            throw new OpsException("地址必须为 HTTPS；HTTP 仅允许本机回环测试地址。", 400);
        return uri;
    }
}

public sealed class DeploymentSpec
{
    public string Id { get; set; } = "microi";
    public string Name { get; set; } = "吾码平台";
    public string PlatformApiBase { get; set; } = "";
    public string PlatformOsClient { get; set; } = "";
    public string DockerEngineId { get; set; } = "";
    public string WatchtowerName { get; set; } = "";
    public List<ServiceSpec> Services { get; set; } = [];
    public string[] AllowedImageRepositories { get; set; } = [];
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public Panel.TenantFrontendIngressOptions? TenantFrontendIngress { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<ReleaseObservationGroup>? ReleaseObservationGroups { get; set; }
    [JsonIgnore]
    public bool ReleaseObservationOnly => ReleaseObservationGroups != null;

    public void Validate()
    {
        if (!Regex.IsMatch(Id, "^[a-zA-Z0-9_-]{1,64}$")) throw new OpsException("部署 Id 无效。");
        if (PlatformApiBase.Length > 0) OpsOptions.SafeUrl(PlatformApiBase);
        if (TenantFrontendIngress != null)
        {
            if (ReleaseObservationOnly) throw new OpsException("发行观察模式不允许开启 SaaS 前端反代配置。");
            if (string.IsNullOrWhiteSpace(PlatformApiBase)) throw new OpsException("SaaS 前端反代功能须登记 PlatformApiBase。");
            Panel.PanelCatalog.SafeName(TenantFrontendIngress.ResourceId);
            Panel.PanelCatalog.SafeName(TenantFrontendIngress.FrontendSiteId);
        }
        if (Services.Count > 32 || Services.Select(x => x.Name).Distinct().Count() != Services.Count) throw new OpsException("受管服务重复或超过 32 项。");
        foreach (var service in Services)
        {
            if (!Regex.IsMatch(service.Name, "^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$") || !new[] { "api", "web" }.Contains(service.Role))
                throw new OpsException("只允许登记明确名称的 API/Web 服务。");
            if (string.IsNullOrEmpty(service.Repository) || !AllowedImageRepositories.Contains(service.Repository))
                throw new OpsException("受管镜像仓库必须在部署清单白名单中。");
            if (service.ReadyUrl.Length > 0 && (!Uri.TryCreate(service.ReadyUrl, UriKind.Absolute, out var ready)
                || ready.Scheme is not ("http" or "https") || ready.UserInfo.Length > 0 || ready.Fragment.Length > 0))
                throw new OpsException("就绪探测地址必须为不含凭据的 HTTP/HTTPS 地址。");
            if (!service.RequireDockerHealth && (service.ReadyUrl.Length == 0 || service.ReadyContains.Length == 0))
                throw new OpsException("每个受管服务必须配置 Docker 健康检查或有效的就绪探测。");
        }
        _ = ObservedReleaseTargets();
    }

    private Dictionary<string, (string Previous, string Target)>? ObservedReleaseTargets()
    {
        // 主机清单提供观察对象，不授予下载或切换权限；缺少该字段的旧安装保持原逻辑。
        if (ReleaseObservationGroups == null) return null;
        var targets = new Dictionary<string, (string Previous, string Target)>(StringComparer.Ordinal);
        var groupIds = new HashSet<string>(StringComparer.Ordinal);
        var enrolled = Services.ToDictionary(service => service.Name, StringComparer.Ordinal);
        foreach (var group in ReleaseObservationGroups)
        {
            if (group == null || string.IsNullOrEmpty(group.Id) || !Regex.IsMatch(group.Id, "^[a-zA-Z0-9_-]{1,64}$")
                || !groupIds.Add(group.Id) || string.IsNullOrEmpty(group.ReleaseId)
                || !Regex.IsMatch(group.ReleaseId, "^[a-zA-Z0-9_.-]{1,120}$")
                || group.Services is null || group.Services.Length < 2
                || group.Digests is null || group.Digests.Count != group.Services.Length
                || group.PreviousDigests is null || group.PreviousDigests.Count != group.Services.Length)
                throw new OpsException("发行观察组必须包含组标识、发行回执及完整的成员摘要。");
            foreach (var name in group.Services)
            {
                if (string.IsNullOrEmpty(name) || !enrolled.TryGetValue(name, out var service)
                    || !group.Digests.TryGetValue(name, out var digest) || !IsDigest(digest)
                    || !group.PreviousDigests.TryGetValue(name, out var previous) || !IsDigest(previous)
                    || !targets.TryAdd(name, (service.Repository + "@" + previous, service.Repository + "@" + digest)))
                    throw new OpsException("发行观察组成员重复、未受管或缺少有效的固定摘要。");
            }
        }
        return targets;
    }

    private static bool IsDigest(string? value) => value != null && Regex.IsMatch(value, "^sha256:[a-f0-9]{64}\\z");

    internal string ObservationCurrentReference(string name, string declaration, IEnumerable<string> repoDigests)
    {
        var approved = ObservedReleaseTargets();
        if (approved == null) return declaration;
        if (!approved.TryGetValue(name, out var expected))
            throw new OpsException("容器不在本次发行观察组中。", 409);
        var repository = expected.Target[..expected.Target.LastIndexOf('@')];
        var matches = repoDigests.Where(value => value == expected.Previous || value == expected.Target)
            .Distinct(StringComparer.Ordinal).ToArray();
        if (matches.Length != 1)
            throw new OpsException("无法从正在运行的镜像确认唯一批准的同仓摘要。", 409);
        // 手工部署可能保留同仓标签。按容器实际 Image 对应的 RepoDigests 识别，
        // 绝不查询可变标签当前指向，也不允许不相符的固定摘要或其它仓库声明。
        if (declaration != matches[0] && !Regex.IsMatch(declaration,
            "^" + Regex.Escape(repository) + ":[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}\\z"))
            throw new OpsException("实际容器镜像声明与已批准摘要或仓库不符。", 409);
        return matches[0];
    }

    internal PlanRequest? ObservationRequest()
    {
        var approved = ObservedReleaseTargets();
        if (approved == null) return null;
        if (approved.Count == 0) throw new OpsException("尚无可检查的成对发行回执。", 409);
        return new(approved.Keys.ToArray(), approved.ToDictionary(entry => entry.Key, entry => entry.Value.Target));
    }

    internal PlanRequest ScheduledRequest(string mode)
    {
        RequireAllowedPolicy(mode);
        if (ObservationRequest() is { } observation) return observation;
        var names = Services.Where(service => mode != "Automatic" || service.AllowAutomatic && service.ImageRollbackCompatible)
            .Select(service => service.Name).ToArray();
        return new(names, new());
    }

    internal void CheckObservationPlan(UpdatePlan plan)
    {
        var approved = ObservedReleaseTargets();
        if (approved == null) return;
        // 通知包含全部组员，缺失、漂移或已停机的成员不能作为一组正常发行来报告。
        if (approved.Count == 0 || plan.Services.Count != approved.Count
            || !plan.Services.Select(service => service.Name).ToHashSet(StringComparer.Ordinal).SetEquals(approved.Keys))
            throw new OpsException("检查计划须包含批准回执中的全部组员。", 409);
        foreach (var service in plan.Services)
        {
            var expected = approved[service.Name];
            if (!service.WasRunning || service.LocalOnly
                || service.TargetImage != expected.Target
                || !expected.Target.EndsWith("@" + service.TargetDigest, StringComparison.Ordinal)
                || (service.OldImageReference != expected.Previous && service.OldImageReference != expected.Target)
                || (!service.Changed && service.OldImageReference != expected.Target))
                throw new OpsException("发行观察组的运行基线、目标摘要或成员状态与批准回执不一致。", 409);
        }
    }

    internal void RequireAllowedPolicy(string mode)
    {
        if (ReleaseObservationOnly && mode is not ("Notify" or "Manual"))
            throw new OpsException("发行组只允许检查通知或手动检查。下载和切换需另行验收业务停写及备份恢复。", 409);
    }

    internal void RequireUpdateMutation()
    {
        // 当前只有摘要核对。排空与一致恢复未形成可维持的门禁时，禁止任何平台更新写入。
        if (ReleaseObservationOnly)
            throw new OpsException("当前只观察成对发行，禁止下载、切换、恢复或启动其它更新器。", 409);
    }
}

public sealed class ReleaseObservationGroup
{
    public string Id { get; set; } = "";
    public string ReleaseId { get; set; } = "";
    public string[] Services { get; set; } = [];
    public Dictionary<string, string> PreviousDigests { get; set; } = new(StringComparer.Ordinal);
    public Dictionary<string, string> Digests { get; set; } = new(StringComparer.Ordinal);
}

public sealed class ServiceSpec
{
    public string Name { get; set; } = "";
    public string Role { get; set; } = "";
    public string Repository { get; set; } = "";
    public string Tag { get; set; } = "latest";
    public string ComposeProject { get; set; } = "";
    public string ComposeService { get; set; } = "";
    public string ComposeDirectory { get; set; } = "";
    public string ReadyUrl { get; set; } = "";
    public string ReadyContains { get; set; } = "";
    public bool RequireDockerHealth { get; set; } = true;
    public bool AllowAutomatic { get; set; }
    public bool ImageRollbackCompatible { get; set; }
    public int StopTimeoutSeconds { get; set; } = 30;
    public int ReadyTimeoutSeconds { get; set; } = 180;
}

public sealed class UpdatePolicy
{
    public string Mode { get; set; } = "Notify";
    public int IntervalSeconds { get; set; } = 3600;
    public string TimeZone { get; set; } = "Asia/Shanghai";
    public int WindowStartHour { get; set; } = 2;
    public int WindowEndHour { get; set; } = 5;
    public DateTimeOffset? LastCheck { get; set; }
    public DateTimeOffset? NextCheck { get; set; }
    public string LastError { get; set; } = "";
    public void Validate()
    {
        if (!new[] { "Manual", "Notify", "Download", "Automatic" }.Contains(Mode) || IntervalSeconds is < 60 or > 604800
            || WindowStartHour is < 0 or > 23 || WindowEndHour is < 0 or > 23)
            throw new OpsException("更新策略参数无效。");
        _ = TimeZoneInfo.FindSystemTimeZoneById(TimeZone);
    }
    public bool InWindow(DateTimeOffset now)
    {
        var hour = TimeZoneInfo.ConvertTime(now, TimeZoneInfo.FindSystemTimeZoneById(TimeZone)).Hour;
        return WindowStartHour == WindowEndHour || (WindowStartHour < WindowEndHour
            ? hour >= WindowStartHour && hour < WindowEndHour : hour >= WindowStartHour || hour < WindowEndHour);
    }
}

public sealed class OpsException(string message, int status = 400) : Exception(message)
{
    public int Status { get; } = status;
}
public static class JsonDefaults
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web) { WriteIndented = false };
}
