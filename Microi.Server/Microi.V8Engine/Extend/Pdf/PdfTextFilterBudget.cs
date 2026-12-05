using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Threading;
using UglyToad.PdfPig.Filters;
using UglyToad.PdfPig.Tokens;

namespace Microi.net
{
    // 压缩输入大小无法限制展开后的对象流。为单个解析请求限制所有流的解码预算，
    // 尤其在 Flate 解压过程中检查，而不是等 PdfPig 分配完整结果后再检查。
    internal sealed class PdfTextFilterBudget(CancellationToken cancellationToken) : IFilterProvider
    {
        private const int MaximumStreamBytes = 16 * 1024 * 1024;
        private const int MaximumDecodedBytes = 32 * 1024 * 1024;
        private readonly IFilterProvider _defaults = DefaultFilterProvider.Instance;
        private int _remaining = MaximumDecodedBytes;
        private bool _exceeded;

        public IReadOnlyList<IFilter> GetFilters(DictionaryToken dictionary) => Wrap(_defaults.GetFilters(dictionary));
        public IReadOnlyList<IFilter> GetNamedFilters(IReadOnlyList<NameToken> names) => Wrap(_defaults.GetNamedFilters(names));
        public IReadOnlyList<IFilter> GetAllFilters() => Wrap(_defaults.GetAllFilters());

        private IFilter[] Wrap(IReadOnlyList<IFilter> filters) =>
            filters.Select(filter => (IFilter)new BoundedFilter(filter, this)).ToArray();

        internal void CheckBudget()
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (_exceeded) throw new PdfProcessingLimitException();
        }

        private void ValidateSize(long bytes)
        {
            if (bytes <= MaximumStreamBytes && bytes <= _remaining) return;
            _exceeded = true;
            throw new PdfProcessingLimitException();
        }

        private Memory<byte> Decode(IFilter filter, Memory<byte> input, DictionaryToken dictionary,
            IFilterProvider provider, int filterIndex)
        {
            CheckBudget();
            Memory<byte> decoded;
            if (filter is FlateFilter)
            {
                var parameters = DecodeParameterResolver.GetFilterParameters(dictionary, filterIndex);
                var predictor = ReadInt(parameters, NameToken.Predictor, 1);
                if (predictor > 1) ValidatePredictor(parameters);
                decoded = Inflate(input);
                // 带预测器的交叉引用流等复用上游的预测器实现。刚才已检查完整的展开字节量。
                if (predictor > 1) decoded = filter.Decode(input, dictionary, provider, filterIndex);
            }
            else
            {
                // 上游旧式压缩过滤器没有增量取消接口，先按最坏展开量入场。
                if (filter is LzwFilter)
                {
                    ValidateSize((long)input.Length * 4096);
                    ValidatePredictor(DecodeParameterResolver.GetFilterParameters(dictionary, filterIndex));
                }
                else if (filter is RunLengthFilter)
                {
                    ValidateSize((long)input.Length * 64);
                }
                else if (filter is CcittFaxDecodeFilter)
                {
                    var parameters = DecodeParameterResolver.GetFilterParameters(dictionary, filterIndex);
                    var columns = ReadInt(parameters, NameToken.Columns, 1728);
                    var rows = Math.Max(ReadInt(parameters, NameToken.Rows, 0),
                        ReadInt(dictionary, NameToken.Height, ReadInt(dictionary, NameToken.H, 0)));
                    ValidateSize((long)Math.Max(0, rows) * ((columns + 7L) / 8));
                    if (rows <= 0 || columns is <= 0 or > 16384) Reject();
                }
                decoded = filter.Decode(input, dictionary, provider, filterIndex);
            }
            CheckBudget();
            ValidateSize(decoded.Length);
            _remaining -= decoded.Length;
            return decoded;
        }

        private Memory<byte> Inflate(Memory<byte> input)
        {
            if (!System.Runtime.InteropServices.MemoryMarshal.TryGetArray((ReadOnlyMemory<byte>)input, out var segment))
                segment = new ArraySegment<byte>(input.ToArray());
            using var compressed = new MemoryStream(segment.Array, segment.Offset, segment.Count, writable: false);
            using var inflater = new ZLibStream(compressed, CompressionMode.Decompress);
            using var output = new MemoryStream(Math.Min(input.Length, MaximumStreamBytes));
            Span<byte> buffer = stackalloc byte[8192];
            int read;
            while ((read = inflater.Read(buffer)) != 0)
            {
                CheckBudget();
                ValidateSize(output.Length + read);
                output.Write(buffer[..read]);
            }
            return output.GetBuffer().AsMemory(0, (int)output.Length);
        }

        private void ValidatePredictor(DictionaryToken parameters)
        {
            var columns = ReadInt(parameters, NameToken.Columns, 1);
            var colors = ReadInt(parameters, NameToken.Colors, 1);
            var bits = ReadInt(parameters, NameToken.BitsPerComponent, 8);
            if (columns is <= 0 or > 16384 || colors is <= 0 or > 32 || bits is not (1 or 2 or 4 or 8 or 16))
                Reject();
        }

        private static int ReadInt(DictionaryToken dictionary, NameToken key, int fallback) =>
            dictionary.TryGet(key, out var token) && token is NumericToken numeric ? numeric.Int : fallback;

        private void Reject()
        {
            _exceeded = true;
            throw new PdfProcessingLimitException();
        }

        private sealed class BoundedFilter(IFilter inner, PdfTextFilterBudget budget) : IFilter
        {
            public bool IsSupported => inner.IsSupported;

            public Memory<byte> Decode(Memory<byte> input, DictionaryToken streamDictionary,
                IFilterProvider filterProvider, int filterIndex) =>
                budget.Decode(inner, input, streamDictionary, filterProvider, filterIndex);
        }
    }

    internal sealed class PdfProcessingLimitException : Exception;
}
