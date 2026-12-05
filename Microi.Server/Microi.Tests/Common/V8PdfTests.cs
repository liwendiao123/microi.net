using System.Globalization;
using System.Diagnostics;
using System.IO.Compression;
using System.Text;
using Dos.Common;
using Jint;
using Microi.net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UglyToad.PdfPig;

namespace Dos.Common.Tests;

public sealed class V8PdfTests
{
    [Fact]
    public void Built_in_extension_reads_real_pdf_from_backend_javascript()
    {
        Assert.True(new V8ExtensionInjector().HasExtension("PDF"));
        using var engine = new V8Engine().CreateEngine();
        engine.SetValue("V8", new V8EngineParam());
        engine.SetValue("pdfBytes", Convert.ToBase64String(CreateMixedPdf()));
        new V8ExtensionInjector().InjectAll(engine);

        var response = engine.Evaluate("""
            V8.PDF.ExtractText({ FileByteBase64: pdfBytes, FileName: '合同.pdf', StartPage: 1, EndPage: 2 })
            """);
        var result = Assert.IsType<DosResult<V8PdfTextResult>>(response.ToObject());
        Assert.True(result.Code == 1, JObject.FromObject(result).ToString());
        Assert.Equal(4, result.Data.PageCount);
        Assert.Equal("合同编号 A0B1", result.Data.Text);
        Assert.Equal([1, 2], result.Data.Pages.Select(page => page.PageNumber));
        Assert.Equal([2], result.Data.OcrPageNumbers);
    }

