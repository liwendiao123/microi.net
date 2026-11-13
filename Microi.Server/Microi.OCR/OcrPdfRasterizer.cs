using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using SkiaSharp;

namespace Microi.net
{
    // Server dependency, never constructed from a V8/HTTP filename, URL or executable option.
    public interface IOcrPdfRasterizer
    {
        Task<IReadOnlyList<OcrRasterPage>> RasterizeAsync(byte[] pdf, int maximumPages, int rotation, CancellationToken token);
    }

    public sealed class OcrRasterPage
    {
        public int Index { get; set; }
        public int OriginalWidth { get; set; }
        public int OriginalHeight { get; set; }
        public int Rotation { get; set; }
        public List<OcrRasterTile> Tiles { get; } = new List<OcrRasterTile>();
    }

    public sealed class OcrRasterTile
    {
        public int Index { get; set; }
        public int X { get; set; }
        public int Y { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
        public byte[] Png { get; set; }
    }

    public sealed class OcrPopplerRasterizer : IOcrPdfRasterizer
    {
        public const int MaximumPdfBytes = 8 * 1024 * 1024;
        public const int MaximumPages = 4;
        public const int MaximumLongEdge = 2400;
        private const long MaximumDocumentPixels = 24 * 1024 * 1024;
        private readonly string _pdfInfo, _pdfToPpm, _root;
        private readonly bool _limitProcess;
        // No hidden raster queue; fail busy. This bounds this API node, not a cross-node inference lease.
        private static readonly SemaphoreSlim NodeRaster = new SemaphoreSlim(1, 1);

        public OcrPopplerRasterizer() : this(
            RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? Path.Combine(AppContext.BaseDirectory, "tools", "ocr", "pdfinfo.exe") : "/usr/bin/pdfinfo",
            RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? Path.Combine(AppContext.BaseDirectory, "tools", "ocr", "pdftoppm.exe") : "/usr/bin/pdftoppm",
            Path.Combine(Path.GetTempPath(), "microi-ocr"), !RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) { }

        // Trusted .NET host/testing injection only. Not part of the request DTO or tenant configuration.
        public OcrPopplerRasterizer(string pdfInfo, string pdfToPpm, string privateRoot, bool limitProcess = false)
        {
            _pdfInfo = Path.GetFullPath(pdfInfo); _pdfToPpm = Path.GetFullPath(pdfToPpm);
            _root = Path.GetFullPath(privateRoot); _limitProcess = limitProcess;
        }

