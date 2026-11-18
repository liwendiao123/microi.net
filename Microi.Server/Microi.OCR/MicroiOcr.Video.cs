using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public sealed partial class MicroiOcr
    {
        // 本节点只允许一个解码文档，不持有跨请求任务状态；模型池并发仍由服务端治理。
        private static readonly SemaphoreSlim NodeVideoRequests = new SemaphoreSlim(1, 1);

        private async Task<DosResult<MicroiOcrRecognizeResult>> RecognizeVideoAsync(
            MicroiOcrRecognizeParam param, OcrTenantSettings settings, OcrProviderProtocol protocol,
            Uri endpoint, Stopwatch stopwatch, string traceId, CancellationToken callerToken)
        {
            try { OcrVideoSampling.Plan(param.Video); }
            catch (ArgumentException error) { return Failure(error.Message, traceId); }
            var hasBase64 = !string.IsNullOrWhiteSpace(param.FileByteBase64);
            var hasFile = param.Video.File != null;
            var hasSource = !string.IsNullOrWhiteSpace(param.Video.SourceKey);
            if ((hasBase64 ? 1 : 0) + (hasFile ? 1 : 0) + (hasSource ? 1 : 0) != 1)
                return Failure("视频 Base64、Video.File 与 Video.SourceKey 必须且只能提供一个。", traceId);
            if (param.RasterizePdf == true || param.PdfRotation.HasValue)
                return Failure("视频不能使用 PDF 栅格化或旋转选项。", traceId);
            if ((param.FileName?.Length ?? 0) > 255 || (param.TextRecScoreThresh.HasValue
                && (param.TextRecScoreThresh < 0 || param.TextRecScoreThresh > 1)))
                return Failure("视频文件名或识别置信度参数无效。", traceId);
            if (hasFile && param._CurrentUser == null || hasSource && param._CurrentUser == null)
                return Failure("读取视频附件或实时流必须具有可信登录身份。", traceId);
            if (!await NodeVideoRequests.WaitAsync(0, callerToken).ConfigureAwait(false))
                return Failure("OCR 视频处理繁忙，请稍后重试。", traceId);
            try
            {
                using (var budget = CancellationTokenSource.CreateLinkedTokenSource(callerToken))
                {
                    var remaining = settings.TimeoutSeconds * 1000L - stopwatch.ElapsedMilliseconds;
                    if (remaining <= 0) throw new OperationCanceledException();
                    budget.CancelAfter(TimeSpan.FromMilliseconds(remaining));
                    var token = budget.Token;
                    using (var workspace = new OcrVideoWorkspace())
                    {
                        var input = hasSource ? ResolveVideoSource(param, settings) : workspace.FilePath("input.media");
                        if (hasBase64)
                        {
                            var encoded = StripBase64Prefix(param.FileByteBase64)?.Trim();
                            if (string.IsNullOrWhiteSpace(encoded) || encoded.Length > ((long)settings.MaximumFileBytes + 2) / 3 * 4)
                                return Failure("视频 Base64 超过租户单请求文件上限，大文件请先上传私有附件。", traceId);
                            byte[] bytes;
                            try { bytes = Convert.FromBase64String(encoded); }
                            catch (FormatException) { return Failure("视频 Base64 无效。", traceId); }
                            if (bytes.Length == 0 || bytes.Length > settings.MaximumFileBytes || !IsVideo(bytes))
                                return Failure("视频内容无效，仅支持 MP4/MOV、WebM/MKV、AVI、FLV 或 MPEG-TS。", traceId);
                            using (var file = new FileStream(input, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                                await file.WriteAsync(bytes, 0, bytes.Length, token).ConfigureAwait(false);
                        }
                        else if (hasFile)
                        {
                            var file = param.Video.File;
                            file.OsClient = param.OsClient;
                            file._CurrentUser = param._CurrentUser;
                            file.ReturnFileType = null;
                            file.Limit = true;
                            file.FilePathName = TenantConfigurationSecurity.NormalizeStoragePath(param.OsClient, file.FilePathName);
                            var authorized = await PrivateFileAccessAuthorization.AuthorizeAsync(file).ConfigureAwait(false);
                            // 统一私有文件授权的 null 表示通过；非空结果始终为拒绝或依赖失败。
                            if (authorized != null)
                                return Failure("当前身份无权读取该视频附件。", traceId);
                            var client = OsClientExtend.GetClient(param.OsClient);
                            var storageName = client.OsClientModel.Value<string>("HDFS");
                            var storage = MicroiEngine.HDFSFactory(storageName == "MinIO" ? HDFSType.MinIO
                                : storageName == "S3" ? HDFSType.AmazonS3 : HDFSType.Aliyun);
                            using (var destination = new FileStream(input, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                            using (var limited = new OcrVideoWriteStream(destination, settings.MaximumVideoBytes))
                            {
                                var read = await storage.CopyObjectToStream(new HDFSParam { ClientModel = client,
                                    Limit = true, FileFullPath = file.FilePathName, FileStream = limited,
                                    CancellationToken = token, TimeoutSeconds = settings.TimeoutSeconds }).ConfigureAwait(false);
                                if (read?.Code != 1) return Failure("视频附件读取失败或超过文件预算。", traceId);
                            }
                            var header = new byte[512];
                            using (var source = File.OpenRead(input))
                            {
                                var count = await source.ReadAsync(header, 0, header.Length, token).ConfigureAwait(false);
                                if (!IsVideo(header.Take(count).ToArray())) return Failure("附件内容不是受支持的视频。", traceId);
                            }
                        }
                        var video = await _videoExtractor.ExtractAsync(input, hasSource, param.Video, workspace, token).ConfigureAwait(false);
                        if (video == null || video.Frames.Count < 1 || video.Frames.Count > param.Video.MaxFrames)
                            throw new InvalidOperationException("OcrVideoExtractorContractInvalid");
                        var result = new MicroiOcrRecognizeResult { Provider = settings.Provider, TraceId = traceId,
                            FileName = NormalizeFileName(param.FileName), FileType = hasSource ? "VideoStream" : "Video",
                            Frames = new List<MicroiOcrVideoFrame>(), VideoDurationSeconds = video.DurationSeconds };
                        var hashes = new Dictionary<string, int>(StringComparer.Ordinal);
                        var characters = 0;
                        var regions = 0;
                        var confidences = new List<decimal>();
                        foreach (var extracted in video.Frames)
                        {
                            token.ThrowIfCancellationRequested();
                            OcrVideoWorkspace.VerifyNoLinks(extracted.Path);
                            var file = new FileInfo(extracted.Path);
                            if (!file.Exists || file.Length < 8 || file.Length > 5 * 1024 * 1024)
                                throw new InvalidOperationException("OcrVideoFrameSizeInvalid");
                            var bytes = File.ReadAllBytes(extracted.Path);
                            string hash;
                            using (var sha = SHA256.Create()) hash = Convert.ToBase64String(sha.ComputeHash(bytes));
                            var frame = new MicroiOcrVideoFrame { SampleIndex = result.Frames.Count,
                                FrameIndex = extracted.FrameIndex, RequestedTimeSeconds = extracted.RequestedTimeSeconds,
                                TimestampKind = extracted.TimestampKind };
                            using (var imageStream = new SkiaSharp.SKMemoryStream(bytes))
                            using (var codec = SkiaSharp.SKCodec.Create(imageStream))
                            {
                                if (codec == null || codec.Info.Width < 1 || codec.Info.Height < 1
                                    || codec.Info.Width > 1280 || codec.Info.Height > 1280)
                                    throw new InvalidOperationException("OcrVideoFrameDimensionsInvalid");
                                frame.Width = codec.Info.Width;
                                frame.Height = codec.Info.Height;
                            }
                            if (param.Video.SkipDuplicateFrames && hashes.TryGetValue(hash, out var duplicate))
                            {
                                frame.SkippedDuplicate = true;
                                frame.DuplicateOfSampleIndex = duplicate;
                                result.Frames.Add(frame);
                                continue;
                            }
                            hashes[hash] = frame.SampleIndex;
                            var payload = BuildPaddlePayload(new MicroiOcrRecognizeParam {
                                UseDocOrientationClassify = param.UseDocOrientationClassify ?? false,
                                UseDocUnwarping = param.UseDocUnwarping ?? false,
                                UseTextlineOrientation = param.UseTextlineOrientation ?? false,
                                TextRecScoreThresh = param.TextRecScoreThresh, ReturnWordBox = param.ReturnWordBox
                            }, Convert.ToBase64String(bytes), 1, settings.MinimumConfidence);
                            var body = protocol == OcrProviderProtocol.PaddleXHighStability ? BuildHighStabilityPayload(payload) : payload;
                            using (var request = new HttpRequestMessage(HttpMethod.Post, endpoint))
                            {
                                request.Content = new StringContent(body.ToString(Formatting.None), Encoding.UTF8, "application/json");
                                var headerError = AddConfiguredHeaders(request, settings);
                                if (headerError != null) return Failure(headerError, traceId);
                                using (var response = await _httpClientFactory.CreateClient(HttpClientName)
                                    .SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false))
                                {
                                    var raw = await ReadResponseBodyWithLimitAsync(response, token).ConfigureAwait(false);
                                    if (!response.IsSuccessStatusCode)
                                    {
                                        LogFailure(param.OsClient, settings, traceId, "ProviderHttpError",
                                            "VideoFrame; Status=" + (int)response.StatusCode, stopwatch.ElapsedMilliseconds);
                                        return Failure("视频 OCR 服务返回 HTTP " + (int)response.StatusCode + "。", traceId);
                                    }
                                    var parsed = ParseProviderResponse(raw, settings.Provider, 1, traceId,
                                        Math.Max(settings.MinimumConfidence, param.TextRecScoreThresh ?? 0));
                                    if (parsed.Code != 1) return parsed;
                                    if (parsed.Data.Pages.Count != 1) throw new InvalidOperationException("OcrVideoFramePagesInvalid");
                                    frame.Text = parsed.Data.Text;
                                    frame.Regions = parsed.Data.Pages[0].Regions;
                                    characters += frame.Text?.Length ?? 0;
                                    regions += frame.Regions.Count;
                                    if (characters > 256000 || regions > 2000)
                                        return Failure("视频 OCR 结果超过文本或区域预算，请减少采样。", traceId);
                                    confidences.AddRange(frame.Regions.Where(region => region.Confidence > 0).Select(region => region.Confidence));
                                }
                            }
                            result.Frames.Add(frame);
                        }
                        token.ThrowIfCancellationRequested();
                        result.SampledFrameCount = result.Frames.Count;
                        result.RecognizedFrameCount = result.Frames.Count(frame => !frame.SkippedDuplicate);
                        result.Text = string.Join("\n", result.Frames.Where(frame => !frame.SkippedDuplicate).Select(frame => frame.Text));
                        result.AverageConfidence = confidences.Count == 0 ? 0 : decimal.Round(confidences.Average(), 6);
                        result.ElapsedMilliseconds = stopwatch.ElapsedMilliseconds;
                        return new DosResult<MicroiOcrRecognizeResult>(1, result, "视频采样识别成功。");
                    }
                }
            }
            finally { NodeVideoRequests.Release(); }
        }

        private static string ResolveVideoSource(MicroiOcrRecognizeParam param, OcrTenantSettings settings)
        {
            var key = param.Video.SourceKey;
            if (key.Length > 100 || key.Any(char.IsControl) || (settings.VideoSourcesJson?.Length ?? 0) > 32768)
                throw new OcrVideoInputException("视频流来源配置无效。");
            JArray sources;
            try { sources = JArray.Parse(settings.VideoSourcesJson ?? "[]"); }
            catch (JsonException) { throw new OcrVideoInputException("视频流来源配置无效。"); }
            var matches = sources.OfType<JObject>().Where(source => source.Value<string>("Key") == key).ToList();
            if (matches.Count != 1 || matches[0].Value<bool?>("Enabled") != true)
                throw new OcrVideoInputException("未找到唯一且已启用的视频流来源。");
            var sourceConfig = matches[0];
            if (param._CurrentUser.Value<int?>("Level").GetValueOrDefault() < DiyCommon.MaxRoleLevel)
            {
                var roles = (param._CurrentUser["RoleIds"] is JArray roleArray
                    ? roleArray.Values<string>() : (param._CurrentUser.Value<string>("RoleIds") ?? "").Split(',')).ToHashSet(StringComparer.OrdinalIgnoreCase);
                var allowed = sourceConfig["AllowedRoleIds"] as JArray;
                if (allowed == null || !allowed.Values<string>().Any(roles.Contains))
                    throw new OcrVideoInputException("当前身份无权访问该视频流。");
            }
            var url = sourceConfig.Value<string>("Url");
            if (url == null || url.Length > 2048 || url.Any(char.IsControl)
                || !Uri.TryCreate(url, UriKind.Absolute, out var uri)
                || !new[] { "https", "http", "rtsp", "rtmp" }.Contains(uri.Scheme)
                || !string.IsNullOrEmpty(uri.Fragment))
                throw new OcrVideoInputException("视频流地址配置无效。");
            return url;
        }

        private static bool IsVideo(byte[] bytes)
        {
            if (bytes == null || bytes.Length < 12) return false;
            return Encoding.ASCII.GetString(bytes, 4, 4) == "ftyp"
                || (bytes[0] == 0x1A && bytes[1] == 0x45 && bytes[2] == 0xDF && bytes[3] == 0xA3)
                || (Encoding.ASCII.GetString(bytes, 0, 4) == "RIFF" && Encoding.ASCII.GetString(bytes, 8, 4) == "AVI ")
                || Encoding.ASCII.GetString(bytes, 0, 3) == "FLV"
                || (bytes.Length > 376 && bytes[0] == 0x47 && bytes[188] == 0x47 && bytes[376] == 0x47);
        }
    }

    /// <summary>对象存储下载直接写入磁盘，超过预算立即中止，不生成完整内存副本。</summary>
    internal sealed class OcrVideoWriteStream : Stream
    {
        private readonly Stream _destination;
        private readonly long _maximum;
        private long _written;
        public OcrVideoWriteStream(Stream destination, long maximum) { _destination = destination; _maximum = maximum; }
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => _written;
        public override long Position { get => _written; set => throw new NotSupportedException(); }
        public override void Flush() => _destination.Flush();
        public override void Write(byte[] buffer, int offset, int count)
        {
            Check(count);
            _destination.Write(buffer, offset, count);
            _written += count;
        }
        public override async Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken token)
        {
            Check(count);
            await _destination.WriteAsync(buffer, offset, count, token).ConfigureAwait(false);
            _written += count;
        }
        private void Check(int count)
        {
            if (count < 0 || _written > _maximum - count)
                throw new OcrVideoInputException("视频附件超过租户视频大小上限。");
        }
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
    }
}
