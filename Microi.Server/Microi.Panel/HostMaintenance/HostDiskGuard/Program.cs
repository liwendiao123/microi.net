using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microi.HostDiskMaintenance;

try
{
    if (args is ["version"])
    {
        Console.WriteLine("MicroiDiskGuard dotnet protocol=1");
        return 0;
    }
    if (!OperatingSystem.IsLinux() || LinuxHost.UserId() != 0)
        throw new GuardException("宿主磁盘维护需要 Linux root。", 503);
    LinuxHost.Umask(0x3f);
    var command = GuardCommand.Parse(args);
    var state = DiskGuard.StateDirectory;
    var runtime = DiskGuard.RuntimeDirectory;
    var socket = Path.Combine(runtime, "control.sock");
    using var cancellation = new CancellationTokenSource();
    using var terminate = PosixSignalRegistration.Create(PosixSignal.SIGTERM, signal => { signal.Cancel = true; cancellation.Cancel(); });
    using var interrupt = PosixSignalRegistration.Create(PosixSignal.SIGINT, signal => { signal.Cancel = true; cancellation.Cancel(); });

    if (command.Action == "serve")
    {
        LinuxHost.Private(runtime);
        using var serviceLock = LinuxHost.Lock(Path.Combine(runtime, "daemon.lock"));
        var docker = new DockerDiskClient(DiskGuard.DockerSocket);
        // 复用发行安装器使用的宿主 SHA-256 工具，无需为 Unix 控制通道加载 TLS/OpenSSL。
        var sourceHash = NativeHash.FileSha256($"/proc/{Environment.ProcessId}/exe");
        var installer = Path.Combine(runtime, "activation.lock");
        // 安装器在启动验收期间持有锁。服务可验证磁盘与账本，自动清理必须在安装已提交后启用。
        bool MaintenanceAllowed()
        {
            try
            {
                using var activation = LinuxHost.Lock(installer);
                if (LinuxHost.Inspect("/opt/microi-disk-guard/installed.service") is not { Regular: true, Owner: 0 }) return false;
                var installedUnit = File.ReadAllLines("/opt/microi-disk-guard/installed.service");
                return installedUnit.Contains($"ExecStart=/opt/microi-disk-guard/releases/{sourceHash}/microi-disk-guard serve", StringComparer.Ordinal);
            }
            catch (GuardException) { return false; }
            catch (IOException) { return false; }
        }
        var guard = new DiskGuard(state, docker, sourceHash, initialize: true, recover: MaintenanceAllowed());
        await new ControlServer(socket, guard).Run(MaintenanceAllowed, cancellation.Token);
        return 0;
    }
    if (command.Action == "guarded")
    {
        var docker = new DockerDiskClient(DiskGuard.DockerSocket);
        var connected = Json.Object(UnixHttp.Request(socket, TimeSpan.FromSeconds(20), HttpMethod.Get, "/status", control: true, cancellation: cancellation.Token));
        GuardCommand.RequireRuntime(connected, expectedHash: null, requireFresh: true);
        return await new DiskGuard(state, docker, "").Guarded(command.PreflightBody(), command.Child, cancellation.Token);
    }
    if (command.Action == "check-idle")
    {
        LinuxHost.Private(state);
        LinuxHost.RequireNoMutation(Path.Combine(state, "mutation.lock"));
        return 0;
    }

    var (method, path, body) = command.Request();
    var result = Json.Object(UnixHttp.Request(socket, TimeSpan.FromSeconds(20), method, path, body, control: true, cancellation: cancellation.Token));
    if (command.Action is "status" or "ready")
        GuardCommand.RequireRuntime(result, command.Get("--expect-sha256", ""), command.Action == "ready");
    Console.WriteLine(result.ToJsonString());
    return 0;
}
catch (Exception error) when (error is GuardException or IOException or JsonException or FormatException or InvalidOperationException or OverflowException
    or UnauthorizedAccessException or OperationCanceledException or System.ComponentModel.Win32Exception)
{
    Console.Error.WriteLine("Microi：" + DiskGuard.SafeMessage(error));
    return 1;
}

