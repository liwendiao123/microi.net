using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>活动事件的元数据边界；普通表单仅接收前端代码，后台代码保留在可信服务端。</summary>
    public static class FormActivityEventMetadata
    {
        public static readonly IReadOnlyList<string> ClientFields = Array.AsReadOnly(new[]
        {
            "DataLogBeforeClientV8",
            "DataLogAfterClientV8",
            "DataCommentBeforeClientV8",
            "DataCommentAfterClientV8",
            "DataVersionBeforeClientV8",
            "DataVersionAfterClientV8",
        });
        public static readonly IReadOnlyList<string> ServerFields = Array.AsReadOnly(new[]
        {
            "DataLogBeforeServerV8",
            "DataLogAfterServerV8",
            "DataCommentBeforeServerV8",
            "DataCommentAfterServerV8",
            "DataVersionBeforeServerV8",
            "DataVersionAfterServerV8",
        });
        public static readonly IReadOnlyList<string> AllFields =
            Array.AsReadOnly(ClientFields.Concat(ServerFields).ToArray());
        private static readonly HashSet<string> PrivateFields = new HashSet<string>(
            ServerFields.Concat(new[] { "ServerDataV8", "DataFilterV8", "SubmitBeforeServerV8", "SubmitAfterServerV8" }),
            StringComparer.OrdinalIgnoreCase);

        /// <summary>返回独立副本，避免普通请求删改共享元数据缓存或影响管理员设计器。</summary>
        public static JObject CreateClientProjection(JObject authoritativeMetadata)
        {
            if (authoritativeMetadata == null) return null;
            var projection = (JObject)authoritativeMetadata.DeepClone();
            foreach (var property in projection.Properties().ToArray())
                if (PrivateFields.Contains(property.Name)) property.Remove();
            return projection;
        }
    }
}
