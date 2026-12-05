using System;
using System.Collections.Concurrent;
using System.Threading;
using System.Threading.Tasks;

namespace Microi.net
{
    internal sealed class DiyLangRuntimeWarmup
    {
        private readonly ConcurrentDictionary<string, Lazy<Task<bool>>> _loading =
            new ConcurrentDictionary<string, Lazy<Task<bool>>>(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, DateTimeOffset> _retryAfter =
            new ConcurrentDictionary<string, DateTimeOffset>(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, string> _loadedRevisions =
            new ConcurrentDictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        internal static DiyLangRuntimeWarmup Shared { get; } = new DiyLangRuntimeWarmup();

        private static string RevisionKey(string osClient) => $"Microi:{osClient}:DiyLang:Revision:v1";

        internal static async Task<string> ReadRevisionAsync(string osClient)
        {
            if (string.IsNullOrWhiteSpace(osClient)) return null;
            try
            {
                var database = MicroiEngine.TryGetService<IMicroiCacheTenant>()?.Cache(osClient)?.GetIDatabase();
                if (database == null) return null;
                var revision = await database.StringGetAsync(RevisionKey(osClient)).ConfigureAwait(false);
                return revision.IsNullOrEmpty ? "0" : revision.ToString();
            }
            catch (Exception)
            {
                return null;
            }
        }

        internal async Task PublishChangeAsync(string osClient)
        {
            try
            {
                var database = MicroiEngine.TryGetService<IMicroiCacheTenant>()?.Cache(osClient)?.GetIDatabase();
                if (database != null)
                {
                    var revision = await database.StringIncrementAsync(RevisionKey(osClient)).ConfigureAwait(false);
                    // 只有前一版已经加载才可在本节点沿用本次单行增量。
                    // 如果中间还有其它节点的写入，下次读取必须重载。
                    var previous = (revision - 1).ToString(System.Globalization.CultureInfo.InvariantCulture);
                    var current = revision.ToString(System.Globalization.CultureInfo.InvariantCulture);
                    if (DiyMessage.HasLoadedTenantMessages(osClient))
                    {
                        if (previous == "0")
                            _loadedRevisions.TryAdd(osClient, current);
                        _loadedRevisions.TryUpdate(osClient, current, previous);
                    }
                }
            }
            catch (Exception ex)
            {
                // Redis 故障不会改变已提交结果；诊断仅含异常类型，避免泄露连接信息。
                MicroiEngine.QueueSystemLog(osClient, "FormEngineLang", "DiyLangRevisionPublishFailed",
                    "词条已保存，未能通知其它 API 节点刷新", ex.GetType().Name, 2);
            }
        }

        internal async Task<bool> EnsureTenantAsync(string osClient)
        {
            var revision = await ReadRevisionAsync(osClient).ConfigureAwait(false);
            return await EnsureTenantAsync(osClient, revision).ConfigureAwait(false);
        }

        internal bool IsTenantCurrent(string tenant, string revision)
            => !string.IsNullOrWhiteSpace(tenant) && DiyMessage.HasLoadedTenantMessages(tenant)
                && (revision == null
                    || (_loadedRevisions.TryGetValue(tenant, out var loaded) ? loaded : "0") == revision);

        internal Task<bool> EnsureTenantAsync(string osClient, string revision)
        {
            return EnsureCurrentTenantAsync(osClient, tenant => IsTenantCurrent(tenant, revision),
                async tenant =>
                {
                    // 带版本的完整快照沿用冷载的租户去重和容量预算，节点重启或错过通知也会回源。
                    if ((await MicroiEngine.FormEngine.ReloadDiyLangCacheAsync(tenant).ConfigureAwait(false)).Code != 1)
                        return false;
                    if (revision != null)
                        _loadedRevisions[tenant] = revision;
                    return true;
                });
        }

        private async Task<bool> EnsureCurrentTenantAsync(
            string tenant, Func<string, bool> isCurrent, Func<string, Task<bool>> reload)
        {
            // 共享任务可能正加载较早观察到的版本。该结果不得被新版本菜单键采用。
            return await EnsureAsync(tenant, isCurrent, reload).ConfigureAwait(false) && isCurrent(tenant);
        }

        internal async Task<bool> EnsureAsync(string osClient, Func<string, bool> isLoaded, Func<string, Task<bool>> reload)
        {
            if (string.IsNullOrWhiteSpace(osClient)) return false;
            if (isLoaded(osClient)) return true;
            if (_retryAfter.TryGetValue(osClient, out var until) && until > DateTimeOffset.UtcNow) return false;

            // 登录、菜单和词条请求共用同一次有预算的加载，避免冷启动时并发扫描语言表。
            var pending = _loading.GetOrAdd(osClient, tenant => new Lazy<Task<bool>>(
                () => ReloadAsync(tenant, isLoaded, reload), LazyThreadSafetyMode.ExecutionAndPublication));
            return await pending.Value.ConfigureAwait(false);
        }

        private async Task<bool> ReloadAsync(string tenant, Func<string, bool> isLoaded, Func<string, Task<bool>> reload)
        {
            try
            {
                if (isLoaded(tenant)) return true;
                if (_retryAfter.TryGetValue(tenant, out var until) && until > DateTimeOffset.UtcNow) return false;
                if (await reload(tenant).ConfigureAwait(false))
                {
                    return true;
                }
                return false;
            }
            catch (Exception)
            {
                // 底层重载记录诊断。菜单仍可显示原文，语言包则返回可重试状态。
                return false;
            }
            finally
            {
                // 已有完整快照时直接返回。故障节点稍后再试，保留原生重载的内存与数据库预算。
                if (isLoaded(tenant)) _retryAfter.TryRemove(tenant, out _);
                else if (!_retryAfter.TryGetValue(tenant, out var until) || until <= DateTimeOffset.UtcNow)
                    _retryAfter[tenant] = DateTimeOffset.UtcNow.AddSeconds(30);
                _loading.TryRemove(tenant, out _);
            }
        }
    }
}
