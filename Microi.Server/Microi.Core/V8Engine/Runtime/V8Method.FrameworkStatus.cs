using System;
using System.Linq;
using System.Threading;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>固定官方状态引擎可用的身份、受控节点指标和纯声明校验，不执行SQL或任意URL。</summary>
        public DosResult ManageFrameworkStatus(dynamic input)
        {
            var denied = ResolveTrustedManagedCurrentUser(FrameworkStatusProtocol.EngineKey, true, 0, out var tenant, out var trustedUser);
            if (denied != null) return denied;
            try
            {
                var request = JsonHelper.ToJObject((object)input);
                if (request == null || request["Action"]?.Type != JTokenType.String) return new DosResult(0, null, "状态参数无效。");
                // 管理员资格来自本次租户主库，不能用缓存Level、客户端Account或名称推断。
                var rows = OsClientExtend.GetClient(tenant).Db.FromSql("SELECT Id,Level,State,IsDeleted FROM sys_user WHERE Id=@Id")
                    .AddInParameter("Id", trustedUser["Id"].ToString()).ToList<dynamic>()
                    .Select(x => JObject.FromObject((object)x)).ToArray();
                if (rows.Length != 1 || rows[0]["State"]?.Value<int?>() != 1 || rows[0]["IsDeleted"]?.Value<int?>() == 1)
                    return new DosResult(1001, null, "当前账号不可用，请重新登录。");
                var admin = rows[0]["Level"]?.Value<int?>() >= DiyCommon.MaxRoleLevel;
                var action = request["Action"].ToString();
                if (action == "Actor" && Exact(request, "Action"))
                    return new DosResult(1, new { OwnerId = trustedUser["Id"].ToString(), Tenant = tenant, Administrator = admin == true });
                if (action == "Catalog" && Exact(request, "Action"))
                    return new DosResult(1, new { ProviderIds = new[] { "platform.node", "platform.native", "platform.comfy" }, MetricIds = FrameworkStatusNodeProvider.RegisteredMetrics.Concat(FrameworkStatusTaskQuery.Metrics).Concat(new[]{"comfy.running","comfy.pending"}).ToArray() });
                var hostReader = FrameworkResourceTelemetry.CanReadHost(tenant, OsClientDefault.OsClient, admin == true);
                if ((action == "TelemetryLatest" || action == "TelemetryHistory") && !hostReader)
                    return new DosResult(0, null, "只有当前API主租户管理员可读取宿主遥测。");
                if ((action == "Node" || action == "TelemetryLatest") && Exact(request, "Action"))
                {
                    // 物理采样只在 HostedService 中发生。Mongo 不可用不回退到请求现采，也不接受客户端节点。
                    var store = MicroiEngine.TryGetService<IFrameworkResourceTelemetryRepository>();
                    if (store == null) return new DosResult(0, null, "节点遥测存储未连接。");
                    var latest = store.ReadLatestResourceSampleAsync(OsClientDefault.OsClient, FrameworkResourceTelemetry.NodeId, CancellationToken.None).GetAwaiter().GetResult();
                    if (latest == null) return new DosResult(0, null, "节点尚无已持久化资源样本。");
                    return new DosResult(1, action == "Node" ? (hostReader ? FrameworkResourceTelemetry.ToStatusSnapshot(latest) : FrameworkResourceTelemetry.RestrictedSnapshot(latest)) : latest);
                }
                if (action == "TelemetryHistory" && Exact(request, "Action", "FromUtc", "ToUtc", "Take")
                    && request["FromUtc"]?.Type == JTokenType.String && request["ToUtc"]?.Type == JTokenType.String)
                {
                    var from = FrameworkResourceTelemetry.ParseUtc(request.Value<string>("FromUtc"));
                    var to = FrameworkResourceTelemetry.ParseUtc(request.Value<string>("ToUtc")); var take = FrameworkResourceTelemetry.HistoryTake(request["Take"]);
                    FrameworkResourceTelemetry.ValidateHistory(from, to, take, DateTime.UtcNow);
                    var store = MicroiEngine.TryGetService<IFrameworkResourceTelemetryRepository>();
                    return store == null ? new DosResult(0, null, "节点遥测存储未连接。")
                        : new DosResult(1, store.ReadResourceHistoryAsync(tenant, FrameworkResourceTelemetry.NodeId, from, to, take, CancellationToken.None).GetAwaiter().GetResult());
                }
                if (action == "NativeTasks" && Exact(request, "Action"))
                    return new DosResult(1, FrameworkStatusNativeTasks.ReadAsync(tenant, trustedUser["Id"].ToString(), admin == true, CancellationToken.None).GetAwaiter().GetResult());
                if (action == "Comfy" && Exact(request, "Action"))
                {
                    if (admin != true) return new DosResult(0, null, "当前身份没有执行器资源观察权限。");
                    var provider=MicroiEngine.TryGetService<IFrameworkStatusAiTelemetry>();
                    return provider==null?new DosResult(0,null,"本机媒体观测未连接。")
                        :new DosResult(1,provider.ReadAsync(tenant,CancellationToken.None).GetAwaiter().GetResult());
                }
                if (action == "ValidateSnapshot" && Exact(request, "Action", "Snapshot"))
                    return new DosResult(1, FrameworkStatusProtocol.ValidateSnapshot(request["Snapshot"] as JObject));
                if ((action == "ValidateConfig" || action == "ReadEnvelope") && Exact(request, "Action", action == "ValidateConfig" ? "Config" : "Raw", "ProviderIds", "MetricIds"))
                {
                    // 声明目录包含尚未选中的可选设备；扩大目录不扩大单次快照48项及配置字节预算。
                    var providers = Identifiers(request["ProviderIds"], 16); var metrics = Identifiers(request["MetricIds"], 128);
                    if (action == "ValidateConfig")
                    {
                        if (admin != true) return new DosResult(0, null, "只有当前租户管理员可修改状态布局。");
                        var config = FrameworkStatusProtocol.ValidateConfig(request["Config"] as JObject, providers, metrics);
                        return new DosResult(1, new { Config = config, CanonicalJson = FrameworkStatusProtocol.Canonical(config) });
                    }
                    if (request["Raw"]?.Type != JTokenType.String && request["Raw"]?.Type != JTokenType.Null) return new DosResult(0, null, "状态配置存储格式无效。");
                    return new DosResult(1, FrameworkStatusProtocol.ReadEnvelope(request["Raw"]?.Type == JTokenType.Null ? null : request["Raw"].ToString(), providers, metrics));
                }
                if (action == "Hash" && Exact(request, "Action", "Value") && request["Value"]?.Type == JTokenType.String && request["Value"].ToString().Length <= 32768)
                    return new DosResult(1, FrameworkStatusProtocol.Hash(request["Value"].ToString()));
                if (action == "ConfigHash" && Exact(request,"Action","RecordId","Raw")&&request["RecordId"]?.Type==JTokenType.String
                    &&(request["Raw"]?.Type==JTokenType.String||request["Raw"]?.Type==JTokenType.Null)
                    &&(request["Raw"]?.Type!=JTokenType.String||request["Raw"].ToString().Length<=32768))
                    return new DosResult(1,FrameworkStatusProtocol.ConfigurationHash(request["RecordId"].ToString(),request["Raw"]?.Type==JTokenType.Null?null:request["Raw"].ToString()));
                return new DosResult(0, null, "状态动作或参数不受支持。");
            }
            catch { return new DosResult(0, null, "状态采集或配置校验不可用，请稍后重试。"); }
        }
        private static bool Exact(JObject value, params string[] names) => value.Count == names.Length && names.All(n => value.Property(n) != null);
        private static string[] Identifiers(JToken token, int maximum)
        {
            var a = token as JArray;
            if (a == null || a.Count > maximum || a.Any(x => x.Type != JTokenType.String || !System.Text.RegularExpressions.Regex.IsMatch(x.ToString(), "^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$"))) throw new ArgumentException("StatusRegistryRequired");
            var result = a.Select(x => x.ToString()).ToArray(); if (result.Distinct(StringComparer.Ordinal).Count() != result.Length) throw new ArgumentException("StatusRegistryDuplicate"); return result;
        }
    }
}
