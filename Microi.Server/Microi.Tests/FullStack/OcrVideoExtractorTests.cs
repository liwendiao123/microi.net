using System.Diagnostics;
using Microi.net;
using SkiaSharp;

namespace Microi.Tests.FullStack;

[Trait("Category", "FullStack")]
public sealed class OcrVideoExtractorTests
{
    [Fact]
    public async Task Real_decoder_selects_exact_zero_based_frames_and_preserves_small_dimensions()
    {
        var ffmpeg = RequiredTool("MICROI_TEST_FFMPEG_PATH");
        var ffprobe = RequiredTool("MICROI_TEST_FFPROBE_PATH");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        string directory;
        using (var workspace = new OcrVideoWorkspace())
        {
            directory = workspace.DirectoryPath;
            var input = workspace.FilePath("fixture.mp4");
            await CreateClip(ffmpeg, input, timeout.Token);
            var extractor = new OcrFfmpegVideoExtractor(ffmpeg, ffprobe);
            var video = await extractor.ExtractAsync(input, false,
                new MicroiOcrVideoOptions { FrameIndices = [0, 9] }, workspace, timeout.Token);
            Assert.InRange(video.DurationSeconds!.Value, 1.9, 2.1);
            Assert.Equal(new int?[] { 0, 9 }, video.Frames.Select(frame => frame.FrameIndex));
            Assert.All(video.Frames, frame =>
            {
                Assert.Equal("ExactFrameIndex", frame.TimestampKind);
                using var bitmap = SKBitmap.Decode(frame.Path);
                Assert.Equal(160, bitmap.Width);
                Assert.Equal(100, bitmap.Height);
            });
        }
        Assert.False(Directory.Exists(directory));
    }

    [Fact]
    public async Task Real_decoder_supports_timestamp_seek_and_rejects_missing_frames_without_leaving_files()
    {
        var ffmpeg = RequiredTool("MICROI_TEST_FFMPEG_PATH");
        var ffprobe = RequiredTool("MICROI_TEST_FFPROBE_PATH");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        string directory;
        using (var workspace = new OcrVideoWorkspace())
        {
            directory = workspace.DirectoryPath;
            var input = workspace.FilePath("fixture.mp4");
            await CreateClip(ffmpeg, input, timeout.Token);
            var extractor = new OcrFfmpegVideoExtractor(ffmpeg, ffprobe);
            var video = await extractor.ExtractAsync(input, false,
                new MicroiOcrVideoOptions { TimesSeconds = [0.2, 1.2] }, workspace, timeout.Token);
            Assert.Equal(new double?[] { 0.2, 1.2 }, video.Frames.Select(frame => frame.RequestedTimeSeconds));
        }
        Assert.False(Directory.Exists(directory));
        using (var workspace = new OcrVideoWorkspace())
        {
            var input = workspace.FilePath("fixture.mp4");
            await CreateClip(ffmpeg, input, timeout.Token);
            await Assert.ThrowsAsync<OcrVideoInputException>(() =>
                new OcrFfmpegVideoExtractor(ffmpeg, ffprobe).ExtractAsync(input, false,
                    new MicroiOcrVideoOptions { FrameIndices = [100] }, workspace, timeout.Token));
        }
    }

    [Fact]
    public async Task Cancellation_precedes_native_process_start()
    {
        using var workspace = new OcrVideoWorkspace();
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            new OcrFfmpegVideoExtractor(RequiredTool("MICROI_TEST_FFMPEG_PATH"), RequiredTool("MICROI_TEST_FFPROBE_PATH"))
                .ExtractAsync(workspace.FilePath("missing.mp4"), false, new MicroiOcrVideoOptions(), workspace, cancellation.Token));
    }

    private static string RequiredTool(string variable)
    {
        var configured = Environment.GetEnvironmentVariable(variable);
        if (!string.IsNullOrWhiteSpace(configured) && Path.IsPathRooted(configured) && File.Exists(configured))
            return configured;
        if (!OperatingSystem.IsWindows())
        {
            var systemPath = variable.EndsWith("FFPROBE_PATH", StringComparison.Ordinal) ? "/usr/bin/ffprobe" : "/usr/bin/ffmpeg";
            if (File.Exists(systemPath)) return systemPath;
        }
        throw new InvalidOperationException("原生视频专项需要显式的测试 FFmpeg/FFprobe 路径。");
    }

    private static async Task CreateClip(string ffmpeg, string output, CancellationToken token)
    {
        using var process = new Process();
        process.StartInfo = new ProcessStartInfo(ffmpeg) { UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardError = true, RedirectStandardOutput = true };
        foreach (var argument in new[] { "-nostdin", "-hide_banner", "-loglevel", "error", "-f", "lavfi",
            "-i", "color=c=white:size=160x100:rate=5", "-t", "2", "-c:v", "mpeg4", "-threads", "1", output })
            process.StartInfo.ArgumentList.Add(argument);
        Assert.True(process.Start());
        var outputRead = process.StandardOutput.ReadToEndAsync(token);
        var errorRead = process.StandardError.ReadToEndAsync(token);
        try
        {
            await process.WaitForExitAsync(token);
            await Task.WhenAll(outputRead, errorRead);
            Assert.Equal(0, process.ExitCode);
        }
        finally
        {
            if (!process.HasExited)
            {
                process.Kill(true);
                await process.WaitForExitAsync(CancellationToken.None);
            }
        }
    }
}
