namespace Microi.net
{
    /// <summary>已完成私有上传的精确引用；不能指定租户、用户、桶或服务地址。</summary>
    public sealed class AiVideoFlowUploadParam
    {
        public string FieldId { get; set; }
        public string FormDataId { get; set; }
        public string Path { get; set; }
        public string UploadProof { get; set; }
    }
}
