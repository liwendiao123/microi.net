using System;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
namespace Microi.net
{
    internal static class FrameworkStatusNativeTasks
    {
        private static readonly Stopwatch Clock=Stopwatch.StartNew();
        private static readonly FrameworkStatusSampler Cache=new FrameworkStatusSampler(()=>Clock.ElapsedMilliseconds,maximumRegisteredResources:128);
        internal static Task<JObject> ReadAsync(string tenant,string owner,bool administrator,CancellationToken cancellation)
        {
            var type=BackgroundTaskStore.CurrentRuntimeOsClientType();var network=BackgroundTaskStore.CurrentRuntimeOsClientNetwork();
            var scope=FrameworkStatusProtocol.Hash(tenant+"\n"+type+"\n"+network+"\n"+(administrator?"administrator":owner));
            return Cache.ReadAsync("native:"+scope,ct=>Task.Run(()=>
            {
                ct.ThrowIfCancellationRequested();
                var rows=AiLocalMediaBackgroundTaskService.BindPoolWorkerParameters(OsClientExtend.GetClient(tenant).Db.FromSql(FrameworkStatusTaskQuery.Sql)
                    .AddInParameter("tenant",tenant).AddInParameter("owner",owner).AddInParameter("administrator",administrator?1:0)
                    .AddInParameter("localWorker",AiLocalMediaBackgroundTaskService.WorkerApiEngineKey).AddInParameter("timelineWorker",AiTimelineExportBackgroundTaskService.WorkerApiEngineKey)
                    .AddInParameter("runtimeType",type).AddInParameter("runtimeNetwork",network)).SetCommandTimeout(2).ToList<dynamic>();
                if(rows==null||rows.Count!=1)throw new InvalidOperationException("NativeStatusQueryUnavailable");
                return FrameworkStatusTaskQuery.Snapshot("scheduler-"+FrameworkStatusProtocol.Hash(tenant+"\n"+type+"\n"+network).Substring(0,16),JObject.FromObject((object)rows[0]),administrator,DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ",CultureInfo.InvariantCulture));
            },ct),cancellation);
        }
    }
}
