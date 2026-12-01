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
        var fields=new[]{"AiVideoFlowEnabled","AiVideoFlowServiceUrl","AiVideoFlowSharedSecret","AiVideoFlowTimeoutSeconds","AiVideoFlowAllowedOrigins","AiVideoFlowModelId","AiVideoFlowModels",VideoFlowDirectorCpuPolicy.Field};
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
    public async Task Original_audio_fixed_engine_still_rejects_forged_upload_and_other_field_or_tenant()
    {
        using var handler = new Handler(_ => throw new Exception("NoNetworkExpected")); var runtime = Create(handler);
        var user = new JObject { ["Id"] = "actor" };
        var result = await runtime.ValidateUploadAsync("nz", user, "nz-audio-command",
            new AiVideoFlowUploadParam { FieldId = "AudioSource", FormDataId = "asset", Path = "nz/file/original.m4a", UploadProof = "forged" });
        Assert.Equal(1002, result.Code); Assert.Equal("VideoFlowUploadProofRejected", JObject.FromObject(result.Data).Value<string>("Reason"));
        result = await runtime.ValidateUploadAsync("nz", user, "any-audio-command",
            new AiVideoFlowUploadParam { FieldId = "AudioSource", FormDataId = "asset", Path = "nz/file/original.m4a", UploadProof = "forged" });
        Assert.Equal(1002, result.Code); Assert.Equal("VideoFlowFileEngineRequired", JObject.FromObject(result.Data).Value<string>("Reason"));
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

    private const string ModelResponse = "{\"id\":\"test-completion\",\"created\":1,\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"safe answer\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":2,\"total_tokens\":5}}";

    // 执行真实生产提交管线，HTTP/账务/回执只替换边界，不请求供应商或写客户数据。
    private sealed class ModelHarness : IDisposable
    {
        internal int Sends, Debits;
        internal string? State;
        internal JObject? Receipt;
        internal string? FailSave;
        internal bool FailDebit, FailDiagnostic;
        internal bool PreserveAssistantReasoning;
        private readonly ModelHandler handler;
        private readonly HttpClient client;
        internal ModelHarness(Func<HttpResponseMessage> response)
        { handler = new ModelHandler(response); client = new HttpClient(handler); }
        internal async Task<Dos.Common.DosResult> Run(CancellationToken token = default)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "https://invalid.test/chat/completions");
            request.Headers.Authorization = new("Bearer", "never-persist-this-secret");
            var result = await VideoFlowModelExecution.ExecuteAsync(client, request, "test-request", (state, result) =>
            {
                if (FailSave == state) throw new InvalidOperationException("VideoFlowModelReceiptReadbackFailed");
                State = state; Receipt = JObject.FromObject(result);
            }, _ =>
            {
                Debits++;
                if (FailDebit) throw new InvalidOperationException("private-sql-with-secret");
                return new { RelayTokens = 5 };
            }, diagnostic =>
            {
                if (FailDiagnostic) throw new IOException("private-database-password");
                var next = AiVideoFlowModelReceiptStore.UnknownResult(State ?? "Submitted", "hash", "hash", Receipt, diagnostic);
                if (next != null) { State = "Unknown"; Receipt = next; }
            }, token, PreserveAssistantReasoning);
            Sends = handler.Calls;
            return result;
        }
        public void Dispose() => client.Dispose();
    }
    private sealed class ModelHandler(Func<HttpResponseMessage> response) : HttpMessageHandler
    {
        internal int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        { Calls++; return Task.FromResult(response()); }
    }
    private static JObject Diagnostic(Dos.Common.DosResult result) => (JObject)JObject.FromObject(result.DataAppend)["VideoFlowModelDiagnostics"]!;

    [Fact]
    public async Task Model_success_preserves_usage_and_complete_response_digest_without_replaying()
    {
        using var harness = new ModelHarness(() => Json(ModelResponse));
        var result = await harness.Run();
        Assert.Equal(1, result.Code); Assert.Equal("Completed", harness.State);
        Assert.Equal(1, harness.Sends); Assert.Equal(1, harness.Debits);
        var diagnostic = Diagnostic(result);
        Assert.Equal("SavingCompletionReceipt", diagnostic.Value<string>("Stage"));
        Assert.Equal(200, diagnostic.Value<int>("HttpStatus"));
        Assert.True(diagnostic.Value<bool>("ResponseComplete"));
        Assert.Equal(Encoding.UTF8.GetByteCount(ModelResponse), diagnostic.Value<int>("ResponseBytes"));
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(ModelResponse))), diagnostic.Value<string>("ResponseSha256"));
        Assert.Equal(5, JObject.FromObject(result.DataAppend).Value<int>("RelayTokens"));
        Assert.Null(diagnostic.Value<string>("ExceptionType"));
        Assert.DoesNotContain("safe answer", diagnostic.ToString());
    }

    [Theory]
    [InlineData("{\"secret\":\"never-persist-this-secret\",", "ParsingResponse", "VideoFlowModelResponseJsonInvalid")]
    [InlineData("{}", "ValidatingCompletion", "VideoFlowModelCompletionMissing")]
    [InlineData("""{"choices":[{"message":{"role":"assistant","tool_calls":[{"index":2,"id":"call_test","type":"function","function":{"name":"inspect","arguments":"{}"}}]}}]}""", "ValidatingCompletion", "VideoFlowModelToolCallIndexInvalid")]
    public async Task Model_invalid_provider_response_records_actual_boundary_and_never_debits(string body, string stage, string reason)
    {
        using var harness = new ModelHarness(() => Json(body));
        var result = await harness.Run();
        Assert.Equal(0, result.Code); Assert.Equal("Unknown", harness.State);
        Assert.Equal(1, harness.Sends); Assert.Equal(0, harness.Debits);
        var diagnostic = Diagnostic(result);
        Assert.Equal(stage, diagnostic.Value<string>("Stage")); Assert.Equal(reason, diagnostic.Value<string>("ReasonCode"));
        Assert.True(diagnostic.Value<bool>("ResponseComplete"));
        Assert.DoesNotContain("never-persist-this-secret", harness.Receipt!.ToString());
        Assert.Null(diagnostic["Message"]); Assert.Null(diagnostic["StackTrace"]);
    }

    [Theory]
    [InlineData("ProviderCompleted", false, "SavingProviderReceipt", false)]
    [InlineData(null, true, "AccountingUsage", true)]
    [InlineData("Completed", false, "SavingCompletionReceipt", true)]
    public async Task Model_local_finalization_failure_keeps_real_provider_receipt_when_available(string? failSave, bool failDebit, string stage, bool preservesCompletion)
    {
        using var harness = new ModelHarness(() => Json(ModelResponse)) { FailSave = failSave, FailDebit = failDebit };
        var result = await harness.Run();
        Assert.Equal(0, result.Code); Assert.Equal("Unknown", harness.State); Assert.Equal(1, harness.Sends);
        Assert.Equal(stage, Diagnostic(result).Value<string>("Stage"));
        Assert.Equal(preservesCompletion, harness.Receipt!["Data"]?["Completion"] != null);
        Assert.DoesNotContain("private-sql-with-secret", harness.Receipt.ToString());
        Assert.False(JObject.FromObject(result.Data).Value<bool>("CanRetry"));
        var replay = MicroiAI.ReadVideoFlowModelReceipt(new JObject { ["Hash"] = "hash", ["State"] = "Unknown", ["Result"] = harness.Receipt }, "hash");
        Assert.Equal(0, replay.Code); Assert.Contains("AlreadySubmitted", JsonConvert.SerializeObject(replay));
    }

    [Fact]
    public async Task Model_transport_failure_and_diagnostic_store_failure_never_retry()
    {
        using var harness = new ModelHarness(() => throw new HttpRequestException("never-persist-this-secret")) { FailDiagnostic = true };
        var result = await harness.Run();
        Assert.Equal(0, result.Code); Assert.Equal("Submitted", harness.State); Assert.Equal(1, harness.Sends);
        var diagnostic = Diagnostic(result);
        Assert.Equal("SendingRequest", diagnostic.Value<string>("Stage"));
        Assert.Equal("VideoFlowModelTransportFailed", diagnostic.Value<string>("ReasonCode"));
        Assert.Null(diagnostic.Value<int?>("HttpStatus")); Assert.Null(diagnostic.Value<long?>("ResponseBytes"));
        Assert.DoesNotContain("never-persist-this-secret", JsonConvert.SerializeObject(result));
    }

    [Fact]
    public async Task Model_submission_checkpoint_failure_does_not_send_or_debit()
    {
        using var harness = new ModelHarness(() => Json(ModelResponse)) { FailSave = "Submitted" };
        var result = await harness.Run();
        Assert.Equal(0, result.Code); Assert.Equal(0, harness.Sends); Assert.Equal(0, harness.Debits);
        Assert.Equal("SavingSubmissionReceipt", Diagnostic(result).Value<string>("Stage"));
    }

    [Fact]
    public async Task Model_declared_oversized_response_is_not_read_or_claimed_as_hashed()
    {
        using var harness = new ModelHarness(() =>
        {
            var response = Json("private-body"); response.Content.Headers.ContentLength = VideoFlowModelProtocol.MaximumBytes + 1;
            return response;
        });
        var result = await harness.Run(); var diagnostic = Diagnostic(result);
        Assert.Equal("Unknown", harness.State); Assert.Equal(0, harness.Debits);
        Assert.Equal("VideoFlowModelResponseTooLarge", diagnostic.Value<string>("ReasonCode"));
        Assert.Null(diagnostic.Value<long?>("ResponseBytes")); Assert.Null(diagnostic.Value<string>("ResponseSha256"));
        Assert.False(diagnostic.Value<bool>("ResponseComplete"));
    }

    [Fact]
    public async Task Model_rejection_is_durable_even_when_error_body_is_invalid_utf8()
    {
        using var harness = new ModelHarness(() => new HttpResponseMessage(HttpStatusCode.TooManyRequests) { Content = new ByteArrayContent([0xff]) });
        var result = await harness.Run();
        Assert.Equal("Rejected", harness.State); Assert.Equal(0, harness.Debits); Assert.Equal(1, harness.Sends);
        Assert.Equal(429, Diagnostic(result).Value<int>("HttpStatus"));
        Assert.True(Diagnostic(result).Value<bool>("ResponseComplete"));
        Assert.Equal("VideoFlowModelResponseEncodingInvalid", Diagnostic(result).Value<string>("ReasonCode"));
        Assert.Equal("VideoFlowModelUpstreamRejected", JObject.FromObject(result.Data).Value<string>("ReasonCode"));
    }

    [Theory]
    [InlineData(408)]
    [InlineData(500)]
    [InlineData(502)]
    [InlineData(503)]
    [InlineData(504)]
    [InlineData(524)]
    public async Task Model_gateway_or_provider_failure_stays_unknown_and_never_retries(int status)
    {
        using var harness = new ModelHarness(() => new HttpResponseMessage((HttpStatusCode)status)
        { Content = new StringContent("private-gateway-body-never-persist") });
        var result = await harness.Run();
        Assert.Equal("Unknown", harness.State); Assert.Equal(0, result.Code);
        Assert.Equal(1, harness.Sends); Assert.Equal(0, harness.Debits);
        Assert.True(JObject.FromObject(result.Data).Value<bool>("RequiresManualReview"));
        Assert.False(JObject.FromObject(result.Data).Value<bool>("CanRetry"));
        Assert.Equal(status, Diagnostic(result).Value<int>("HttpStatus"));
        Assert.DoesNotContain("private-gateway-body", harness.Receipt!.ToString());
    }

    [Fact]
    public async Task Model_partial_error_response_is_not_treated_as_definitive_rejection()
    {
        using var harness = new ModelHarness(() =>
        {
            var response = new HttpResponseMessage(HttpStatusCode.TooManyRequests) { Content = new StringContent("prefix") };
            response.Content.Headers.ContentLength = 30;
            return response;
        });
        var result = await harness.Run();
        Assert.Equal("Unknown", harness.State); Assert.Equal(1, harness.Sends); Assert.Equal(0, harness.Debits);
        Assert.False(Diagnostic(result).Value<bool>("ResponseComplete"));
        Assert.False(JObject.FromObject(result.Data).Value<bool>("CanRetry"));
    }

    [Fact]
    public async Task Model_trusted_reasoning_survives_durable_completion_without_entering_diagnostics()
    {
        var response = JObject.Parse(ModelResponse);
        response["choices"]![0]!["message"]!["reasoning_content"] = "private-protocol-state";
        using var harness = new ModelHarness(() => Json(response.ToString())) { PreserveAssistantReasoning = true };
        var result = await harness.Run();
        Assert.Equal("Completed", harness.State); Assert.Equal(1, harness.Sends);
        Assert.Equal("private-protocol-state", harness.Receipt!["Data"]!["Completion"]!["choices"]![0]!["message"]!.Value<string>("reasoning_content"));
        Assert.DoesNotContain("private-protocol-state", Diagnostic(result).ToString());
    }

    [Fact]
    public async Task Model_partial_response_digest_is_explicitly_a_prefix_and_cancelled_read_stays_unknown()
    {
        using var cancellation = new CancellationTokenSource();
        using var harness = new ModelHarness(() => new HttpResponseMessage(HttpStatusCode.OK)
        { Content = new StreamContent(new ModelInterruptedStream(cancellation)) });
        var result = await harness.Run(cancellation.Token);
        var diagnostic = Diagnostic(result);
        Assert.Equal("Unknown", harness.State); Assert.Equal(0, harness.Debits); Assert.Equal(1, harness.Sends);
        Assert.Equal("ReadingResponse", diagnostic.Value<string>("Stage"));
        Assert.False(diagnostic.Value<bool>("ResponseComplete")); Assert.Equal(1, diagnostic.Value<int>("ResponseBytes"));
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData([123])), diagnostic.Value<string>("ResponseSha256"));
        Assert.Equal("VideoFlowModelRequestInterrupted", diagnostic.Value<string>("ReasonCode"));
    }
    private sealed class ModelInterruptedStream(CancellationTokenSource source) : MemoryStream
    {
        private bool first = true;
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken token)
        {
            if (first) { first = false; buffer[offset] = 123; return Task.FromResult(1); }
            source.Cancel(); token.ThrowIfCancellationRequested(); return Task.FromResult(0);
        }
    }

    [Theory]
    [InlineData("Unknown", "hash")]
    [InlineData("Completed", "hash")]
    [InlineData("Rejected", "hash")]
    [InlineData("Submitted", "other-hash")]
    public void Model_late_diagnostic_does_not_change_terminal_history_or_other_input(string state, string hash)
    {
        var previous = JObject.FromObject(new Dos.Common.DosResult(1, new { Completion = "unchanged" }));
        var original = previous.ToString();
        Assert.Null(AiVideoFlowModelReceiptStore.UnknownResult(state, hash, "hash", previous, new JObject()));
        Assert.Equal(original, previous.ToString());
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
