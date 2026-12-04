using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;

namespace Microi.net
{
    /// <summary>
    /// 通用 OCR 请求。网络地址、认证头和超时不属于调用参数，统一由当前租户的
    /// SaaS 引擎配置在服务端解析，避免 API/V8 调用方把 OCR 网关变成任意 HTTP 代理。
    /// </summary>
    public sealed class MicroiOcrRecognizeParam : BaseParam
    {
        public string FileByteBase64 { get; set; }
        public string FileName { get; set; }
        public bool? UseDocOrientationClassify { get; set; }
        public bool? UseDocUnwarping { get; set; }
        public bool? UseTextlineOrientation { get; set; }
        public decimal? TextRecScoreThresh { get; set; }
        public bool? ReturnWordBox { get; set; }
        // Explicit preprocessing before the first provider request; never a timeout retry.
        public bool? RasterizePdf { get; set; }
        public int? PdfRotation { get; set; }
        /// <summary>对普通 PNG/JPEG 显式启用已知方向、区域裁剪或小图放大。</summary>
        public MicroiOcrImageOptions ImagePreprocess { get; set; }
        /// <summary>指定 Video 时按有界视频采样处理，省略时保持原图片/PDF协议。</summary>
        public MicroiOcrVideoOptions Video { get; set; }
    }

    /// <summary>先裁剪，再顺时针旋转。显式 Rotation=0 表示调用方已确认图片方向。</summary>
    public sealed class MicroiOcrImageOptions
    {
        public MicroiOcrImageRegion Crop { get; set; }
        public int? Rotation { get; set; }
        public bool UpscaleSmallText { get; set; }
    }

    /// <summary>原始图像像素中的矩形，右、下边界不包含。</summary>
    public sealed class MicroiOcrImageRegion
    {
        public int X { get; set; }
        public int Y { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
    }

    /// <summary>经过实际像素变换时返回的尺寸，用于核对上游负载和原图坐标。</summary>
    public sealed class MicroiOcrImageTransform
    {
        public int SourceWidth { get; set; }
        public int SourceHeight { get; set; }
        public MicroiOcrImageRegion Crop { get; set; }
        public int Rotation { get; set; }
        public int Scale { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
    }

    /// <summary>视频文件、受信流及采样选项；不接受可执行程序、任意网络地址或服务端路径。</summary>
    public sealed class MicroiOcrVideoOptions
    {
        public List<double> TimesSeconds { get; set; }
        public List<int> FrameIndices { get; set; }
        public double StartSeconds { get; set; }
        public double? EndSeconds { get; set; }
        public double IntervalSeconds { get; set; } = 5;
        public int MaxFrames { get; set; } = 6;
        public string SourceKey { get; set; }
        public DiyUploadParam File { get; set; }
        public bool SkipDuplicateFrames { get; set; } = true;
    }

    /// <summary>一帧识别结果，零基帧号只在明确指定帧号时返回。</summary>
    public sealed class MicroiOcrVideoFrame
    {
        public int SampleIndex { get; set; }
        public int? FrameIndex { get; set; }
        public double? RequestedTimeSeconds { get; set; }
        public double? TimestampSeconds { get; set; }
        public string TimestampKind { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
        public bool SkippedDuplicate { get; set; }
        public int? DuplicateOfSampleIndex { get; set; }
        public string Text { get; set; }
        public List<MicroiOcrRegion> Regions { get; set; } = new List<MicroiOcrRegion>();
    }

    public sealed class MicroiOcrRegion
    {
        public string Text { get; set; }
        public decimal Confidence { get; set; }
        public List<List<decimal>> Polygon { get; set; } = new List<List<decimal>>();
    }

    public sealed class MicroiOcrPage
    {
        public int PageIndex { get; set; }
        public string Text { get; set; }
        public decimal AverageConfidence { get; set; }
        public List<MicroiOcrRegion> Regions { get; set; } = new List<MicroiOcrRegion>();
    }

    public sealed class MicroiOcrRecognizeResult
    {
        public string Provider { get; set; }
        public string TraceId { get; set; }
        public string FileName { get; set; }
        public string FileType { get; set; }
        public string Text { get; set; }
        public decimal AverageConfidence { get; set; }
        public int PageCount { get; set; }
        public long ElapsedMilliseconds { get; set; }
        public List<MicroiOcrPage> Pages { get; set; } = new List<MicroiOcrPage>();
        public List<MicroiOcrVideoFrame> Frames { get; set; }
        public int? SampledFrameCount { get; set; }
        public int? RecognizedFrameCount { get; set; }
        public double? VideoDurationSeconds { get; set; }
        [Newtonsoft.Json.JsonProperty(NullValueHandling = Newtonsoft.Json.NullValueHandling.Ignore)]
        public MicroiOcrImageTransform ImageTransform { get; set; }
    }

    /// <summary>
    /// .NET 宿主的通用 OCR 能力。实现必须把租户配置与请求参数分离，并对输入、
    /// 响应和执行时长设置服务端硬上限。
    /// </summary>
    public interface IMicroiOcr
    {
        Task<DosResult<MicroiOcrRecognizeResult>> RecognizeAsync(
            MicroiOcrRecognizeParam param,
            CancellationToken cancellationToken = default(CancellationToken));
    }

    /// <summary>宿主能力发现仅表示视频合同已安装，不代表模型、解码工具或租户配置已就绪。</summary>
    public interface IMicroiOcrVideoCapabilities
    {
        int VideoProtocolVersion { get; }
    }

    public interface IMicroiOcrImageCapabilities
    {
        int ImagePreprocessProtocolVersion { get; }
    }

    /// <summary>
    /// V8.OCR 的租户绑定能力面。实现不得允许脚本覆盖 OsClient、Endpoint 或认证信息。
    /// </summary>
    public interface IV8Ocr
    {
        Task<DosResult<MicroiOcrRecognizeResult>> Recognize(MicroiOcrRecognizeParam param);

        /// <summary>保留旧实现的二进制合同，同时让 V8 上下文的接口类型接受嵌套 JSON 数组。</summary>
        Task<DosResult<MicroiOcrRecognizeResult>> Recognize(object param)
        {
            try
            {
                var typed = param as MicroiOcrRecognizeParam
                    ?? (param as Newtonsoft.Json.Linq.JObject
                        ?? (param == null ? new Newtonsoft.Json.Linq.JObject()
                            : Newtonsoft.Json.Linq.JObject.FromObject(param)))
                        .ToObject<MicroiOcrRecognizeParam>();
                return Recognize(typed);
            }
            catch (Newtonsoft.Json.JsonException)
            {
                return Task.FromResult(new DosResult<MicroiOcrRecognizeResult>(0, null, "OCR 参数结构无效。"));
            }
            catch (System.ArgumentException)
            {
                return Task.FromResult(new DosResult<MicroiOcrRecognizeResult>(0, null, "OCR 参数结构无效。"));
            }
        }
    }
}
