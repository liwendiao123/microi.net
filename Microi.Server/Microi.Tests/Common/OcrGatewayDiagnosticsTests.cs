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
using SkiaSharp;

namespace Microi.Tests.Common;

[CollectionDefinition("OCR gateway diagnostics", DisableParallelization = true)]
public sealed class OcrGatewayDiagnosticsCollection { }

[Collection("OCR gateway diagnostics")]
public sealed class OcrGatewayDiagnosticsTests
{
    private const string SyntheticSecret = "synthetic-do-not-disclose-908";

    [Fact]
    public async Task Upright_image_options_skip_preprocessors_without_reencoding_or_changing_legacy_flags()
    {
        using var fixture = GatewayFixture.Response(200, "{\"text\":\"OCR\"}");
        var request = MakeImageRequest(fixture, 120, 80);
        var legacy = await fixture.Gateway.RecognizeAsync(request);
        Assert.Equal(1, legacy.Code);
        Assert.Null(fixture.Payload!["useDocOrientationClassify"]);
        Assert.Null(fixture.Payload["useDocUnwarping"]);
        Assert.Null(fixture.Payload["useTextlineOrientation"]);

        request.ImagePreprocess = new MicroiOcrImageOptions { Rotation = 0 };
        var upright = await fixture.Gateway.RecognizeAsync(request);
        Assert.Equal(1, upright.Code);
        Assert.Equal(request.FileByteBase64, fixture.Payload!["file"]!.Value<string>());
        Assert.False(fixture.Payload["useDocOrientationClassify"]!.Value<bool>());
        Assert.False(fixture.Payload["useDocUnwarping"]!.Value<bool>());
        Assert.False(fixture.Payload["useTextlineOrientation"]!.Value<bool>());
        Assert.Null(upright.Data.ImageTransform);
        Assert.Equal(2, fixture.ProviderCalls);
    }

    [Theory]
    [InlineData("PaddleX")]
    [InlineData("PaddleXHighStability")]
    public async Task Image_crop_rotation_and_scaling_use_one_provider_call_and_remap_regions(string provider)
    {
        const string body = """{"result":{"ocrResults":[{"prunedResult":{"rec_texts":["item"],"rec_scores":[0.96],"rec_polys":[[[0,0],[20,0],[20,40],[0,40]]]}}]}}""";
        var response = provider == "PaddleX" ? body : new JObject
        {
            ["outputs"] = new JArray(new JObject { ["name"] = "output", ["data"] = new JArray(body) })
        }.ToString(Formatting.None);
        using var fixture = GatewayFixture.Response(200, response);
        fixture.Settings["OcrProvider"] = provider;
        var request = MakeImageRequest(fixture, 120, 80);
        request.ImagePreprocess = new MicroiOcrImageOptions
        {
            Crop = new MicroiOcrImageRegion { X = 10, Y = 20, Width = 80, Height = 30 },
            Rotation = 90, UpscaleSmallText = true,
        };

        var result = await fixture.Gateway.RecognizeAsync(request);

        Assert.Equal(1, result.Code);
        Assert.Equal(1, fixture.ProviderCalls);
        var payload = provider == "PaddleX" ? fixture.Payload! :
            JObject.Parse(fixture.Payload!["inputs"]![0]!["data"]![0]!.Value<string>()!);
        using var bitmap = SKBitmap.Decode(Convert.FromBase64String(payload["file"]!.Value<string>()!));
        Assert.Equal(60, bitmap.Width);
        Assert.Equal(160, bitmap.Height);
        Assert.Equal(SKColors.Red, bitmap.GetPixel(48, 12));
        Assert.Equal("item", result.Data.Text);
        Assert.Equal(120, result.Data.ImageTransform.SourceWidth);
        Assert.Equal(2, result.Data.ImageTransform.Scale);
        Assert.Equal(new decimal[][] { [10, 50], [10, 40], [30, 40], [30, 50] },
            result.Data.Pages[0].Regions[0].Polygon.Select(point => point.ToArray()).ToArray());
    }

