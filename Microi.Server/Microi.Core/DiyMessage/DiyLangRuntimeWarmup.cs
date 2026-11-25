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

        internal static DiyLangRuntimeWarmup Shared { get; } = new DiyLangRuntimeWarmup();

        internal Task<bool> EnsureTenantAsync(string osClient)
        {
            return EnsureAsync(osClient, DiyMessage.HasLoadedTenantMessages, async tenant =>
                (await MicroiEngine.FormEngine.ReloadDiyLangCacheAsync(tenant).ConfigureAwait(false)).Code == 1);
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
