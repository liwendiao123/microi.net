using System.Net;
using System.Net.Http;
using System.Text;
using Microi.net;
using Microsoft.Data.Sqlite;
using Newtonsoft.Json.Linq;
using Xunit;

// 仅替代插件配置加载器；HTTP解析/共享采样/固定SQL与CLR协议均是实际候选源码。
public sealed class FrameworkStatusTaskAndComfyTests
{
    [Fact] public void IntegralDatabaseDecimalCountsRemainValidWhileNullAndFractionDoNotBecomeZero()
    {var row=new JObject{["Pending"]=1.0m,["Running"]=0.0m};Assert.Equal(1,(int)FrameworkStatusTaskQuery.Snapshot("scheduler-test",row,false,"2026-11-12T15:00:00.000Z")["metrics"][0]["value"]);foreach(var bad in new JToken[]{JValue.CreateNull(),new JValue(0.5),new JValue("0"),new JValue(false)}){row["Pending"]=bad;Assert.Throws<InvalidOperationException>(()=>FrameworkStatusTaskQuery.Snapshot("scheduler-test",row,false,"2026-11-12T15:00:00.000Z"));}}
    [Fact] public void ActualNativeCountSqlIsTenantOwnerWorkerAndRuntimeScoped()
    {
        using var db=new SqliteConnection("Data Source=:memory:");db.Open();using(var seed=db.CreateCommand())
        {
            seed.CommandText="CREATE TABLE mci_background_task(IsDeleted INTEGER,OsClient TEXT,UserKey TEXT,ApiEngineKey TEXT,RuntimeOsClientType TEXT,RuntimeOsClientNetwork TEXT,Status TEXT);"+
            "INSERT INTO mci_background_task VALUES(0,'nz','me','local','Product','Internal','Pending'),(0,'nz','other','local','Product','Internal','Running'),(0,'otherTenant','me','local','Product','Internal','Pending'),(0,'nz','me','otherWorker','Product','Internal','Pending'),(1,'nz','me','local','Product','Internal','Pending'),(0,'nz','me','local','Test','Internal','Pending'),(0,'nz','me','timeline','','','Succeeded');";seed.ExecuteNonQuery();
        }
        JObject Count(string owner,bool admin,string tenant="nz")
        {
            using var cmd=db.CreateCommand();cmd.CommandText=FrameworkStatusTaskQuery.Sql;
            foreach(var p in new Dictionary<string,object>{{"tenant",tenant},{"owner",owner},{"administrator",admin?1:0},{"localWorker","local"},{"timelineWorker","timeline"},
                {"runtimeType","Product"},{"runtimeNetwork","Internal"}})cmd.Parameters.AddWithValue(p.Key,p.Value);
            for(var index=0;index<AiLocalMediaBackgroundTaskService.PoolWorkerApiEngineKeys.Count;index++)
                cmd.Parameters.AddWithValue("localMediaPool"+index,AiLocalMediaBackgroundTaskService.PoolWorkerApiEngineKeys[index]);
            using var reader=cmd.ExecuteReader();Assert.True(reader.Read());return new JObject{["Pending"]=reader.GetInt64(0),["Running"]=reader.GetInt64(1)};
        }
        var own=Count("me",false);Assert.Equal(1,(int)own["Pending"]);Assert.Equal(0,(int)own["Running"]);
        Assert.Equal(1,(int)Count("other",false)["Running"]);Assert.Equal(1,(int)Count("me",true)["Running"]);
        Assert.Equal(0,(int)Count("me' OR 1=1 --",false)["Pending"]);Assert.Equal(0,(int)Count("me",true,"absent")["Pending"]);
        var snapshot=FrameworkStatusTaskQuery.Snapshot("scheduler-test",own,false,"2026-11-12T15:00:00.000Z");
        Assert.Equal("本人原生调度待执行",(string)snapshot["metrics"][0]["label"]);Assert.DoesNotContain("GPU空闲",snapshot.ToString());
        using(var additional=db.CreateCommand())
        {
            additional.CommandText="INSERT INTO mci_background_task VALUES(0,'nz','me','__microi_native_ai_local_image_10__','Product','Internal','Pending'),"+
                "(0,'nz','other','__microi_native_ai_local_image_9__','Product','Internal','Running'),"+
                "(0,'nz','me','__microi_native_ai_local_image_11__','Product','Internal','Pending');";
            additional.ExecuteNonQuery();
        }
        Assert.Equal(2,(int)Count("me",false)["Pending"]);
        Assert.Equal(0,(int)Count("me",false)["Running"]);
        Assert.Equal(2,(int)Count("me",true)["Running"]);
    }
    [Fact] public async Task ManyComfyReadersUseOneFixedGetAndNeverExposePromptOrEndpoint()
    {
        var handler=new Handler("{\"queue_running\":[[1,\"private-prompt-marker\"]],\"queue_pending\":[]}");using var http=new HttpClient(handler);long now=0;
        var service=new FrameworkStatusComfyTelemetry(http,Config,new FrameworkStatusSampler(()=>now));
        var all=await Task.WhenAll(Enumerable.Range(0,40).Select(_=>service.ReadAsync("nz",CancellationToken.None)));
        Assert.Equal(1,handler.Calls);Assert.Equal("/queue",handler.LastUri.AbsolutePath);Assert.Equal(HttpMethod.Get,handler.LastMethod);
        Assert.Equal(1,(int)all[0]["metrics"][0]["value"]);Assert.Equal(0,(int)all[0]["metrics"][1]["value"]);
        Assert.DoesNotContain("private-prompt-marker",all[0].ToString());Assert.DoesNotContain("127.0.0.1",all[0].ToString());
        all[0]["metrics"][0]["value"]=999;Assert.Equal(1,(int)all[1]["metrics"][0]["value"]);
        now=15000;await service.ReadAsync("nz",CancellationToken.None);Assert.Equal(2,handler.Calls);
    }
    [Theory] [InlineData("{\"queue_running\":0,\"queue_pending\":[]}")] [InlineData("{\"queue_running\":[],\"queue_running\":[],\"queue_pending\":[]}")] [InlineData("{\"queue_running\":[],\"queue_pending\":[]} true")] [InlineData("<html>no</html>")]
    public async Task MalformedComfyResponsesNeverBecomeAnIdleQueue(string payload)
    {
        using var http=new HttpClient(new Handler(payload));var service=new FrameworkStatusComfyTelemetry(http,Config,new FrameworkStatusSampler(()=>0));
        await Assert.ThrowsAsync<InvalidOperationException>(()=>service.ReadAsync("nz",CancellationToken.None));
    }
    [Fact] public async Task HttpFailurePreservesOriginalSampleAsStale()
    {
        long now=0;var handler=new Handler("{\"queue_running\":[1],\"queue_pending\":[]}");using var http=new HttpClient(handler);
        var service=new FrameworkStatusComfyTelemetry(http,Config,new FrameworkStatusSampler(()=>now));var first=await service.ReadAsync("nz",CancellationToken.None);
        handler.Status=HttpStatusCode.Forbidden;now=15000;var stale=await service.ReadAsync("nz",CancellationToken.None);
        Assert.Equal((string)first["observedAtUtc"],(string)stale["observedAtUtc"]);Assert.Equal("stale",(string)stale["metrics"][0]["status"]);Assert.Equal(1,(int)stale["metrics"][0]["value"]);
    }
    [Fact] public async Task OversizedAndRedirectResponsesAreNotFollowedOrProjected()
    {
        foreach(var handler in new[]{new Handler(new string(' ',262145)),new Handler("{}"){Status=HttpStatusCode.Redirect}})
        {using var http=new HttpClient(handler);var service=new FrameworkStatusComfyTelemetry(http,Config,new FrameworkStatusSampler(()=>0));await Assert.ThrowsAsync<InvalidOperationException>(()=>service.ReadAsync("nz",CancellationToken.None));Assert.Equal(1,handler.Calls);}
    }
    [Theory] [InlineData("other","http://127.0.0.1:8188/")] [InlineData("nz","http://127.0.0.1:8188/queue")] [InlineData("nz","http://127.0.0.1:8188/?x=1")] [InlineData("nz","http://user:pwd@127.0.0.1:8188/")]
    public void CrossTenantAndUntrustedAddressShapeFailBeforeAnyHttp(string tenant,string endpoint)
    {
        var handler=new Handler("{}");using var http=new HttpClient(handler);var service=new FrameworkStatusComfyTelemetry(http,_=>new AiLocalMediaConfiguration{OsClient=tenant,ResourceId="gpu0",Endpoint=endpoint},new FrameworkStatusSampler(()=>0));
        Assert.Throws<InvalidOperationException>((Action)(()=>{_ = service.ReadAsync("nz",CancellationToken.None);}));Assert.Equal(0,handler.Calls);
    }
    [Fact] public async Task ExpiredInactiveScopeCanBeEvictedButFreshOrRunningScopesCannot()
    {
        long now=0;var cache=new FrameworkStatusSampler(()=>now,maximumRegisteredResources:1);var sample=FrameworkStatusTaskQuery.Snapshot("scheduler-test",new JObject{["Pending"]=0,["Running"]=0},false,"2026-11-12T15:00:00.000Z");
        await cache.ReadAsync("old",_=>Task.FromResult(sample),CancellationToken.None);
        await Assert.ThrowsAsync<InvalidOperationException>(()=>cache.ReadAsync("new",_=>Task.FromResult(sample),CancellationToken.None));
        now=15000;Assert.NotNull(await cache.ReadAsync("new",_=>Task.FromResult(sample),CancellationToken.None));
        now=30000;var pending=new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);var inFlight=cache.ReadAsync("new",_=>pending.Task,CancellationToken.None);
        await Task.Delay(10);await Assert.ThrowsAsync<InvalidOperationException>(()=>cache.ReadAsync("third",_=>Task.FromResult(sample),CancellationToken.None));pending.SetResult(sample);await inFlight;
    }
    private static AiLocalMediaConfiguration Config(string tenant)=>new AiLocalMediaConfiguration{OsClient=tenant,ResourceId="gpu0",Endpoint="http://127.0.0.1:8188/"};
    private sealed class Handler:HttpMessageHandler
    {
        public string Payload;public HttpStatusCode Status=HttpStatusCode.OK;public int Calls;public Uri LastUri;public HttpMethod LastMethod;
        public Handler(string payload){Payload=payload;}
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct){Interlocked.Increment(ref Calls);LastUri=request.RequestUri;LastMethod=request.Method;return Task.FromResult(new HttpResponseMessage(Status){Content=new StringContent(Payload,Encoding.UTF8,"application/json")});}
    }
}
