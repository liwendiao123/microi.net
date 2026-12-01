using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Dos.Common;
using Dos.ORM;
using Microsoft.Extensions.DependencyInjection;

namespace Microi.net
{
    public static class MicroiEngine
    {
        private static IServiceProvider _serviceProvider;
        private static int _connectionGuardObserverRegistered;

        public static void Init(IServiceProvider serviceProvider)
        {
            _serviceProvider = serviceProvider;
            RuntimeDiagnostics.Configure(item => QueueSystemLog(
                item.OsClient,
                item.Subsystem,
                item.Action,
                item.Title,
                item.Content,
                item.Level,
                item.Success,
                item.TargetId,
                item.OtherInfo));
            RegisterDatabaseConnectionGuardObserver();
            ConsoleLogInterceptor.FlushPendingToMongo();
        }

        private static void RegisterDatabaseConnectionGuardObserver()
        {
            if (Interlocked.Exchange(ref _connectionGuardObserverRegistered, 1) == 1) return;

            Database.OnConnectionGuardEvent += (eventName, guardKey, message) =>
            {
                if (eventName == "DatabaseConnectionOpenFailed")
                {
                    const string failureTitle = "数据库连接打开失败";
                    var evidence = $"PoolId={guardKey}\n{message}";
                    // 匿名启动可能还没有租户上下文。首发证据进入节点日志及主租户日志队列，
                    // 租户管理员仍只从连接池诊断协议查看自己的池。
                    string owners;
                    try { owners = DescribeConnectionPoolOwners(guardKey, OsClientExtend.ClientList.Values); }
                    // 另一个租户的连接串损坏或列表正在更新时，仍然记录原始故障证据。
                    catch (Exception error) when (!(error is OutOfMemoryException)) { owners = "Unavailable"; }
                    Console.WriteLine($"Microi：【失败】【数据库连接保护】{failureTitle} {evidence.Replace('\n', ' ')}; PoolOwners={owners}");
                    QueueSystemLog(OsClientDefault.OsClient, "数据库连接保护", eventName, failureTitle,
                        evidence, 3, false, guardKey);
                    return;
                }

                var succeeded = string.Equals(
                    eventName,
                    "MySqlHostCacheRepairSucceeded",
                    StringComparison.Ordinal);
                var title = succeeded
                    ? "MySQL host_cache 自动修复成功"
                    : "MySQL host_cache 自动修复失败";
                var content = $"{title}，GuardKey={guardKey}，Msg={message}";
                Console.WriteLine(succeeded
                    ? $"Microi：【成功】【数据库连接保护】{content}"
                    : $"Microi：【失败】【数据库连接保护】{content}");
                QueueSystemLog(
                    OsClientDefault.OsClient,
                    "数据库连接保护",
                    eventName,
                    title,
                    $"GuardKey={guardKey}\n{message}",
                    succeeded ? 2 : 3,
                    succeeded,
                    guardKey);
            };
        }
        internal static string DescribeConnectionPoolOwners(string poolId, IEnumerable<OsClientSecret> clients)
        {
            // 仅检查已经构造的会话，绝不为诊断加载扩展库或新开连接。多租户归属只写宿主控制台。
            var matches = new List<string>();
            foreach (var client in clients)
            {
                var tenant = client?.OsClient;
                if (string.IsNullOrWhiteSpace(tenant) || tenant.Length > 64 || tenant.Any(char.IsControl)) continue;
                void Match(DbSession session, string role)
                {
                    if (session?.Db?.ConnectionPoolId == poolId && matches.Count < 8)
                        matches.Add($"{tenant}/{role}");
                }
                Match(client.Db, "Write");
                Match(client.DbRead, "Read");
                foreach (var extension in client.DataBases?.ToArray() ?? Array.Empty<OsClientDataBase>())
                {
                    Match(extension?.Db, "ExtensionWrite");
                    Match(extension?.DbRead, "ExtensionRead");
                }
                if (matches.Count >= 8) break;
            }
            return matches.Count == 0 ? "Unregistered" : string.Join(",", matches);
        }
        public static T GetService<T>() where T : class
        {
            if (_serviceProvider == null)
                throw new InvalidOperationException("Microi：【Error异常】ServiceLocator未初始化！");
            return _serviceProvider.GetRequiredService<T>();
        }
        public static T TryGetService<T>() where T : class
        {
            return _serviceProvider?.GetService<T>();
        }
        // public static IMicroiPlugins Plugins => GetService<IMicroiPlugins>();
        public static IApiEngine ApiEngine => GetService<IApiEngine>();
        internal static IManagedApiEngineCompatibilityRunner ManagedCompatibilityApiEngine =>
            GetService<IManagedApiEngineCompatibilityRunner>();
        internal static IBackgroundTaskApiEngineRunner BackgroundTaskApiEngine => GetService<IBackgroundTaskApiEngineRunner>();
        public static IFormEngine FormEngine => GetService<IFormEngine>();
        public static IV8Engine V8Engine => GetService<IV8Engine>();
        public static IDataSourceEngine DataSource => GetService<IDataSourceEngine>();
        public static IModuleEngine ModuleEngine => GetService<IModuleEngine>();
        public static IMicroiHttp Http => GetService<IMicroiHttp>();
        public static IV8Method V8Method => GetService<IV8Method>();
        public static IMicroiCacheTenant CacheTenant => GetService<IMicroiCacheTenant>();
        public static ITranslateEngine Translate => GetService<ITranslateEngine>();
        public static IMicroiSpider Spider => GetService<IMicroiSpider>();
        public static IMicroiOcr OCR => GetService<IMicroiOcr>();
        public static IMicroiVision Vision => GetService<IMicroiVision>();
        public static IMicroiAI AI => GetService<IMicroiAI>();
        public static IMicroiOffice Office => GetService<IMicroiOffice>();
        public static IMicroiMQ MQ => GetService<IMicroiMQ>();
        public static IWFEngine WFEngine => GetService<IWFEngine>();
        public static IMicroiJob Job => GetService<IMicroiJob>();
        public static IMongoDB MongoDB => GetService<IMongoDB>();
        public static ISysLogQueue SysLogQueue => TryGetService<ISysLogQueue>();
        public static IPrivateFileAuditLinkService PrivateFileAuditLink => TryGetService<IPrivateFileAuditLinkService>();
        /// <summary>
        /// 将日志交给后台批量队列。极早期启动阶段未注入队列时返回false，由调用方决定降级策略。
        /// </summary>
        public static bool QueueSysLog(SysLogParam param)
        {
            return param != null && SysLogQueue?.Enqueue(param) == true;
        }
        /// <summary>
        /// 将租户级运行诊断写入平台MongoDB日志队列。该旁路永不向调用方抛异常，
        /// 避免日志系统故障反过来影响Job、MQ等业务线程。
        /// </summary>
        public static bool QueueSystemLog(
            string osClient,
            string subsystem,
            string action,
            string title,
            string content,
            int level = 2,
            bool? success = false,
            string targetId = null,
            string otherInfo = null)
        {
            try
            {
                return QueueSysLog(new SysLogParam
                {
                    OsClient = string.IsNullOrWhiteSpace(osClient) ? OsClientDefault.OsClient : osClient,
                    Category = "System",
                    Action = action,
                    Source = subsystem,
                    TargetType = subsystem,
                    TargetId = targetId,
                    Success = success,
                    OccurredAt = DateTime.Now,
                    Type = subsystem,
                    Title = title,
                    Content = content,
                    OtherInfo = otherInfo,
                    Level = level
                });
            }
            catch
            {
                // 日志是旁路能力；队列未初始化或正在停止时不能破坏原业务流程。
                return false;
            }
        }
        public static IMicroiLock Lock => GetService<IMicroiLock>();

        public static IMicroiORM ORM(DatabaseType dbType) => GetService<IDbFactory>().Create(dbType);
        /// <summary>
        /// 此模式下仅用于调用【public class MicroiHDFS 】下的3个方法
        /// </summary>
        public static IMicroiHDFS HDFS => GetService<IHDFSFactory>().Create(HDFSType.Default);
        public static IMicroiHDFS HDFSFactory(HDFSType hdfsType) => GetService<IHDFSFactory>().Create(hdfsType);

    }
    public interface IMicroiCacheTenant
    {
        IMicroiCache Cache(string osClient);
        IMicroiCache Default();
    }
    public interface IDbFactory
    {
        IMicroiORM Create(Dos.ORM.DatabaseType dbType);
    }
    public interface IHDFSFactory
    {
        IMicroiHDFS Create(HDFSType hdfsType);
    }
}