    [Fact]
    public async Task Small_text_option_does_not_upscale_a_long_edge_above_the_limit()
    {
        using var fixture = GatewayFixture.Response(200, "{\"text\":\"OCR\"}");
        var request = MakeImageRequest(fixture, 641, 80);
        request.ImagePreprocess = new MicroiOcrImageOptions { UpscaleSmallText = true };
        var result = await fixture.Gateway.RecognizeAsync(request);
        Assert.Equal(1, result.Code);
        Assert.Null(result.Data.ImageTransform);
        Assert.Equal(request.FileByteBase64, fixture.Payload!["file"]!.Value<string>());
    }

    [Fact]
    public async Task Image_limits_conflicts_and_cancellation_fail_before_any_provider_request()
    {
        using var fixture = GatewayFixture.Response(200, "{\"text\":\"unexpected\"}");
        var request = MakeImageRequest(fixture, 120, 80);
        request.ImagePreprocess = new MicroiOcrImageOptions
        {
            Crop = new MicroiOcrImageRegion { X = int.MaxValue, Y = 0, Width = 25, Height = 10 },
        };
        Assert.Contains("像素边界", (await fixture.Gateway.RecognizeAsync(request)).Msg);
        request.ImagePreprocess = new MicroiOcrImageOptions { Rotation = 3 };
        Assert.Contains("Rotation", (await fixture.Gateway.RecognizeAsync(request)).Msg);
        request.ImagePreprocess.Rotation = 270;
        request.UseDocUnwarping = true;
        Assert.Contains("展平", (await fixture.Gateway.RecognizeAsync(request)).Msg);
        request.UseDocUnwarping = null;
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        Assert.Contains("取消", (await fixture.Gateway.RecognizeAsync(request, cancellation.Token)).Msg);
        request.FileByteBase64 = "iVBORw0KGgo=";
        Assert.Contains("解码", (await fixture.Gateway.RecognizeAsync(request)).Msg);
        var pdf = fixture.Request();
        pdf.ImagePreprocess = new MicroiOcrImageOptions { Rotation = 0 };
        Assert.Contains("PNG 或 JPEG", (await fixture.Gateway.RecognizeAsync(pdf)).Msg);
        Assert.Equal(0, fixture.ProviderCalls);
    }

    [Fact]
    public void Image_options_and_capability_cross_the_real_V8_Jint_bridge()
    {
        using var fixture = GatewayFixture.Response(200, "{\"text\":\"OCR\"}");
        var request = MakeImageRequest(fixture, 120, 80);
        request.ImagePreprocess = new MicroiOcrImageOptions { Rotation = 0 };
        using var engine = new V8Engine().CreateEngine();
        engine.SetValue("V8", new V8EngineParam { Param = JObject.FromObject(request),
            OCR = new V8TenantOcr(fixture.Tenant) });
        Assert.Equal(1d, Convert.ToDouble(engine.Evaluate("V8.OCR.ImagePreprocessProtocolVersion").ToObject()));
        Assert.Contains("\"Rotation\":0",
            Assert.IsType<string>(engine.Evaluate("JSON.stringify(V8.Param.ImagePreprocess)").ToObject()));
        engine.Evaluate("V8.OCR.Recognize(V8.Param)");
        Assert.Equal(1, fixture.ProviderCalls);
        Assert.False(fixture.Payload!["useDocUnwarping"]!.Value<bool>());
    }