internal sealed class GuardCommand(string action, Dictionary<string, string> options, string[] child)
{
    private static readonly Dictionary<string, string[]> Allowed = new(StringComparer.Ordinal)
    {
        ["serve"] = [], ["status"] = [], ["ready"] = ["--expect-sha256"], ["preview"] = [], ["check-idle"] = [],
        ["run"] = ["--request", "--fingerprint", "--confirm"],
        ["enroll"] = ["--name", "--role", "--expected-repository"],
        ["preflight"] = ["--operation", "--images", "--required-bytes"],
        ["complete"] = ["--operation"], ["guarded"] = ["--operation", "--images", "--required-bytes"],
    };

    internal string Action { get; } = action;
    internal string[] Child { get; } = child;
    internal string Get(string name, string fallback) => options.GetValueOrDefault(name, fallback);
    private string Required(string name) => options.GetValueOrDefault(name)
        ?? throw new GuardException("缺少宿主维护参数 " + name, 400);

    internal static GuardCommand Parse(string[] args)
    {
        if (args.Length == 0 || !Allowed.TryGetValue(args[0], out var allowed))
            throw new GuardException("请选择 serve、status、ready、preview、run、enroll、preflight、complete 或 guarded。", 400);
        var split = Array.IndexOf(args, "--");
        var end = split < 0 ? args.Length : split;
        var child = split < 0 ? [] : args[(split + 1)..];
        if ((args[0] == "guarded") != (child.Length > 0) || (split >= 0 && args[0] != "guarded"))
            throw new GuardException("只有本机 guarded 入口允许在 -- 后指定明确的命令。", 400);
        var values = new Dictionary<string, string>(StringComparer.Ordinal);
        for (var index = 1; index < end; index += 2)
        {
            if (index + 1 >= end || !allowed.Contains(args[index], StringComparer.Ordinal) || !values.TryAdd(args[index], args[index + 1]))
                throw new GuardException("无效或重复的宿主维护参数。", 400);
        }
        return new GuardCommand(args[0], values, child);
    }

    internal static void RequireRuntime(JsonObject response, string? expectedHash, bool requireFresh)
    {
        if (response.Integer("protocol") != 1 || !response.Boolean("volumesNeverDeleted") || response.StringOrEmpty("runtime") != "dotnet"
            || (!string.IsNullOrEmpty(expectedHash) && response.Text("sourceHash") != expectedHash)
            || (requireFresh && (!response.Boolean("monitoringFresh") || response.StringOrEmpty("error").Length != 0)))
            throw new GuardException("宿主磁盘维护运行时或监测状态未通过核验。", 503);
    }

    internal JsonObject PreflightBody() => new()
    {
        ["operationId"] = Required("--operation"), ["images"] = Json.Array(JsonNode.Parse(Get("--images", "[]"))),
        ["requiredBytes"] = long.Parse(Get("--required-bytes", DiskGuard.DefaultRequiredBytes.ToString(CultureInfo.InvariantCulture)), CultureInfo.InvariantCulture),
    };

    internal (HttpMethod Method, string Path, JsonObject? Body) Request() => Action switch
    {
        "status" or "ready" => (HttpMethod.Get, "/status", null),
        "preview" => (HttpMethod.Get, "/preview", null),
        "run" => (HttpMethod.Post, "/run", new JsonObject
        {
            ["requestId"] = Required("--request"), ["fingerprint"] = Required("--fingerprint"), ["confirm"] = Required("--confirm"),
        }),
        "enroll" => (HttpMethod.Post, "/enroll", new JsonObject
        {
            ["name"] = Required("--name"), ["role"] = Required("--role"), ["expectedRepository"] = Get("--expected-repository", ""),
        }),
        "complete" => (HttpMethod.Post, "/complete", new JsonObject
        {
            ["operationId"] = Required("--operation"), ["verifiedContainers"] = new JsonArray(),
        }),
        _ => (HttpMethod.Post, "/preflight", PreflightBody()),
    };
}
