using System.Net;
using System.Net.Http;
using System.Text;
using System.Security.Cryptography;
using Dos.Common;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.AI.Tests;

/// <summary>Runs the actual typed validator, Catalog, Queue and execution state machine against isolated HTTP/storage substitutes. No GPU/SQL acceptance claim.</summary>
public sealed class LocalMediaAce15Tests
{
    private const string Model = "ace_step_1.5_turbo_aio.safetensors";
    private const string GraphJson = "{\n  \"3\": {\n    \"class_type\": \"KSampler\",\n    \"inputs\": {\n      \"seed\": 0,\n      \"steps\": 8,\n      \"cfg\": 1,\n      \"sampler_name\": \"euler\",\n      \"scheduler\": \"simple\",\n      \"denoise\": 1,\n      \"model\": [\n        \"78\",\n        0\n      ],\n      \"positive\": [\n        \"94\",\n        0\n      ],\n      \"negative\": [\n        \"47\",\n        0\n      ],\n      \"latent_image\": [\n        \"98\",\n        0\n      ]\n    }\n  },\n  \"18\": {\n    \"class_type\": \"VAEDecodeAudio\",\n    \"inputs\": {\n      \"samples\": [\n        \"3\",\n        0\n      ],\n      \"vae\": [\n        \"97\",\n        2\n      ]\n    }\n  },\n  \"47\": {\n    \"class_type\": \"ConditioningZeroOut\",\n    \"inputs\": {\n      \"conditioning\": [\n        \"94\",\n        0\n      ]\n    }\n  },\n  \"78\": {\n    \"class_type\": \"ModelSamplingAuraFlow\",\n    \"inputs\": {\n      \"shift\": 3,\n      \"model\": [\n        \"97\",\n        0\n      ]\n    }\n  },\n  \"94\": {\n    \"class_type\": \"TextEncodeAceStepAudio1.5\",\n    \"inputs\": {\n      \"tags\": \"Instrumental cinematic background score, no vocals, no speech\",\n      \"lyrics\": \"[Instrumental]\",\n      \"seed\": 0,\n      \"bpm\": 120,\n      \"duration\": 15,\n      \"timesignature\": \"4\",\n      \"language\": \"unknown\",\n      \"keyscale\": \"E minor\",\n      \"generate_audio_codes\": true,\n      \"cfg_scale\": 2,\n      \"temperature\": 0.85,\n      \"top_p\": 0.9,\n      \"top_k\": 0,\n      \"min_p\": 0,\n      \"clip\": [\n        \"97\",\n        1\n      ]\n    }\n  },\n  \"97\": {\n    \"class_type\": \"CheckpointLoaderSimple\",\n    \"inputs\": {\n      \"ckpt_name\": \"ace_step_1.5_turbo_aio.safetensors\"\n    }\n  },\n  \"98\": {\n    \"class_type\": \"EmptyAceStep1.5LatentAudio\",\n    \"inputs\": {\n      \"seconds\": 15,\n      \"batch_size\": 1\n    }\n  },\n  \"106\": {\n    \"class_type\": \"SaveAudio\",\n    \"inputs\": {\n      \"audio\": [\n        \"18\",\n        0\n      ],\n      \"filename_prefix\": \"audio/microi-approved-ace15\"\n    }\n  }\n}\n";
    private static JObject Graph() => JObject.Parse(GraphJson);
    private static LocalMediaProfile Profile() => new() { Key = "ace15-t2music-turbo-15s", Kind = "audio", Enabled = true, Version = "1",
        MinimumFreeVramMiB = 32768, OutputNode = "106", OutputKey = "audio", Bindings = [
        new() {Node="94",Input="tags",Value="Prompt"},new() {Node="94",Input="seed",Value="Seed"},new(){Node="3",Input="seed",Value="Seed"}] };
    private static LocalMediaRequest Request() => new() { WorkflowKey="ace15-t2music-turbo-15s",Prompt="Instrumental cinematic underscore, no vocals",Frames=0,Seed=23,
        Music=new(){DurationSeconds=15,Instrumental=true} };
    private static JObject Loader(string type, JArray schema) => new() { [type]=new JObject { ["input"]=new JObject { ["required"]=new JObject { [type=="AudioEncoderLoader"?"audio_encoder_name":"ckpt_name"]=schema } } } };
    [Fact]
    public void TypedMusicBindsOnlyApprovedTagsAndSeedsAndPreservesSourceGraph()
    {
        var graph=Graph(); var before=graph.ToString(Formatting.None); var result=AiLocalMediaConfiguration.BindGraph(graph,Profile(),Request(),[]);
        Assert.Equal(Request().Prompt,result["94"]!["inputs"]!["tags"]!.ToString());
        Assert.Equal(23,result["94"]!["inputs"]!.Value<long>("seed"));Assert.Equal(23,result["3"]!["inputs"]!.Value<long>("seed"));
        Assert.Equal("[Instrumental]",result["94"]!["inputs"]!["lyrics"]!.ToString());
        Assert.Equal(15,result["98"]!["inputs"]!.Value<int>("seconds"));Assert.Equal(1,result["98"]!["inputs"]!.Value<int>("batch_size"));
        Assert.Equal(before,graph.ToString(Formatting.None));
    }
    [Theory]
    [InlineData("missing")][InlineData("duration")][InlineData("vocals")][InlineData("speech")][InlineData("ref")][InlineData("negative")]
    [InlineData("canvas")][InlineData("seed")][InlineData("prompt")][InlineData("control")][InlineData("otherProfile")]
    public void TypedMusicRejectsEveryUnapprovedRequestBeforeBinding(string failure)
    {
        var request=Request();var profile=Profile();
        if(failure=="missing")request.Music=null;if(failure=="duration")request.Music.DurationSeconds=16;if(failure=="vocals")request.Music.Instrumental=false;
        if(failure=="speech")request.Speech=new(){VoiceId="Vivian"};if(failure=="ref")request.AudioReference=new();if(failure=="negative")request.NegativePrompt="words";
        if(failure=="canvas")request.Width=640;if(failure=="seed")request.Seed=(long)uint.MaxValue+1;if(failure=="prompt")request.Prompt=new string('x',2001);
        if(failure=="control")request.Prompt="x\0x";if(failure=="otherProfile"){profile.Key="qwen-tts-customvoice";request.WorkflowKey=profile.Key;}
        Assert.Throws<InvalidOperationException>(()=>AiLocalMediaConfiguration.BindGraph(Graph(),profile,request,[]));
    }
    [Theory]
    [InlineData("model")][InlineData("lyrics")][InlineData("duration")][InlineData("batch")][InlineData("save")][InlineData("binding")]
    public void MusicCannotChangeItsFixedApprovedGraphContract(string failure)
    {
        var graph=Graph();var profile=Profile();
        if(failure=="model")graph["97"]!["inputs"]!["ckpt_name"]="other.safetensors";if(failure=="lyrics")graph["94"]!["inputs"]!["lyrics"]="vocals";
        if(failure=="duration")graph["94"]!["inputs"]!["duration"]=100;if(failure=="batch")graph["98"]!["inputs"]!["batch_size"]=2;
        if(failure=="save")graph["106"]!["class_type"]="SaveAudioMP3";if(failure=="binding")profile.Bindings.Add(new(){Node="94",Input="lyrics",Value="Prompt"});
        Assert.Throws<InvalidOperationException>(()=>AiLocalMediaConfiguration.BindGraph(graph,profile,Request(),[]));
    }
    [Theory]
    [InlineData("v1single")][InlineData("v1metadata")][InlineData("v3")]
    public async Task ActualV1AndV3LoaderSchemasAreSupportedStrictly(string format)
    {
        var graph=Graph();var schema=format=="v1single"?new JArray { new JArray(Model) }:format=="v1metadata"?new JArray(new JArray(Model),new JObject()):new JArray("COMBO",new JObject{["options"]=new JArray(Model)});
        Assert.Null(await AiLocalMediaReadiness.Check(graph,(_,_)=>Task.FromResult(Loader("CheckpointLoaderSimple",schema)),CancellationToken.None));
    }
    [Theory]
    [InlineData("empty")][InlineData("wrong")][InlineData("number")][InlineData("schema")][InlineData("missing")][InlineData("http")][InlineData("bareString")][InlineData("primitiveModel")]
    public async Task MissingOrAmbiguousLoaderChoicesFailClosed(string failure)
    {
        var schema=new JArray { new JArray(Model) };var value=Loader("CheckpointLoaderSimple",schema);
        if(failure=="empty")schema[0]=new JArray();if(failure=="wrong")schema[0]=new JArray("other");if(failure=="number")schema[0]=new JArray(23);
        if(failure=="schema")schema.Add("not metadata");if(failure=="missing")value=new JObject();if(failure=="bareString")schema[0]="model.safetensors";if(failure=="primitiveModel")schema[0]="STRING";
        var result=await AiLocalMediaReadiness.Check(Graph(),(_,_)=>failure=="http"?Task.FromException<JObject>(new HttpRequestException("secret-url")):Task.FromResult(value),CancellationToken.None);
        Assert.NotNull(result);Assert.DoesNotContain("secret",result);
    }
    [Theory]
    [InlineData("v1","absent",true)][InlineData("v1","false",true)][InlineData("v1","true",false)]
    [InlineData("v1","null",false)][InlineData("v1","string",false)][InlineData("v1","number",false)]
    [InlineData("v3","absent",true)][InlineData("v3","false",true)][InlineData("v3","true",false)]
    [InlineData("v3","null",false)][InlineData("v3","string",false)][InlineData("v3","number",false)]
    public async Task LoaderSchemasAreScalarOnlyAndNeverTreatMultiselectAsSingleFile(string format,string flag,bool accepted)
    {
        var metadata=new JObject();if(format=="v3")metadata["options"]=new JArray(Model);
        if(flag=="false")metadata["multiselect"]=false;if(flag=="true")metadata["multiselect"]=true;
        if(flag=="null")metadata["multiselect"]=JValue.CreateNull();if(flag=="string")metadata["multiselect"]="false";
        if(flag=="number")metadata["multiselect"]=0;
        var schema=format=="v1"?new JArray(new JArray(Model),metadata):new JArray("COMBO",metadata);
        var reason=await AiLocalMediaReadiness.Check(Graph(),(_,_)=>Task.FromResult(Loader("CheckpointLoaderSimple",schema)),CancellationToken.None);
        if(accepted)Assert.Null(reason);else Assert.Equal("LoaderSchemaUnsupported",reason);
    }
    [Fact]
    public async Task V3EmptyAudioEncoderPreciselyBlocksTheS2vFailureBeforePrompt()
    {
        var graph=JObject.Parse("{'8':{class_type:'AudioEncoderLoader',inputs:{audio_encoder_name:'wav2vec2_large_english_fp16.safetensors'}}}");
        Assert.Equal("LoaderChoiceUnavailable",await AiLocalMediaReadiness.Check(graph,(_,_)=>Task.FromResult(Loader("AudioEncoderLoader",new JArray("COMBO",new JObject{["options"]=new JArray()}))),CancellationToken.None));
    }
    [Fact]
    public async Task CancellationPropagatesAndKnownClassesCannotCauseArbitraryObjectInfoReads()
    {
        using var cancellation=new CancellationTokenSource();cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(()=>AiLocalMediaReadiness.Check(Graph(),(_,_)=>throw new Exception(),cancellation.Token));
        var graph=JObject.Parse("{'1':{class_type:'../../private',inputs:{}},'2':{class_type:'LoadAudio',inputs:{audio:'dynamic.flac'}}}");
        Assert.Null(await AiLocalMediaReadiness.Check(graph,(_,_)=>throw new Exception("Must not fetch arbitrary node classes"),CancellationToken.None));
    }
    [Fact]
    public void FifteenSecondStereoFlacUsesExistingBoundedNativeProbeWithoutWavDisguise()
    {
        var bytes=new byte[44];Encoding.ASCII.GetBytes("fLaC").CopyTo(bytes,0);bytes[4]=128;bytes[7]=34;
        var packed=((ulong)48000<<44)|((ulong)1<<41)|((ulong)15<<36)|720000UL;
        for(var i=0;i<8;i++)bytes[18+i]=(byte)(packed>>(56-8*i));bytes[42]=255;bytes[43]=248;
        var actual=AiLocalMediaFlacProbe.Validate(bytes);Assert.Equal(15000,actual.Value<long>("DurationMs"));Assert.Equal(2,actual.Value<int>("AudioChannels"));
        Assert.Equal("flac",actual.Value<string>("AudioCodec"));Assert.Equal("FLAC_STREAMINFO",actual.Value<string>("ProbeKind"));
    }
    [Fact]
    public async Task ActualCatalogShowsBlockedUntilChoicePresentAndNeverOffersSpeechForMusic()
    {
        using var fixture=new Fixture();fixture.Available=false;
        var first=await fixture.Runtime.GetModelsAsync("nz",fixture.User);Assert.Equal(1,first.Code);
        var item=JObject.FromObject(first.Data)["Profiles"]![0]!;Assert.Equal("Blocked",item.Value<string>("Status"));Assert.Equal("LoaderChoiceUnavailable",item.Value<string>("ReadinessReason"));
        Assert.Equal(JTokenType.Null,item["VoiceIds"]!.Type);Assert.Equal(JTokenType.Null,item["StylePresets"]!.Type);Assert.Equal("OperatorInventoryRequired",item.Value<string>("ModelBytesVerification"));
        fixture.Available=true;var next=await fixture.Runtime.GetModelsAsync("nz",fixture.User);item=JObject.FromObject(next.Data)["Profiles"]![0]!;
        Assert.Equal("Ready",item.Value<string>("Status"));Assert.Equal("InstrumentalBgm",item.Value<string>("AudioPurpose"));Assert.Equal(15,item.Value<int>("MusicDurationSeconds"));
        Assert.Equal(0,fixture.StoreCreations);Assert.Equal(0,fixture.PromptPosts);
        File.AppendAllText(fixture.GraphFile," ");Assert.Equal(0,(await fixture.Runtime.GetModelsAsync("nz",fixture.User)).Code);
    }
    [Fact]
    public async Task ActualQueueRejectsMissingLoaderBeforeGpuOrPersistenceAndRechecksNextAttempt()
    {
        using var fixture=new Fixture();fixture.Available=false;
        var blocked=await fixture.Runtime.QueueAsync("nz",fixture.User,"business");Assert.Equal(0,blocked.Code);
        Assert.Equal("WorkflowLoaders",JObject.FromObject(blocked.Data).Value<string>("Stage"));Assert.Equal(0,fixture.StoreCreations);Assert.Equal(0,fixture.PromptPosts);
        fixture.Available=true;fixture.FailBeforePersistence=true;
        var reached=await fixture.Runtime.QueueAsync("nz",fixture.User,"business");Assert.Equal(0,reached.Code);
        Assert.Equal("GpuCoordinator",JObject.FromObject(reached.Data).Value<string>("Stage"));Assert.Equal(1,fixture.StoreCreations);Assert.Equal(0,fixture.PromptPosts);
        Assert.Equal(new[]{"Load","Load"},fixture.Hooks);
    }
    [Fact]
    public async Task PreparingRechecksActualChoicesReleasesWithoutClaimAndNeverCreatesSecondGpuSlot()
    {
        using var fixture=new Fixture();fixture.Available=false;var parameters=fixture.Parameters();
        var result=await fixture.Run(Guid.NewGuid().ToString("N"),parameters,1);
        Assert.Equal(2,result.Code);Assert.Equal("ConfigurationDrift",JObject.FromObject(result.Data).Value<string>("Status"));
        Assert.Equal("Idle",fixture.Store.Read().State);Assert.Equal(0,fixture.PromptPosts);Assert.DoesNotContain("Claim",fixture.Hooks);
    }
    [Fact]
    public async Task SubmittedUnknownKeepsOriginalPromptEvenIfLoaderDisappearsAndNeverChecksOrPostsAgain()
    {
        using var fixture=new Fixture();var task=Guid.NewGuid().ToString("N");var parameters=fixture.Parameters();
        var first=await fixture.Run(task,parameters,1);Assert.Equal(2,first.Code);Assert.Equal("Submitted",fixture.Store.Read().State);
        Assert.Equal(1,fixture.PromptPosts);Assert.Equal(1,fixture.LoaderReads);Assert.Contains("Claim",fixture.Hooks);
        fixture.Available=false;var next=await fixture.Run(task,parameters,2);Assert.Equal(2,next.Code);
        Assert.Equal("Submitted",fixture.Store.Read().State);Assert.Equal(1,fixture.PromptPosts);Assert.Equal(1,fixture.LoaderReads);
        Assert.DoesNotContain("Fail",fixture.Hooks);Assert.DoesNotContain("Complete",fixture.Hooks);
    }
    private sealed class Fixture:HttpMessageHandler
    {
        internal readonly JObject User=new(){["Id"]="owner"};internal readonly FakeStore Store=new();internal readonly List<string> Hooks=[];
        internal readonly AiLocalMediaTaskRuntime Runtime;internal readonly string GraphFile;private readonly string root;private readonly HttpClient http;
        private readonly AiLocalMediaConfiguration config;private readonly LocalMediaProfile profile;
        internal bool Available=true,FailBeforePersistence;internal int StoreCreations,PromptPosts,LoaderReads;
        internal Fixture()
        {
            root=Path.Combine(AppContext.BaseDirectory,".tmp","ace15-runtime-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
            GraphFile=Path.Combine(root,"approved.json");File.WriteAllText(GraphFile,GraphJson,new UTF8Encoding(false));
            profile=Profile();profile.GraphFile="approved.json";profile.GraphSha256=Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(GraphFile))).ToLowerInvariant();
            config=new(){Enabled=true,OsClient="nz",CoordinatorTenant="nz",ResourceId="only-one-gpu",Endpoint="http://comfy.test/",AdmissionApiEngine="hook",WorkflowRoot=root,MinimumIdleFreeVramMiB=71680,Profiles=[profile]};
            http=new(this,false);Runtime=new(http,(_,_)=>config,_=>{StoreCreations++;if(FailBeforePersistence)throw new InvalidOperationException("IsolatedStopBeforeNativePersistence");return Store;},(_,_)=>true,
            (_,action,_,_,business,_,_,_,_,_)=>{Hooks.Add(action);return Task.FromResult(action=="Load"?new DosResult(1,new {BusinessId=business,RequestHash=new string('a',64),Request=JObject.FromObject(Request())}):new DosResult(1));});
        }
        internal JObject Parameters()
        {
            var request=JObject.FromObject(Request());var prof=JObject.FromObject(profile);var runtime=JObject.FromObject(config);
            return new(){["BusinessId"]="business",["RequestHash"]=new string('a',64),["Request"]=request,["EnvelopeHash"]=AiLocalMediaBackgroundTaskService.Hash(request.ToString(Formatting.None)),
            ["FrozenProfile"]=prof,["ProfileHash"]=AiLocalMediaBackgroundTaskService.Hash(prof.ToString(Formatting.None)),["FrozenRuntime"]=runtime,["RuntimeHash"]=AiLocalMediaBackgroundTaskService.Hash(runtime.ToString(Formatting.None))};
        }
        internal Task<DosResult> Run(string id,JObject p,long fence)=>Runtime.RunAsync(id,fence,"nz",User,p,CancellationToken.None);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken cancellation)
        {
            var path=request.RequestUri!.AbsolutePath;
            if(path=="/object_info/CheckpointLoaderSimple"){LoaderReads++;return Reply(Loader("CheckpointLoaderSimple",new JArray { Available?new JArray(Model):new JArray() }));}
            if(path=="/queue")return Reply(JObject.Parse("{queue_running:[],queue_pending:[]}"));
            if(path=="/system_stats")return Reply(JObject.Parse("{devices:[{type:'cuda',vram_free:85899345920,torch_vram_free:0}]}"));
            if(path=="/free")return Reply(new());
            if(path=="/prompt") {PromptPosts++;var body=JObject.Parse(await request.Content!.ReadAsStringAsync(cancellation));Assert.Equal("[Instrumental]",body["prompt"]!["94"]!["inputs"]!["lyrics"]!.ToString());return Reply(new(){["prompt_id"]=body["prompt_id"]});}
            if(path.StartsWith("/history/",StringComparison.Ordinal))return Reply(new());
            throw new InvalidOperationException("Unexpected endpoint "+path);
        }
        private static HttpResponseMessage Reply(JObject body)=>new(HttpStatusCode.OK){Content=new StringContent(body.ToString(Formatting.None),Encoding.UTF8,"application/json")};
        protected override void Dispose(bool disposing)
        {
            if(disposing){http.Dispose();File.Delete(GraphFile);Directory.Delete(root);}base.Dispose(disposing);
        }
    }
    private sealed class FakeStore:ILocalMediaGpuStore
    {
        private AiLocalMediaGpuStore.Row row=new(){ResourceId="only-one-gpu",State="Idle"};private readonly Dictionary<string,string> receipts=[];
        public AiLocalMediaGpuStore.Row? Acquire(string key,string prompt,long fence){if(row.State=="Idle")row=new(){ResourceId="only-one-gpu",TaskKey=key,PromptId=prompt,Fence=fence,State="Preparing"};if(row.TaskKey!=key||row.Fence>fence)return null;row.Fence=fence;return row;}
        public AiLocalMediaGpuStore.Row Read()=>row;public string? ReadReceipt(string key)=>receipts.GetValueOrDefault(key);public void SaveReceipt(string key,string json)=>receipts.Add(key,json);
        public bool Transition(string key,long fence,string before,string after,string? result=null){if(row.TaskKey!=key||row.Fence!=fence||row.State!=before)return false;row.State=after;row.ResultJson=result!;return true;}
        public bool Release(string key,long fence,string before){if(row.TaskKey!=key||row.Fence!=fence||row.State!=before)return false;row=new(){ResourceId="only-one-gpu",State="Idle"};return true;}
    }
}
