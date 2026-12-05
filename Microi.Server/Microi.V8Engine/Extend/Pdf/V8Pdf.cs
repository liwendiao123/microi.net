using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using Dos.Common;
using Microsoft.AspNetCore.Http;
using Newtonsoft.Json.Linq;
using UglyToad.PdfPig;
using UglyToad.PdfPig.DocumentLayoutAnalysis.TextExtractor;
using UglyToad.PdfPig.Exceptions;

namespace Microi.net
{
    /// <summary>供后端 V8 读取 PDF 自带的文本层。</summary>
    public sealed class V8Pdf
    {
        internal const int MaximumCharacters = 256_000;

        private const string PdfDataUri = "data:application/pdf;base64,";
        private static readonly SemaphoreSlim NodeParses = new(2, 2);

        /// <summary>
        /// 按原始页码提取已有文本。扫描页和可疑文本页返回待 OCR 提示，由调用方决定后续处理。
        /// </summary>
        public DosResult<V8PdfTextResult> ExtractText(object param)
        {
            var requestToken = MicroiEngine.TryGetService<IHttpContextAccessor>()?.HttpContext?.RequestAborted
                ?? CancellationToken.None;
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(
                MicroiV8ExecutionScope.CurrentCancellationToken, requestToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(15));
            if (!NodeParses.Wait(0))
                return Failure("PDF_BUSY", "PDF 提取繁忙，请稍后重试。");

            try
            {
                var input = param as JObject ?? (param == null ? null : JObject.FromObject(param));
                if (input == null || input.Properties().Any(p => p.Name is not
                    ("FileByteBase64" or "FileName" or "StartPage" or "EndPage")))
                    return Failure("PDF_INVALID_INPUT", "PDF 请求只支持 FileByteBase64、FileName、StartPage、EndPage。");

                var fileName = input["FileName"];
                if (fileName != null && fileName.Type is not (JTokenType.Null or JTokenType.Undefined) &&
                    (fileName.Type != JTokenType.String || !IsPdfFileName(fileName.Value<string>())))
                    return Failure("PDF_INVALID_INPUT", "FileName 必须是 .pdf 文件名。");

                if (!TryReadPageNumber(input["StartPage"], out var startPage)
                    || !TryReadPageNumber(input["EndPage"], out var endPage)
                    || (endPage.HasValue && endPage < (startPage ?? 1)))
                    return Failure("PDF_PAGE_RANGE_INVALID", "StartPage 和 EndPage 必须是从 1 开始的有效页码范围。");

                var file = input["FileByteBase64"];
                if (file?.Type != JTokenType.String)
                    return Failure("PDF_INVALID_INPUT", "FileByteBase64 必须是 PDF 文件的 Base64。");

                // 文件和页数一律绑定可信 V8 执行租户，本次解析使用同一配置快照。
                var limits = PdfTextExtractionLimits.Resolve(V8TenantContext.Current?.OsClient);
                var maxBase64Length = ((limits.MaxFileBytes + 2) / 3) * 4;
                var encoded = file.Value<string>().AsSpan();
                if (encoded.Length > maxBase64Length + PdfDataUri.Length)
                    return FileTooLarge(limits);
                encoded = encoded.Trim();
                if (encoded.StartsWith(PdfDataUri.AsSpan(), StringComparison.OrdinalIgnoreCase))
                    encoded = encoded[PdfDataUri.Length..];
                if (encoded.Length > maxBase64Length)
                    return FileTooLarge(limits);

                // 先限制编码长度再分配解码缓冲。只识别 PDF 文件头，永远不会按输入打开路径或 URL。
                timeout.Token.ThrowIfCancellationRequested();
                var bytes = GC.AllocateUninitializedArray<byte>(encoded.Length / 4 * 3);
                if (!Convert.TryFromBase64Chars(encoded, bytes, out var byteCount) || byteCount == 0)
                    return Failure("PDF_INVALID_INPUT", "FileByteBase64 不是有效的 PDF Base64。");
                if (byteCount > limits.MaxFileBytes)
                    return FileTooLarge(limits);
                if (!bytes.AsSpan(0, byteCount).StartsWith("%PDF-"u8))
                    return Failure("PDF_INVALID_INPUT", "文件内容缺少 PDF 文件头。");

                return ReadDocument(bytes.AsMemory(0, byteCount), startPage ?? 1, endPage, limits.MaxPagesPerCall, timeout.Token);
            }
            catch (OperationCanceledException)
            {
                return Failure("PDF_CANCELLED", "PDF 提取已取消或超过处理时限。");
            }
            catch (PdfDocumentEncryptedException)
            {
                return Failure("PDF_ENCRYPTED", "请先解密 PDF，再提交文本提取。");
            }
            catch (PdfProcessingLimitException)
            {
                return Failure("PDF_CONTENT_LIMIT", "PDF 内容超过解析资源上限。");
            }
            catch (Exception ex) when (ex is not OutOfMemoryException)
            {
                // 解析器异常可能带有原文、文件结构和栈信息。接口只返回稳定的错误码和固定说明。
                return Failure("PDF_PARSE_FAILED", "无法读取 PDF，文件可能损坏或包含当前不支持的结构。");
            }
            finally
            {
                NodeParses.Release();
            }
        }

