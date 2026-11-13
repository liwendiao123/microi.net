using System.Net;
using System.Data.Common;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Dos.Common;
using Dos.ORM;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[CollectionDefinition("OCR gateway diagnostics", DisableParallelization = true)]
public sealed class OcrGatewayDiagnosticsCollection { }

[Collection("OCR gateway diagnostics")]
public sealed class OcrGatewayDiagnosticsTests
{
    private const string SyntheticSecret = "synthetic-do-not-disclose-908";

    [Fact]
    public async Task Timeout_returns_the_same_local_trace_as_the_structured_log()
    {
        using var fixture = new GatewayFixture((_, _) => throw new TaskCanceledException("not logged"));
        var result = await fixture.Gateway.RecognizeAsync(fixture.Request());
        Assert.Equal(0, result.Code);
        Assert.Contains("OCR 服务调用超时。", result.Msg);
        var trace = ReadLocalTrace(result.Msg);
        var log = Assert.Single(fixture.Logs.Items);
        Assert.Equal("ProviderTimeout", log.Action);
        Assert.Equal(trace, log.TraceId);
        Assert.Equal(trace, log.TargetId);
        Assert.Contains(trace, log.Content);
    }

    [Fact]
    public async Task Tenant_timeout_cancels_the_actual_HTTP_handler_without_retry()
    {
        var calls = 0;
        using var fixture = new GatewayFixture(async (_, token) => {
            calls++;
            await Task.Delay(Timeout.Infinite, token);
            throw new InvalidOperationException("Cancellation must stop the handler");
        });
        var result = await fixture.Gateway.RecognizeAsync(fixture.Request());
        Assert.Contains("OCR 服务调用超时。", result.Msg);
        Assert.Equal(1, calls);
        var log = Assert.Single(fixture.Logs.Items);
        Assert.Equal(ReadLocalTrace(result.Msg), log.TraceId);
        Assert.True(log.DurationMs >= 800);
        Assert.Contains("ElapsedMilliseconds=", log.Content);
    }

    [Fact]
    public async Task Caller_cancellation_is_distinct_and_keeps_local_trace()
    {
        using var cancellation = new CancellationTokenSource();
        using var fixture = new GatewayFixture((_, _) => { cancellation.Cancel(); throw new OperationCanceledException(); });
        var result = await fixture.Gateway.RecognizeAsync(fixture.Request(), cancellation.Token);
        Assert.Contains("OCR 请求已取消。", result.Msg);
        Assert.Equal(ReadLocalTrace(result.Msg), Assert.Single(fixture.Logs.Items).TraceId);
        Assert.Equal("RequestCancelled", fixture.Logs.Items[0].Action);
    }

    [Theory]
    [InlineData(500)]
    [InlineData(400)]
    public async Task Non_success_HTTP_retains_only_typed_diagnostics_and_local_trace(int status)
    {
        var body = new JObject { ["errorCode"] = 4201, ["logId"] = SyntheticSecret,
            ["errorMsg"] = "RuntimeError: Authorization=Bearer " + SyntheticSecret + " document=private-text",
            ["result"] = new JObject { ["text"] = "private-recognized-text" } };
        using var fixture = GatewayFixture.Response(status, body.ToString(Formatting.None));
        var result = await fixture.Gateway.RecognizeAsync(fixture.Request());
        Assert.Equal(0, result.Code);
        Assert.Null(result.Data);
        Assert.Contains("HTTP " + status, result.Msg);
        Assert.Contains("ProviderErrorCode=4201", result.Msg);
        Assert.Contains("ProviderErrorType=RuntimeError", result.Msg);
        var log = Assert.Single(fixture.Logs.Items);
        Assert.Equal("ProviderHttpError", log.Action);
        Assert.Equal(ReadLocalTrace(result.Msg), log.TraceId);
        Assert.Contains("ProviderTraceSha256=" + Sha(SyntheticSecret), log.Content);
        Assert.DoesNotContain(SyntheticSecret, result.Msg + log.Content);
        Assert.DoesNotContain("private-", result.Msg + log.Content);
        Assert.DoesNotContain("query-secret", log.Content);
        Assert.DoesNotContain("header-secret", log.Content);
    }

