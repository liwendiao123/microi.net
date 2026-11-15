using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

[Collection("TenantContextGlobal")]
public class OwnedWorkPublicationTests
{
    private const string Owner = "owner-123456";
    private static JObject Reference() => new JObject { ["Source"] = "Candidate", ["RecordId"] = "record-123456", ["FileIndex"] = 0 };
    private static JObject Attachment() => new JObject { ["Path"] = "/nz/private-upload-objects/fup1-owned/film.mp4", ["Sha256"] = new string('a', 64), ["Size"] = 1234, ["Private"] = true };
    private static JObject Row() => new JObject { ["Id"] = "record-123456", ["OwnerId"] = Owner, ["ProjectId"] = "project-123456", ["Name"] = "本人作品", ["Attachment"] = new JArray(Attachment()).ToString() };
    private static JObject Field() => new JObject { ["Component"] = "FileUpload", ["Config"] = "{\"FileUpload\":{\"Limit\":true}}" };
    private static JObject Publication() => new JObject { ["Id"] = "publication-123456", ["OwnerId"] = Owner, ["SourceKind"] = "Candidate", ["SourceRecordId"] = "record-123456", ["SourceFileIndex"] = 0,
        ["SourceSha256"] = new string('a', 64), ["PublicationRequestId"] = "request-123456", ["PublicationRevision"] = 1, ["PublicationStatus"] = "Prepared", ["IsPublic"] = 0 };
    [Fact] public void RealPrivateMetadataPreservesSourceButPublicProjectionRemovesPath()
    {
        var source = OwnedWorkPublicationAuthority.ValidateSource("nz", Owner, Reference(), Row(), Field());
        Assert.Equal(1234, source.Value<long>("Bytes")); Assert.Equal("video/mp4", source.Value<string>("Mime"));
        Assert.NotNull(source["PrivatePath"]); Assert.Null(OwnedWorkPublicationAuthority.PublicSource(source)["PrivatePath"]);
    }
    [Theory]
    [InlineData("https://evil/video.mp4")][InlineData("/other/private/file.mp4")][InlineData("/nz/../other/file.mp4")]
    [InlineData("/nz/%2e%2e/file.mp4")][InlineData("/nz/file.mp4?token=x")][InlineData("/nz/file.mp4#frag")][InlineData("/nz\\file.mp4")]
    public void ArbitraryOrCrossTenantSourceRejected(string path)
    {
        var row = Row(); var file = Attachment(); file["Path"] = path; row["Attachment"] = new JArray(file);
        Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationAuthority.ValidateSource("nz", Owner, Reference(), row, Field()));
    }
    [Theory][InlineData("OwnerId", "foreign-owner")][InlineData("Id", "other-record")][InlineData("ProjectId", "")]
    public void SourceOwnershipOrIdentityCannotBeForged(string name, string value)
    { var row = Row(); row[name] = value; Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationAuthority.ValidateSource("nz", Owner, Reference(), row, Field())); }
    [Theory][InlineData("Sha256", "")][InlineData("Sha256", "aabb")][InlineData("Size", 0)][InlineData("Size", 104857601)][InlineData("Private", false)][InlineData("Limit", false)]
    public void MissingDigestOversizeOrPublicSourceRejected(string name, object value)
    { var row = Row(); var file = Attachment(); file[name] = JToken.FromObject(value); row["Attachment"] = new JArray(file); Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationAuthority.ValidateSource("nz", Owner, Reference(), row, Field())); }
    [Theory][InlineData("{\"FileUpload\":{\"Limit\":false}}")][InlineData("{\"FileUpload\":{\"Limit\":\"true\"}}")][InlineData("{}")]
    public void OnlyActualPrivateFieldBooleanAuthorizes(string config)
    { var field = Field(); field["Config"] = config; Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationAuthority.ValidateSource("nz", Owner, Reference(), Row(), field)); }
    [Theory][InlineData("OwnerId", "foreign-owner")][InlineData("SourceKind", "Voice")][InlineData("SourceRecordId", "")][InlineData("SourceSha256", "")][InlineData("PublicationRequestId", "")][InlineData("PublicationStatus", "Succeeded")]
    public void PublicationRequiresProtectedAuthoritativeBinding(string name, string value)
    { var row = Publication(); row[name] = value; Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationAuthority.ValidatePublication(row, Owner)); }
    [Theory][InlineData("Prepared", 0)][InlineData("Publishing", 0)][InlineData("Withdrawing", 0)][InlineData("Withdrawn", 0)][InlineData("Failed", 0)][InlineData("PublishedFinal", 1)]
    public void PublicVisibilityFollowsExactBusinessState(string state, int visible)
    {
        var row = Publication(); row["PublicationStatus"] = state; row["IsPublic"] = visible; OwnedWorkPublicationAuthority.ValidatePublication(row, Owner);
        row["IsPublic"] = 1 - visible; Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationAuthority.ValidatePublication(row, Owner));
    }
    [Theory][InlineData("Path")][InlineData("Url")][InlineData("OwnerId")][InlineData("Bucket")][InlineData("TaskId")][InlineData("SourceSha256")]
    public void CallerCannotInjectTrustedFileFacts(string extra)
    { var request = new JObject { ["PublicationId"] = "publication-123456", [extra] = "injected" }; Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationBackgroundTaskService.ValidateRequest("Publish", request)); }
    [Fact] public void ContextAndPublicationSelectorsAreExclusive()
    {
        var request = Reference(); OwnedWorkPublicationBackgroundTaskService.ValidateRequest("Inspect", request);
        request["PublicationId"] = "publication-123456"; Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationBackgroundTaskService.ValidateRequest("Inspect", request));
        request = Reference(); request["FileIndex"] = "0"; Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationBackgroundTaskService.ValidateRequest("Inspect", request));
    }
    [Theory]
    [InlineData("0", true)][InlineData("1", true)][InlineData("99", true)][InlineData("-0", true)]
    [InlineData("-1", false)][InlineData("100", false)][InlineData("0.5", false)][InlineData("'0'", false)]
    [InlineData("null", false)][InlineData("true", false)][InlineData("NaN", false)][InlineData("Infinity", false)]
    [InlineData("-Infinity", false)][InlineData("1e100", false)][InlineData("[]", false)][InlineData("{}", false)]
    [InlineData("undefined", false)][InlineData("9007199254740992", false)][InlineData("Number.MIN_VALUE", false)]
    public void ActualJintNumericContextUsesOnlyBoundedWholeFileIndex(string expression, bool expected)
    {
        using var engine = new Jint.Engine();
        JObject captured = null;
        engine.SetValue("inspect", new Func<object, bool>(value =>
        {
            captured = JObject.FromObject(value);
            try { OwnedWorkPublicationBackgroundTaskService.ValidateRequest("Inspect", captured); return true; }
            catch (InvalidOperationException) { return false; }
        }));
        Assert.Equal(expected, (bool)engine.Evaluate("inspect({Source:'Export',RecordId:'record-123456',FileIndex:" + expression + "})").ToObject());
        if (expected) Assert.Equal(JTokenType.Integer, captured["FileIndex"].Type);
    }
    [Theory][InlineData("Inspect")][InlineData("Publish")][InlineData("Withdraw")]
    public void ContextNumberNormalizationCannotAddRevisionOrOtherFields(string action)
    {
        var request = action == "Inspect" ? Reference() : new JObject { ["PublicationId"] = "publication-123456" };
        request["ExpectedRevision"] = 1.0;
        Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationBackgroundTaskService.ValidateRequest(action, request));
        request.Remove("ExpectedRevision"); request["OwnerId"] = "foreign-owner";
        Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationBackgroundTaskService.ValidateRequest(action, request));
    }
    [Fact] public void DecimalFractionsCannotRoundIntoAllowedDoubleIndices()
    {
        foreach (var value in new[] { 99.000000000000000000001m, 0.000000000000000000001m, 1.000000000000000000001m, 1.0m })
        {
            var request = Reference(); request["FileIndex"] = value;
            Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationBackgroundTaskService.ValidateRequest("Inspect", request));
        }
    }
    [Fact] public void ExistingIntegerContextAndPublicationOnlyRequestsStayUnchanged()
    {
        var reference = Reference(); var original = reference.DeepClone();
        OwnedWorkPublicationBackgroundTaskService.ValidateRequest("Inspect", reference);
        Assert.True(JToken.DeepEquals(original, reference));
        foreach (var action in new[] { "Inspect", "Publish", "Withdraw" })
        {
            var request = new JObject { ["PublicationId"] = "publication-123456" }; var before = request.DeepClone();
            OwnedWorkPublicationBackgroundTaskService.ValidateRequest(action, request);
            Assert.True(JToken.DeepEquals(before, request));
        }
    }
    [Fact] public void StableIdentitySeparatesTenantOwnerRevisionAndOperation()
    {
        string Key(string tenant, string owner, long revision, string operation) => OwnedWorkPublicationBackgroundTaskService.Key(tenant, owner, "publication-123456", revision, operation);
        var expected = Key("nz", Owner, 1, "Publish"); Assert.Equal(expected, Key("NZ", Owner, 1, "Publish"));
        Assert.NotEqual(expected, Key("other", Owner, 1, "Publish")); Assert.NotEqual(expected, Key("nz", "other-owner", 1, "Publish"));
        Assert.NotEqual(expected, Key("nz", Owner, 2, "Publish")); Assert.NotEqual(expected, Key("nz", Owner, 1, "Withdraw"));
    }
    [Fact] public void FrameworkTraceAndContinuationDoNotChangeFrozenFileIdentityButPayloadMutationDoes()
    {
        var envelope = new JObject { ["PublicationId"] = "publication-123456", ["Revision"] = 1, ["Operation"] = "Publish", ["Binding"] = new JObject(),
            ["Source"] = new JObject { ["Sha256"] = new string('a',64) }, ["Storage"] = new JObject(), ["Target"] = "nz/showcase/owned/publication-123456/media.mp4" };
        var fingerprint = OwnedWorkPublicationBackgroundTaskService.Fingerprint(envelope);
        envelope["ApiEngineKey"] = OwnedWorkPublicationBackgroundTaskService.WorkerApiEngineKey; envelope["Fingerprint"] = fingerprint;
        envelope["_TraceParent"] = "00-safe-trace"; envelope["_BackgroundTaskFencingToken"] = 42; envelope["OsClient"] = "nz";
        var row = new BackgroundTaskRecord { ApiEngineKey = OwnedWorkPublicationBackgroundTaskService.WorkerApiEngineKey, ParamJson = envelope.ToString() };
        OwnedWorkPublicationBackgroundTaskService.Match(row, fingerprint);
        envelope["Source"]!["Sha256"] = new string('b',64); row.ParamJson = envelope.ToString();
        Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationBackgroundTaskService.Match(row, fingerprint));
    }
    [Fact] public void PublicationReceiptsCannotBeClearedAsNotifications()
    {
        Assert.True(BackgroundTaskArtifactRetention.IsRetainedWorker(OwnedWorkPublicationBackgroundTaskService.WorkerApiEngineKey));
        Assert.Contains("@retainedPublicationWorker", BackgroundTaskArtifactRetention.CanArchiveSql);
        Assert.True(BackgroundTaskService.IsReservedNativeWorkerKey(OwnedWorkPublicationBackgroundTaskService.WorkerApiEngineKey));
        Assert.Contains(OwnedWorkPublicationBackgroundTaskService.WorkerApiEngineKey, OwnedWorkPublicationBackgroundTaskService.ExcludeUnsupportedWorkers(Array.Empty<string>(), false));
    }
    [Theory]
    [InlineData("Failed", "CopyIntent", "Unknown", 2)]
    [InlineData("Failed", "CopyAcknowledged", "Unknown", 2)]
    [InlineData("Failed", "DeleteIntent", "Unknown", 2)]
    [InlineData("Failed", "", "Failed", 1)]
    [InlineData("Running", "CopyIntent", "Publishing", 2)]
    [InlineData("Succeeded", "Verified", "Published", 1)]
    [InlineData("Succeeded", "CopyIntent", "Unknown", 2)]
    public void StatusReadDoesNotTurnAmbiguousOrIncompleteCopyIntoPublished(string taskState, string phase, string expected, int code)
    {
        var row = new BackgroundTaskRecord { Id = "task-123456", Status = taskState,
            ParamJson = new JObject { ["PublicationId"] = "publication-123456", ["Revision"] = 1, ["Operation"] = "Publish", ["Binding"] = new JObject(), ["Storage"] = new JObject(), ["Target"] = "nz/showcase/owned/publication-123456/media.mp4", ["Source"] = new JObject { ["PrivatePath"] = "/nz/private/file.mp4", ["Sha256"] = new string('a',64) } }.ToString(),
            CheckpointJson = new JObject { ["Phase"] = phase, ["Media"] = new JObject { ["Sha256"] = new string('a',64) } }.ToString(),
            Result = new JObject { ["Code"] = 1, ["Data"] = new JObject { ["State"] = "Published" } } };
        var result = OwnedWorkPublicationRuntime.Project(Publication(), row); var data = (JObject)result.Data;
        Assert.Equal(code, result.Code); Assert.Equal(expected, data.Value<string>("State")); Assert.Null(data["Source"]?["PrivatePath"]);
        if (expected != "Published") Assert.Null(data["Media"]);
        var withdrawing = Publication(); withdrawing["PublicationStatus"] = "Withdrawing";
        Assert.NotEqual("Published", ((JObject)OwnedWorkPublicationRuntime.Project(withdrawing, row).Data).Value<string>("State"));
    }
    [Fact] public void OutputPathOnlyUsesOwnedPublicationAndApprovedExtension()
    {
        Assert.Equal("nz/showcase/owned/publication-123456/media.mp4", OwnedWorkPublicationRuntime.Target("nz", "publication-123456", "video/mp4"));
        Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationRuntime.Target("nz", "../foreign", "video/mp4"));
        Assert.Throws<InvalidOperationException>(() => OwnedWorkPublicationRuntime.Target("nz", "publication-123456", "text/html"));
    }
    [Fact] public void StorageStreamRejectsOverrunBeforeWritingTheExcess()
    {
        using var target = new MemoryStream(); using var stream = new TimelineBoundedWriteStream(target, 12);
        stream.Write(new byte[12], 0, 12); Assert.Throws<InvalidOperationException>(() => stream.Write(new byte[1], 0, 1)); Assert.Equal(12, target.Length);
    }
    [Fact] public void PublicVideoProbeMustBeActualMp4H264WithFrames()
    {
        var raw = JObject.Parse("{\"format\":{\"duration\":\"5\",\"format_name\":\"mov,mp4\"},\"streams\":[{\"codec_type\":\"video\",\"codec_name\":\"h264\",\"width\":1344,\"height\":768,\"avg_frame_rate\":\"24/1\",\"nb_frames\":\"120\"}]}");
        var output = AiTimelineFfmpeg.ValidatePublicationProbe(raw, "video/mp4"); Assert.Equal(5, output.Value<decimal>("DurationSeconds")); Assert.Equal(120, output.Value<int>("FrameCount")); Assert.Equal(0, output.Value<int>("AudioStreams"));
        raw["streams"][0]["codec_name"] = "hevc"; Assert.Throws<InvalidOperationException>(() => AiTimelineFfmpeg.ValidatePublicationProbe(raw, "video/mp4"));
    }
    [Fact] public void ImageProbeRejectsWrongTypeAnimationAndDimensionBomb()
    {
        var raw = JObject.Parse("{\"format\":{\"format_name\":\"png_pipe\"},\"streams\":[{\"codec_type\":\"video\",\"codec_name\":\"png\",\"width\":1024,\"height\":1024,\"nb_read_packets\":\"1\"}]}");
        Assert.Equal(1024, AiTimelineFfmpeg.ValidatePublicationProbe(raw, "image/png").Value<int>("Width"));
        Assert.Throws<InvalidOperationException>(() => AiTimelineFfmpeg.ValidatePublicationProbe(raw, "image/jpeg"));
        raw["streams"][0]["nb_read_packets"] = "2"; Assert.Throws<InvalidOperationException>(() => AiTimelineFfmpeg.ValidatePublicationProbe(raw, "image/png"));
        raw["streams"][0]["nb_read_packets"] = "1"; raw["streams"][0]["height"] = 9000; Assert.Throws<InvalidOperationException>(() => AiTimelineFfmpeg.ValidatePublicationProbe(raw, "image/png"));
    }

    private sealed class AnonymousHandler : HttpMessageHandler
    {
        internal Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> Respond;
        internal int Calls;
        internal AnonymousHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> respond) => Respond = respond;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Calls++; Assert.Equal(HttpMethod.Get, request.Method); Assert.Empty(request.Headers);
            Assert.Equal("https://public.example/nz/showcase/owned/publication/media.mp4", request.RequestUri!.AbsoluteUri);
            return Respond(request, token);
        }
    }
    private static string Digest(byte[] value) => Convert.ToHexString(SHA256.HashData(value)).ToLowerInvariant();
    private static HttpResponseMessage PublicResponse(byte[] body, HttpStatusCode status = HttpStatusCode.OK, string mime = "video/mp4", long? declaredBytes = null)
    {
        var response = new HttpResponseMessage(status) { Content = new ByteArrayContent(body) };
        response.Content.Headers.ContentType = new MediaTypeHeaderValue(mime);
        response.Content.Headers.ContentLength = declaredBytes ?? body.Length;
        if (status == HttpStatusCode.Redirect) response.Headers.Location = new Uri("https://other.example/private");
        return response;
    }
    private const string PublicUrl = "https://public.example/nz/showcase/owned/publication/media.mp4";
    [Fact] public async Task AnonymousPublicationRequiresCompleteMatchingBytesWithoutCredentials()
    {
        var body = new byte[12]; using var handler = new AnonymousHandler((request, token) => Task.FromResult(PublicResponse(body)));
        await OwnedWorkPublicationAnonymousReadback.Verify(PublicUrl, Digest(body), body.Length, "video/mp4", CancellationToken.None, handler);
        Assert.Equal(1, handler.Calls);
    }
    [Theory][InlineData(301)][InlineData(302)][InlineData(403)][InlineData(404)][InlineData(206)][InlineData(500)]
    public async Task AnonymousRedirectOrDeniedOrPartialIsNotPublished(int status)
    {
        var body = new byte[12]; using var handler = new AnonymousHandler((request, token) => Task.FromResult(PublicResponse(body, (HttpStatusCode)status)));
        await Assert.ThrowsAsync<InvalidOperationException>(() => OwnedWorkPublicationAnonymousReadback.Verify(PublicUrl, Digest(body), 12, "video/mp4", CancellationToken.None, handler));
        Assert.Equal(1, handler.Calls);
    }
    [Theory][InlineData(11,12,"video/mp4",false)][InlineData(13,12,"video/mp4",false)][InlineData(12,12,"text/html",false)][InlineData(12,11,"video/mp4",false)][InlineData(12,12,"video/mp4",true)]
    public async Task AnonymousMimeHeaderBodyLengthAndDigestMustAllMatch(int actualBytes, int declaredBytes, string mime, bool wrongDigest)
    {
        var body = new byte[actualBytes]; using var handler = new AnonymousHandler((request, token) => Task.FromResult(PublicResponse(body, HttpStatusCode.OK, mime, declaredBytes)));
        await Assert.ThrowsAsync<InvalidOperationException>(() => OwnedWorkPublicationAnonymousReadback.Verify(PublicUrl, wrongDigest ? new string('a',64) : Digest(new byte[12]), 12, "video/mp4", CancellationToken.None, handler));
        Assert.Equal(1, handler.Calls);
    }
    [Theory][InlineData("http://public.example/a")][InlineData("https://user:password@public.example/a")][InlineData("https://public.example/a?token=x")][InlineData("https://public.example/a#x")]
    public async Task AnonymousReadbackRejectsUnfrozenAddressFormsBeforeAnyRequest(string url)
    {
        using var handler = new AnonymousHandler((request, token) => throw new InvalidOperationException("MustNotRun"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => OwnedWorkPublicationAnonymousReadback.Verify(url, Digest(new byte[12]), 12, "video/mp4", CancellationToken.None, handler));
        Assert.Equal(0, handler.Calls);
    }
    [Fact] public async Task AnonymousReadbackCancellationDoesNotDeclarePublicationComplete()
    {
        using var cancellation = new CancellationTokenSource();
        using var handler = new AnonymousHandler(async (request, token) => { cancellation.Cancel(); await Task.Delay(1000, token); return PublicResponse(new byte[12]); });
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => OwnedWorkPublicationAnonymousReadback.Verify(PublicUrl, Digest(new byte[12]), 12, "video/mp4", cancellation.Token, handler));
        Assert.Equal(1, handler.Calls);
    }
}