        public async Task<IReadOnlyList<OcrRasterPage>> RasterizeAsync(byte[] pdf, int maximumPages, int rotation, CancellationToken token)
        {
            if (pdf == null || pdf.Length < 5 || pdf.Length > MaximumPdfBytes || Encoding.ASCII.GetString(pdf, 0, 5) != "%PDF-")
                throw new InvalidOperationException("OcrPdfInputRejected");
            if (rotation != 0 && rotation != 90 && rotation != 180 && rotation != 270)
                throw new InvalidOperationException("OcrPdfRotationRejected");
            maximumPages = Math.Min(MaximumPages, maximumPages);
            if (maximumPages < 1) throw new InvalidOperationException("OcrPdfPageBudgetRejected");
            if (!await NodeRaster.WaitAsync(0, token).ConfigureAwait(false)) throw new InvalidOperationException("OcrPdfRasterBusy");
            string work = null;
            try
            {
                CheckProgram(_pdfInfo); CheckProgram(_pdfToPpm);
                if (_limitProcess) CheckProgram("/usr/bin/prlimit");
                NoLinks(_root); Directory.CreateDirectory(_root); SetPrivateMode(_root, 448); NoLinks(_root);
                work = Path.Combine(_root, Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(work); SetPrivateMode(work, 448); NoLinks(work);
                var input = Path.Combine(work, "input.pdf");
                using (var file = new FileStream(input, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                { SetPrivateMode(input, 384); await file.WriteAsync(pdf, 0, pdf.Length, token).ConfigureAwait(false); file.Flush(true); }
                var info = await Run(_pdfInfo, new[] { input }, token).ConfigureAwait(false);
                var count = ReadPageCount(info, maximumPages);
                var result = new List<OcrRasterPage>(); long pixels = 0;
                for (var page = 1; page <= count; page++)
                {
                    token.ThrowIfCancellationRequested(); var prefix = Path.Combine(work, "page-" + page.ToString(CultureInfo.InvariantCulture));
                    await Run(_pdfToPpm, new[] { "-f", page.ToString(CultureInfo.InvariantCulture), "-l", page.ToString(CultureInfo.InvariantCulture),
                        "-r", "150", "-scale-to", MaximumLongEdge.ToString(CultureInfo.InvariantCulture), "-singlefile", "-png", input, prefix }, token).ConfigureAwait(false);
                    var output = prefix + ".png"; NoLinks(output);
                    var length = new FileInfo(output).Length;
                    if (length < 8 || length > 10 * 1024 * 1024) throw new InvalidOperationException("OcrPdfRasterBytesRejected");
                    var bytes = File.ReadAllBytes(output);
                    using (var rasterStream = new SKMemoryStream(bytes))
                    using (var codec = SKCodec.Create(rasterStream))
                    {
                        if (codec == null || codec.Info.Width < 1 || codec.Info.Height < 1 || codec.Info.Width > MaximumLongEdge || codec.Info.Height > MaximumLongEdge)
                            throw new InvalidOperationException("OcrPdfRasterDimensionsRejected");
                        pixels += (long)codec.Info.Width * codec.Info.Height;
                        if (pixels > MaximumDocumentPixels) throw new InvalidOperationException("OcrPdfRasterPixelBudgetRejected");
                    }
                    result.Add(Tile(bytes, page - 1, rotation, token));
                }
                return result;
            }
            finally
            {
                // Only this fresh GUID directory and known regular files. Never follow a link or delete an external path.
                try
                {
                    if (work != null && Directory.Exists(work))
                    {
                        NoLinks(work);
                        foreach (var file in Directory.EnumerateFiles(work)) { NoLinks(file); File.Delete(file); }
                        Directory.Delete(work, false);
                    }
                }
                finally { NodeRaster.Release(); }
            }
        }

        private static OcrRasterPage Tile(byte[] png, int pageIndex, int rotation, CancellationToken token)
        {
            using (var original = SKBitmap.Decode(png))
            {
                if (original == null) throw new InvalidOperationException("OcrPdfRasterDecodeFailed");
                var width = rotation == 90 || rotation == 270 ? original.Height : original.Width;
                var height = rotation == 90 || rotation == 270 ? original.Width : original.Height;
                var page = new OcrRasterPage { Index = pageIndex, OriginalWidth = original.Width, OriginalHeight = original.Height, Rotation = rotation };
                using (var upright = new SKBitmap(width, height, SKColorType.Rgba8888, SKAlphaType.Premul))
                using (var canvas = new SKCanvas(upright))
                {
                    canvas.Clear(SKColors.White);
                    if (rotation == 90) canvas.Translate(width, 0);
                    else if (rotation == 180) canvas.Translate(width, height);
                    else if (rotation == 270) canvas.Translate(0, height);
                    canvas.RotateDegrees(rotation); canvas.DrawBitmap(original, 0, 0); canvas.Flush();
                    var midX = (width + 1) / 2; var midY = (height + 1) / 2;
                    var xs = new[] { 0, Math.Max(0, midX - 32) }; var ys = new[] { 0, Math.Max(0, midY - 32) };
                    for (var y = 0; y < 2; y++) for (var x = 0; x < 2; x++)
                    {
                        token.ThrowIfCancellationRequested();
                        var right = x == 0 ? Math.Min(width, midX + 32) : width;
                        var bottom = y == 0 ? Math.Min(height, midY + 32) : height;
                        var tile = new OcrRasterTile { Index = page.Tiles.Count, X = xs[x], Y = ys[y], Width = right - xs[x], Height = bottom - ys[y] };
                        using (var bitmap = new SKBitmap(tile.Width, tile.Height, SKColorType.Rgba8888, SKAlphaType.Premul))
                        using (var tileCanvas = new SKCanvas(bitmap))
                        {
                            tileCanvas.Clear(SKColors.White); tileCanvas.DrawBitmap(upright,
                                new SKRect(tile.X, tile.Y, right, bottom), new SKRect(0, 0, tile.Width, tile.Height)); tileCanvas.Flush();
                            using (var image = SKImage.FromBitmap(bitmap)) using (var encoded = image.Encode(SKEncodedImageFormat.Png, 100)) tile.Png = encoded.ToArray();
                        }
                        if (tile.Png.Length > 5 * 1024 * 1024) throw new InvalidOperationException("OcrPdfTileBytesRejected");
                        page.Tiles.Add(tile);
                    }
                }
                return page;
            }
        }

        private async Task<string> Run(string program, IEnumerable<string> arguments, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            using (var process = new Process())
            {
                var start = new ProcessStartInfo { FileName = _limitProcess ? "/usr/bin/prlimit" : program,
                    UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
                if (_limitProcess) foreach (var arg in new[] { "--as=536870912", "--cpu=60", "--nofile=64", "--", program }) start.ArgumentList.Add(arg);
                foreach (var arg in arguments) start.ArgumentList.Add(arg);
                start.Environment["LC_ALL"] = "C"; process.StartInfo = start;
                if (!process.Start()) throw new InvalidOperationException("OcrPdfRasterStartFailed");
                var output = ReadBounded(process.StandardOutput); var error = Drain(process.StandardError);
                try
                {
                    while (!process.HasExited) { token.ThrowIfCancellationRequested(); if (output.IsFaulted) await output.ConfigureAwait(false); await Task.Delay(20, token).ConfigureAwait(false); }
                    await error.ConfigureAwait(false); var text = await output.ConfigureAwait(false); token.ThrowIfCancellationRequested();
                    if (process.ExitCode != 0) throw new InvalidOperationException("OcrPdfRasterProcessFailed"); return text;
                }
                finally { if (!process.HasExited) { try { process.Kill(); } catch { } if (!process.WaitForExit(2000)) throw new InvalidOperationException("OcrPdfRasterProcessExitUnknown"); } }
            }
        }
        private static int ReadPageCount(string info, int maximumPages)
        {
            // PDF metadata is untrusted: reject duplicate labels injected through Title/Author newlines.
            var pages = Regex.Matches(info, @"(?m)^Pages:[ \t]+([0-9]+)[ \t]*\r?$");
            var encryption = Regex.Matches(info, @"(?m)^Encrypted:[ \t]+(yes|no)[^\r\n]*\r?$");
            if (pages.Count != 1 || encryption.Count != 1 || encryption[0].Groups[1].Value != "no"
                || !int.TryParse(pages[0].Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var count)
                || count < 1 || count > maximumPages) throw new InvalidOperationException("OcrPdfPagesOrEncryptionRejected");
            return count;
        }
        private static async Task<string> ReadBounded(StreamReader reader)
        { var result = new StringBuilder(); var chunk = new char[1024]; int count; while ((count = await reader.ReadAsync(chunk, 0, chunk.Length).ConfigureAwait(false)) > 0) { if (result.Length + count > 32768) throw new InvalidOperationException("OcrPdfRasterMetadataTooLarge"); result.Append(chunk, 0, count); } return result.ToString(); }
        private static async Task Drain(StreamReader reader) { var buffer = new char[1024]; while (await reader.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false) > 0) { } }
        private static void CheckProgram(string file) { if (!Path.IsPathRooted(file) || !File.Exists(file)) throw new InvalidOperationException("OcrPdfRasterDependencyMissing"); NoLinks(file); }
        private static void NoLinks(string file) { for (var at = Path.GetFullPath(file); !string.IsNullOrEmpty(at); at = Path.GetDirectoryName(at)) { if ((File.Exists(at) || Directory.Exists(at)) && (File.GetAttributes(at) & FileAttributes.ReparsePoint) != 0) throw new InvalidOperationException("OcrPdfRasterLinkRejected"); } }
        private static void SetPrivateMode(string file, int mode)
        {
            if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) return; // Windows distribution requires an ACL-protected service temp root.
            var type = typeof(File).Assembly.GetType("System.IO.UnixFileMode");
            var method = type == null ? null : typeof(File).GetMethod("SetUnixFileMode", new[] { typeof(string), type });
            if (method == null) throw new InvalidOperationException("OcrPdfPrivatePermissionsRequired");
            method.Invoke(null, new[] { (object)file, Enum.ToObject(type, mode) });
        }
    }
}