    [Theory]
    [InlineData("<html>secret=synthetic-do-not-disclose-908</html>")]
    [InlineData("{\"errorMsg\":\"private recognized text\"")]
    [InlineData("[]")]
    public async Task Non_JSON_or_non_object_error_never_leaks_body(string body)
    {
        using var fixture = GatewayFixture.Response(500, body);
        var result = await fixture.Gateway.RecognizeAsync(fixture.Request());
        Assert.Equal(0, result.Code);
        Assert.Contains("HTTP 500", result.Msg);
        Assert.DoesNotContain(body, result.Msg + Assert.Single(fixture.Logs.Items).Content);
        ReadLocalTrace(result.Msg);
    }

    [Fact]
    public async Task HTTP200_provider_error_does_not_echo_error_message_or_provider_trace()
    {
        using var fixture = GatewayFixture.Response(200, new JObject {
            ["errorCode"] = -1, ["logId"] = SyntheticSecret + "\r\nForged=true",
            ["errorMsg"] = "ValueError: " + SyntheticSecret + " private-recognized-text" }.ToString());
        var result = await fixture.Gateway.RecognizeAsync(fixture.Request());
        Assert.Equal(0, result.Code);
        Assert.Contains("ProviderErrorCode=-1", result.Msg);
        Assert.Contains("ProviderErrorType=ValueError", result.Msg);
        var log = Assert.Single(fixture.Logs.Items);
        Assert.Equal(ReadLocalTrace(result.Msg), log.TraceId);
        Assert.DoesNotContain(SyntheticSecret, result.Msg + log.Content);
        Assert.DoesNotContain("Forged=true", result.Msg + log.Content);
        Assert.DoesNotContain("private-recognized-text", result.Msg + log.Content);
    }

    [Theory]
    [InlineData("unsafe\r\nInjected=true")]
    [InlineData("unsafe;secret=x")]
    public void Successful_trace_rejects_control_or_delimiter_injection(string upstream)
    {
        const string fallback = "0123456789abcdef0123456789abcdef";
        var result = MicroiOcr.ParseProviderResponse(new JObject { ["logId"] = upstream, ["text"] = "正常文本" }.ToString(), "PaddleX", 10, fallback);
        Assert.Equal(1, result.Code);
        Assert.Equal(fallback, result.Data.TraceId);
        Assert.Equal("正常文本", result.Data.Text);
    }

    [Fact]
    public void Successful_trace_is_bounded_and_legacy_safe_identifier_is_preserved()
    {
        var tooLong = MicroiOcr.ParseProviderResponse(new JObject { ["logId"] = new string('a', 4096), ["text"] = "文本" }.ToString(), "PaddleX", 10, "fallback-trace");
        Assert.Equal("fallback-trace", tooLong.Data.TraceId);
        var legacy = MicroiOcr.ParseProviderResponse("{\"logId\":\"paddle-log-1\",\"text\":\"文本\"}", "PaddleX", 10);
        Assert.Equal("paddle-log-1", legacy.Data.TraceId);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Processing_options_preserve_omitted_false_true_and_server_floor(bool? option)
    {
        using var fixture = GatewayFixture.Response(200, "{\"logId\":\"provider-ok\",\"errorCode\":0,\"result\":{\"ocrResults\":[{\"prunedResult\":{\"rec_texts\":[\"正常文本\"],\"rec_scores\":[0.9]}}]}}");
        var input = fixture.Request();
        input.UseDocOrientationClassify = option; input.UseDocUnwarping = option;
        input.UseTextlineOrientation = option; input.ReturnWordBox = option;
        input.TextRecScoreThresh = 0.1m;
        var result = await fixture.Gateway.RecognizeAsync(input);
        Assert.Equal(1, result.Code);
        var payload = fixture.Payload!;
        foreach (var key in new[] { "useDocOrientationClassify", "useDocUnwarping", "useTextlineOrientation", "returnWordBox" })
            if (option.HasValue) Assert.Equal(option, payload.Value<bool?>(key)); else Assert.Null(payload[key]);
        Assert.False(payload.Value<bool>("visualize"));
        Assert.Equal(0.6m, payload.Value<decimal>("textRecScoreThresh"));
        Assert.Equal(0, payload.Value<int>("fileType"));
        Assert.Equal("正常文本", result.Data.Text);
        Assert.Empty(fixture.Logs.Items);
    }

    [Fact]
    public async Task Oversize_response_stays_rejected_with_correlated_safe_log()
    {
        using var fixture = new GatewayFixture((_, _) => {
            var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(SyntheticSecret) };
            response.Content.Headers.ContentLength = MicroiOcr.MaximumResponseBytes + 1L;
            return Task.FromResult(response);
        });
        var result = await fixture.Gateway.RecognizeAsync(fixture.Request());
        Assert.Equal(0, result.Code);
        Assert.Equal(ReadLocalTrace(result.Msg), Assert.Single(fixture.Logs.Items).TraceId);
        Assert.DoesNotContain(SyntheticSecret, result.Msg + fixture.Logs.Items[0].Content);
    }

