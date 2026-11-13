using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Claims;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>可信主库状态；绝不从 CurrentUser、V8.Param 或客户端声明构造。</summary>
    internal sealed class PasswordCredentialState
    {
        internal const string RevisionClaim = "MicroiPwdRevision";
        internal bool Installed { get; }
        internal bool ChangeRequired { get; }
        internal int Revision { get; }

        private PasswordCredentialState(bool installed, bool required, int revision)
        { Installed = installed; ChangeRequired = required; Revision = revision; }

        internal static PasswordCredentialState Read(JObject primaryUser)
        {
            if (primaryUser == null) throw new InvalidOperationException("PasswordStateUserUnavailable");
            JProperty Find(string key)
            {
                var values = primaryUser.Properties().Where(p => p.Name.Equals(key, StringComparison.OrdinalIgnoreCase)).ToArray();
                if (values.Length > 1) throw new InvalidOperationException("PasswordStateDuplicateField");
                return values.SingleOrDefault();
            }
            var pending = Find("PwdChangeRequired"); var revision = Find("PwdRevision");
            if (pending == null && revision == null) return new PasswordCredentialState(false, false, 0);
            if (pending == null || revision == null) throw new InvalidOperationException("PasswordStateMetadataIncomplete");
            int ReadNumber(JToken value)
            {
                if (value == null || value.Type == JTokenType.Null) return 0; // 旧账号迁移默认0。
                if ((value.Type == JTokenType.Integer || value.Type == JTokenType.String)
                    && int.TryParse(value.ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out var number)
                    && number >= 0) return number;
                throw new InvalidOperationException("PasswordStateValueInvalid");
            }
            var flag = ReadNumber(pending.Value); if (flag > 1) throw new InvalidOperationException("PasswordStateValueInvalid");
            return new PasswordCredentialState(true, flag == 1, ReadNumber(revision.Value));
        }

        internal bool AllowsSession(IEnumerable<Claim> signedClaims)
        {
            if (ChangeRequired) return false;
            var revisions = (signedClaims ?? Array.Empty<Claim>()).Where(c => c.Type == RevisionClaim).ToArray();
            // 905以前的JWT没有修订号，只兼容从未发生凭据状态变化的旧账号0。
            if (revisions.Length == 0) return Revision == 0;
            return revisions.Length == 1
                && int.TryParse(revisions[0].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var revision)
                && revision == Revision;
        }

        internal int NextRevision() => checked(Revision + 1);
    }

}
