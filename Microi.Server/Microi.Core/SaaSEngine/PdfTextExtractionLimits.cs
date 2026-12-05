using System;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>PDF 文本提取的租户额度。V8 执行和 MCP 发现使用同一套计算规则。</summary>
    internal sealed record PdfTextExtractionLimits(int MaxFileMiB, int MaxPagesPerCall)
    {
        internal const int DefaultFileMiB = 50;
        internal const int DefaultPagesPerCall = 100;
        internal const int MaximumFileMiB = 64;
        internal const int MaximumPagesPerCall = 300;
        internal const int BytesPerMiB = 1024 * 1024;

        public int HardMaxFileMiB => MaximumFileMiB;
        public int HardMaxPagesPerCall => MaximumPagesPerCall;

        internal int MaxFileBytes => MaxFileMiB * BytesPerMiB;

        internal static PdfTextExtractionLimits Resolve(string osClient)
        {
            // V8 执行入口已通过 SaaS 运行链加载当前租户快照。这里只读快照，不加载其他租户或触发配置刷新。
            OsClientExtend.TryResolveUniqueLoadedClient(osClient, out _, out var client, out _);
            var settings = client?.OsClientModel;
            return new PdfTextExtractionLimits(
                ReadLimit(settings?["PdfMaxFileMB"], DefaultFileMiB, MaximumFileMiB),
                ReadLimit(settings?["PdfMaxPages"], DefaultPagesPerCall, MaximumPagesPerCall));
        }

        private static int ReadLimit(JToken token, int fallback, int cap) =>
            token?.Type is JTokenType.Integer or JTokenType.String
            && long.TryParse(token.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var value)
            && value > 0 ? (int)Math.Min(value, cap) : fallback;
    }
}