    private static MicroiOcrRecognizeParam MakeImageRequest(GatewayFixture fixture, int width, int height)
    {
        using var image = new SKBitmap(width, height);
        using var canvas = new SKCanvas(image);
        using var paint = new SKPaint { Color = SKColors.Red };
        canvas.Clear(SKColors.White);
        canvas.DrawRect(SKRect.Create(10, 20, 12, 12), paint);
        canvas.Flush();
        using var encoded = image.Encode(SKEncodedImageFormat.Png, 100);
        return new MicroiOcrRecognizeParam
        {
            OsClient = fixture.Tenant, FileName = "text.png", FileByteBase64 = Convert.ToBase64String(encoded.ToArray()),
        };
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void V8_video_arrays_cross_the_real_Jint_bridge_from_both_JSON_and_literal_objects(bool wrappedJson)
    {
        using var fixture = GatewayFixture.Response(200, VideoProviderResponse, new FakeVideoExtractor());
        fixture.Settings["OcrTimeoutSeconds"] = 10;
        using var engine = new V8Engine().CreateEngine();
        engine.SetValue("ocr", new V8TenantOcr(fixture.Tenant, new JObject { ["Id"] = "trusted" }));
        var input = JObject.FromObject(VideoRequest(fixture.Tenant));
        input["Video"] = new JObject { ["FrameIndices"] = new JArray(0, 3), ["MaxFrames"] = 2 };
        engine.SetValue("request", wrappedJson ? input : null);
        var expression = wrappedJson ? "ocr.Recognize(request)" : "ocr.Recognize(" + input + ")";
        engine.Evaluate(expression);
        Assert.Equal(1, fixture.ProviderCalls);
    }

    [Fact]
    public void Managed_engine_uses_the_declared_OCR_interface_on_the_real_V8_context()
    {
        using var fixture = GatewayFixture.Response(200, VideoProviderResponse, new FakeVideoExtractor());
        fixture.Settings["OcrTimeoutSeconds"] = 10;
        using var engine = new V8Engine().CreateEngine();
        var input = new JObject { ["Action"] = "Recognize", ["FileName"] = "clip.mp4",
            ["FileByteBase64"] = VideoRequest(fixture.Tenant).FileByteBase64,
            ["UseDocOrientationClassify"] = false, ["UseDocUnwarping"] = false,
            ["UseTextlineOrientation"] = false,
            ["Video"] = new JObject { ["FrameIndices"] = new JArray(0, 3), ["MaxFrames"] = 2 } };
        engine.SetValue("V8", new V8EngineParam { Param = input,
            OCR = new V8TenantOcr(fixture.Tenant, new JObject { ["Id"] = "trusted" }) });
        engine.Evaluate("V8.OCR.Recognize(V8.Param)");
        Assert.Equal(1, fixture.ProviderCalls);
    }

    [Fact]
    public async Task V8_facade_uses_a_cloned_trusted_identity_and_external_cancellation()
    {
        using var fixture = new GatewayFixture(async (_, token) => {
            await Task.Delay(Timeout.Infinite, token);
            throw new InvalidOperationException("Cancellation must stop the handler");
        });
        fixture.Settings["OcrTimeoutSeconds"] = 10;
        using var cancellation = new CancellationTokenSource(TimeSpan.FromMilliseconds(50));
        var trusted = new JObject { ["Id"] = "trusted" };
        var facade = new V8TenantOcr(fixture.Tenant, trusted, cancellation.Token);
        trusted["Id"] = "mutated";
        var input = fixture.Request();
        input._CurrentUser = new JObject { ["Id"] = "forged" };
        var result = await facade.Recognize(input);
        Assert.Equal(0, result.Code);
        Assert.Equal("trusted", input._CurrentUser.Value<string>("Id"));
        Assert.Equal(1, fixture.ProviderCalls);
        Assert.Equal(1, facade.VideoProtocolVersion);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("unrelated")]
    public async Task Stream_roles_fail_closed_before_native_decode_or_provider_access(string? role)
    {
        var extractor = new FakeVideoExtractor();
        using var fixture = GatewayFixture.Response(200, VideoProviderResponse, extractor);
        fixture.Settings["OcrVideoSourcesJson"] = """[{"Key":"camera","Enabled":true,"Url":"http://127.0.0.1:18000/fixture","AllowedRoleIds":["operator"]}]""";
        var request = new MicroiOcrRecognizeParam { OsClient = fixture.Tenant,
            Video = new MicroiOcrVideoOptions { SourceKey = "camera" },
            _CurrentUser = new JObject { ["Id"] = "ordinary", ["Level"] = 1, ["RoleIds"] = new JArray(role) } };
        var result = await fixture.Gateway.RecognizeAsync(request);
        Assert.Equal(0, result.Code);
        Assert.Contains("无权", result.Msg);
        Assert.Null(extractor.Directory);
        Assert.Equal(0, fixture.ProviderCalls);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Private_video_reference_preserves_the_real_authorization_contract_and_streams_only_an_existing_object(bool exists)
    {
        using var fixture = GatewayFixture.Response(200, VideoProviderResponse, new FakeVideoExtractor());
        fixture.Settings["OcrTimeoutSeconds"] = 10;
        fixture.Settings["HDFS"] = "Aliyun";
        var copies = 0;
        var form = DispatchProxy.Create<IFormEngine, OcrDependencyProxy>();
        ((OcrDependencyProxy)(object)form).Handler = (method, arguments) =>
            method.Name == nameof(IFormEngine.GetSysMenuModel)
                ? Task.FromResult(new DosResult<dynamic>(1, new JObject {
                    ["Id"] = "file-menu", ["ComponentPath"] = "/file-manage/index.vue", ["IsDeleted"] = 0 }))
                : throw new InvalidOperationException("Unexpected form operation: " + method.Name);
        var storage = DispatchProxy.Create<IMicroiHDFS, OcrDependencyProxy>();
        ((OcrDependencyProxy)(object)storage).Handler = (method, arguments) =>
        {
            var request = Assert.IsType<HDFSParam>(arguments![0]);
            Assert.True(request.Limit);
            if (method.Name == nameof(IMicroiHDFS.ObjectExist))
                return Task.FromResult(new DosResult<bool>(1, exists));
            if (method.Name == nameof(IMicroiHDFS.CopyObjectToStream))
            {
                copies++;
                Assert.True(request.CancellationToken.CanBeCanceled);
                request.FileStream.Write(Convert.FromBase64String(VideoRequest(fixture.Tenant).FileByteBase64));
                return Task.FromResult(new DosResult(1));
            }
            throw new InvalidOperationException("Unexpected storage operation: " + method.Name);
        };
        fixture.UseStorage(form, new VideoStorageFactory(storage));
        var filePath = "/" + fixture.Tenant + "/test/clip.mp4";
        var result = await fixture.Gateway.RecognizeAsync(new MicroiOcrRecognizeParam {
            OsClient = fixture.Tenant, FileName = "clip.mp4",
            _CurrentUser = new JObject { ["Id"] = "admin", ["Level"] = 9999 },
            Video = new MicroiOcrVideoOptions { MaxFrames = 1, FrameIndices = [0],
                File = new DiyUploadParam { FilePathName = filePath, ResourceKind = "FileManagerObject",
                    ResourceId = filePath, SysMenuId = "file-menu" } } });
        Assert.Equal(exists ? 1 : 0, result.Code);
        Assert.Equal(exists ? 1 : 0, copies);
        Assert.Equal(exists ? 1 : 0, fixture.ProviderCalls);
    }

    public class OcrDependencyProxy : DispatchProxy
    {
        public Func<MethodInfo, object?[]?, object?> Handler { get; set; } = null!;
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? arguments) => Handler(targetMethod!, arguments);
    }

    private sealed class VideoStorageFactory(IMicroiHDFS storage) : IHDFSFactory
    {
        public IMicroiHDFS Create(HDFSType type)
        {
            Assert.Equal(HDFSType.Aliyun, type);
            return storage;
        }
    }

    [Fact]
    public async Task Video_options_cannot_be_silently_ignored_by_the_image_gateway()
    {
        using var fixture = GatewayFixture.Response(200, "{\"text\":\"incorrect image fallback\"}");
        var request = fixture.Request();
        request.Video = new MicroiOcrVideoOptions { MaxFrames = 999 };
        var result = await fixture.Gateway.RecognizeAsync(request);
        Assert.Equal(0, result.Code);
        Assert.Null(fixture.Payload);
    }

    [Fact]
    public async Task Video_file_and_stream_source_cannot_be_mixed()
    {
        using var fixture = GatewayFixture.Response(200, "{\"text\":\"incorrect image fallback\"}");
        var request = fixture.Request();
        request.Video = new MicroiOcrVideoOptions { SourceKey = "camera" };
        var result = await fixture.Gateway.RecognizeAsync(request);
        Assert.Equal(0, result.Code);
        Assert.Null(fixture.Payload);
    }

    [Fact]
    public async Task Unconfigured_zero_limits_use_defaults_instead_of_one_second_one_megabyte_one_page()
    {
        using var fixture = new GatewayFixture(async (_, token) => {
            await Task.Delay(1100, token);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"text\":\"default limits\"}") };
        });
        fixture.Settings["OcrTimeoutSeconds"] = 0;
        fixture.Settings["OcrMaxFileMB"] = 0;
        fixture.Settings["OcrMaxPages"] = 0;
        fixture.Settings["OcrMinConfidence"] = 0;
        var request = fixture.Request();
        var bytes = new byte[2 * 1024 * 1024];
        Encoding.ASCII.GetBytes("%PDF-1.4\n").CopyTo(bytes, 0);
        request.FileByteBase64 = Convert.ToBase64String(bytes);
        var result = await fixture.Gateway.RecognizeAsync(request);
        Assert.Equal(1, result.Code);
        Assert.Equal("default limits", result.Data.Text);
    }

    [Fact]
    public async Task Video_gateway_deduplicates_sample_pixels_and_cleans_its_private_workspace()
    {
        var extractor = new FakeVideoExtractor();
        using var fixture = GatewayFixture.Response(200, VideoProviderResponse, extractor);
        fixture.Settings["OcrTimeoutSeconds"] = 10;
        var request = VideoRequest(fixture.Tenant);
        var result = await fixture.Gateway.RecognizeAsync(request);
        Assert.Equal(1, result.Code);
        Assert.Equal(6, result.Data.SampledFrameCount);
        Assert.Equal(1, result.Data.RecognizedFrameCount);
        Assert.Equal(1, fixture.ProviderCalls);
        Assert.Equal(5, result.Data.Frames.Count(frame => frame.SkippedDuplicate));
        Assert.All(result.Data.Frames, frame => { Assert.Equal(1, frame.Width); Assert.Equal(1, frame.Height); });
        Assert.Equal("吾码视频", result.Data.Text);
        Assert.False(Directory.Exists(extractor.Directory));
        Assert.Equal(false, fixture.Payload!["useDocOrientationClassify"]!.Value<bool>());
        Assert.Null(fixture.Payload["Video"]);
    }

    [Fact]
    public async Task Video_provider_failure_stops_after_the_first_frame_and_never_returns_partial_success()
    {
        var extractor = new FakeVideoExtractor();
        using var fixture = GatewayFixture.Response(503, "sensitive provider body", extractor);
        var result = await fixture.Gateway.RecognizeAsync(VideoRequest(fixture.Tenant));
        Assert.Equal(0, result.Code);
        Assert.Null(result.Data);
        Assert.Equal(1, fixture.ProviderCalls);
        Assert.Contains("HTTP 503", result.Msg);
        Assert.DoesNotContain("sensitive", result.Msg);
        Assert.False(Directory.Exists(extractor.Directory));
    }

    [Fact]
    public async Task All_video_frames_share_one_tenant_timeout_instead_of_resetting_it_per_frame()
    {
        var extractor = new FakeVideoExtractor();
        using var fixture = new GatewayFixture(async (_, token) => {
            await Task.Delay(600, token);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(VideoProviderResponse) };
        }, extractor);
        var request = VideoRequest(fixture.Tenant);
        request.Video.SkipDuplicateFrames = false;
        var result = await fixture.Gateway.RecognizeAsync(request);
        Assert.Equal(0, result.Code);
        Assert.Contains("OCR 服务调用超时", result.Msg);
        Assert.InRange(fixture.ProviderCalls, 1, 2);
        Assert.False(Directory.Exists(extractor.Directory));
    }

    private const string VideoProviderResponse =
        "{\"result\":{\"ocrResults\":[{\"prunedResult\":{\"rec_texts\":[\"吾码视频\"],\"rec_scores\":[0.99],\"rec_polys\":[[[0,0],[1,0],[1,1],[0,1]]]}}]}}";

    private static MicroiOcrRecognizeParam VideoRequest(string tenant) => new()
    {
        OsClient = tenant, FileName = "clip.mp4",
        FileByteBase64 = Convert.ToBase64String(new byte[] { 0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0 }),
        Video = new MicroiOcrVideoOptions()
    };

    private sealed class FakeVideoExtractor : IOcrVideoExtractor
    {
        public string? Directory { get; private set; }
        public Task<OcrExtractedVideo> ExtractAsync(string input, bool live, MicroiOcrVideoOptions options,
            OcrVideoWorkspace workspace, CancellationToken token)
        {
            Directory = workspace.DirectoryPath;
            var result = new OcrExtractedVideo { DurationSeconds = 30 };
            var plan = OcrVideoSampling.Plan(options, 30);
            for (var index = 0; index < plan.Count; index++)
            {
                token.ThrowIfCancellationRequested();
                var path = workspace.FilePath("frame-" + index + ".png");
                File.WriteAllBytes(path, Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="));
                result.Frames.Add(new OcrExtractedFrame { Path = path,
                    RequestedTimeSeconds = plan[index].TimeSeconds, TimestampKind = "RequestedAccurateSeek" });
            }
            return Task.FromResult(result);
        }
    }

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
        public int ProviderCalls { get; private set; }
        public MicroiOcr Gateway { get; }
        public JObject Settings => tenant.OsClientModel;
        public GatewayFixture(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> response,
            IOcrVideoExtractor? videoExtractor = null)
        {
            database = new Database(new Dos.ORM.SqlServer.SqlServerProvider("Database=ocr-no-io", new NeverOpenDatabase()));
            var session = new DbSession(database);
            tenant = new OsClientSecret { OsClient = Tenant, Db = session, DbRead = session, OsClientModel = new JObject {
                ["OcrEnabled"] = 1, ["OcrProvider"] = "PaddleX", ["OcrEndpoint"] = "https://ocr.invalid/ocr?key=query-secret",
                ["OcrApiKey"] = "header-secret", ["OcrTimeoutSeconds"] = 1, ["OcrMinConfidence"] = 0.6m } };
            Assert.True(OsClientExtend.ClientList.TryAdd(Tenant, tenant));
            ServiceProviderField.SetValue(null, new LogProvider(Logs));
            client = new HttpClient(new Handler(async (request, token) => {
                ProviderCalls++;
                using var reader = new JsonTextReader(new StringReader(await request.Content!.ReadAsStringAsync(token)))
                {
                    FloatParseHandling = FloatParseHandling.Decimal
                };
                Payload = JObject.Load(reader);
                return await response(request, token);
            }));
            Gateway = videoExtractor == null ? new MicroiOcr(new Factory(client))
                : new MicroiOcr(new Factory(client), new OcrPopplerRasterizer(), videoExtractor);
            ServiceProviderField.SetValue(null, new LogProvider(Logs, Gateway));
        }
        public static GatewayFixture Response(int status, string body, IOcrVideoExtractor? videoExtractor = null) =>
            new((_, _) => Task.FromResult(new HttpResponseMessage((HttpStatusCode)status) { Content = new StringContent(body) }), videoExtractor);
        public void UseStorage(IFormEngine form, IHDFSFactory storage) =>
            ServiceProviderField.SetValue(null, new LogProvider(Logs, Gateway, form, storage));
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
    private sealed class LogProvider(CapturingLogs logs, IMicroiOcr? gateway = null,
        IFormEngine? form = null, IHDFSFactory? storage = null) : IServiceProvider
    {
        public object? GetService(Type type) => type == typeof(ISysLogQueue) ? logs
            : type == typeof(IMicroiOcr) ? gateway
            : type == typeof(IFormEngine) ? form
            : type == typeof(IHDFSFactory) ? storage : null;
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
