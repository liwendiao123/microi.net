using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using Dos.Common;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests;

public class VideoFlowMirrorRuntimeTests
{
    const string Owner = "source-owner-000000000001", Actor = "admin-actor-000000000001", Project = "project-id-000000000001", Asset = "admin-asset-000000000001", Field = "media-field-000000000001";
    const string Origin = "https://nz.chongstech.com:61690", Secret = "mirror-test-shared-secret-at-least-32-bytes";
    static readonly JObject User = new() { ["Id"] = Actor };
    static string Hash(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
    static AiVideoFlowMirrorParam Request(byte[] bytes) => new() { Action = "Copy", OwnerId = Owner, ProjectId = Project,
        Path = "outputs/空白文本.txt", ExpectedSha256 = Hash(bytes), ExpectedSize = bytes.Length,
        RequestId = "mirror-request-000000000001", AssetId = Asset, FieldId = Field };
    sealed class Store : IAiVideoFlowFileReceiptStore
    {
        internal JObject? Row;
        public JObject? Read() => Row == null ? null : (JObject)Row.DeepClone();
        public bool Claim(string hash) { if (Row != null) return false; Row = new JObject { ["Hash"] = hash, ["State"] = "Submitted" }; return true; }
        public void Complete(string hash, JObject result) { Row!["State"] = "Completed"; Row["Result"] = result.DeepClone(); }
        public void Unknown(string hash) { if (Row?["State"]?.ToString() == "Submitted") Row["State"] = "Unknown"; }
    }
    sealed class Handler(Func<HttpRequestMessage,Task<HttpResponseMessage>> callback) : HttpMessageHandler
    {
        internal int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) { Calls++; return callback(request); }
    }
    sealed class Fixture
    {
        internal readonly Store Store = new(); internal readonly Handler Http; internal readonly AiVideoFlowRuntime Runtime;
        internal byte[]? Copied; internal int Puts, Downloads;
        internal Fixture(byte[] bytes, bool admin = true, bool correctProject = true, bool badHashHeader = false, bool badContent = false, bool interrupted = false)
        {
            Http = new Handler(async request => {
                if(interrupted)throw new OperationCanceledException();
                Assert.Equal("http://videoflow:3000/microi/file-copy", request.RequestUri!.ToString());
                var envelope = JObject.Parse(await request.Content!.ReadAsStringAsync()); var text = envelope.Value<string>("Payload")!;
                Assert.Equal(Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(Secret),Encoding.UTF8.GetBytes(text))),envelope.Value<string>("Signature"));
                var payload = JObject.Parse(text); Assert.Equal(Actor,payload.Value<string>("UserId"));Assert.Equal(Owner,payload.Value<string>("OwnerId"));
                Assert.Equal("trusted-session",payload.Value<string>("SessionToken"));Assert.Equal("admin",payload.Value<string>("Scope"));
                var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(badContent ? [9,9] : bytes) };
                response.Content.Headers.ContentType = new("application/octet-stream"); response.Content.Headers.ContentLength = bytes.Length;
                response.Headers.Add("X-Microi-File-Sha256",badHashHeader ? new string('a',64) : Hash(bytes)); return response;
            });
            Runtime = new AiVideoFlowRuntime(new HttpClient(Http), _=>new AiVideoFlowRuntime.Configuration { Enabled=true,ServiceUrl="http://videoflow:3000",SharedSecret=Secret,AllowedOrigins=[Origin],TimeoutSeconds=5 },
                (tenant,user,key)=>Task.FromResult(new AiVideoFlowRuntime.Actor { Tenant=tenant,UserId=Actor,SessionToken="trusted-session",SessionDid="trusted-device",SessionOrigin=Origin,IsAdministrator=admin }),
                (_,_)=>Task.FromResult(new DosResult(1)));
            Runtime.MirrorServices = new AiVideoFlowRuntime.MirrorDependencies {
                Hook=(tenant,user,key,p,token)=>Task.FromResult(key=="nz-videoflow-project-admin"
                    ? new DosResult(1,new JObject { ["Id"]=Project,["OwnerId"]=correctProject ? Owner : "other" })
                    : new DosResult(1,new JObject { ["Registered"] = Store.Row?.Value<string>("State") == "Completed", ["RegisteredPath"] = Store.Row?["Result"]?["Path"],
                        ["UploadField"]=new JObject { ["FieldId"]=Field,["FormDataId"]=Asset,["FormEngineKey"]="nz_asset" } })),
                Store=(tenant,owner,key)=>{ Assert.Equal(Actor,owner);return Store; },
                Put=async(tenant,path,stream,size,token)=>{ Puts++;Assert.EndsWith(".bin",path);using var memory=new MemoryStream();await stream.CopyToAsync(memory,token);Copied=memory.ToArray();return new DosResult(1); },
                Digest=(tenant,path,token)=>Task.FromResult(new JObject { ["Size"]=Copied!.Length,["Sha256"]=Hash(Copied) }),
                Download=(tenant,user,path,name,type)=>{ Downloads++;Assert.Equal("空白文本.txt",name);Assert.Equal("text/plain",type);return Task.FromResult(new DosResult(1,"https://api.example/api/HDFS/OpenPrivateFile?t=opaque")); },
                Proof=(tenant,user,p,path)=>"native-bound-upload-proof"
            };
        }
        internal Task<DosResult> Run(AiVideoFlowMirrorParam request,string key="nz-videoflow-admin-file") => Runtime.MirrorAsync("nz",User,key,request,CancellationToken.None);
    }
    [Theory][InlineData(0)][InlineData(37)]
    public async Task Mirror_is_version_bound_streamed_once_and_resolved_separately(int size)
    {
        var bytes=Enumerable.Range(0,size).Select(x=>(byte)x).ToArray();var f=new Fixture(bytes);var request=Request(bytes);
        var copied=await f.Run(request);Assert.Equal(1,copied.Code);Assert.Equal(bytes,f.Copied);Assert.Equal(0,f.Downloads);
        var upload=JObject.FromObject(copied.Data);Assert.Null(upload["DownloadUrl"]);Assert.Equal("native-bound-upload-proof",upload["File"]!["_UploadProof"]!.ToString());
        Assert.Equal(Owner,f.Store.Row!["Result"]!["SourceOwnerId"]!.ToString());Assert.DoesNotContain("trusted-session",f.Store.Row.ToString());
        Assert.Equal(1,(await f.Run(request)).Code);Assert.Equal(1,f.Http.Calls);Assert.Equal(1,f.Puts);
        request.Action="Resolve";var resolved=await f.Run(request);Assert.Equal(1,resolved.Code);Assert.Equal(1,f.Http.Calls);Assert.Equal(1,f.Downloads);
        Assert.Equal(Actor,JObject.FromObject(resolved.Data).Value<string>("OwnerId"));
    }
    [Theory][InlineData(false,true)][InlineData(true,false)]
    public async Task Real_administrator_and_main_database_project_owner_are_required(bool admin,bool project)
    { var f=new Fixture([],admin,project);Assert.NotEqual(1,(await f.Run(Request([]))).Code);Assert.Equal(0,f.Http.Calls);Assert.Null(f.Store.Row); }
    [Fact]
    public async Task Other_engine_and_oversized_or_virtual_files_never_open_source()
    {
        var f=new Fixture([]);var request=Request([]);Assert.NotEqual(1,(await f.Run(request,"nz-videoflow")).Code);
        request.ExpectedSize=AiVideoFlowRuntime.MaximumMirrorBytes+1;Assert.NotEqual(1,(await f.Run(request)).Code);
        request.ExpectedSize=0;request.ProjectId="__unassigned__";Assert.NotEqual(1,(await f.Run(request)).Code);Assert.Equal(0,f.Http.Calls);
    }
    [Theory][InlineData(true,false)][InlineData(false,true)]
    public async Task Wrong_header_or_actual_content_is_unknown_and_never_redownloaded(bool header,bool content)
    {
        byte[] bytes=[1,2];var f=new Fixture(bytes,badHashHeader:header,badContent:content);var request=Request(bytes);
        Assert.NotEqual(1,(await f.Run(request)).Code);Assert.Equal("Unknown",f.Store.Row!.Value<string>("State"));
        Assert.NotEqual(1,(await f.Run(request)).Code);Assert.Equal(1,f.Http.Calls);Assert.Equal(0,f.Downloads);
    }
    [Fact]
    public async Task Permanent_request_identity_cannot_change_source_version()
    { var f=new Fixture([]);var request=Request([]);Assert.Equal(1,(await f.Run(request)).Code);request.Path="other.txt";Assert.NotEqual(1,(await f.Run(request)).Code);Assert.Equal(1,f.Http.Calls); }
    [Fact]
    public async Task Interrupted_transport_and_failed_storage_readback_never_repeat_source_download()
    {
        foreach(var interrupted in new[]{false,true}){
            var f=new Fixture([],interrupted:interrupted);f.Runtime.MirrorServices.Digest=(_,_,_)=>Task.FromResult(new JObject { ["Size"]=0,["Sha256"]=new string('0',64) });
            var request=Request([]);Assert.NotEqual(1,(await f.Run(request)).Code);Assert.NotEqual(1,(await f.Run(request)).Code);
            Assert.Equal(1,f.Http.Calls);Assert.Equal("Unknown",f.Store.Row!.Value<string>("State"));Assert.Equal(0,f.Downloads);
        }
    }
    [Fact]
    public async Task Tampered_receipt_path_never_signs_an_unrelated_private_object()
    {
        var f=new Fixture([]);var request=Request([]);Assert.Equal(1,(await f.Run(request)).Code);
        f.Store.Row!["Result"]!["Path"]="nz/file/another-users-private-object.bin";request.Action="Resolve";
        Assert.NotEqual(1,(await f.Run(request)).Code);Assert.Equal(0,f.Downloads);Assert.Equal(1,f.Http.Calls);
    }
    [Theory][InlineData("../private.txt")][InlineData("/absolute")][InlineData("x/%2e%2e/y")][InlineData("x//y")][InlineData("x\\y")]
    public void Source_path_confusion_is_rejected_before_transport(string path)
    { var request=Request([]);request.Path=path;Assert.Throws<InvalidOperationException>(()=>AiVideoFlowRuntime.ValidateMirror(request)); }
    [Fact]
    public void File_receipts_are_not_generic_client_resources_even_for_administrators()
    { Assert.True(PlatformResourceSecurity.DeniesGenericClientAccess("MCI_AI_VIDEOFLOW_FILE_RECEIPT")); }
}
