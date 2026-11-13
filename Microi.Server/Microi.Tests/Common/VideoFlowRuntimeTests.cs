using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests;

public class VideoFlowRuntimeTests
{
    private const string Secret = "unit-test-secret-minimum-32-characters";
    private const string Token = "unit-test-active-session";
    private const string Origin = "https://nz.chongstech.com:61698";
    private static AiVideoFlowDispatchParam Request(string path = "/api/workspaces/list", string method = "GET") =>
        new() { Method = method, Path = path, RequestId = "videoflow-test-request-0001", Query = new JObject() };
    private static AiVideoFlowRuntime Create(HttpMessageHandler handler, bool admin = false,
        Func<object,string,Task<Dos.Common.DosResult>>? sink = null, string origin = Origin) =>
        new(new HttpClient(handler), _ => new AiVideoFlowRuntime.Configuration
        { Enabled = true, ServiceUrl = "http://videoflow:3000", SharedSecret = Secret, AllowedOrigins = [Origin], TimeoutSeconds = 5 },
        (tenant,user,key) => Task.FromResult(new AiVideoFlowRuntime.Actor
        { Tenant=tenant,UserId=user.Value<string>("Id"),SessionToken=Token,SessionDid="trusted-did",SessionOrigin=origin,IsAdministrator=admin }),
        sink ?? ((_,_) => Task.FromResult(new Dos.Common.DosResult(1))));