    [Fact]
    public void Mixed_pdf_keeps_scan_blank_page_and_scan_with_a_page_number_distinct()
    {
        var pdf = CreateMixedPdf();
        using (var document = PdfDocument.Open(pdf, ParsingOptions.LenientParsingOff))
            Assert.NotEmpty(document.GetPage(1).Letters);
        var input = "data:application/pdf;base64," + Convert.ToBase64String(pdf);
        var result = new V8Pdf().ExtractText(new { FileByteBase64 = input });

        Assert.True(result.Code == 1, JObject.FromObject(result).ToString());
        Assert.Equal(4, result.Data.PageCount);
        Assert.Equal([2, 4], result.Data.OcrPageNumbers);
        Assert.Equal(new V8PdfTextPage(1, "合同编号 A0B1", false), result.Data.Pages[0]);
        Assert.Equal(new V8PdfTextPage(2, "", true), result.Data.Pages[1]);
        Assert.Equal(new V8PdfTextPage(3, "", false), result.Data.Pages[2]);
        Assert.Equal(new V8PdfTextPage(4, "4", true), result.Data.Pages[3]);
        Assert.Equal("合同编号 A0B1\n\n4", result.Data.Text);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(20)]
    [InlineData(30)]
    public async Task Local_http_json_round_trip_preserves_the_v8_contract(int fileMiB)
    {
        var testToken = TestContext.Current.CancellationToken;
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize =
            Microi.net.Api.MicroiApiHostExtensions.MaxRequestBodyMb * 1024L * 1024L);
        await using var host = builder.Build();
        // 使用真实 HTTP 请求和 Jint 执行测试接口正文，避免访问共享租户或写入应用商城。
        host.MapPost("/apiengine/pdf-test", async (HttpContext context) =>
        {
            using var input = new StreamReader(context.Request.Body);
            var timer = Stopwatch.StartNew();
            using var engine = new V8Engine().CreateEngine();
            engine.SetValue("V8", new V8EngineParam
            {
                Param = JObject.Parse(await input.ReadToEndAsync(context.RequestAborted))
            });
            new V8ExtensionInjector().InjectAll(engine);
            var completion = engine.Evaluate("""
                V8.PDF.ExtractText({
                  FileByteBase64: V8.Param.FileByteBase64,
                  StartPage: V8.Param.StartPage,
                  EndPage: V8.Param.EndPage
                })
                """);
            context.Response.Headers.Append("X-Pdf-Test-Elapsed-Ms",
                timer.ElapsedMilliseconds.ToString(CultureInfo.InvariantCulture));
            context.Response.ContentType = "application/json";
            await context.Response.WriteAsync(JsonConvert.SerializeObject(completion.ToObject()), context.RequestAborted);
        });
        await host.StartAsync(testToken);
        try
        {
            var address = host.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            using var client = new HttpClient { BaseAddress = new Uri(address) };
            if (fileMiB == 0)
            {
                var body = await Post(new { FileByteBase64 = Convert.ToBase64String(CreateMixedPdf()), StartPage = 2, EndPage = 3 });
                Assert.True(body.Value<int>("Code") == 1, body.ToString());
                Assert.Equal(4, body["Data"]!.Value<int>("PageCount"));
                Assert.Equal([2], body["Data"]!["OcrPageNumbers"]!.Values<int>());
                Assert.Equal([2, 3], body["Data"]!["Pages"]!.Select(page => page.Value<int>("PageNumber")));
                body = await Post(new { FileByteBase64 = "YQ==" });
                Assert.Equal(0, body.Value<int>("Code"));
                Assert.Equal("PDF_INVALID_INPUT", body["DataAppend"]!.Value<string>("ErrorCode"));
            }
            else
            {
                // 模拟有大量图片数据的电子 PDF，页上同时有真实文本与图像对象。
                var pdf = CreateLargeImagePdf(fileMiB);
                Assert.InRange(pdf.Length, fileMiB * PdfTextExtractionLimits.BytesPerMiB, (fileMiB + 1) * PdfTextExtractionLimits.BytesPerMiB);
                var body = await Post(new { FileByteBase64 = Convert.ToBase64String(pdf) });
                Assert.True(body.Value<int>("Code") == 1, body.ToString());
                Assert.Equal("Invoice A0B1", body["Data"]!.Value<string>("Text"));
                Assert.Equal(1, body["Data"]!.Value<int>("PageCount"));
            }

            async Task<JObject> Post(object payload)
            {
                using var content = new StringContent(JsonConvert.SerializeObject(payload), Encoding.UTF8, "application/json");
                var timer = Stopwatch.StartNew();
                using var response = await client.PostAsync("/apiengine/pdf-test", content, testToken);
                response.EnsureSuccessStatusCode();
                if (fileMiB > 0)
                    TestContext.Current.TestOutputHelper!.WriteLine(
                        $"PDF {fileMiB} MiB / JSON {content.Headers.ContentLength} bytes / HTTP {timer.ElapsedMilliseconds} ms / host {response.Headers.GetValues("X-Pdf-Test-Elapsed-Ms").Single()} ms");
                return JObject.Parse(await response.Content.ReadAsStringAsync(testToken));
            }
        }
        finally
        {
            await host.StopAsync(CancellationToken.None);
        }
    }

    [Theory]
    [InlineData(0, 1)]
    [InlineData(1, 5)]
    [InlineData(2, 1)]
    public void Rejects_invalid_ranges(int startPage, int endPage)
    {
        AssertError("PDF_PAGE_RANGE_INVALID", new
        {
            FileByteBase64 = Convert.ToBase64String(CreateMixedPdf()),
            StartPage = startPage,
            EndPage = endPage
        });
    }

    [Fact]
    public void Long_document_requires_an_explicit_bounded_range()
    {
        var firstExcludedPage = PdfTextExtractionLimits.DefaultPagesPerCall + 1;
        var pdf = CreatePagesPdf(Enumerable.Repeat("", firstExcludedPage).ToArray());
        var encoded = Convert.ToBase64String(pdf);
        var error = AssertError("PDF_PAGE_LIMIT", new { FileByteBase64 = encoded });
        Assert.Equal(firstExcludedPage, JObject.FromObject(error.DataAppend).Value<int>("PageCount"));
        Assert.Equal(firstExcludedPage - 1, JObject.FromObject(error.DataAppend).Value<int>("MaxPagesPerCall"));
        var result = new V8Pdf().ExtractText(new { FileByteBase64 = encoded, StartPage = firstExcludedPage, EndPage = firstExcludedPage });
        Assert.Equal(1, result.Code);
        Assert.Equal(firstExcludedPage, Assert.Single(result.Data.Pages).PageNumber);
    }

    [Fact]
    public void Live_tenant_snapshot_sets_limits_without_inheriting_other_tenant_values()
    {
        var tenant = "pdf-" + Guid.NewGuid().ToString("N");
        var settings = new OsClientSecret { OsClient = tenant, OsClientModel = new JObject() };
        Assert.True(OsClientExtend.ClientList.TryAdd(tenant, settings));
        try
        {
            var input = new { FileByteBase64 = Convert.ToBase64String(CreateMixedPdf()) };
            using (V8TenantContext.Enter(tenant))
            {
                Assert.Equal(100, PdfTextExtractionLimits.Resolve(tenant).MaxPagesPerCall);
                Assert.Equal(50, PdfTextExtractionLimits.Resolve(tenant).MaxFileMiB);
                settings.OsClientModel = new JObject { ["PdfMaxFileMB"] = "1", ["PdfMaxPages"] = 2 };
                AssertError("PDF_PAGE_LIMIT", input);
                var oldLimitBytes = new byte[PdfTextExtractionLimits.BytesPerMiB + 1];
                var result = AssertError("PDF_FILE_TOO_LARGE", new { FileByteBase64 = Convert.ToBase64String(oldLimitBytes) });
                Assert.Equal(1, JObject.FromObject(result.DataAppend).Value<int>("MaxFileMiB"));
                AssertError("PDF_INVALID_INPUT", new { input.FileByteBase64, MaxPagesPerCall = 300 });
                settings.OsClientModel = new JObject { ["PdfMaxFileMB"] = long.MaxValue, ["PdfMaxPages"] = 501 };
                Assert.Equal(64, PdfTextExtractionLimits.Resolve(tenant).MaxFileMiB);
                Assert.Equal(300, PdfTextExtractionLimits.Resolve(tenant).MaxPagesPerCall);
                Assert.Equal(1, new V8Pdf().ExtractText(input).Code);
                settings.OsClientModel = new JObject { ["PdfMaxFileMB"] = 0, ["PdfMaxPages"] = "invalid" };
                Assert.Equal(50, PdfTextExtractionLimits.Resolve(tenant).MaxFileMiB);
                Assert.Equal(100, PdfTextExtractionLimits.Resolve(tenant).MaxPagesPerCall);
            }
            using (V8TenantContext.Enter(tenant + "-other"))
                Assert.Equal(1, new V8Pdf().ExtractText(input).Code);
        }
        finally
        {
            OsClientExtend.ClientList.TryRemove(tenant, out _);
        }
    }

    [Fact]
    public void Rejects_non_pdf_corrupt_and_path_shaped_input_without_echoing_document()
    {
        AssertError("PDF_INVALID_INPUT", new { FileByteBase64 = "unreadable base64" });
        AssertError("PDF_INVALID_INPUT", new { FileByteBase64 = "Y29udGVudA==" });
        AssertError("PDF_INVALID_INPUT", new { FileByteBase64 = "YQ==", Url = "https://example.test/a.pdf" });
        AssertError("PDF_INVALID_INPUT", new { FileByteBase64 = "YQ==", FileName = "../private.pdf" });
        AssertError("PDF_PAGE_RANGE_INVALID", new { FileByteBase64 = "YQ==", StartPage = 1.25 });
        var result = AssertError("PDF_PARSE_FAILED", new
        {
            FileByteBase64 = Convert.ToBase64String("%PDF-1.7\nCONFIDENTIAL BODY"u8)
        });
        Assert.DoesNotContain("CONFIDENTIAL", result.Msg, StringComparison.Ordinal);
    }

    [Fact]
    public void Rejects_an_encryption_dictionary_without_reading_pages()
    {
        var pdf = BuildPdf(
        [
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] >>",
            "<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <"
                + new string('0', 64) + "> /U <" + new string('0', 64) + "> >>"
        ], "/Encrypt 4 0 R /ID [<0123456789ABCDEF0123456789ABCDEF><0123456789ABCDEF0123456789ABCDEF>]");
        AssertError("PDF_ENCRYPTED", new { FileByteBase64 = Convert.ToBase64String(pdf) });
    }

    [Fact]
    public void Rejects_file_size_and_expanded_stream_limits()
    {
        var defaultMaxEncodedLength = ((PdfTextExtractionLimits.DefaultFileMiB * PdfTextExtractionLimits.BytesPerMiB + 2) / 3) * 4;
        AssertError("PDF_FILE_TOO_LARGE", new { FileByteBase64 = new string('A', defaultMaxEncodedLength + 32) });

        using var compressed = new MemoryStream();
        using (var compressor = new ZLibStream(compressed, CompressionLevel.Fastest, leaveOpen: true))
        {
            var chunk = new byte[1024 * 1024];
            Array.Fill(chunk, (byte)' ');
            for (var i = 0; i < 17; i++) compressor.Write(chunk);
        }
        var payload = Encoding.Latin1.GetString(compressed.ToArray());
        var pdf = BuildPdf(
        [
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R >>",
            StreamObject(payload, "/Filter /FlateDecode")
        ]);
        AssertError("PDF_CONTENT_LIMIT", new { FileByteBase64 = Convert.ToBase64String(pdf) });
    }

    [Fact]
    public void Rejects_oversized_text_without_silent_truncation()
    {
        var pdf = CreatePagesPdf(Enumerable.Repeat("BT /F1 10 Tf 10 20 Td (" + new string('A', 16_001)
            + ") Tj ET", 17).ToArray());
        AssertError("PDF_TEXT_LIMIT", new { FileByteBase64 = Convert.ToBase64String(pdf) });
    }

    private static DosResult<V8PdfTextResult> AssertError(string expected, object input)
    {
        var result = new V8Pdf().ExtractText(input);
        Assert.Equal(0, result.Code);
        Assert.Null(result.Data);
        Assert.Equal(expected, JObject.FromObject(result.DataAppend).Value<string>("ErrorCode"));
        return result;
    }

    private static byte[] CreateMixedPdf()
    {
        // 使用内嵌 ToUnicode CMap 生成中英文及编号，测试结果不依赖机器上的字体或磁盘文件。
        return BuildPdf(
        [
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R] /Count 4 /MediaBox [0 0 300 300] >>",
            "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 7 0 R >> >> /Contents 9 0 R >>",
            "<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 12 0 R >> >> /Contents 10 0 R >>",
            "<< /Type /Page /Parent 2 0 R >>",
            "<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 12 0 R >> /Font << /F1 13 0 R >> >> /Contents 11 0 R >>",
            "<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiMin-W3 /Encoding /Identity-H /DescendantFonts [8 0 R] /ToUnicode 14 0 R >>",
            "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiMin-W3 /DW 1000 /FontDescriptor 15 0 R /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> >>",
            StreamObject("BT /F1 12 Tf 50 250 Td <000100020003000400050006000700080009> Tj ET"),
            StreamObject("q 300 0 0 300 0 0 cm /Im Do Q"),
            StreamObject("q 300 0 0 300 0 0 cm /Im Do Q BT /F1 12 Tf 50 10 Td (4) Tj ET"),
            StreamObject("00 FF FF 00>", "/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode"),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            StreamObject("""
                /CIDInit /ProcSet findresource begin
                12 dict begin
                begincmap
                /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
                /CMapName /SyntheticChinese def
                /CMapType 2 def
                1 begincodespacerange
                <0000> <FFFF>
                endcodespacerange
                9 beginbfchar
                <0001> <5408>
                <0002> <540C>
                <0003> <7F16>
                <0004> <53F7>
                <0005> <0020>
                <0006> <0041>
                <0007> <0030>
                <0008> <0042>
                <0009> <0031>
                endbfchar
                endcmap
                CMapName currentdict /CMap defineresource pop
                end end
                """),
            "<< /Type /FontDescriptor /FontName /HeiseiMin-W3 /Flags 4 /Ascent 880 /Descent -120 /CapHeight 700 /ItalicAngle 0 /StemV 80 /FontBBox [0 -120 1000 880] >>"
        ]);
    }

    private static byte[] CreateLargeImagePdf(int fileMiB)
    {
        const int width = 4096;
        var height = fileMiB * PdfTextExtractionLimits.BytesPerMiB / width;
        var pixels = new string('~', width * height);
        return BuildPdf(
        [
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> /XObject << /Im 6 0 R >> >> /Contents 5 0 R >>",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            StreamObject("q 300 0 0 300 0 0 cm /Im Do Q BT /F1 12 Tf 18 230 Td (Invoice A0B1) Tj ET"),
            StreamObject(pixels, $"/Type /XObject /Subtype /Image /Width {width} /Height {height} /ColorSpace /DeviceGray /BitsPerComponent 8")
        ]);
    }

    private static byte[] CreatePagesPdf(string[] contents)
    {
        var pageIds = string.Join(" ", Enumerable.Range(0, contents.Length).Select(i => $"{4 + i * 2} 0 R"));
        var objects = new List<string>
        {
            "<< /Type /Catalog /Pages 2 0 R >>",
            $"<< /Type /Pages /Kids [{pageIds}] /Count {contents.Length} /MediaBox [0 0 300 300] >>",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
        };
        foreach (var content in contents)
        {
            objects.Add($"<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> /Contents {objects.Count + 2} 0 R >>");
            objects.Add(StreamObject(content));
        }
        return BuildPdf(objects);
    }

    private static string StreamObject(string content, string metadata = "") =>
        $"<< /Length {Encoding.Latin1.GetByteCount(content)} {metadata} >>\nstream\n{content}\nendstream";

    // 由测试源码生成最小文档和精确交叉引用表，仓库无需保存二进制 PDF 夹具。
    private static byte[] BuildPdf(IReadOnlyList<string> objects, string trailer = "")
    {
        var pdf = new StringBuilder("%PDF-1.7\n%\u00E2\u00E3\u00CF\u00D3\n");
        var offsets = new List<int>();
        foreach (var obj in objects)
        {
            offsets.Add(pdf.Length);
            pdf.Append(CultureInfo.InvariantCulture, $"{offsets.Count} 0 obj\n{obj}\nendobj\n");
        }
        var xref = pdf.Length;
        pdf.Append(CultureInfo.InvariantCulture, $"xref\n0 {offsets.Count + 1}\n0000000000 65535 f \n");
        foreach (var offset in offsets)
            pdf.Append(CultureInfo.InvariantCulture, $"{offset:0000000000} 00000 n \n");
        pdf.Append(CultureInfo.InvariantCulture,
            $"trailer\n<< /Size {offsets.Count + 1} /Root 1 0 R {trailer} >>\nstartxref\n{xref}\n%%EOF\n");
        return Encoding.Latin1.GetBytes(pdf.ToString());
    }
}
