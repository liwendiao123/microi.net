using System.Runtime.CompilerServices;

[assembly: InternalsVisibleTo("Microi.Tests")]
[assembly: InternalsVisibleTo("Microi.Job")]
[assembly: InternalsVisibleTo("Microi.Cache")]
[assembly: InternalsVisibleTo("Microi.net")]
[assembly: InternalsVisibleTo("Microi.net.Api")]
[assembly: InternalsVisibleTo("Microi.Upgrade")]
[assembly: InternalsVisibleTo("Microi.AI")]
[assembly: InternalsVisibleTo("Microi.MCP")]
[assembly: InternalsVisibleTo("Microi.V8Engine")]
[assembly: InternalsVisibleTo("Microi.WorkFlow")]

// SSO 原生注册复用同一凭据事务和一次性证明；不向 V8/HTTP 暴露状态写入器。
[assembly: InternalsVisibleTo("Microi.SSO")]
