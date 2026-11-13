using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json;

namespace Microi.net
{
    public sealed partial class MicroiOcr
    {
        private static readonly SemaphoreSlim NodePdfRequests = new SemaphoreSlim(1, 1);
        private async Task<DosResult<MicroiOcrRecognizeResult>> RecognizePdfTilesAsync(
            MicroiOcrRecognizeParam param, string base64, OcrTenantSettings settings, OcrProviderProtocol protocol,
            Uri endpoint, Stopwatch stopwatch, string traceId, CancellationToken callerToken)
        {
            if (param.UseDocOrientationClassify == true || param.UseDocUnwarping == true)
                return Failure("PDF 分片模式须关闭文档自动旋转和展开，请使用 PdfRotation 明确选择方向。", traceId);
            if (!await NodePdfRequests.WaitAsync(0, callerToken).ConfigureAwait(false)) return Failure("OCR PDF 预处理繁忙，请稍后明确重试。", traceId);
            try
            {
            using (var budget = CancellationTokenSource.CreateLinkedTokenSource(callerToken))
            {
                // One original tenant budget includes raster, rotation, all HTTP reads and merging; never reset it per tile.
                var remaining = settings.TimeoutSeconds * 1000L - stopwatch.ElapsedMilliseconds;
                if (remaining <= 0) throw new OperationCanceledException();
                budget.CancelAfter(TimeSpan.FromMilliseconds(remaining)); var token = budget.Token;
                var pages = await _pdfRasterizer.RasterizeAsync(Convert.FromBase64String(base64),
                    Math.Min(settings.MaximumPages, OcrPopplerRasterizer.MaximumPages), param.PdfRotation ?? 0, token).ConfigureAwait(false);
                if (pages == null || pages.Count < 1 || pages.Count > Math.Min(settings.MaximumPages, OcrPopplerRasterizer.MaximumPages))
                    throw new InvalidOperationException("OcrPdfRasterPageContractInvalid");
                var result = new MicroiOcrRecognizeResult { Provider = settings.Provider, TraceId = traceId,
                    FileName = NormalizeFileName(param.FileName), FileType = "PDF" };
                var regionBudget = 0; var characterBudget = 0;
                for (var pageIndex = 0; pageIndex < pages.Count; pageIndex++)
                {
                    var page = pages[pageIndex];
                    if (page.Index != pageIndex || page.Tiles.Count != 4 || page.OriginalWidth < 1 || page.OriginalHeight < 1
                        || page.OriginalWidth > 2400 || page.OriginalHeight > 2400 || page.Rotation != (param.PdfRotation ?? 0))
                        throw new InvalidOperationException("OcrPdfRasterPageContractInvalid");
                    var regions = new List<PositionedRegion>();
                    foreach (var tile in page.Tiles)
                    {
                        token.ThrowIfCancellationRequested();
                        var payload = BuildPaddlePayload(new MicroiOcrRecognizeParam { UseDocOrientationClassify = false,
                            UseDocUnwarping = false, UseTextlineOrientation = param.UseTextlineOrientation,
                            TextRecScoreThresh = param.TextRecScoreThresh, ReturnWordBox = param.ReturnWordBox },
                            Convert.ToBase64String(tile.Png), 1, settings.MinimumConfidence);
                        var body = protocol == OcrProviderProtocol.PaddleXHighStability ? BuildHighStabilityPayload(payload) : payload;
                        using (var request = new HttpRequestMessage(HttpMethod.Post, endpoint))
                        {
                            request.Content = new StringContent(body.ToString(Formatting.None), Encoding.UTF8, "application/json");
                            var headerError = AddConfiguredHeaders(request, settings);
                            if (headerError != null) return Failure(headerError, traceId);
                            var client = _httpClientFactory.CreateClient(HttpClientName);
                            using (var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false))
                            {
                                var raw = await ReadResponseBodyWithLimitAsync(response, token).ConfigureAwait(false);
                                if (!response.IsSuccessStatusCode)
                                {
                                    var diagnostic = ProviderErrorDiagnostic(raw);
                                    LogFailure(param.OsClient, settings, traceId, "ProviderHttpError", "Status=" + (int)response.StatusCode + "; " + diagnostic, stopwatch.ElapsedMilliseconds);
                                    return Failure("OCR PDF 分片服务返回 HTTP " + (int)response.StatusCode + "。 " + diagnostic, traceId);
                                }
                                var parsed = ParseProviderResponse(raw, settings.Provider, 1, traceId,
                                    Math.Max(settings.MinimumConfidence, param.TextRecScoreThresh ?? 0));
                                if (parsed.Code != 1) return parsed; // No retry, no next tile and no partial-success response.
                                if (parsed.Data.Pages.Count != 1) throw new InvalidOperationException("OcrPdfTilePageCountInvalid");
                                if (!string.IsNullOrWhiteSpace(parsed.Data.Pages[0].Text) && parsed.Data.Pages[0].Regions.Count == 0)
                                    throw new InvalidOperationException("OcrPdfTileGeometryMissing");
                                foreach (var region in parsed.Data.Pages[0].Regions)
                                {
                                    regionBudget++; characterBudget += region.Text?.Length ?? 0;
                                    if (regionBudget > 2000 || characterBudget > 256000) throw new InvalidOperationException("OcrPdfResultBudgetExceeded");
                                    Merge(regions, Map(page, tile, region));
                                }
                            }
                        }
                    }
                    token.ThrowIfCancellationRequested();
                    var ordered = regions.OrderBy(x => x.Top).ThenBy(x => x.Left).ThenBy(x => x.Tile).Select(x => x.Region).ToList();
                    result.Pages.Add(new MicroiOcrPage { PageIndex = pageIndex, Regions = ordered,
                        Text = string.Join("\n", ordered.Select(x => x.Text)),
                        AverageConfidence = ordered.Count == 0 ? 0 : decimal.Round(ordered.Average(x => x.Confidence), 6) });
                }
                token.ThrowIfCancellationRequested();
                result.PageCount = result.Pages.Count; result.Text = string.Join("\n", result.Pages.Select(x => x.Text));
                if (string.IsNullOrWhiteSpace(result.Text)) return Failure("OCR PDF 未识别到有效文字。", traceId);
                var all = result.Pages.SelectMany(x => x.Regions).ToList();
                result.AverageConfidence = all.Count == 0 ? 0 : decimal.Round(all.Average(x => x.Confidence), 6);
                result.ElapsedMilliseconds = stopwatch.ElapsedMilliseconds;
                return new DosResult<MicroiOcrRecognizeResult>(1, result, "识别成功。");
            }
            }
            finally { NodePdfRequests.Release(); }
        }

