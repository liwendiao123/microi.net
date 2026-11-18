using System;
using System.Collections.Generic;
using System.Linq;

namespace Microi.net
{
    /// <summary>在打开视频或调用模型之前验证采样预算，绝不默认扫描整部视频。</summary>
    public static class OcrVideoSampling
    {
        public const int MaximumFrames = 12;
        public const int MaximumFrameIndex = 18000;
        public const double MaximumWindowSeconds = 60;
        public const double MaximumFileSeekSeconds = 86400;

        public static IReadOnlyList<OcrVideoSample> Plan(MicroiOcrVideoOptions options, double? durationSeconds = null)
        {
            if (options == null) throw new ArgumentException("必须指定 Video 采样选项。");
            if (options.MaxFrames < 1 || options.MaxFrames > MaximumFrames)
                throw new ArgumentException("Video.MaxFrames 必须在 1 到 12 之间。");
            if (!Finite(options.StartSeconds) || options.StartSeconds < 0
                || options.StartSeconds > MaximumFileSeekSeconds
                || !Finite(options.IntervalSeconds) || options.IntervalSeconds < 1
                || options.IntervalSeconds > MaximumWindowSeconds)
                throw new ArgumentException("视频起点必须有效，采样间隔必须在 1 到 60 秒之间。");
            var times = options.TimesSeconds;
            var indices = options.FrameIndices;
            var hasTimes = times != null && times.Count > 0;
            var hasIndices = indices != null && indices.Count > 0;
            if (hasTimes && hasIndices)
                throw new ArgumentException("TimesSeconds 与 FrameIndices 不能同时指定。");
            if ((hasTimes || hasIndices) && (options.StartSeconds != 0 || options.EndSeconds.HasValue))
                throw new ArgumentException("显式时间/帧列表不能与起止区间混用。");
            if (!string.IsNullOrWhiteSpace(options.SourceKey) && (hasTimes || hasIndices || options.StartSeconds != 0))
                throw new ArgumentException("实时流只支持从当前时刻开始的有界间隔采样，不能回放历史帧。");
            if (hasIndices)
            {
                if (indices.Count > options.MaxFrames || indices.Any(index => index < 0 || index > MaximumFrameIndex)
                    || indices.Distinct().Count() != indices.Count)
                    throw new ArgumentException("零基帧号必须唯一、在 0 到 18000 之间，数量不能超过 MaxFrames。");
                return indices.OrderBy(index => index)
                    .Select(index => new OcrVideoSample { FrameIndex = index }).ToList();
            }
            if (hasTimes)
            {
                if (times.Count > options.MaxFrames || times.Any(time => !Finite(time) || time < 0
                        || time > MaximumFileSeekSeconds || (durationSeconds.HasValue && time >= durationSeconds.Value))
                    || times.Distinct().Count() != times.Count)
                    throw new ArgumentException("采样时间必须唯一、在视频时长内，数量不能超过 MaxFrames。");
                return times.OrderBy(time => time)
                    .Select(time => new OcrVideoSample { TimeSeconds = time }).ToList();
            }
            var end = options.EndSeconds ?? options.StartSeconds + (options.MaxFrames - 1) * options.IntervalSeconds;
            if (!Finite(end) || end < options.StartSeconds || end - options.StartSeconds > MaximumWindowSeconds)
                throw new ArgumentException("单次视频采样区间不能超过 60 秒。");
            if (durationSeconds.HasValue && options.StartSeconds >= durationSeconds.Value)
                throw new ArgumentException("视频采样起点超出时长。");
            var result = new List<OcrVideoSample>();
            for (var time = options.StartSeconds; time <= end + 0.000001; time += options.IntervalSeconds)
            {
                if (durationSeconds.HasValue && time >= durationSeconds.Value) break;
                if (result.Count >= options.MaxFrames)
                    throw new ArgumentException("区间和间隔产生的帧数超过 MaxFrames，请缩小区间或增大间隔。");
                result.Add(new OcrVideoSample { TimeSeconds = time });
            }
            if (result.Count == 0) throw new ArgumentException("视频采样计划为空。");
            return result;
        }

        private static bool Finite(double value) => !double.IsNaN(value) && !double.IsInfinity(value);
    }

    /// <summary>已经过预算校验的零基帧号或时间点。</summary>
    public sealed class OcrVideoSample
    {
        public int? FrameIndex { get; set; }
        public double? TimeSeconds { get; set; }
    }
}
