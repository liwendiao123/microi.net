using System;
using System.Threading;
using SkiaSharp;

namespace Microi.net
{
    public sealed partial class MicroiOcr
    {
        private const int MaximumImageTransformBytes = 8 * 1024 * 1024;
        private const int MaximumImagePixels = 8 * 1024 * 1024;
        private const int MaximumImageEdge = 8192;
        private const int SmallTextMaximumEdge = 640;
        // 只保护此节点的像素缓冲，释放后才调用上游，等待网络不占图像处理名额。
        private static readonly SemaphoreSlim NodeImageTransforms = new SemaphoreSlim(1, 1);

        private static string ValidateImageOptions(MicroiOcrRecognizeParam param)
        {
            var options = param.ImagePreprocess;
            if (param.Video != null || param.RasterizePdf == true || param.PdfRotation.HasValue)
                return "ImagePreprocess 不能与 PDF 或视频处理选项组合。";
            if (param.UseDocOrientationClassify == true || param.UseDocUnwarping == true)
                return "ImagePreprocess 须关闭自动文档旋转和展平，才能将坐标准确映射回原图。";
            if (options.Rotation.HasValue && options.Rotation != 0 && options.Rotation != 90
                && options.Rotation != 180 && options.Rotation != 270)
                return "图片 Rotation 只接受 0、90、180 或 270。";
            if (options.Crop == null && !options.Rotation.HasValue && !options.UpscaleSmallText)
                return "ImagePreprocess 需要 Crop、Rotation 或 UpscaleSmallText。";
            var crop = options.Crop;
            if (crop != null && (crop.X < 0 || crop.Y < 0 || crop.Width < 1 || crop.Height < 1))
                return "图片 Crop 坐标必须非负且宽高必须为正数。";
            return null;
        }

        private static string PrepareImage(byte[] bytes, string originalBase64, MicroiOcrImageOptions options,
            int maximumBytes, CancellationToken cancellationToken, out MicroiOcrImageTransform transform)
        {
            transform = null;
            cancellationToken.ThrowIfCancellationRequested();
            if (!NodeImageTransforms.Wait(0, cancellationToken))
                throw new OcrImageInputException("当前节点正在处理 OCR 图片，请稍后提交。");
            try
            {
                using var stream = new SKMemoryStream(bytes);
                using var codec = SKCodec.Create(stream);
                if (codec == null)
                    throw new OcrImageInputException("无法解码 OCR 图片。");
                var sourceWidth = codec.Info.Width;
                var sourceHeight = codec.Info.Height;
                if (sourceWidth < 1 || sourceHeight < 1 || sourceWidth > MaximumImageEdge || sourceHeight > MaximumImageEdge
                    || (long)sourceWidth * sourceHeight > MaximumImagePixels)
                    throw new OcrImageInputException("OCR 图片预处理最多接受 8 Mi 像素，单边不能超过 8192 像素。");
                if (codec.FrameCount > 1 || codec.EncodedOrigin != SKEncodedOrigin.TopLeft)
                    throw new OcrImageInputException("OCR 图片预处理需要单帧图片和正常 EXIF 方向。");

                var crop = options.Crop ?? new MicroiOcrImageRegion { Width = sourceWidth, Height = sourceHeight };
                if ((long)crop.X + crop.Width > sourceWidth || (long)crop.Y + crop.Height > sourceHeight)
                    throw new OcrImageInputException("OCR 图片 Crop 超出原图像素边界。");
                var rotation = options.Rotation.GetValueOrDefault();
                var scale = options.UpscaleSmallText && Math.Max(crop.Width, crop.Height) <= SmallTextMaximumEdge ? 2 : 1;
                if (options.Crop == null && rotation == 0 && scale == 1) return originalBase64;

                // 在分配像素前校验尺寸与方向，全程只解码一次并直接绘制至最终缓冲。
                cancellationToken.ThrowIfCancellationRequested();
                var decodeInfo = new SKImageInfo(sourceWidth, sourceHeight, SKColorType.Rgba8888, SKAlphaType.Premul);
                using var source = new SKBitmap(decodeInfo);
                if (source.GetPixels() == IntPtr.Zero || codec.GetPixels(decodeInfo, source.GetPixels()) != SKCodecResult.Success)
                    throw new OcrImageInputException("无法完整解码 OCR 图片。");
                var swapAxes = rotation == 90 || rotation == 270;
                var width = (swapAxes ? crop.Height : crop.Width) * scale;
                var height = (swapAxes ? crop.Width : crop.Height) * scale;
                using var output = new SKBitmap(width, height, SKColorType.Rgba8888, SKAlphaType.Premul);
                using var canvas = new SKCanvas(output);
                using var image = SKImage.FromBitmap(source);
                canvas.Clear(SKColors.White);
                if (rotation == 90) canvas.Translate(width, 0);
                else if (rotation == 180) canvas.Translate(width, height);
                else if (rotation == 270) canvas.Translate(0, height);
                canvas.RotateDegrees(rotation);
                var sourceRect = SKRect.Create(crop.X, crop.Y, crop.Width, crop.Height);
                var targetRect = SKRect.Create(0, 0, crop.Width * scale, crop.Height * scale);
                var sampling = scale == 2 ? new SKSamplingOptions(SKCubicResampler.CatmullRom) : new SKSamplingOptions(SKFilterMode.Nearest);
                canvas.DrawImage(image, sourceRect, targetRect, sampling);
                canvas.Flush();
                cancellationToken.ThrowIfCancellationRequested();

                using var encoded = output.Encode(SKEncodedImageFormat.Png, 100);
                if (encoded == null || encoded.Size == 0 || encoded.Size > maximumBytes)
                    throw new OcrImageInputException("OCR 预处理图片超过输出字节上限或无法编码。");
                transform = new MicroiOcrImageTransform
                {
                    SourceWidth = sourceWidth, SourceHeight = sourceHeight, Crop = crop,
                    Rotation = rotation, Scale = scale, Width = width, Height = height,
                };
                return Convert.ToBase64String(encoded.ToArray());
            }
            finally
            {
                NodeImageTransforms.Release();
            }
        }

        private static void RestoreImageCoordinates(MicroiOcrRecognizeResult result, MicroiOcrImageTransform transform)
        {
            var crop = transform.Crop;
            var scaledWidth = crop.Width * transform.Scale;
            var scaledHeight = crop.Height * transform.Scale;
            // 逆序还原旋转、采样与裁剪，只转换坐标，不修改识别顺序、文字或置信度。
            foreach (var page in result.Pages)
            foreach (var region in page.Regions)
            foreach (var point in region.Polygon)
            {
                var x = Math.Clamp(point[0], 0m, transform.Width);
                var y = Math.Clamp(point[1], 0m, transform.Height);
                var (sourceX, sourceY) = transform.Rotation switch
                {
                    90 => (y, scaledHeight - x),
                    180 => (scaledWidth - x, scaledHeight - y),
                    270 => (scaledWidth - y, x),
                    _ => (x, y),
                };
                point[0] = crop.X + sourceX / transform.Scale;
                point[1] = crop.Y + sourceY / transform.Scale;
            }
            result.ImageTransform = transform;
        }

        private sealed class OcrImageInputException : ArgumentException
        {
            public OcrImageInputException(string message) : base(message) { }
        }
    }
}
