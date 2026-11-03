using System;
using System.Linq;
using System.Threading;
using Dos.Common;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>固定媒体 Managed 入口的只读证明；禁止传入 URL、摘要、当前用户或目的桶。</summary>
        public DosResult GetCompletedPublicUploadProof(dynamic dynamicParam)
        {
            var denied = ResolveTrustedManagedCurrentUser("platform-vision-media", true, DiyCommon.MaxRoleLevel, out var tenant, out var user);
            if (denied != null) return denied;
            if (!PlatformAdministratorSecurity.IsCurrentPlatformAdministrator(tenant, user)) return new DosResult(1002, null, "PublicUploadAdministratorRequired");
            try {
                var input = ToJObject((object)dynamicParam);
                if (input.Properties().Any(x => x.Name != "SessionId") || !System.Text.RegularExpressions.Regex.IsMatch(input.Value<string>("SessionId") ?? "", @"\Afup1-[a-f0-9]{40}\z"))
                    return new DosResult(0, null, "PublicUploadProofArgumentInvalid");
                var provider = MicroiEngine.TryGetService<ICompletedPublicUploadProofProvider>();
                if (provider == null) return new DosResult(0, null, "PublicUploadProofUnsupported");
                using var timeout = new CancellationTokenSource(TimeSpan.FromHours(2));
                return provider.ReadAsync(tenant, user, input.Value<string>("SessionId"), timeout.Token).GetAwaiter().GetResult();
            }
            catch { return new DosResult(0, null, "PublicUploadProofUnavailable"); }
        }
    }
}