        private sealed class PositionedRegion
        {
            public MicroiOcrRegion Region;
            public int Tile;
            public decimal Left, Top, Right, Bottom;
        }
        private static PositionedRegion Map(OcrRasterPage page, OcrRasterTile tile, MicroiOcrRegion region)
        {
            if (tile.Png == null || tile.Png.Length == 0 || tile.Width < 1 || tile.Height < 1 || tile.X < 0 || tile.Y < 0
                || region == null || string.IsNullOrWhiteSpace(region.Text) || region.Polygon == null || region.Polygon.Count < 4)
                throw new InvalidOperationException("OcrPdfTileGeometryInvalid");
            var output = new MicroiOcrRegion { Text = region.Text, Confidence = region.Confidence };
            var item = new PositionedRegion { Region = output, Tile = tile.Index, Left = decimal.MaxValue, Top = decimal.MaxValue };
            foreach (var point in region.Polygon)
            {
                if (point == null || point.Count != 2 || point[0] < 0 || point[0] > tile.Width || point[1] < 0 || point[1] > tile.Height)
                    throw new InvalidOperationException("OcrPdfTileGeometryInvalid");
                var x = point[0] + tile.X; var y = point[1] + tile.Y;
                item.Left = Math.Min(item.Left, x); item.Top = Math.Min(item.Top, y); item.Right = Math.Max(item.Right, x); item.Bottom = Math.Max(item.Bottom, y);
                decimal originalX = x, originalY = y;
                if (page.Rotation == 90) { originalX = y; originalY = page.OriginalHeight - x; }
                else if (page.Rotation == 180) { originalX = page.OriginalWidth - x; originalY = page.OriginalHeight - y; }
                else if (page.Rotation == 270) { originalX = page.OriginalWidth - y; originalY = x; }
                if (originalX < 0 || originalX > page.OriginalWidth || originalY < 0 || originalY > page.OriginalHeight)
                    throw new InvalidOperationException("OcrPdfTileGeometryInvalid");
                output.Polygon.Add(new List<decimal> { originalX, originalY });
            }
            if (item.Right <= item.Left || item.Bottom <= item.Top) throw new InvalidOperationException("OcrPdfTileGeometryInvalid");
            return item;
        }
        private static void Merge(List<PositionedRegion> regions, PositionedRegion item)
        {
            var text = string.Concat(item.Region.Text.Where(x => !char.IsWhiteSpace(x)));
            foreach (var old in regions)
            {
                if (old.Tile == item.Tile || string.Concat(old.Region.Text.Where(x => !char.IsWhiteSpace(x))) != text) continue;
                var intersection = Math.Max(0, Math.Min(old.Right, item.Right) - Math.Max(old.Left, item.Left))
                    * Math.Max(0, Math.Min(old.Bottom, item.Bottom) - Math.Max(old.Top, item.Top));
                var union = (old.Right - old.Left) * (old.Bottom - old.Top) + (item.Right - item.Left) * (item.Bottom - item.Top) - intersection;
                if (union > 0 && intersection / union >= 0.6m)
                { if (item.Region.Confidence > old.Region.Confidence) { old.Region = item.Region; old.Left = item.Left; old.Top = item.Top; old.Right = item.Right; old.Bottom = item.Bottom; } return; }
            }
            regions.Add(item);
        }
    }
}
