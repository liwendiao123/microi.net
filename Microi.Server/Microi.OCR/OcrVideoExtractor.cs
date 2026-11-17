using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>可信宿主注入的抽帧器。输入已经完成租户、文件或受信流来源授权。</summary>
    public interface IOcrVideoExtractor
    {
        Task<OcrExtractedVideo> ExtractAsync(string input, bool live, MicroiOcrVideoOptions options,
            OcrVideoWorkspace workspace, CancellationToken token);
    }

    public sealed class OcrExtractedVideo
    {
        public double? DurationSeconds { get; set; }
        public List<OcrExtractedFrame> Frames { get; } = new List<OcrExtractedFrame>();
    }

    public sealed class OcrExtractedFrame
    {
        public string Path { get; set; }
        public int? FrameIndex { get; set; }
        public double? RequestedTimeSeconds { get; set; }
        public string TimestampKind { get; set; }
    }

    public sealed class OcrVideoInputException : ArgumentException
    {
        public OcrVideoInputException(string message) : base(message) { }
    }

    /// <summary>独占、不可跟随链接的请求目录；进程退出后才清理本次已登记文件。</summary>
    public sealed class OcrVideoWorkspace : IDisposable
    {
        public string DirectoryPath { get; }
        private readonly HashSet<string> _files = new HashSet<string>(StringComparer.Ordinal);

        public OcrVideoWorkspace()
        {
            var root = Path.Combine(Path.GetTempPath(), "microi-ocr-video");
            VerifyNoLinks(root);
            Directory.CreateDirectory(root);
            MakePrivate(root, 448);
            DirectoryPath = Path.Combine(root, Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(DirectoryPath);
            MakePrivate(DirectoryPath, 448);
            VerifyNoLinks(DirectoryPath);
        }

        public string FilePath(string name)
        {
            if (string.IsNullOrEmpty(name) || Path.GetFileName(name) != name || name.Any(char.IsControl))
                throw new InvalidOperationException("OcrVideoWorkspaceNameRejected");
            var path = Path.Combine(DirectoryPath, name);
            VerifyNoLinks(path);
            _files.Add(path);
            return path;
        }

        public void Dispose()
        {
            VerifyNoLinks(DirectoryPath);
            foreach (var path in _files)
            {
                VerifyNoLinks(path);
                if (File.Exists(path)) File.Delete(path);
            }
            // 不递归删除：未知输出必须保留并暴露清理失败，不能跟随外部链接。
            Directory.Delete(DirectoryPath, false);
        }

        internal static void VerifyNoLinks(string path)
        {
            for (var current = Path.GetFullPath(path); !string.IsNullOrEmpty(current); current = Path.GetDirectoryName(current))
                if ((File.Exists(current) || Directory.Exists(current))
                    && (File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidOperationException("OcrVideoLinkRejected");
        }

        private static void MakePrivate(string path, int mode)
        {
            if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) return;
            var enumType = typeof(File).Assembly.GetType("System.IO.UnixFileMode");
            var method = enumType == null ? null : typeof(File).GetMethod("SetUnixFileMode", new[] { typeof(string), enumType });
            if (method == null) throw new InvalidOperationException("OcrVideoPrivatePermissionsRequired");
            method.Invoke(null, new[] { (object)path, Enum.ToObject(enumType, mode) });
        }
    }

    /// <summary>固定 FFmpeg/FFprobe 路径和有界原生进程，不执行 shell，不读取调用方 PATH。</summary>
    public sealed class OcrFfmpegVideoExtractor : IOcrVideoExtractor
    {
        private const string ScaleFilter = "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease";
        private readonly string _ffmpeg;
        private readonly string _ffprobe;
        private readonly bool _limitProcess;

        public OcrFfmpegVideoExtractor() : this(
            RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? Path.Combine(AppContext.BaseDirectory, "tools", "ocr", "ffmpeg.exe") : "/usr/bin/ffmpeg",
            RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? Path.Combine(AppContext.BaseDirectory, "tools", "ocr", "ffprobe.exe") : "/usr/bin/ffprobe",
            !RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) { }

        public OcrFfmpegVideoExtractor(string ffmpeg, string ffprobe, bool limitProcess = false)
        {
            _ffmpeg = Path.GetFullPath(ffmpeg);
            _ffprobe = Path.GetFullPath(ffprobe);
            _limitProcess = limitProcess;
        }

        public async Task<OcrExtractedVideo> ExtractAsync(string input, bool live, MicroiOcrVideoOptions options,
            OcrVideoWorkspace workspace, CancellationToken token)
        {
            CheckProgram(_ffmpeg);
            var result = new OcrExtractedVideo();
            CheckProgram(_ffprobe);
            var probeArguments = new List<string> { "-v", "error", "-protocol_whitelist",
                live ? "http,https,tcp,tls,crypto,rtsp,rtp,udp,rtmp" : "file,pipe" };
            if (live) probeArguments.AddRange(new[] { "-rw_timeout", "5000000", "-analyzeduration", "1000000", "-probesize", "1048576" });
            else probeArguments.AddRange(new[] { "-format_whitelist", "mov,matroska,webm,avi,flv,mpegts,mpeg" });
            probeArguments.AddRange(new[] { "-select_streams", "v:0", "-show_entries",
                live ? "stream=width,height" : "format=duration:stream=width,height", "-of", "json", input });
            var metadata = JObject.Parse(await RunAsync(_ffprobe, probeArguments, token).ConfigureAwait(false));
            var stream = (metadata["streams"] as JArray)?.SingleOrDefault() as JObject;
            var width = stream?.Value<int?>("width") ?? 0;
            var height = stream?.Value<int?>("height") ?? 0;
            // 流和文件都在正式解码前核对像素预算，避免小输出尺寸掩盖超大输入的原生内存开销。
            if (width < 1 || height < 1 || width > 4096 || height > 4096 || (long)width * height > 8847360)
                throw new OcrVideoInputException("视频必须包含有效画面，输入分辨率不能超过约 4K。");
            if (!live)
            {
                if (!double.TryParse(metadata.SelectToken("format.duration")?.ToString(), NumberStyles.Float,
                        CultureInfo.InvariantCulture, out var duration) || double.IsInfinity(duration) || double.IsNaN(duration)
                    || duration <= 0 || duration > OcrVideoSampling.MaximumFileSeekSeconds)
                    throw new OcrVideoInputException("视频时长无效或超过 24 小时。");
                result.DurationSeconds = duration;
            }
            var plan = OcrVideoSampling.Plan(options, result.DurationSeconds);
            if (live || plan[0].FrameIndex.HasValue)
            {
                var names = Enumerable.Range(1, plan.Count)
                    .Select(index => workspace.FilePath("frame-" + index.ToString("D3", CultureInfo.InvariantCulture) + ".png")).ToList();
                var arguments = Arguments(input, live);
                var filter = live ? "select=isnan(prev_selected_t)+gte(t-prev_selected_t\\," + Number(options.IntervalSeconds) + ")"
                    : "select=" + string.Join("+", plan.Select(sample => "eq(n\\," + sample.FrameIndex.Value.ToString(CultureInfo.InvariantCulture) + ")"));
                arguments.AddRange(new[] { "-t", live
                    ? Number(Math.Min(60, (plan.Count - 1) * options.IntervalSeconds + 1))
                    : "600", "-vf", filter + "," + ScaleFilter,
                    "-fps_mode", "vfr", "-frames:v", plan.Count.ToString(CultureInfo.InvariantCulture),
                    workspace.FilePath("frame-%03d.png") });
                await RunAsync(_ffmpeg, arguments, token).ConfigureAwait(false);
                for (var index = 0; index < plan.Count; index++)
                {
                    VerifyFrame(names[index]);
                    result.Frames.Add(new OcrExtractedFrame { Path = names[index], FrameIndex = plan[index].FrameIndex,
                        RequestedTimeSeconds = plan[index].TimeSeconds,
                        TimestampKind = live ? "RelativeStreamSample" : "ExactFrameIndex" });
                }
            }
            else
            {
                for (var index = 0; index < plan.Count; index++)
                {
                    token.ThrowIfCancellationRequested();
                    var path = workspace.FilePath("frame-" + index.ToString("D3", CultureInfo.InvariantCulture) + ".png");
                    var arguments = Arguments(input, false, plan[index].TimeSeconds);
                    arguments.AddRange(new[] { "-frames:v", "1", "-vf",
                        ScaleFilter, path });
                    await RunAsync(_ffmpeg, arguments, token).ConfigureAwait(false);
                    VerifyFrame(path);
                    result.Frames.Add(new OcrExtractedFrame { Path = path,
                        RequestedTimeSeconds = plan[index].TimeSeconds, TimestampKind = "RequestedAccurateSeek" });
                }
            }
            return result;
        }

        private static List<string> Arguments(string input, bool live, double? seek = null)
        {
            var arguments = new List<string> { "-nostdin", "-hide_banner", "-loglevel", "error",
                "-threads", "1", "-filter_threads", "1", "-protocol_whitelist",
                live ? "http,https,tcp,tls,crypto,rtsp,rtp,udp,rtmp" : "file,pipe" };
            if (live) arguments.AddRange(new[] { "-rw_timeout", "5000000" });
            else arguments.AddRange(new[] { "-format_whitelist", "mov,matroska,webm,avi,flv,mpegts,mpeg" });
            if (seek.HasValue) arguments.AddRange(new[] { "-ss", Number(seek.Value) });
            arguments.AddRange(new[] { "-i", input, "-map", "0:v:0", "-an", "-sn", "-dn", "-threads", "1" });
            return arguments;
        }

        private static void VerifyFrame(string path)
        {
            OcrVideoWorkspace.VerifyNoLinks(path);
            var file = new FileInfo(path);
            if (!file.Exists || file.Length < 8 || file.Length > 5 * 1024 * 1024)
                throw new OcrVideoInputException("无法取得请求的视频帧，可能已超出视频帧数或采样窗口。");
        }

        private static string Number(double value) => value.ToString("0.######", CultureInfo.InvariantCulture);

        private void CheckProgram(string path)
        {
            if (!File.Exists(path)) throw new OcrVideoInputException("OCR 视频依赖缺失，请安装固定 FFmpeg/FFprobe 工具。");
            OcrVideoWorkspace.VerifyNoLinks(path);
            if (_limitProcess && !File.Exists("/usr/bin/prlimit"))
                throw new OcrVideoInputException("OCR 视频资源限制工具缺失。");
        }

        private async Task<string> RunAsync(string program, IEnumerable<string> arguments, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            using (var process = new Process())
            {
                var start = new ProcessStartInfo { FileName = _limitProcess ? "/usr/bin/prlimit" : program,
                    UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
                if (_limitProcess)
                    foreach (var argument in new[] { "--as=805306368", "--cpu=60", "--nofile=64", "--", program })
                        start.ArgumentList.Add(argument);
                foreach (var argument in arguments) start.ArgumentList.Add(argument);
                process.StartInfo = start;
                if (!process.Start()) throw new InvalidOperationException("OcrVideoProcessStartFailed");
                var output = ReadBounded(process.StandardOutput, true);
                var error = ReadBounded(process.StandardError, false);
                try
                {
                    while (!process.HasExited)
                    {
                        token.ThrowIfCancellationRequested();
                        if (output.IsFaulted) await output.ConfigureAwait(false);
                        await Task.Delay(25, token).ConfigureAwait(false);
                    }
                    await error.ConfigureAwait(false);
                    var text = await output.ConfigureAwait(false);
                    token.ThrowIfCancellationRequested();
                    if (process.ExitCode != 0)
                        throw new OcrVideoInputException("视频解码失败，请检查格式、编码或受信流的在线状态。");
                    return text;
                }
                finally
                {
                    if (!process.HasExited)
                    {
                        try { process.Kill(); } catch { }
                        if (!process.WaitForExit(3000)) throw new InvalidOperationException("OcrVideoProcessExitUnknown");
                    }
                    // 不返回 stderr：流地址可能包含凭据，媒体元数据也属于不受信输入。
                    await Task.WhenAll(output, error).ConfigureAwait(false);
                }
            }
        }

        private static async Task<string> ReadBounded(StreamReader reader, bool retain)
        {
            var output = new StringBuilder();
            var buffer = new char[2048];
            int count;
            while ((count = await reader.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) > 0)
            {
                if (!retain) continue;
                if (output.Length + count > 32768) throw new InvalidOperationException("OcrVideoMetadataTooLarge");
                output.Append(buffer, 0, count);
            }
            return output.ToString();
        }
    }
}