        private static DosResult<V8PdfTextResult> ReadDocument(
            ReadOnlyMemory<byte> bytes, int startPage, int? endPage, int maxPages, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            var filters = new PdfTextFilterBudget(token);
            using var document = PdfDocument.Open(bytes, new ParsingOptions
            {
                UseLenientParsing = false,
                MaxStackDepth = 64,
                FilterProvider = filters
            });
            filters.CheckBudget();
            if (document.IsEncrypted)
                return Failure("PDF_ENCRYPTED", "请先解密 PDF，再提交文本提取。");

            var pageCount = document.NumberOfPages;
            var lastPage = endPage ?? pageCount;
            if (startPage > pageCount || lastPage > pageCount)
                return Failure("PDF_PAGE_RANGE_INVALID", "页码超出文档实际范围。", pageCount);
            if (lastPage - startPage + 1 > maxPages)
                return new DosResult<V8PdfTextResult>(0, null, $"当前租户单次最多处理 {maxPages} 页，请缩小页码范围。",
                    new { ErrorCode = "PDF_PAGE_LIMIT", PageCount = pageCount, MaxPagesPerCall = maxPages });

            var pages = new List<V8PdfTextPage>(lastPage - startPage + 1);
            var ocrPages = new List<int>();
            var fullText = new StringBuilder();
            for (var number = startPage; number <= lastPage; number++)
            {
                filters.CheckBudget();
                var page = document.GetPage(number);
                filters.CheckBudget();
                if (page.Letters.Count > MaximumCharacters)
                    return Failure("PDF_TEXT_LIMIT", "PDF 文本超过输出上限，请缩小页码范围。", pageCount);

                var text = ContentOrderTextExtractor.GetText(page)
                    .Replace("\r\n", "\n", StringComparison.Ordinal).Trim();
                filters.CheckBudget();
                var hasText = text.Length > 0;
                var separatorLength = hasText && fullText.Length > 0 ? 2 : 0;
                if (text.Length > MaximumCharacters - fullText.Length - separatorLength)
                    return Failure("PDF_TEXT_LIMIT", "PDF 文本超过输出上限，请缩小页码范围。", pageCount);
                if (separatorLength > 0) fullText.Append("\n\n");
                if (hasText) fullText.Append(text);

                var needsOcr = HasSuspectTextLayer(text, page.NumberOfImages > 0, page.Paths.Count > 0);
                pages.Add(new V8PdfTextPage(number, text, needsOcr));
                if (needsOcr) ocrPages.Add(number);
            }
            return new DosResult<V8PdfTextResult>(1, new(pageCount, fullText.ToString(), pages, ocrPages));
        }

        private static bool HasSuspectTextLayer(string text, bool hasImages, bool hasPaths)
        {
            if (text.Length == 0) return hasImages || hasPaths;

            var characters = 0;
            var unreadable = 0;
            var numbersOnly = true;
            foreach (var rune in text.EnumerateRunes())
            {
                if (Rune.IsWhiteSpace(rune) || Rune.IsPunctuation(rune)) continue;
                characters++;
                if (rune.Value == Rune.ReplacementChar.Value || Rune.GetUnicodeCategory(rune)
                    is System.Globalization.UnicodeCategory.PrivateUse or System.Globalization.UnicodeCategory.Control)
                    unreadable++;
                if (!Rune.IsDigit(rune)) numbersOnly = false;
            }
            // 扫描页可能有可读页码。已有的文本仍原样交给调用方，提示只用于后续策略判断。
            return (unreadable > 0 && unreadable * 2 >= characters)
                || (hasImages && numbersOnly && characters <= 6);
        }

        private static bool TryReadPageNumber(JToken token, out int? number)
        {
            number = null;
            if (token == null || token.Type is JTokenType.Null or JTokenType.Undefined) return true;
            if (token.Type is not (JTokenType.Integer or JTokenType.Float)) return false;
            var value = token.Value<double>();
            if (!(value >= 1 && value < int.MaxValue) || value != Math.Truncate(value)) return false;
            number = (int)value;
            return true;
        }

        private static bool IsPdfFileName(string name) =>
            name.Length <= 255 && name.IndexOfAny(['/', '\\', ':']) == -1
            && !name.Any(char.IsControl) && Path.GetExtension(name).Equals(".pdf", StringComparison.OrdinalIgnoreCase);

        private static DosResult<V8PdfTextResult> Failure(string code, string message, int? pageCount = null) =>
            new(0, null, message, new { ErrorCode = code, PageCount = pageCount });

        private static DosResult<V8PdfTextResult> FileTooLarge(PdfTextExtractionLimits limits) =>
            new(0, null, $"PDF 文件不能超过当前租户的 {limits.MaxFileMiB} MiB 上限。",
                new { ErrorCode = "PDF_FILE_TOO_LARGE", PageCount = (int?)null, limits.MaxFileMiB });
    }

    /// <summary>单页原始页码、文本层和 OCR 建议。</summary>
    public sealed record V8PdfTextPage(int PageNumber, string Text, bool NeedsOcr);

    /// <summary>指定页范围的文本提取结果，PageCount 为原文档总页数。</summary>
    public sealed record V8PdfTextResult(
        int PageCount, string Text, IReadOnlyList<V8PdfTextPage> Pages, IReadOnlyList<int> OcrPageNumbers);
}
