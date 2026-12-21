#region << 版 本 注 释 >>
/****************************************************
* 文 件 名：V8Engine_Optimized.cs
* Copyright(c) Microi.net
* CLR 版本:
* 创 建 人：Anderson
* 电子邮箱：973702@qq.com
* 创建日期：
* 文件描述：V8引擎
*******************************************************/
#endregion
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Acornima.Ast;
using Dos.Common;
using Jint;
using Jint.Native;
using Jint.Runtime.Interop;
using Microsoft.Extensions.ObjectPool;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>
    /// V8引擎实现（性能优化版本）
    /// 设计原则：为每个接口创建独立的Engine实例，避免全局变量污染
    /// 通过缓存编译后的脚本来优化性能（官方推荐方案）
    /// </summary>
    public class V8Engine : IV8Engine
    {
        private static readonly bool EnterpriseDirectorySqlPolicyRegistered = EnterpriseDirectorySqlGuard.Register();
        #region 静态字段

        /// <summary>
        /// Dos.Common加密类对象（静态复用）
        /// </summary>
        private static readonly EncryptHelper _encryptHelper = new EncryptHelper();

        /// <summary>
        /// IP辅助类对象（静态复用，避免高并发下重复创建）
        /// </summary>
        private static readonly IPHelper _ipHelper = new IPHelper();
        private static int MaxConcurrentV8Executions => ConfigHelper.GetRuntimeConfigurationInt("V8Limits:MaxConcurrentExecutions", V8ConcurrencyDefaults.Current.Global);
        private static int TenantMaxConcurrentV8Executions => ConfigHelper.GetRuntimeConfigurationInt("V8Limits:TenantMaxConcurrentExecutions", V8ConcurrencyDefaults.Current.Tenant);
        private static int KeyMaxConcurrentV8Executions => ConfigHelper.GetRuntimeConfigurationInt("V8Limits:KeyMaxConcurrentExecutions", V8ConcurrencyDefaults.Current.Key);
        private static int V8ExecutionWaitMilliseconds => ConfigHelper.GetRuntimeConfigurationInt("V8Limits:ExecutionWaitMilliseconds", 1800000);
        private const int MaxPendingV8Executions = 2048;
        private static int _pendingV8Executions;
        private static int PreparedScriptCacheSize => Math.Clamp(
            ConfigHelper.GetRuntimeConfigurationInt("V8Limits:PreparedScriptCacheSize", 1024),
            0,
            4096);
        private static readonly ConcurrentDictionary<string, SemaphoreSlim> V8ExecutionGates = new ConcurrentDictionary<string, SemaphoreSlim>(StringComparer.OrdinalIgnoreCase);
        private static readonly string[] TenantExecutionLimitFields = { "PressV8ExecMax", "PressureV8TenantMaxConcurrentExecutions" };
        private static readonly string[] KeyExecutionLimitFields = { "PressV8KeyExecMax", "PressureV8KeyMaxConcurrentExecutions" };
        private const int MaxInlinePreparedScriptKeyLength = 8192;
        private static readonly ConcurrentDictionary<ScriptCacheKey, PreparedV8Script> PreparedScriptCache = new();
        private static readonly ConcurrentQueue<ScriptCacheKey> PreparedScriptCacheOrder = new();
        private static readonly ConcurrentDictionary<ScriptCacheKey, Lazy<PreparedV8Script>> PendingScriptPreparations = new();
        private static readonly RecentScriptDigest[] RecentLargeScriptDigests = new RecentScriptDigest[32];
        private sealed record RecentScriptDigest(WeakReference<string> Source, string Digest);
        private static readonly Lazy<Options> UnlimitedEngineOptions = new(() =>
        {
            // 持久配置允许不限单次 Jint 预算时，这些选项不携带执行状态，可由新引擎共同使用。
            // 全局对象、Promise、回调与宿主的租户限流仍分别由每次执行创建和管理。
            var options = new Options();
            ConfigureEngineInterop(options);
            options.Constraints.PromiseTimeout = System.Threading.Timeout.InfiniteTimeSpan;
            return options;
        });
        private readonly record struct ScriptCacheKey(string Value, bool Executable, bool IsDigest);
        private readonly record struct PreparedV8Script(Prepared<Script> Script, int LineOffset);
        private static readonly Regex AwaitKeywordRegex = new Regex(@"\bawait\b", RegexOptions.Compiled | RegexOptions.CultureInvariant);

        /// <summary>
        /// 2026-05-01 安全加固：V8 沙箱 CLR 类型黑名单（按命名空间前缀匹配）
        /// 这些 .NET 类型/命名空间禁止在用户脚本中通过 System.XXX 直接访问，
        /// 防止用户编写恶意脚本进行 RCE / 越权 / 反射 / SSRF。
        /// 业务需要这些能力时，应通过受控的 V8.* 扩展对象暴露（如 V8.Http, V8.HDFS 等）。
        /// </summary>
        private static readonly string[] _blockedNamespacePrefixes = new[]
        {
            // 文件系统访问
            "System.IO.",
            // 进程/Win32 服务/性能计数器/事件日志
            "System.Diagnostics.Process",
            "System.Diagnostics.EventLog",
            "System.Diagnostics.PerformanceCounter",
            // 反射和动态加载（绕过沙箱的最快途径）
            "System.Reflection.",
            // 套接字/原生网络（V8.Http 已经是受控通道）
            "System.Net.Sockets.",
            "System.Net.NetworkInformation.",
            // P/Invoke 和非托管互操作
            "System.Runtime.InteropServices.",
            "System.Runtime.Loader.",
            // 注册表和 Win32
            "Microsoft.Win32.",
            // 数据库直连（应使用 V8.Db，由 ORM 控制）
            "System.Data.",
            "Microsoft.Data.",
        };

        /// <summary>
        /// 2026-05-01：完全等于即拦截的危险类型（精确匹配，避免误伤 System.TypeCode 等）
        /// </summary>
        private static readonly HashSet<string> _blockedExactTypes = new HashSet<string>(StringComparer.Ordinal)
        {
            "System.AppDomain",
            "System.Activator",
            "System.Type",                              // 防止 Type.GetType("System.IO.File") 绕过
            "System.RuntimeType",
            "System.RuntimeTypeHandle",
            "System.Environment",                       // 含 Exit/FailFast/SetEnvironmentVariable
            "System.GC",                                // 防止 GC.Collect 等扰乱 GC
            "Dos.ORM.DdlExecutionDiagnostics",           // 仅可信 CLR 观察作用域；嵌套快照同样禁止
            // IoT 的连接/Redis 原子只允许经过 V8.IoT.Send，不能通过 CLR 类型绕过身份与 Key 白名单。
            "Microi.net.IoTCommandRuntime",
            "Microi.net.RedisIoTCommandStore",
            "Microi.net.IIoTCommandStore",
            "Microi.net.IoTCommandClaim",
            "Microi.net.IoTDownlinkPolicy",
            "Microi.net.V8TenantContext",
            "Microi.net.V8TrustedExecutionContext",
            "Microi.net.PasswordFormSubmissionScope",
            "Microi.net.PasswordPreparedCredentialScope",
            "Microi.net.PasswordCredentialMutation",
            "Microi.net.PasswordCredentialStateRuntime",
            "Microi.net.FirstPasswordChangeService",
            // 固定文件任务只能由鉴权控制面入队；不能用 CLR 直调伪造 owner 或认领上下文。
            "Microi.net.PrivateUploadBackgroundTaskService",
            "Microi.net.IPrivateUploadTaskRuntime",
            "Microi.net.PrivateUploadTaskRuntime",
            "Microi.net.BackgroundTaskService",
            "Microi.net.BackgroundTaskStore",
            "Microi.net.V8McpLogic",
            // MCP 来源证明与其宿主写入口均不属于普通 V8 CLR 能力，不能通过手动调用过滤器伪造。
            "Microi.net.McpAdministrativeInvocation",
            "Microi.net.Api.V8McpAuthorizationFilter",
            "Microi.net.CompletedPublicUploadProofProvider",
            "Microi.net.ICompletedPublicUploadProofProvider",
            "Microi.net.ManagedStorageAdmissionRuntime",
            // Storage credentials and native scheduler dispatch are not editable-V8 capabilities.
            "Microi.net.PublicResourceOffloadRuntime",
            "Microi.net.ScheduleJobService",
            "Microi.net.PublicResourceOffloadDbStateStore",
            "Microi.net.IPublicResourceOffloadStateStore",
            "Microi.net.PublicResourceOffloadStateRow",
            "Microi.net.IInstalledPublicBuildOffloadAuthority", "Microi.net.InstalledPublicBuildOffloadAuthority",
            "Microi.net.IPublicSourceObjectStore", "Microi.net.PublicSourceObjectDescriptor", "Microi.net.AliyunPublicSourceObjectStore",
            "Microi.net.IExplicitPublicObjectPolicyStore",
            "Microi.net.GenericPublicResourcePlanner", "Microi.net.GenericPublicResourceDependencies", "Microi.net.PublicResourceChunkPlanner",
            "Microi.net.PublicResourceChunkTransfer", "Microi.net.NativePublicResource", "Microi.net.NativeResourceTrafficBatch",
            "Microi.net.NativeReplicaVerification", "Microi.net.NativePublicResourceChunkReceipt",
            "Microi.net.IManagedStorageAdmissionStore",
            "Microi.net.MongoManagedStorageAdmissionStore",
            "Microi.net.ManagedStorageTicket",
            "Microi.net.ManagedStorageGate",
            "Dos.ORM.CommandExecutionPolicy",
            "Microi.net.EnterpriseDirectoryRuntime",
            "Microi.net.EnterpriseDirectoryStore",
            "Microi.net.EnterpriseDirectorySqlGuard",
        };

        /// <summary>
        /// 2026-05-01：判断指定 MemberInfo 是否属于被禁止的危险 CLR 类型。
        /// 注意：此方法在 Jint 解析每个成员访问时都会被调用，要尽量轻量。
        /// </summary>
        private static bool IsBlockedMember(MemberInfo member)
        {
            if (member == null) return false;
            // 优先用 DeclaringType（如 Process.Start 的 DeclaringType 是 Process）
            // 再退化到 ReflectedType
            var t = member.DeclaringType ?? member.ReflectedType;
            if (t == null) return false;
            // 嵌套类型用根类型判定
            while (t.IsNested && t.DeclaringType != null) t = t.DeclaringType;
            var fullName = t.FullName;
            if (string.IsNullOrEmpty(fullName)) return false;
            if (_blockedExactTypes.Contains(fullName)) return true;
            // 这些 API 会主动脱离 AsyncLocal，导致回调丢失可信租户和存储准入上下文。
            // 只阻止脱离上下文的入口，保留正常 Task.Run、Thread.Start/Sleep 和安全队列调用。
            if (fullName == "System.Threading.ExecutionContext" && member.Name == "SuppressFlow") return true;
            if (fullName == "System.Threading.Thread" && member.Name == "UnsafeStart") return true;
            if (fullName == "System.Threading.ThreadPool"
                && (member.Name == "UnsafeQueueUserWorkItem"
                    || member.Name == "UnsafeQueueNativeOverlapped"
                    || member.Name == "UnsafeRegisterWaitForSingleObject")) return true;

            for (int i = 0; i < _blockedNamespacePrefixes.Length; i++)
            {
                if (fullName.StartsWith(_blockedNamespacePrefixes[i], StringComparison.Ordinal))
                {
                    // ToDataTable 已执行完 ORM 查询。只恢复旧脚本访问内存结果用到的属性，
                    // 连接、命令、反射及其它 System.Data 成员继续走原来的安全过滤。
                    return member is not PropertyInfo property || !(
                        property.DeclaringType == typeof(System.Data.DataTable)
                            && property.Name == nameof(System.Data.DataTable.Rows)
                        || property.DeclaringType == typeof(System.Data.DataRowCollection)
                            && property.Name is nameof(System.Data.DataRowCollection.Count) or "Item"
                        || property.DeclaringType == typeof(System.Data.DataRow)
                            && property.Name is "Item" or nameof(System.Data.DataRow.ItemArray));
                }
            }
            return false;
        }

        private static int ReadTenantLimit(string osClient, int globalLimit, params string[] fieldNames)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(osClient)
                    || !OsClientExtend.ClientList.TryGetValue(osClient.Trim(), out var client)
                    || client?.OsClientModel == null
                    || fieldNames == null)
                {
                    return globalLimit;
                }

                foreach (var fieldName in fieldNames)
                {
                    if (int.TryParse(client.OsClientModel[fieldName]?.ToString(), out var tenantLimit)
                        && tenantLimit > 0
                        && tenantLimit < globalLimit)
                    {
                        return tenantLimit;
                    }
                }
            }
            catch
            {
            }

            return globalLimit;
        }

        internal static async ValueTask<V8ExecutionLease> TryAcquireV8ExecutionLease(
            string osClient, string apiEngineKey, string eventName, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var isNestedExecution = MicroiV8ExecutionScope.IsActive;
            osClient = string.IsNullOrWhiteSpace(osClient) ? "__unknown__" : osClient.Trim();
            var key = string.IsNullOrWhiteSpace(apiEngineKey) ? eventName?.Trim() : apiEngineKey.Trim();
            var lease = new V8ExecutionLease();
            if (!string.IsNullOrEmpty(key)
                && !(isNestedExecution && MicroiV8ExecutionScope.ContainsEngineKey(osClient, key)))
            {
                lease.AddGate($"v8:key:{osClient}:{key}", ReadTenantLimit(osClient, KeyMaxConcurrentV8Executions, KeyExecutionLimitFields));
            }
            if (!isNestedExecution)
            {
                lease.AddGate($"v8:tenant:{osClient}", ReadTenantLimit(osClient, TenantMaxConcurrentV8Executions, TenantExecutionLimitFields));
                lease.AddGate("v8:global", MaxConcurrentV8Executions);
            }

            if (lease.TryEnter())
            {
                return lease;
            }

            // 排队只占待执行名额。拿不到任一配额时归还其余槽位，避免热点接口占满共享容量。
            var pending = Interlocked.Increment(ref _pendingV8Executions);
            try
            {
                if (pending > MaxPendingV8Executions)
                {
                    return null;
                }

                var started = Stopwatch.GetTimestamp();
                var waitBudget = TimeSpan.FromMilliseconds(V8ExecutionWaitMilliseconds);
                do
                {
                    var remaining = waitBudget - Stopwatch.GetElapsedTime(started);
                    if (remaining <= TimeSpan.Zero
                        || !await lease.WaitForAvailableGate(remaining, cancellationToken).ConfigureAwait(false))
                    {
                        return null;
                    }
                } while (!lease.TryEnterAfterWait(cancellationToken));

                return lease;
            }
            finally
            {
                Interlocked.Decrement(ref _pendingV8Executions);
            }
        }

        internal static DosResult<V8EngineParam> ExecutionQueueUnavailable()
        {
            return new DosResult<V8EngineParam>(
                0, null, "系统繁忙，V8 引擎执行队列已满，请稍后重试。",
                new
                {
                    V8Limit = new
                    {
                        Code = "V8_EXECUTION_QUEUE_TIMEOUT",
                        LimitType = "ConcurrencyQueue",
                        WaitMilliseconds = V8ExecutionWaitMilliseconds,
                        IsNestedExecution = MicroiV8ExecutionScope.IsActive
                    }
                });
        }

        internal sealed class V8ExecutionLease : IDisposable
        {
            private readonly List<SemaphoreSlim> _gates = new(3);
            private int _unavailable;
            private bool _entered;

            internal void AddGate(string key, int limit)
            {
                _gates.Add(V8ExecutionGates.GetOrAdd($"{key}:limit:{limit}",
                    static (_, capacity) => new SemaphoreSlim(capacity, capacity), limit));
            }

            internal bool TryEnter() => TryEnter(-1, default);

            internal bool TryEnterAfterWait(CancellationToken cancellationToken) =>
                TryEnter(_unavailable, cancellationToken);

            private bool TryEnter(int reserved, CancellationToken cancellationToken)
            {
                var acquired = 0;
                try
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    for (; acquired < _gates.Count; acquired++)
                    {
                        if (acquired != reserved && !_gates[acquired].Wait(0))
                        {
                            _unavailable = acquired;
                            return false;
                        }
                    }
                    return _entered = true;
                }
                finally
                {
                    if (!_entered)
                    {
                        Release(acquired);
                        if (reserved >= acquired) _gates[reserved].Release();
                    }
                }
            }

            // 被唤醒的请求保留刚取得的一格再抢占其余配额，让该格直接进入执行。
            internal Task<bool> WaitForAvailableGate(TimeSpan remaining, CancellationToken cancellationToken) =>
                _gates[_unavailable].WaitAsync(remaining, cancellationToken);

            public void Dispose()
            {
                if (!_entered) return;
                _entered = false;
                Release(_gates.Count);
            }

            private void Release(int acquired)
            {
                for (var index = acquired - 1; index >= 0; index--) _gates[index].Release();
            }
        }

        /// <summary>
        /// 2026-05-01：共享的安全 TypeResolver，避免每个 Engine 重复构造和缓存失效。
        /// MemberFilter 是 Jint 在解析每个 CLR 成员时都会调用的过滤器。
        /// 该 Resolver 持有内部缓存，按官方建议跨 Engine 复用以提升性能。
        /// </summary>
        private static readonly TypeResolver _safeTypeResolver = new TypeResolver
        {
            MemberFilter = m => !IsBlockedMember(m)
        };

        // Jint 会通过接口回退暴露宿主方法，DeclaringType 可能不是上方被禁的具体类型。
        // 包装前拒绝精确宿主对象，既防诊断作用域 Dispose，也防 MCP 授权过滤器被脚本重入。
        // MCP 属于上层程序集，此处只识别固定类型名，不反向引用或开放任意类型规则。
        private sealed class DdlDiagnosticsObjectConverter : IObjectConverter
        {
            public bool TryConvert(Engine engine, object value, out JsValue result)
            {
                result = JsValue.Undefined;
                return value is Dos.ORM.DdlExecutionDiagnostics
                    || value is Dos.ORM.DdlExecutionDiagnostics.EventSnapshot
                    || value?.GetType().FullName == "Microi.net.Api.V8McpAuthorizationFilter";
            }
        }
        private static readonly DdlDiagnosticsObjectConverter DdlDiagnosticsConverter = new();
        private static readonly V8ExternalDatabaseDiagnostics.TaskRejectionConverter TaskRejectionConverter = new();

        #endregion

        #region Engine创建
        /// <summary>
        /// 创建新的Engine实例
        /// 注意：每个Engine实例都是独立的，不会有全局变量污染
        /// </summary>
        public Engine CreateEngine(CreateV8EngineParam createV8EngineParam = null)
        {
            if(createV8EngineParam == null)
            {
                createV8EngineParam = new CreateV8EngineParam();
            }
            createV8EngineParam.Normalize();
            var engine = createV8EngineParam.UnlimitedRuntime
                ? new Engine(UnlimitedEngineOptions.Value)
                : CreateBoundedEngine(createV8EngineParam);
            // 日期函数必须早于系统设置应用和自定义全局 V8，保证旧库安装器也能启动。
            GlobalFunctionRegistry.InstallBootstrap(engine);
            return engine;
        }

        private static Engine CreateBoundedEngine(CreateV8EngineParam parameter)
        {
            var isNestedExecution = MicroiV8ExecutionScope.IsActive;
            return new Engine(options =>
            {
                // ExecutionObservation records boundaries; its background publisher refreshes
                // EventPipe identities. A custom Constraint forces Jint's per-statement path.
                options.TimeoutInterval(TimeSpan.FromSeconds(parameter.Timeout))
                       .MaxStatements(parameter.MaxStatements)
                       .LimitRecursion(parameter.LimitRecursion);

                // Jint 原生内存约束按“当前线程自 Reset 后的累计分配量”计数。
                // 嵌套接口引擎如果直接复用这一口径，子引擎的所有分配会被每个
                // 父引擎重复计费。启用隔离后，每个 Engine 使用独立约束；根层
                // 额外保留较高的调用树总预算，防止通过嵌套绕过整体保护。
                if (parameter.ResidentMemoryGuardOnly)
                {
                    // Only the server-side trusted marketplace-import policy can set
                    // this flag. ProcessMemoryGuardService remains authoritative and
                    // uses container-aware resident memory: 95% stops new requests,
                    // 98% triggers bounded shutdown. Jint's cumulative allocation
                    // counter is intentionally omitted because reclaimed per-file
                    // buffers would otherwise be charged forever within the slice.
                }
                else if (parameter.IsolateNestedApiMemory)
                {
                    options.Constraint(new MicroiV8MemoryConstraint(
                        checked((long)parameter.LimitMemory * 1024L * 1024L)));
                    if (!isNestedExecution)
                    {
                        options.Constraint(new MicroiV8CallTreeMemoryConstraint(
                            checked((long)parameter.CallTreeLimitMemory * 1024L * 1024L)));
                    }
                }
                else
                {
                    // 必须先提升为 long；2048MB * 1024 * 1024 若按 int 计算会溢出。
                    options.LimitMemory(checked((long)parameter.LimitMemory * 1024L * 1024L));
                }

                ConfigureEngineInterop(options);
                // 执行和 Promise 等待共享同一配置的时长。
                options.Constraints.PromiseTimeout = TimeSpan.FromSeconds(parameter.Timeout);
            });
        }

        private static void ConfigureEngineInterop(Options options)
        {
            options.AllowClr();
            // 类型黑名单与反射限制适用于所有执行模式，保护宿主文件、进程及租户边界。
            options.SetTypeResolver(_safeTypeResolver);
            options.AddObjectConverter(DdlDiagnosticsConverter);
            options.AddObjectConverter(TaskRejectionConverter, typeof(Exception));
            options.Interop.AllowGetType = false;
            options.Interop.AllowSystemReflection = false;

            // 保持历史 CLR 数组快照语义，避免脚本写回宿主数组或重读到旧包装器。
            options.Interop.ArrayConversion = ArrayConversionMode.Copy;
            options.Interop.CacheRecentObjectWrappers = false;
            options.ExperimentalFeatures = Jint.ExperimentalFeature.TaskInterop;

            // CLR 异常继续转换为 JavaScript 错误，可通过既有 try-catch 处理。
            options.CatchClrExceptions(_ => true);
            options.DecorateClrExceptionErrors(V8ExternalDatabaseDiagnostics.DecorateClrError);
        }
        /// <summary>
        /// 归还Engine（实现接口方法）
        /// 由于使用的是独立Engine而非对象池，此方法负责释放资源
        /// </summary>
        public void ReturnEngine(Engine engine)
        {
            if (engine != null)
            {
                try
                {
                    engine.Dispose();
                }
                catch
                {
                    // 忽略清理失败
                }
            }
        }

        #endregion

        #region V8引擎参数初始化

        /// <summary>
        /// 初始化V8引擎可访问内置对象
        /// </summary>
        private void V8EngineParamInit(V8EngineParam v8EngineParam)
        {
            if (v8EngineParam.ApiEngine == null)
            {
                v8EngineParam.ApiEngine = MicroiEngine.ApiEngine;
            }
            v8EngineParam.FormEngine = MicroiEngine.FormEngine;
            v8EngineParam.DataSourceEngine = MicroiEngine.DataSource;
            v8EngineParam.ModuleEngine = MicroiEngine.ModuleEngine;
            v8EngineParam.EncryptHelper = _encryptHelper;
            v8EngineParam.IPHelper = _ipHelper;
            v8EngineParam.Http = MicroiEngine.Http;
            v8EngineParam.Method = MicroiEngine.V8Method;
            v8EngineParam.Stream = ApiEngineStreamContext.Current;
            v8EngineParam.Notification = new V8Notification(v8EngineParam.OsClient);
            v8EngineParam.Cache = new V8TenantCache(
                v8EngineParam.OsClient,
                MicroiEngine.CacheTenant.Cache(v8EngineParam.OsClient));
            v8EngineParam.Spider = MicroiEngine.Spider;
            InitializeTenantIdentityFacades(v8EngineParam, MicroiEngine.GetService<IV8TenantAiFactory>());
            v8EngineParam.Vision = new V8TenantVision(v8EngineParam.OsClient);
            v8EngineParam.Office = MicroiEngine.Office;
            v8EngineParam.MongoDb = MicroiEngine.MongoDB;
            v8EngineParam.MQ = MicroiEngine.MQ;
            v8EngineParam.HDFS = new V8TenantHDFS(v8EngineParam.OsClient);
            v8EngineParam.WFEngine = MicroiEngine.WFEngine;
            v8EngineParam.TranslateEngine = MicroiEngine.Translate;
            var runtimeClientModel = OsClientExtend.GetClient(v8EngineParam.OsClient)?.OsClientModel;
            var safeClientModel = TenantConfigurationSecurity.CreateV8Projection(runtimeClientModel);
            v8EngineParam.OsClientModel = safeClientModel;
            v8EngineParam.ClientModel = safeClientModel.DeepClone();
            v8EngineParam.SysConfig = TenantConfigurationSecurity.CreateV8SysConfigProjection(
                v8EngineParam.SysConfig,
                v8EngineParam.OsClient);
            v8EngineParam.HttpContext = DiyHttpContext.Current;
        }

        /// <summary>
        /// 从可信执行身份创建 OCR 和 AI 代理；匿名系统配置也必须能完成这一步初始化。
        /// </summary>
        internal static void InitializeTenantIdentityFacades(V8EngineParam parameter, IV8TenantAiFactory aiFactory)
        {
            // CurrentUser 只取可信执行上下文；先消除 dynamic 绑定，再规范成对象。
            // 匿名仍为空对象，不补授权字段；保留原 JObject 的数值/嵌套类型，非法标量或数组直接拒绝。
            object currentUserValue = parameter.CurrentUser;
            JObject currentUser = currentUserValue as JObject
                ?? (currentUserValue == null ? new JObject() : JObject.FromObject(currentUserValue));
            parameter.OCR = new V8TenantOcr(parameter.OsClient, currentUser,
                parameter.ExternalCancellationToken);
            parameter.AI = aiFactory.Create(parameter.OsClient, currentUser);
        }

        #endregion

        #region Run方法（性能优化版本）

        private static PreparedV8Script GetPreparedScript(string code, bool executable)
        {
            code ??= string.Empty;
            var cacheSize = PreparedScriptCacheSize;
            if (cacheSize <= 0)
            {
                return PrepareScript(code, executable);
            }

            // 热路径直接查找短源码。长脚本仍以摘要作为键，限制缓存为键额外保留的文本量。
            var isDigest = code.Length > MaxInlinePreparedScriptKeyLength;
            var key = new ScriptCacheKey(isDigest ? GetLargeScriptDigest(code) : code, executable, isDigest);
            if (PreparedScriptCache.TryGetValue(key, out var cached))
            {
                return cached;
            }

            // 冷启动或脚本保存后的同一批请求只解析一次。每个请求仍使用自己的 Engine。
            var pending = PendingScriptPreparations.GetOrAdd(key, static (scriptKey, source) =>
                new Lazy<PreparedV8Script>(() => PrepareAndCacheScript(scriptKey, source.Code, source.CacheSize)),
                (Code: code, CacheSize: cacheSize));
            try
            {
                return pending.Value;
            }
            finally
            {
                // 无效脚本保持原有的语法错误，失败的解析不会留在缓存中。
                PendingScriptPreparations.TryRemove(new KeyValuePair<ScriptCacheKey, Lazy<PreparedV8Script>>(key, pending));
            }
        }

        private static PreparedV8Script PrepareAndCacheScript(ScriptCacheKey key, string code, int cacheSize)
        {
            // 另一个请求可能在本次未命中到登记解析之间已经填充了缓存。
            if (PreparedScriptCache.TryGetValue(key, out var cached))
            {
                return cached;
            }

            // 只缓存 Prepared AST 和行偏移。全局同步脚本使用独立键，保留原有的解析规则。
            var prepared = PrepareScript(code, key.Executable);
            if (!PreparedScriptCache.TryAdd(key, prepared))
            {
                return prepared;
            }

            PreparedScriptCacheOrder.Enqueue(key);
            while (PreparedScriptCache.Count > cacheSize
                   && PreparedScriptCacheOrder.TryDequeue(out var oldest))
            {
                PreparedScriptCache.TryRemove(oldest, out _);
            }
            return prepared;
        }

        private static string GetLargeScriptDigest(string code)
        {
            // 元数据快照可能重复持有同一个不可变脚本文本。仅在引用完全一致时复用原摘要；
            // 固定数量的弱引用不延长源码或 AST 的生命周期，位置冲突只会触发重新计算。
            var slot = (int)((uint)RuntimeHelpers.GetHashCode(code) % (uint)RecentLargeScriptDigests.Length);
            var recent = Volatile.Read(ref RecentLargeScriptDigests[slot]);
            if (recent != null && recent.Source.TryGetTarget(out var source) && ReferenceEquals(source, code))
                return recent.Digest;

            var digest = Convert.ToHexString(SHA256.HashData(MemoryMarshal.AsBytes(code.AsSpan())));
            Volatile.Write(ref RecentLargeScriptDigests[slot], new RecentScriptDigest(new WeakReference<string>(code), digest));
            return digest;
        }

        internal static Prepared<Script> PrepareExecutableScript(string code)
            => PrepareExecutableScript(code, out _);

        private static PreparedV8Script PrepareScript(string code, bool executable)
        {
            try
            {
                return new PreparedV8Script(Engine.PrepareScript(code, V8ExternalDatabaseDiagnostics.ScriptSource), 0);
            }
            catch (ScriptPreparationException) when (executable && AwaitKeywordRegex.IsMatch(code))
            {
                // 顶层 await 不是普通 Script 语法；仅在原脚本无法解析且确实含 await 时包装，
                // 避免旧版仅靠 Contains("async ") 导致注释/字符串误判。
                var wrapped = string.Concat("(async function() {\n", code, "\n})()");
                return new PreparedV8Script(Engine.PrepareScript(wrapped, V8ExternalDatabaseDiagnostics.ScriptSource), 1);
            }
        }

        internal static Prepared<Script> PrepareExecutableScript(string code, out int lineOffset)
        {
            var prepared = GetPreparedScript(code, executable: true);
            lineOffset = prepared.LineOffset;
            return prepared.Script;
        }

        private static void ApplySyncEvaluationResult(V8EngineParam param, JsValue engineResult)
        {
            // An IIFE that only assigns V8.Result completes with JavaScript undefined.
            // Jint's Undefined.ToObject() is non-null, so treating it as a real return
            // value overwrites the explicit V8.Result and the HTTP response becomes null.
            // Keep the synchronous path aligned with EvaluateAsync below: only a concrete
            // completion value may replace the result explicitly assigned by the script.
            if (engineResult.IsNull() || engineResult.IsUndefined())
            {
                return;
            }

            var result = engineResult.ToObject();
            if (result?.GetType().Name != "Func`3")
            {
                param.Result = result;
            }
        }

        private static CancellationTokenSource CreateExecutionCancellation(
            V8EngineParam param,
            bool unlimitedRuntime,
            out CancellationToken token)
        {
            var requestToken = param?.HttpContext?.RequestAborted ?? CancellationToken.None;
            var externalToken = param?.ExternalCancellationToken ?? CancellationToken.None;
            var singleToken = !requestToken.CanBeCanceled || !externalToken.CanBeCanceled || requestToken == externalToken;
            if (unlimitedRuntime && singleToken)
            {
                // 无脚本超时且只有一个取消信号时直接使用原 Token，避免请求在同一来源上重复注册。
                token = externalToken.CanBeCanceled ? externalToken : requestToken;
                return null;
            }

            var cancellation = singleToken
                ? CancellationTokenSource.CreateLinkedTokenSource(externalToken.CanBeCanceled ? externalToken : requestToken)
                : CancellationTokenSource.CreateLinkedTokenSource(requestToken, externalToken);
            if (!unlimitedRuntime)
            {
                var timeoutSeconds = (param?.Timeout ?? 0) > 0
                    ? param.Timeout.Value
                    : new CreateV8EngineParam().Timeout;
                cancellation.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
            }
            token = cancellation.Token;
            return cancellation;
        }

        private static bool ExceptionChainContains(Exception exception, params string[] typeNames)
        {
            while (exception != null)
            {
                var typeName = exception.GetType().Name;
                if (typeNames.Any(item => string.Equals(item, typeName, StringComparison.Ordinal)))
                {
                    return true;
                }
                exception = exception.InnerException;
            }
            return false;
        }

        private static MicroiV8MemoryLimitExceededException FindMicroiMemoryException(Exception exception)
        {
            while (exception != null)
            {
                if (exception is MicroiV8MemoryLimitExceededException memoryException)
                {
                    return memoryException;
                }
                exception = exception.InnerException;
            }
            return null;
        }

        private static V8LimitDiagnostic BuildLimitDiagnostic(
            V8EngineParam param,
            Exception exception,
            string effectiveMessage)
        {
            var limits = param?.Limits ?? new V8ExecutionLimitInfo
            {
                TimeoutSeconds = param?.Timeout ?? CreateV8EngineParam.DefaultTimeout,
                MaxStatements = CreateV8EngineParam.DefaultMaxStatements,
                LimitMemoryMB = CreateV8EngineParam.DefaultLimitMemory,
                CallTreeLimitMemoryMB = CreateV8EngineParam.DefaultCallTreeLimitMemory,
                LimitRecursion = CreateV8EngineParam.DefaultLimitRecursion,
                NestedApiDepthLimit = CreateV8EngineParam.DefaultNestedApiDepth,
                IsolateNestedApiMemory = CreateV8EngineParam.DefaultIsolateNestedApiMemory
            };
            var memoryException = FindMicroiMemoryException(exception);
            var isNativeMemoryLimit = ExceptionChainContains(exception, "MemoryLimitExceededException")
                                      || (effectiveMessage?.IndexOf("limited to", StringComparison.OrdinalIgnoreCase) >= 0
                                          && effectiveMessage.IndexOf("allocated", StringComparison.OrdinalIgnoreCase) >= 0);
            var diagnostic = new V8LimitDiagnostic
            {
                RootExecutionId = MicroiV8ExecutionScope.RootExecutionId,
                CurrentDepth = limits.CurrentDepth,
                CallPath = MicroiV8ExecutionScope.GetCallPath(),
                IsBackgroundTask = limits.IsBackgroundTask,
                MemoryAccounting = limits.MemoryAccounting
            };

            if (memoryException != null)
            {
                var isCallTreeMemoryLimit = memoryException
                                            is MicroiV8CallTreeMemoryLimitExceededException;
                diagnostic.Code = isCallTreeMemoryLimit
                    ? "V8_CALL_TREE_MEMORY_LIMIT"
                    : "V8_MEMORY_LIMIT";
                diagnostic.LimitType = isCallTreeMemoryLimit
                    ? "CallTreeAllocatedMemory"
                    : "PerEngineAllocatedMemory";
                diagnostic.Limit = isCallTreeMemoryLimit
                    ? limits.CallTreeLimitMemoryMB
                    : limits.LimitMemoryMB;
                diagnostic.Unit = "MB cumulative allocated bytes";
                diagnostic.Observed = Math.Round(memoryException.AllocatedBytes / 1024d / 1024d, 2);
                diagnostic.Advice = isCallTreeMemoryLimit
                    ? "整棵嵌套调用树累计分配量已超限。检查循环调用、过深编排或返回大对象；后台任务应缩小片段并通过 Checkpoint 续跑。"
                    : limits.IsBackgroundTask
                        ? "这是当前后台任务片段的累计分配量，不是实时占用内存。请缩小单片批次并返回 HasMore/Checkpoint 续跑。"
                        : "这是本层脚本的累计分配量，不是实时占用内存。请减少整表加载、重复 JSON 转换和大数组复制；长任务改为后台分片，或在接口引擎中开启【V8无运行限制】。";
                return diagnostic;
            }

            if (isNativeMemoryLimit)
            {
                diagnostic.Code = limits.IsolateNestedApiMemory
                    ? "V8_CALL_TREE_MEMORY_LIMIT"
                    : "V8_MEMORY_LIMIT";
                diagnostic.LimitType = limits.IsolateNestedApiMemory
                    ? "CallTreeAllocatedMemory"
                    : "AllocatedMemory";
                diagnostic.Limit = limits.IsolateNestedApiMemory
                    ? limits.CallTreeLimitMemoryMB
                    : limits.LimitMemoryMB;
                diagnostic.Unit = "MB cumulative allocated bytes";
                diagnostic.Advice = limits.IsolateNestedApiMemory
                    ? "整棵嵌套调用树累计分配量已超限。检查循环调用、过深编排或返回大对象；后台任务应缩小片段并通过 Checkpoint 续跑。"
                    : "累计分配量已超限；该值不是实时堆占用。建议启用嵌套预算隔离并将长任务分片。";
                return diagnostic;
            }

            if (ExceptionChainContains(exception, "StatementsCountOverflowException"))
            {
                diagnostic.Code = "V8_STATEMENTS_LIMIT";
                diagnostic.LimitType = "MaxStatements";
                diagnostic.Limit = limits.MaxStatements;
                diagnostic.Unit = "JavaScript statements";
                diagnostic.Advice = limits.IsBackgroundTask
                    ? "当前片段执行语句过多，请减少每片处理数量并保存 Checkpoint。"
                    : "检查无界循环，并将大批量循环改为后台任务分片。";
                return diagnostic;
            }

            if (ExceptionChainContains(exception, "RecursionDepthOverflowException"))
            {
                diagnostic.Code = "V8_RECURSION_LIMIT";
                diagnostic.LimitType = "JavaScriptRecursion";
                diagnostic.Limit = limits.LimitRecursion;
                diagnostic.Unit = "JavaScript call frames";
                diagnostic.Advice = "该限制针对单个脚本函数递归，不等同于接口引擎嵌套层数；请检查递归终止条件或改为迭代。";
                return diagnostic;
            }

            if (ExceptionChainContains(
                    exception,
                    "TimeoutException",
                    "ExecutionCanceledException",
                    "TaskCanceledException",
                    "OperationCanceledException"))
            {
                diagnostic.Code = "V8_TIMEOUT";
                diagnostic.LimitType = "Timeout";
                diagnostic.Limit = limits.TimeoutSeconds;
                diagnostic.Unit = "seconds per execution slice";
                diagnostic.Advice = limits.IsBackgroundTask
                    ? "后台任务总时长可以超过该值，但单个执行片段不能。请在超时前返回 HasMore/Checkpoint，由 Worker 续跑下一片。"
                    : "不要用一个 HTTP 请求承载超长业务；改用持久化后台任务并按片段续跑。";
                return diagnostic;
            }

            return null;
        }

        private sealed class V8LimitDiagnostic
        {
            public string Code { get; set; }
            public string LimitType { get; set; }
            public double Limit { get; set; }
            public string Unit { get; set; }
            public double? Observed { get; set; }
            public string Advice { get; set; }
            public string RootExecutionId { get; set; }
            public int CurrentDepth { get; set; }
            public IReadOnlyList<string> CallPath { get; set; }
            public bool IsBackgroundTask { get; set; }
            public string MemoryAccounting { get; set; }
        }

        /// <summary>
        /// 执行V8引擎代码（已优化：独立Engine+脚本缓存+热路径检测）
        /// </summary>
        public Task<DosResult<V8EngineParam>> Run(V8EngineParam param) => RunWithLease(param, null);

        // 接口引擎同时运行租户全局代码和接口代码。可信调用方持有同一租约直至事务收尾。
        internal async Task<DosResult<V8EngineParam>> RunWithLease(V8EngineParam param, V8ExecutionLease admission)
        {
            // V8 参数会暴露给业务脚本。诊断始终使用执行前的租户和脚本标识，避免写入另一租户或归因到其它资源。
            var diagnosticTenant = param?.OsClient;
            var diagnosticApiKey = param?.ApiEngineKey;
            var diagnosticEvent = param?.EventName;
            var diagnosticScript = param?.DiagnosticResourceKey ?? diagnosticApiKey ?? diagnosticEvent;
            var diagnosticDatabases = param?.Dbs;
            string observationTable = "";
            try { observationTable = DynamicHelper.GetDynamicStringValue(param?.TableModel, "Name"); } catch { }
            using var observationActivity = MicroiTraceContext.StartActivity("Microi.V8");
            using var observation = ExecutionObservation.Enter("V8", diagnosticScript,
                diagnosticTenant, observationTable, diagnosticEvent, param?.V8Code);
            Engine engine = null;
            bool isNewEngine = false;
            V8ExecutionLease executionLease = null;
            JintHostEnvironment hostEnvironment = null;
            IDisposable executionScope = null;
            var parentMemoryExclusion = MicroiV8ExecutionScope.PauseCurrentExclusiveMemory();
            Script executingScript = null;
            var scriptLineOffset = 0;
            // V8 租户隔离：进入 V8 执行上下文，非主库租户的 V8 代码将被禁止跨租户访问
            IDisposable tenantScope = null;
            IDisposable passwordFormScope = null;
            try
            {
                var isNestedExecution = MicroiV8ExecutionScope.IsActive;
                var requestedDepth = MicroiV8ExecutionScope.Depth + 1;
                var depthLimit = param?.Limits?.NestedApiDepthLimit > 0
                    ? param.Limits.NestedApiDepthLimit
                    : CreateV8EngineParam.DefaultNestedApiDepth;
                depthLimit = Math.Max(1, Math.Min(depthLimit, CreateV8EngineParam.MaxNestedApiDepth));
                if (requestedDepth > depthLimit)
                {
                    var callPath = MicroiV8ExecutionScope.GetCallPath(
                        !string.IsNullOrWhiteSpace(param?.ApiEngineKey) ? param.ApiEngineKey : param?.EventName);
                    return new DosResult<V8EngineParam>(
                        0,
                        null,
                        $"V8嵌套调用深度已达到上限 {depthLimit} 层，请检查循环调用或拆分业务编排。",
                        new
                        {
                            V8Limit = new
                            {
                                Code = "V8_NESTED_DEPTH_LIMIT",
                                LimitType = "NestedApiDepth",
                                Limit = depthLimit,
                                Current = requestedDepth,
                                CallPath = callPath
                            }
                        });
                }

                if (admission == null)
                {
                    executionLease = await TryAcquireV8ExecutionLease(param?.OsClient, param?.ApiEngineKey,
                        param?.EventName, param?.ExternalCancellationToken ?? CancellationToken.None);
                    if (executionLease == null) return ExecutionQueueUnavailable();
                }
                var aiApplicationUserId = param?.Param?["UserId"]?.ToString();
                tenantScope = V8TenantContext.Enter(
                    param.OsClient,
                    param.ApiEngineKey,
                    param.EventName,
                    param.DbTrans,
                    aiApplicationUserId);
                passwordFormScope = PasswordFormSubmissionScope.Enter(param);
                V8EngineParamInit(param);

                // ========== 判断Engine来源 ==========
                // 如果调用者传入了自定义Engine，使用传入的
                // 否则创建新的独立Engine实例
                if (param.Engine == null)
                {
                    engine = CreateEngine();
                    isNewEngine = true;
                }
                else
                {
                    engine = param.Engine;
                    isNewEngine = false;
                }

                var memoryConstraint = engine.Constraints.Find<MicroiV8MemoryConstraint>();
                var callTreeMemoryConstraint = engine.Constraints
                    .Find<MicroiV8CallTreeMemoryConstraint>();
                if (param.Limits == null)
                {
                    var defaults = new CreateV8EngineParam();
                    defaults.Normalize();
                    param.Limits = new V8ExecutionLimitInfo
                    {
                        TimeoutSeconds = param.Timeout ?? defaults.Timeout,
                        MaxStatements = defaults.MaxStatements,
                        LimitMemoryMB = defaults.LimitMemory,
                        CallTreeLimitMemoryMB = defaults.CallTreeLimitMemory,
                        LimitRecursion = defaults.LimitRecursion,
                        NestedApiDepthLimit = defaults.NestedApiDepth,
                        IsolateNestedApiMemory = defaults.IsolateNestedApiMemory
                    };
                }
                param.Limits.CurrentDepth = requestedDepth;
                // Capture the server-computed capability before exposing V8.Limits
                // to JavaScript. Script code cannot elevate itself by mutating the
                // diagnostic object while timers/promises are being drained.
                var unlimitedRuntime = param.Limits.UnlimitedRuntime;
                executionScope = MicroiV8ExecutionScope.Enter(
                    param.OsClient,
                    !string.IsNullOrWhiteSpace(param.ApiEngineKey) ? param.ApiEngineKey : param.EventName,
                    memoryConstraint,
                    callTreeMemoryConstraint,
                    param.ExternalCancellationToken);

                engine.SetValue("V8", V8ScriptParameterBinding.Bind(engine, param));
                var tenantExecution = V8TenantContext.Current;
                tenantExecution.ExternalDatabases = diagnosticDatabases;
                tenantExecution.ScriptEngine = engine;

                // 注入所有已注册的扩展对象（Alipay、WeChat 等）
                // 扩展注册由 Microi.V8Engine 在 V8BuiltInExtensions 中管理
                MicroiEngine.GetService<IV8ExtensionInjector>().InjectAll(engine);

                // 注入宿主环境API
                hostEnvironment = new JintHostEnvironment();
                hostEnvironment.InjectTo(engine, param);

                // Jint 的 MemoryLimitConstraint 统计的是当前线程自上次 Reset 起的
                // 累计分配量，而不是实时存活堆。Engine 在 ApiEngine 中会先创建，
                // 随后还要构造 V8 参数、注入扩展及宿主对象；这些平台准备工作不应
                // 消耗用户脚本的内存预算。全局 V8 与接口 V8 会分别进入 Run，因此
                // 每个执行阶段各自获得完整预算，同时脚本及其 CLR 调用仍受限制。
                engine.Constraints.Reset();

                // 同步执行路径
                if (param.SyncRun == true)
                {
                    var prepared = GetPreparedScript(param.V8Code, executable: false).Script;
                    executingScript = prepared.Program;
                    var engineResult = engine.Evaluate(prepared);
                    if (param.V8Code.Contains("return "))
                    {
                        ApplySyncEvaluationResult(param, engineResult);
                    }
                    using (var executionCancellation = CreateExecutionCancellation(param, unlimitedRuntime, out var cancellationToken))
                    {
                        await hostEnvironment
                            .DrainTimersAsync(engine, cancellationToken)
                            .ConfigureAwait(false);
                    }
                    param.SyncRun = null;
                    return new DosResult<V8EngineParam>(1, param);
                }
                else
                {
                    // 4.6+ 的 EvaluateAsync 会非阻塞地等待 Promise；Prepared<Script> 避免每次重复解析。
                    // 同步脚本也可走此路径，若结果不是 Promise 会立即完成。
                    using var executionCancellation = CreateExecutionCancellation(param, unlimitedRuntime, out var cancellationToken);
                    var preparedScript = PrepareExecutableScript(param.V8Code, out scriptLineOffset);
                    executingScript = preparedScript.Program;
                    var evaluateResult = await engine
                        .EvaluateAsync(preparedScript, cancellationToken)
                        .ConfigureAwait(false);

                    if (!evaluateResult.IsNull() && !evaluateResult.IsUndefined())
                    {
                        param.Result = evaluateResult.ToObject();
                    }

                    // setTimeout 是请求作用域调度：所有回调都在当前 Engine 上串行执行，
                    // 完成后才释放 Engine，杜绝跨线程访问及引擎释放后的回调。
                    await hostEnvironment
                        .DrainTimersAsync(engine, cancellationToken)
                        .ConfigureAwait(false);

                    return new DosResult<V8EngineParam>(1, param);
                }
            }
            catch (Exception ex)
            {
                observation.Failed();
                var javascriptException = ex as Jint.Runtime.JavaScriptException;
                var lineNumber = javascriptException?.Location.Start.Line ?? 0;
                var columnNumber = javascriptException?.Location.Start.Column ?? 0;
                var locationText = lineNumber > 0
                    ? $"，脚本位置=[行:{lineNumber},列:{columnNumber}]"
                    : "";
                var contextText =
                    $"OsClient=[{diagnosticTenant ?? "-"}]，ApiEngineKey=[{diagnosticApiKey ?? "-"}]，EventName=[{diagnosticEvent ?? "-"}]";
                var innerMostException = ex;
                while (innerMostException.InnerException != null)
                {
                    innerMostException = innerMostException.InnerException;
                }
                var effectiveMessage = string.IsNullOrWhiteSpace(innerMostException.Message)
                    ? ex.Message
                    : innerMostException.Message;
                var isCancellationException = ExceptionChainContains(
                    ex,
                    "ExecutionCanceledException",
                    "TaskCanceledException",
                    "OperationCanceledException");
                if (isCancellationException
                    && ((param?.ExternalCancellationToken.IsCancellationRequested ?? false)
                        || (param?.HttpContext?.RequestAborted.IsCancellationRequested ?? false)))
                {
                    var cancellationToken = param?.ExternalCancellationToken.IsCancellationRequested == true
                        ? param.ExternalCancellationToken
                        : param?.HttpContext?.RequestAborted ?? CancellationToken.None;
                    throw new OperationCanceledException("V8执行已由请求方、后台任务或节点停止信号取消。", ex, cancellationToken);
                }

                var databaseFailure = V8ExternalDatabaseDiagnostics.Resolve(ex, diagnosticDatabases, diagnosticScript,
                    executingScript, scriptLineOffset);
                if (databaseFailure != null)
                {
                    MicroiEngine.QueueSystemLog(diagnosticTenant, "V8", databaseFailure.Code,
                        "V8 扩展数据库执行失败", $"{contextText}，{databaseFailure.Message}", 3, false,
                        databaseFailure.Script);
                    return new DosResult<V8EngineParam>(0, null, databaseFailure.Message, new
                    {
                        V8Database = new
                        {
                            databaseFailure.Code,
                            databaseFailure.DbKey,
                            databaseFailure.Reason,
                            databaseFailure.Script,
                            databaseFailure.Line,
                            databaseFailure.Column
                        }
                    });
                }

                var limitDiagnostic = BuildLimitDiagnostic(param, ex, effectiveMessage);

                MicroiEngine.QueueSystemLog(
                    diagnosticTenant,
                    "V8",
                    limitDiagnostic == null ? "ExecutionFailed" : limitDiagnostic.Code,
                    limitDiagnostic == null ? "V8Engine.Run 执行异常" : "V8执行触发资源预算",
                    $"{contextText}{locationText}，异常=[{effectiveMessage}]"
                    + (limitDiagnostic == null
                        ? ""
                        : $"，限制类型=[{limitDiagnostic.LimitType}]，限制值=[{limitDiagnostic.Limit} {limitDiagnostic.Unit}]，调用深度=[{limitDiagnostic.CurrentDepth}]"),
                    3,
                    false,
                    diagnosticScript,
                    ex.StackTrace?.Length > 2000 ? ex.StackTrace.Substring(0, 2000) : ex.StackTrace);

                var errorDetails = new
                {
                    Message = ex.Message,
                    ExceptionType = ex.GetType().Name,
                    InnerException = ex.InnerException?.Message,
                    Location = javascriptException?.Location.ToString(),
                    LineNumber = lineNumber,
                    Column = columnNumber,
                    ReflectionError = (ex.InnerException as System.Reflection.TargetInvocationException)?.InnerException?.Message
                };

                var detailedMessage = ex.Message;
                if (errorDetails.LineNumber > 0)
                {
                    detailedMessage += $" [行:{errorDetails.LineNumber}, 列:{errorDetails.Column}]";
                }
                if (!string.IsNullOrEmpty(errorDetails.InnerException))
                {
                    detailedMessage += $"\n内部异常: {errorDetails.InnerException}";
                }
                if (!string.IsNullOrEmpty(errorDetails.ReflectionError))
                {
                    detailedMessage += $"\n反射错误: {errorDetails.ReflectionError}";
                }

                if (limitDiagnostic != null)
                {
                    detailedMessage = $"{limitDiagnostic.Code}：{detailedMessage}\n{limitDiagnostic.Advice}";
                }

                return new DosResult<V8EngineParam>(
                    0,
                    null,
                    detailedMessage,
                    limitDiagnostic == null ? null : new { V8Limit = limitDiagnostic });
            }
            finally
            {
                // 退出 V8 租户隔离上下文（恢复上一层上下文）
                executionScope?.Dispose();
                passwordFormScope?.Dispose();
                tenantScope?.Dispose();
                executionLease?.Dispose();
                hostEnvironment?.Dispose();
                parentMemoryExclusion?.Dispose();

                // 如果是我们创建的新Engine，需要在使用后立即释放
                if (isNewEngine && engine != null)
                {
                    ReturnEngine(engine);
                }
            }
        }

        #endregion
    }
}
