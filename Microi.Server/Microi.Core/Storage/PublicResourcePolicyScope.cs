using System.Security.Cryptography;
using System.Text;

namespace Microi.net
{
    /// <summary>同一配置公桶的所有平台策略写入者共用一个锁身份，防止热点分流与文件导入互相覆盖。</summary>
    public static class PublicResourcePolicyScope
    {
        public static string Fingerprint(string origin, string bucket, string endpoint)
        {
            using var sha = SHA256.Create();
            return System.BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(origin + "\n" + bucket + "\n" + endpoint)))
                .Replace("-", "").ToLowerInvariant();
        }
    }
}
