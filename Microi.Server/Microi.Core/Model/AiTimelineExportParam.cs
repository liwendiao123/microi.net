using System.Collections.Generic;

namespace Microi.net
{
    /// <summary>只引用本人原生任务的永久私有结果；不能指定路径、URL、owner或FFmpeg表达式。</summary>
    public class AiNativeMediaReference
    {
        public string NativeTaskId { get; set; }
        public int OutputIndex { get; set; }
        public string ExpectedSha256 { get; set; }
    }
    public sealed class AiTimelineClip : AiNativeMediaReference
    {
        public int InMs { get; set; }
        public int OutMs { get; set; }
    }
    public sealed class AiTimelineSourceInspectParam
    {
        public string RequestId { get; set; }
        public AiNativeMediaReference Source { get; set; }
    }
    /// <summary>每镜至多一条本人原生音频；仅数值入出点/增益和受控混音枚举。</summary>
    public sealed class AiTimelineAudioTrack : AiNativeMediaReference
    {
        public int ClipIndex { get; set; }
        public int InMs { get; set; }
        public int OutMs { get; set; }
        public decimal GainDb { get; set; }
        public string Mode { get; set; } = "mix";
    }
    /// <summary>标准私有FileUpload字段的权威身份；不接受文件路径或URL。</summary>
    public sealed class AiPrivateAudioFieldReference
    {
        public string FormEngineKey { get; set; }
        public string FormDataId { get; set; }
        public string FieldId { get; set; }
        public string SysMenuId { get; set; }
        public string AttachmentId { get; set; }
        // 普通上传响应中的短期凭据。表单保存会移除，因此前端保留到首次检查；不得落入任务信封。
        public string UploadProof { get; set; }
    }
    public sealed class AiPrivateAudioAssetInspectParam
    {
        public string RequestId { get; set; }
        public AiPrivateAudioFieldReference Source { get; set; }
        public string ExpectedSha256 { get; set; }
    }
    /// <summary>本地媒体工作流使用的本人私有上传视频检查请求。</summary>
    public sealed class AiPrivateVideoAssetInspectParam
    {
        public string RequestId { get; set; }
        public AiPrivateAudioFieldReference Source { get; set; }
        public string ExpectedSha256 { get; set; }
    }
    /// <summary>本人标准上传音频的CPU检查收据，不冒充模型生成的NativeTaskId。</summary>
    public sealed class AiTimelineAssetAudioTrack
    {
        public string AssetReceiptTaskId { get; set; }
        public string ExpectedSha256 { get; set; }
        public int StartMs { get; set; }
        public int InMs { get; set; }
        public int OutMs { get; set; }
        public decimal GainDb { get; set; } = -18;
    }
    public sealed class AiTimelineExportParam
    {
        public string RequestId { get; set; }
        public string Preset { get; set; } = "landscape720";
        public List<AiTimelineClip> Clips { get; set; } = new List<AiTimelineClip>();
        // 没有额外音频时保留源音轨。不会把无效引用静默丢弃。
        public List<AiTimelineAudioTrack> AudioReferences { get; set; } = new List<AiTimelineAudioTrack>();
        public List<AiTimelineAssetAudioTrack> AssetAudioTracks { get; set; } = new List<AiTimelineAssetAudioTrack>();
    }
}
