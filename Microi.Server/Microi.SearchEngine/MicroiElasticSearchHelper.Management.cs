using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Elasticsearch.Net;
using Nest;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class MicroiElasticSearchHelper
    {
        private const string ManagementProtocol = "MicroiSearchManagement/1";

        /// <summary>
        /// 管理页的短时只读探测。租户由既有可信管理入口确定，不能以表单参数选择连接；
        /// 未配置服务是可展示状态，不将异常正文或基础设施秘密投影给浏览器。
        /// </summary>
        private async Task<DosResult> GetManagementStatusAsync(string osClient)
        {
            var tenant = GetOsClient(osClient);
            JObject model;
            var modelAvailable = true;
            try { model = ResolveManagementTenantModel(tenant); }
            catch { model = null; }
            if (model == null) modelAvailable = false;
            model = model ?? new JObject();
            var data = new JObject
            {
                ["Protocol"] = ManagementProtocol,
                ["Configured"] = false,
                ["Reachable"] = false,
                ["Reason"] = modelAvailable ? "NotConfigured" : "ConfigurationUnavailable",
                ["CheckedAtUtc"] = DateTime.UtcNow.ToString("o")
            };
            // 控制台为管理员显式配置的浏览器地址，绝不根据内网 endpoint 或端口推算。
            AddManagementConsoles(data, model);
            if (!modelAvailable) return new DosResult(1, data);
            var host = ReadConfig(model, "SearchEngineHost");
            var port = ReadIntConfig(model, "SearchEnginePort");
            if (host.Length == 0 && port == 0) return new DosResult(1, data);
            data["Configured"] = host.Length != 0 && port > 0 && port <= 65535;
            data["Reason"] = "ConfigurationInvalid";
            if (!data.Value<bool>("Configured")) return new DosResult(1, data);
            try
            {
                var client = CreateManagementClient(tenant);
                using (var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3)))
                {
                    var ping = await client.PingAsync(p => p.RequestConfiguration(_ => BoundedManagementRequest()), timeout.Token)
                        .ConfigureAwait(false);
                    data["Reachable"] = ping.IsValid;
                    data["Reason"] = ping.IsValid ? "Ready" : "ServiceUnavailable";
                }
            }
            catch (OperationCanceledException) { data["Reason"] = "ServiceUnavailable"; }
            catch { data["Reason"] = "ConfigurationInvalid"; }
            return new DosResult(1, data);
        }

        /// <summary>
        /// 从当前租户权威表 Id 推导唯一索引。不能扫描 tenant_*：租户 a 与 a_b
        /// 具有相交前缀；也不能接受浏览器提供的任意索引、DSL 或连接信息。
        /// </summary>
        private async Task<DosResult> DescribeManagementIndexAsync(string osClient, string tableId)
        {
            var tenant = GetOsClient(osClient);
            if (string.IsNullOrWhiteSpace(tableId) || tableId.Length > 64
                || tableId.Any(c => !char.IsLetterOrDigit(c) && c != '-' && c != '_'))
                return new DosResult(0, null, "表标识无效。");
            string tableName;
            try { tableName = await ResolveManagementTableNameAsync(tenant, tableId).ConfigureAwait(false); }
            catch { return new DosResult(0, null, "未能读取当前租户的表信息。"); }
            if (string.IsNullOrWhiteSpace(tableName)) return new DosResult(0, null, "当前租户中不存在该表。");
            string indexName;
            try { indexName = GetIndexName(tableName, tenant); }
            catch { return new DosResult(0, null, "当前表无法映射为安全索引名称。"); }
            var data = new JObject
            {
                ["Protocol"] = ManagementProtocol,
                ["TableId"] = tableId,
                ["TableName"] = tableName,
                ["IndexName"] = indexName,
                ["Exists"] = JValue.CreateNull(),
                ["DocumentCount"] = JValue.CreateNull(),
                ["Reason"] = "ServiceUnavailable",
                ["CheckedAtUtc"] = DateTime.UtcNow.ToString("o")
            };
            try
            {
                var model = ResolveManagementTenantModel(tenant) ?? new JObject();
                if (ReadConfig(model, "SearchEngineHost").Length == 0)
                {
                    data["Reason"] = "NotConfigured";
                    return new DosResult(1, data);
                }
                var client = CreateManagementClient(tenant);
                // 两个协议请求共享一个期限，不因连接重试拖住整张管理页。
                using (var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(4)))
                {
                    var exists = await client.Indices.ExistsAsync(indexName,
                        p => p.RequestConfiguration(_ => BoundedManagementRequest()), timeout.Token).ConfigureAwait(false);
                    if (!exists.IsValid && exists.ApiCall?.HttpStatusCode != 404) return new DosResult(1, data);
                    data["Exists"] = exists.Exists;
                    if (!exists.Exists)
                    {
                        data["DocumentCount"] = 0;
                        data["Reason"] = "IndexMissing";
                        return new DosResult(1, data);
                    }
                    var count = await client.CountAsync<object>(p => p.Index(indexName)
                        .RequestConfiguration(_ => BoundedManagementRequest()), timeout.Token).ConfigureAwait(false);
                    if (count.IsValid)
                    {
                        data["DocumentCount"] = count.Count;
                        data["Reason"] = "Ready";
                    }
                }
            }
            catch { /* 失败保留 null 与固定原因，不泄漏协议请求或认证异常。 */ }
            return new DosResult(1, data);
        }

        private static IRequestConfiguration BoundedManagementRequest() => new RequestConfiguration
        {
            RequestTimeout = TimeSpan.FromSeconds(3),
            MaxRetries = 0
        };

        /// <summary>读取可信当前租户运行模型；可替换边界仅用于离线协议回归。</summary>
        protected virtual JObject ResolveManagementTenantModel(string tenant) =>
            OsClient.GetClient(tenant)?.OsClientModel;

        /// <summary>凭据由原有租户隔离客户端创建逻辑处理，不接受页面传入的认证参数。</summary>
        protected virtual ElasticClient CreateManagementClient(string tenant) => GetEsClient(tenant, TimeSpan.FromSeconds(3));

        /// <summary>以当前租户 FormEngine 为表身份事实源，不接受前端传入表名。</summary>
        protected virtual async Task<string> ResolveManagementTableNameAsync(string tenant, string tableId)
        {
            var result = await MicroiEngine.FormEngine.GetFormDataAsync(new
            {
                FormEngineKey = MicroiSearchEngineConst.tableName,
                Id = tableId,
                OsClient = tenant
            }).ConfigureAwait(false);
            return result != null && result.Code == 1 && result.Data != null
                ? Convert.ToString(result.Data.Name) : null;
        }

        private static void AddManagementConsoles(JObject data, JObject model)
        {
            var urls = new JObject();
            var reasons = new JObject();
            foreach (var item in new[] { new[] { "SearchEngine", "SearchEngineConsoleUrl" }, new[] { "MinIO", "MinIOConsoleUrl" } })
            {
                var raw = ReadConfig(model, item[1]);
                var safe = NormalizeManagementConsoleUrl(raw);
                urls[item[0]] = safe;
                reasons[item[0]] = raw.Length == 0 ? "NotConfigured" : safe.Length == 0 ? "InvalidConsoleUrl" : "Configured";
            }
            data["ConsoleUrls"] = urls;
            data["ConsoleReasons"] = reasons;
            var provider = ReadConfig(model, "HDFS");
            data["StorageProvider"] = new[] { "Aliyun", "MinIO", "S3" }.Contains(provider) ? provider : "Unknown";
        }

        private static string NormalizeManagementConsoleUrl(string raw)
        {
            if (raw.Length == 0 || raw.Length > 2048 || raw.Any(char.IsControl)
                || raw.IndexOfAny(new[] { '\\', '?', '#' }) >= 0
                || raw.IndexOf("%0a", StringComparison.OrdinalIgnoreCase) >= 0
                || raw.IndexOf("%0d", StringComparison.OrdinalIgnoreCase) >= 0
                || raw.IndexOf("%00", StringComparison.OrdinalIgnoreCase) >= 0
                || !Uri.TryCreate(raw, UriKind.Absolute, out var uri)
                || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp)
                || uri.UserInfo.Length != 0 || uri.Host.Length == 0)
                return string.Empty;
            return uri.AbsoluteUri;
        }
    }
}
