using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Dos.Common;
using Microsoft.Extensions.Caching.Memory;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>接口执行和 HTTP 路由共同使用的主库快照缓存。</summary>
    public static class ApiEngineRouteCache
    {
        private static readonly MemoryCache Confirmed = new(new MemoryCacheOptions { SizeLimit = 32768 });
        private static volatile HashSet<string> deferredTenants = new(StringComparer.OrdinalIgnoreCase);

        internal static void ConfigureStartup(IEnumerable<string> tenants, string primary)
        {
            var names = new HashSet<string>(tenants.Where(name => !string.IsNullOrWhiteSpace(name)),
                StringComparer.OrdinalIgnoreCase);
            if (names.Count <= StartupMaintenance.SmallInstallation || string.IsNullOrWhiteSpace(primary)
                || !names.Remove(primary)) names.Clear();
            Confirmed.Clear();
            deferredTenants = names;
        }

        internal static bool IsDeferred(string osClient) => deferredTenants.Contains(osClient);

        internal static bool CanReadCached(string osClient, string key) =>
            !IsDeferred(osClient) || Confirmed.TryGetValue((osClient, key), out _);

        private static void ConfirmRead(string osClient, string key)
        {
            if (IsDeferred(osClient) && key.Length <= 1024)
                Confirmed.Set((osClient, key), true, new MemoryCacheEntryOptions { Size = 1 });
        }

        private static readonly string[] RequiredFields =
        {
            "ApiAddress", "ApiRole", "ApiV8Code"
        };

        private static readonly string[] FlagFields =
        {
            "IsEnable", "IsDeleted", "StopHttp", "AllowAnonymous"
        };

        internal static string Key(string osClient, string alias) =>
            $"Microi:{osClient}:FormData:sys_apiengine:{alias.Trim().ToLowerInvariant()}";

        /// <summary>
        /// 只接受完整运行快照。列显式为 null 是存量数据库值，缺列或非法开关则必须回源。
        /// </summary>
        internal static bool TryReadSnapshot(object value, out JObject snapshot)
        {
            snapshot = null;
            if (value == null) return false;

            JObject row;
            try
            {
                // Redis 兼容历史普通 JSON、双重编码 JSON 及进程缓存中的 ORM 行。
                for (var depth = 0; depth < 2; depth++)
                {
                    var text = value as string;
                    if (value is JValue token && token.Type == JTokenType.String)
                        text = token.Value<string>();
                    if (text == null) break;
                    value = JToken.Parse(text);
                }
                if (value is JToken && !(value is JObject)) return false;
                row = value as JObject ?? JObject.FromObject(value);
            }
            catch (Exception error) when (error is JsonException || error is ArgumentException)
            {
                return false;
            }

            if (string.IsNullOrWhiteSpace(row["Id"]?.ToString())
                || string.IsNullOrWhiteSpace(row["ApiEngineKey"]?.ToString())
                || RequiredFields.Any(field => row.Property(field) == null)
                || FlagFields.Any(field => !IsStoredFlag(row[field])))
                return false;

            snapshot = row;
            return true;
        }

        private static bool IsStoredFlag(JToken value)
        {
            if (value == null) return false;
            if (value.Type == JTokenType.Null || value.Type == JTokenType.Boolean) return true;
            if (value.Type != JTokenType.Integer && value.Type != JTokenType.String) return false;
            var text = value.ToString();
            return text == "0" || text == "1"
                || string.Equals(text, "true", StringComparison.OrdinalIgnoreCase)
                || string.Equals(text, "false", StringComparison.OrdinalIgnoreCase);
        }

        internal static async Task<bool> StoreAliasesAsync(
            IMicroiCache cache, string osClient, object authoritativeModel, string additionalAlias = null,
            string lookupAlias = null)
        {
            if (!TryReadSnapshot(authoritativeModel, out var snapshot)) return false;
            var aliases = new HashSet<string>(ApiEngineRouteAliases.GetCacheAliases(snapshot),
                StringComparer.OrdinalIgnoreCase);
            if (!string.IsNullOrWhiteSpace(additionalAlias)) aliases.Add(additionalAlias);
            // 显式 null 也是已知数据库值，避免通用对象序列化忽略 null 后被当成缺列。
            var json = snapshot.ToString(Formatting.None);
            foreach (var batch in aliases.Chunk(ApiEngineRouteCacheInitializer.WriteBatchSize))
            {
                var written = await Task.WhenAll(batch.Select(alias => cache.SetAsync(Key(osClient, alias), json)))
                    .ConfigureAwait(false);
                if (!written.All(success => success)) return false;
            }
            var requested = lookupAlias ?? additionalAlias;
            if (!string.IsNullOrWhiteSpace(requested) && aliases.Contains(requested))
                ConfirmRead(osClient, Key(osClient, requested));
            return aliases.Count > 0;
        }

        /// <summary>
        /// 仅在提交成功后失效。修改仅提交部分字段时，按旧行和主库新行获取别名。
        /// 未知行集合或模板实例无法逐项枚举，才按当前租户的接口缓存前缀失效。
        /// </summary>
        internal static async Task InvalidateAfterFormWriteAsync(string osClient, JObject previousRow)
        {
            var cache = MicroiEngine.CacheTenant.Cache(osClient);
            var id = previousRow?["Id"]?.ToString();
            if (string.IsNullOrWhiteSpace(id))
            {
                await cache.RemoveParentAsync(Key(osClient, "*")).ConfigureAwait(false);
                return;
            }

            var current = ApiEngineAuthoritativeStore.GetConfiguredModel(OsClientExtend.GetClient(osClient),
                new ApiEngineParam { Id = id, OsClient = osClient });
            if (current.Code != 1
                || ApiEngineRouteAliases.GetConfiguredRoutes(previousRow).Any(ApiEngineRouteAliases.IsTemplateRoute)
                || ApiEngineRouteAliases.GetConfiguredRoutes((object)current.Data).Any(ApiEngineRouteAliases.IsTemplateRoute))
            {
                await cache.RemoveParentAsync(Key(osClient, "*")).ConfigureAwait(false);
                return;
            }

            var aliases = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var row in new[] { (object)previousRow, (object)current.Data })
            {
                aliases.UnionWith(ApiEngineRouteAliases.GetCacheAliases(row));
                var engineKey = DynamicHelper.GetDynamicStringValue(row, "ApiEngineKey");
                if (!string.IsNullOrWhiteSpace(engineKey))
                    aliases.Add("/apiengine/" + engineKey);
            }
            await Task.WhenAll(aliases.Select(alias => cache.RemoveAsync(Key(osClient, alias))))
                .ConfigureAwait(false);
        }
    }
}
