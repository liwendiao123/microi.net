using Microi.net;

namespace Microi.Tests.Common;

public sealed class OcrVideoSamplingTests
{
    [Fact]
    public void Default_samples_only_six_frames_from_the_first_twenty_five_seconds()
    {
        var samples = OcrVideoSampling.Plan(new MicroiOcrVideoOptions(), 7200);
        Assert.Equal(new double?[] { 0, 5, 10, 15, 20, 25 }, samples.Select(sample => sample.TimeSeconds));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(13)]
    [InlineData(100000)]
    public void Excessive_frames_fail_instead_of_silently_truncating(int maximum) =>
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { MaxFrames = maximum }));

    [Theory]
    [InlineData(double.NaN)]
    [InlineData(double.PositiveInfinity)]
    [InlineData(-1)]
    public void Invalid_time_never_reaches_native_arguments(double time) =>
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { TimesSeconds = [time] }));

    [Fact]
    public void Explicit_times_are_sorted_without_assuming_constant_frame_rate()
    {
        var samples = OcrVideoSampling.Plan(new MicroiOcrVideoOptions { TimesSeconds = [20.5, 0.125, 4] }, 90);
        Assert.Equal(new double?[] { 0.125, 4, 20.5 }, samples.Select(sample => sample.TimeSeconds));
        Assert.All(samples, sample => Assert.Null(sample.FrameIndex));
    }

    [Fact]
    public void Frame_indices_are_zero_based_and_do_not_use_average_fps()
    {
        var samples = OcrVideoSampling.Plan(new MicroiOcrVideoOptions { FrameIndices = [30, 0, 7] });
        Assert.Equal(new int?[] { 0, 7, 30 }, samples.Select(sample => sample.FrameIndex));
    }

    [Fact]
    public void Large_range_or_too_dense_sampling_is_rejected()
    {
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { EndSeconds = 3600 }));
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { EndSeconds = 60, IntervalSeconds = 1 }));
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { IntervalSeconds = 0.01 }));
    }

    [Fact]
    public void Short_video_stops_before_duration_and_empty_ranges_fail()
    {
        Assert.Equal(2, OcrVideoSampling.Plan(new MicroiOcrVideoOptions(), 7).Count);
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { StartSeconds = 10 }, 10));
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { TimesSeconds = [10] }, 10));
    }

    [Fact]
    public void Ambiguous_or_duplicate_selection_fails()
    {
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { TimesSeconds = [1, 1] }));
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { FrameIndices = [1, 1] }));
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { FrameIndices = [18001] }));
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { FrameIndices = [1], TimesSeconds = [1] }));
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { TimesSeconds = [1], EndSeconds = 2 }));
    }

    [Fact]
    public void Live_stream_does_not_pretend_to_support_historical_seek()
    {
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { SourceKey = "camera", TimesSeconds = [10] }));
        Assert.Throws<ArgumentException>(() => OcrVideoSampling.Plan(new MicroiOcrVideoOptions { SourceKey = "camera", FrameIndices = [10] }));
        Assert.Equal(6, OcrVideoSampling.Plan(new MicroiOcrVideoOptions { SourceKey = "camera" }).Count);
    }
}
