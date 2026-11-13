using System;
using System.Threading;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>原生注册已验证密码的进程内一次性证明，避免服务器提交事件把已哈希的密码再次作为明文处理。</summary>
    internal sealed class PasswordPreparedCredentialScope : IDisposable
    {
        private static readonly AsyncLocal<PasswordPreparedCredentialScope> Slot = new AsyncLocal<PasswordPreparedCredentialScope>();
        private readonly PasswordPreparedCredentialScope previous;
        private readonly string tenant, account, hash;
        private int used;
        private PasswordPreparedCredentialScope(string osClient, JObject row, string plaintext)
        {
            var error = TenantPasswordPolicyRuntime.Validate(osClient, plaintext);
            if (!string.IsNullOrEmpty(error)) throw new InvalidOperationException(error);
            if (!PasswordHashSecurity.VerifyPassword(plaintext, row?["Pwd"]?.ToString()))
                throw new InvalidOperationException("PreparedPasswordHashMismatch");
            tenant=osClient;account=row?["Account"]?.ToString();hash=row?["Pwd"]?.ToString();
            if (string.IsNullOrWhiteSpace(account)) throw new InvalidOperationException("PreparedPasswordAccountRequired");
            previous=Slot.Value;Slot.Value=this;
        }
        internal static IDisposable Enter(string tenant, JObject row, string plaintext) => new PasswordPreparedCredentialScope(tenant,row,plaintext);
        internal static bool Consume(string tenant, JObject row)
        {
            var proof=Slot.Value;
            return proof!=null && string.Equals(proof.tenant,tenant,StringComparison.Ordinal)
                && string.Equals(proof.account,row?["Account"]?.ToString(),StringComparison.Ordinal)
                && OpaqueTokenSecurity.FixedEquals(proof.hash,row?["Pwd"]?.ToString())
                && Interlocked.CompareExchange(ref proof.used,1,0)==0;
        }
        public void Dispose() { Slot.Value=previous; }
    }
}
