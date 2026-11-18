using System;
using System.Globalization;
using Newtonsoft.Json.Linq;
namespace Microi.net
{
    /// <summary>固定原生worker统计，不读取任务参数/输出/日志；业务排队与物理执行严格分开。</summary>
    public static class FrameworkStatusTaskQuery
    {
        public static readonly string[] Metrics={"native.pending","native.running"};
        public static readonly string Sql=@"SELECT COALESCE(SUM(CASE WHEN Status='Pending' THEN 1 ELSE 0 END),0) AS Pending,
COALESCE(SUM(CASE WHEN Status='Running' THEN 1 ELSE 0 END),0) AS Running
FROM mci_background_task WHERE (IsDeleted=0 OR IsDeleted IS NULL) AND OsClient=@tenant
AND ApiEngineKey IN (@localWorker,@timelineWorker," + AiLocalMediaBackgroundTaskService.PoolWorkerSqlParameterList + @")
AND (RuntimeOsClientType IS NULL OR RuntimeOsClientType='' OR RuntimeOsClientType=@runtimeType)
AND (RuntimeOsClientNetwork IS NULL OR RuntimeOsClientNetwork='' OR RuntimeOsClientNetwork=@runtimeNetwork)
AND (@administrator=1 OR UserKey=@owner)";
        public static JObject Snapshot(string resource,JObject row,bool administrator,string now)
        {
            var values=new JArray();foreach(var pair in new[]{new[]{"native.pending","Pending","原生调度待执行"},new[]{"native.running","Running","原生调度执行中"}})
            {
                var token=row?[pair[1]];
                if(token==null||(token.Type!=JTokenType.Integer&&token.Type!=JTokenType.Float)
                    ||!decimal.TryParse(token.ToString(Newtonsoft.Json.Formatting.None),NumberStyles.Float,CultureInfo.InvariantCulture,out var count)
                    ||count<0||count>9007199254740991m||decimal.Truncate(count)!=count)throw new InvalidOperationException("NativeStatusCountInvalid");
                var n=(long)count;
                values.Add(new JObject{["id"]=pair[0],["label"]=(administrator?"本租户":"本人")+pair[2],["unit"]="count",["value"]=n,["total"]=JValue.CreateNull(),["status"]="ok",["sourceScope"]="service",["resourceId"]=resource,["mountPoint"]=JValue.CreateNull(),["observedAtUtc"]=now});
            }
            return FrameworkStatusProtocol.ValidateSnapshot(new JObject{["schemaVersion"]=1,["resource"]=new JObject{["id"]=resource,["sourceScope"]="service",["label"]="原生媒体调度"},["observedAtUtc"]=now,["staleAfterMs"]=30000,["transport"]="http",["metrics"]=values,["sections"]=new JArray(new JObject{["id"]="native",["label"]="后台调度状态",["metricIds"]=new JArray(Metrics)})});
        }
    }
}