    [Fact]
    public void Signature_covers_exact_utf8_payload_identity_and_expiry()
    {
        var now = DateTimeOffset.FromUnixTimeSeconds(1800000000);
        var envelope = VideoFlowProtocol.Envelope("nz","actor",Token,"creator",VideoFlowProtocol.Normalize(Request()),Secret,false,now,"did",Origin);
        var payload = envelope.Value<string>("Payload")!;
        var parsed = JObject.Parse(payload);
        Assert.Equal("actor",parsed.Value<string>("UserId"));
        Assert.Equal(Token,parsed.Value<string>("SessionToken"));
        Assert.Equal("did",parsed.Value<string>("SessionDid"));
        Assert.Equal(1800000060,parsed.Value<long>("ExpiresAt"));
        Assert.Equal(Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(Secret),Encoding.UTF8.GetBytes(payload))),envelope.Value<string>("Signature"));
    }

    [Theory]
    [InlineData(31, false)]
    [InlineData(32, true)]
    [InlineData(256, true)]
    [InlineData(257, false)]
    public void Signing_secret_character_limits_match_server_configuration(int length, bool allowed)
    {
        // 多字节字符仍按与JS/Bun相同的字符串长度计数，不错误收紧为256个UTF-8字节。
        var secret = new string('界', length);
        var request = VideoFlowProtocol.Normalize(Request());
        if (allowed)
            Assert.NotNull(VideoFlowProtocol.Envelope("nz", "actor", Token, "creator", request, secret, false,
                DateTimeOffset.UtcNow, "did", Origin));
        else
            Assert.Throws<InvalidOperationException>(() => VideoFlowProtocol.Envelope("nz", "actor", Token, "creator",
                request, secret, false, DateTimeOffset.UtcNow, "did", Origin));
    }

    [Theory]
    [InlineData("/api/../settings/get")]
    [InlineData("/api/%2e%2e/settings/get")]
    [InlineData("https://evil.example/api/assets/list")]
    [InlineData("/api/assets/list?OwnerId=x")]
    public void Path_confusion_is_rejected(string path) => Assert.Throws<InvalidOperationException>(() => VideoFlowProtocol.Normalize(Request(path)));

    [Theory]
    [InlineData("OwnerId")]
    [InlineData("SessionToken")]
    [InlineData("Headers")]
    [InlineData("Endpoint")]
    public void Creator_cannot_supply_trusted_identity_or_transport(string key)
    { var request=Request(); request.Query![key]="forged"; Assert.Throws<InvalidOperationException>(()=>VideoFlowProtocol.Normalize(request)); }

    [Fact]
    public void Admin_owner_is_only_a_query_filter_and_cannot_override_envelope_identity()
    {
        var request=Request("/api/microi/admin/projects");request.Query!["OwnerId"]="other";
        Assert.Equal("other",VideoFlowProtocol.Normalize(request,true).Query.Value<string>("OwnerId"));
        request.Body=new JObject { ["OwnerId"]="other" };
        Assert.Throws<InvalidOperationException>(()=>VideoFlowProtocol.Normalize(request,true));
    }

    [Fact]
    public void Binary_json_channel_and_unconfigured_origins_are_rejected()
    {
        var request=Request();request.Body=new JObject { ["BodyBase64"]="AAAA" };
        Assert.Throws<InvalidOperationException>(()=>VideoFlowProtocol.Normalize(request));
        Assert.False(AiVideoFlowRuntime.IsOriginAllowed("https://nz.chongstech.com:61698.evil",[Origin]));
        Assert.False(AiVideoFlowRuntime.IsOriginAllowed(Origin,[]));
        Assert.False(AiVideoFlowRuntime.IsOriginAllowed(Origin+"/",[Origin]));
    }

    [Fact]
    public void VideoFlow_configuration_is_not_projected_or_inherited_by_other_tenants()
    {
        var fields=new[]{"AiVideoFlowEnabled","AiVideoFlowServiceUrl","AiVideoFlowSharedSecret","AiVideoFlowTimeoutSeconds","AiVideoFlowAllowedOrigins","AiVideoFlowModelId"};
        var values=new JObject();foreach(var field in fields)values[field]="private";
        var projection=TenantConfigurationSecurity.CreateV8Projection(values);
        foreach(var field in fields){Assert.Null(projection[field]);Assert.False(TenantConfigurationSecurity.ShouldCopyFromMain(field));}
        Assert.Equal("private",values.Value<string>("AiVideoFlowSharedSecret"));
    }

    [Theory]
    [InlineData("Read")][InlineData("List")][InlineData("Add")][InlineData("Edit")][InlineData("Delete")]
    public async Task Model_receipt_rejects_generic_client_crud_even_for_administrator(string operation)
    {
        var method=typeof(FormEngine).GetMethod("AuthorizeClientTableCoreAsync",System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic)!;
        var enumType=method.GetParameters()[2].ParameterType;
        var parameter=new DiyTableRowParam {_InvokeType="Client",_CurrentUser=JObject.FromObject(new {Id="admin",Level=9999})};
        var result=(Task<bool>)method.Invoke(new FormEngine(),[parameter,new JObject { ["Id"]="receipt-table",["Name"]="mci_ai_videoflow_model_receipt" },Enum.Parse(enumType,operation)])!;
        Assert.False(await result);
        Assert.True(PlatformResourceSecurity.DeniesGenericClientAccess("MCI_AI_VIDEOFLOW_MODEL_RECEIPT"));
    }

    [Fact]
    public void Platform_admin_matrix_does_not_authorize_account_name_alone_or_stale_roles()
    {
        var token=new JObject {["Id"]="admin",["Level"]=9999};
        var stored=new SysUser {Id="admin",Account="admin",Level=1,State=1,IsDeleted=0,RoleIds="[]"};
        Assert.False(PlatformAdministratorSecurity.HasEffectivePlatformAdministratorLevel(token,stored,[]));
        stored.Level=9999;stored.RoleIds="[\"role-admin\"]";
        Assert.False(PlatformAdministratorSecurity.HasEffectivePlatformAdministratorLevel(token,stored,[new SysRole {Id="role-admin",Level=9999,IsDeleted=1}]));
        Assert.True(PlatformAdministratorSecurity.HasEffectivePlatformAdministratorLevel(token,stored,[new SysRole {Id="role-admin",Level=9999,IsDeleted=0}]));
        token["Level"]=1;
        Assert.False(PlatformAdministratorSecurity.HasEffectivePlatformAdministratorLevel(token,stored,[new SysRole {Id="role-admin",Level=9999,IsDeleted=0}]));
        Assert.False(new V8Method().IsCurrentPlatformAdministrator());
    }

    [Fact]
    public async Task Upload_proof_requires_fixed_file_key_and_cannot_use_another_actor_or_path()
    {
        using var handler=new Handler(_=>throw new Exception("NoNetworkExpected"));
        var runtime=Create(handler);var user=JObject.FromObject(new {Id="actor"});
        var request=new AiVideoFlowUploadParam {FieldId="field",FormDataId="asset",Path="nz/file/original.mp4",UploadProof="forged"};
        Assert.Equal(1002,(await runtime.ValidateUploadAsync("nz",user,"nz-videoflow",request)).Code);
        request.Path="other/file/original.mp4";
        Assert.Equal(1002,(await runtime.ValidateUploadAsync("nz",user,"nz-videoflow-file",request)).Code);
        request.Path="nz/file/../original.mp4";
        Assert.Equal(1002,(await runtime.ValidateUploadAsync("nz",user,"nz-videoflow-file",request)).Code);
        request.Path="nz/file/original.mp4";
        Assert.Equal(1002,(await runtime.ValidateUploadAsync("nz",user,"nz-videoflow-file",request)).Code);
    }

    [Fact]
    public async Task Real_actor_resolver_rejects_forged_user_without_a_host_session()
    {
        var runtime=new AiVideoFlowRuntime();
        var result=await runtime.DispatchAsync("nz",new JObject {["Id"]="forged-admin",["Level"]=9999},"nz-videoflow-admin",Request("/api/microi/admin/projects"),TestContext.Current.CancellationToken);
        Assert.Equal(1001,result.Code);
    }

    [Fact]
    public async Task Fixed_key_and_admin_permission_are_enforced_before_network()
    {
        var sent=0;using var handler=new Handler(_=> {sent++;return Json("{}");});
        var runtime=Create(handler);var user=JObject.FromObject(new {Id="actor"});
        Assert.Equal(1002,(await runtime.DispatchAsync("nz",user,"other-key",Request(),default)).Code);
        Assert.Equal(1002,(await runtime.DispatchAsync("nz",user,"nz-videoflow-admin",Request("/api/microi/admin/projects"),default)).Code);
        Assert.Equal(1002,(await runtime.DispatchAsync("nz",user,"nz-videoflow",Request("/api/microi/admin/projects"),default)).Code);
        Assert.Equal(0,sent);
    }

    [Fact]
    public async Task Json_preserves_body_and_safe_cas_headers_without_session_leak()
    {
        JObject? envelope=null;Uri? destination=null;
        using var handler=new Handler(message=> {destination=message.RequestUri;envelope=JObject.Parse(message.Content!.ReadAsStringAsync().Result);return Json("{\"StatusCode\":200,\"ContentType\":\"application/json\",\"Body\":{\"Items\":[]},\"Headers\":{\"ETag\":\"v2\",\"Authorization\":\"secret\"}}");});
        var result=await Create(handler,true).DispatchAsync("nz",JObject.FromObject(new {Id="actor"}),"nz-videoflow",Request(),default);
        Assert.Equal(1,result.Code); Assert.Equal("http://videoflow:3000/microi/dispatch",destination!.ToString());
        var data=JObject.FromObject(result.Data);Assert.Equal("v2",data["Headers"]!["ETag"]);Assert.Null(data["Headers"]!["Authorization"]);
        Assert.Equal("creator",JObject.Parse(envelope!.Value<string>("Payload")!).Value<string>("Scope"));
        Assert.DoesNotContain(Token,JsonConvert.SerializeObject(result));
    }

    [Fact]
    public async Task Json_response_that_echoes_session_is_not_forwarded()
    {
        using var handler=new Handler(_=>Json(JsonConvert.SerializeObject(new {StatusCode=200,ContentType="application/json",Body=Token})));
        var result=await Create(handler).DispatchAsync("nz",JObject.FromObject(new {Id="actor"}),"nz-videoflow",Request(),default);
        Assert.Equal(0,result.Code);Assert.DoesNotContain(Token,JsonConvert.SerializeObject(result));
    }

    [Fact]
    public async Task Utf8_stream_preserves_multibyte_characters_and_line_boundaries()
    {
        var original="event: delta\ndata: 你好🌟\n\n{\"text\":\"完成\"}\n";var received=new StringBuilder();
        using var handler=new Handler(_=>StreamResponse(Encoding.UTF8.GetBytes(original)));
        var runtime=Create(handler,sink:(value,kind)=> {Assert.Equal("upstream",kind);received.Append(JObject.FromObject(value).Value<string>("Chunk"));return Task.FromResult(new Dos.Common.DosResult(1));});
        var result=await runtime.StreamAsync("nz",JObject.FromObject(new {Id="actor"}),"nz-videoflow-events",Request("/api/agent","POST"),default);
        Assert.Equal(1,result.Code);Assert.Equal(original,received.ToString());
    }

    [Fact]
    public async Task Stream_cancellation_interrupts_pending_read_and_never_reports_success()
    {
        using var source=new CancellationTokenSource();
        using var handler=new Handler(_=>StreamResponse([],true));
        source.CancelAfter(25);
        var result=await Create(handler).StreamAsync("nz",JObject.FromObject(new {Id="actor"}),"nz-videoflow-events",Request("/api/agent","POST"),source.Token);
        Assert.Equal(0,result.Code);Assert.Contains("VideoFlowRequestInterrupted",JsonConvert.SerializeObject(result));
    }

    private static HttpResponseMessage Json(string value)=>new(HttpStatusCode.OK) {Content=new StringContent(value,Encoding.UTF8,"application/json")};
    private static HttpResponseMessage StreamResponse(byte[] bytes,bool hang=false)
    { var result=new HttpResponseMessage(HttpStatusCode.OK) {Content=new StreamContent(new PieceStream(bytes,hang))};result.Content.Headers.ContentType=new("text/event-stream");return result; }
    private sealed class Handler(Func<HttpRequestMessage,HttpResponseMessage> handle) : HttpMessageHandler
    { protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token)=>Task.FromResult(handle(request)); }
    private sealed class PieceStream(byte[] bytes,bool hang=false) : Stream
    {
        private int index;
        public override bool CanRead=>true;public override bool CanSeek=>false;public override bool CanWrite=>false;
        public override long Length=>bytes.Length;public override long Position {get=>index;set=>throw new NotSupportedException();}
        public override void Flush()=>throw new NotSupportedException();
        public override int Read(byte[] buffer,int offset,int count) {if(index==bytes.Length)return 0;buffer[offset]=bytes[index++];return 1;}
        public override async Task<int> ReadAsync(byte[] buffer,int offset,int count,CancellationToken token) {if(hang)await Task.Delay(Timeout.Infinite,token);return Read(buffer,offset,count);}
        public override long Seek(long offset,SeekOrigin origin)=>throw new NotSupportedException();
        public override void SetLength(long value)=>throw new NotSupportedException();public override void Write(byte[] buffer,int offset,int count)=>throw new NotSupportedException();
    }
}
