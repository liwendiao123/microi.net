using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;

namespace Microi.net
{
    /// <summary>仅供原生分流运行时使用的公有对象观察；不可作为 V8 或 HTTP 输入授权。</summary>
    public sealed class PublicSourceObjectDescriptor
    {
        public string ObjectKey { get; set; }
        public string StorageBindingHash { get; set; }
        public string ETag { get; set; }
        public string VersionId { get; set; }
        public string SourceVersion { get; set; }
        public long Size { get; set; }
        public string ContentType { get; set; }
        public DateTimeOffset ObservedAtUtc { get; set; }
        public bool PublicReadVerified { get; set; }
    }

    /// <summary>
    /// 云凭据留在原生 HDFS 适配层。Describe 只观察当前配置的公有桶；Open 每次重新核验，
    /// 不信任调用者自行填写的 PublicReadVerified、版本或桶信息。
    /// </summary>
    public interface IPublicSourceObjectStore
    {
        Task<PublicSourceObjectDescriptor> DescribePublicObjectAsync(OsClientSecret client, string objectKey,
            CancellationToken token);
        Task<Stream> OpenPinnedPublicObjectAsync(OsClientSecret client, PublicSourceObjectDescriptor expected,
            CancellationToken token, long? offset = null, long? length = null);
    }
}
