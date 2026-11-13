namespace Microi.net
{
    /// <summary>固定管理文件协议；来源是主库项目，目标是当前管理员本人素材，不能指定URL、桶或身份。</summary>
    public sealed class AiVideoFlowMirrorParam
    {
        public string Action { get; set; }
        public string OwnerId { get; set; }
        public string ProjectId { get; set; }
        public string Path { get; set; }
        public string ExpectedSha256 { get; set; }
        public long ExpectedSize { get; set; }
        public string RequestId { get; set; }
        public string AssetId { get; set; }
        public string FieldId { get; set; }
    }
}