    private static string ReadLocalTrace(string message)
    {
        var match = Regex.Match(message, @"TraceId=([a-f0-9]{32})$");
        Assert.True(match.Success, message);
        return match.Groups[1].Value;
    }
    private static string Sha(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();

    private sealed class GatewayFixture : IDisposable
    {
        private static readonly FieldInfo ServiceProviderField = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        private readonly object? previousProvider = ServiceProviderField.GetValue(null);
        private readonly HttpClient client;
        private readonly Database database;
        private readonly OsClientSecret tenant;
        public string Tenant { get; } = "ocr-fixture-" + Guid.NewGuid().ToString("N");
        public CapturingLogs Logs { get; } = new();
        public JObject? Payload { get; private set; }
        public MicroiOcr Gateway { get; }
        public GatewayFixture(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> response)
        {
            database = new Database(new Dos.ORM.SqlServer.SqlServerProvider("Database=ocr-no-io", new NeverOpenDatabase()));
            var session = new DbSession(database);
            tenant = new OsClientSecret { OsClient = Tenant, Db = session, DbRead = session, OsClientModel = new JObject {
                ["OcrEnabled"] = 1, ["OcrProvider"] = "PaddleX", ["OcrEndpoint"] = "https://ocr.invalid/ocr?key=query-secret",
                ["OcrApiKey"] = "header-secret", ["OcrTimeoutSeconds"] = 1, ["OcrMinConfidence"] = 0.6m } };
            Assert.True(OsClientExtend.ClientList.TryAdd(Tenant, tenant));
            ServiceProviderField.SetValue(null, new LogProvider(Logs));
            client = new HttpClient(new Handler(async (request, token) => {
                Payload = JObject.Parse(await request.Content!.ReadAsStringAsync(token));
                return await response(request, token);
            }));
            Gateway = new MicroiOcr(new Factory(client));
        }
        public static GatewayFixture Response(int status, string body) => new((_, _) => Task.FromResult(new HttpResponseMessage((HttpStatusCode)status) { Content = new StringContent(body) }));
        public MicroiOcrRecognizeParam Request() => new() { OsClient = Tenant, FileName = "test.pdf", FileByteBase64 = Convert.ToBase64String(Encoding.ASCII.GetBytes("%PDF-1.4\nsynthetic fixture")) };
        public void Dispose()
        {
            ServiceProviderField.SetValue(null, previousProvider);
            Assert.True(OsClientExtend.ClientList.TryRemove(Tenant, out var removed)); Assert.Same(tenant, removed);
            client.Dispose();
        }
    }
    private sealed class Handler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) => respond(request, token);
    }
    private sealed class Factory(HttpClient client) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) { Assert.Equal(MicroiOcr.HttpClientName, name); return client; }
    }
    private sealed class LogProvider(CapturingLogs logs) : IServiceProvider
    {
        public object? GetService(Type type) => type == typeof(ISysLogQueue) ? logs : null;
    }
    private sealed class NeverOpenDatabase : DbProviderFactory
    {
        public override DbConnection CreateConnection() => throw new InvalidOperationException("OCR tests must not access any database");
    }
    public sealed class CapturingLogs : ISysLogQueue
    {
        public List<SysLogParam> Items { get; } = [];
        public bool Enqueue(SysLogParam param) { Items.Add(param); return true; }
        public SysLogQueueHealth GetHealth() => new();
        public Task FlushAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;
    }
}
