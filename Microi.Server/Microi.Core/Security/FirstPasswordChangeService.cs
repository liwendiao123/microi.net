using System;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;

namespace Microi.net
{
    /// <summary>
    /// 首次改密的窄凭据原子。票据不是JWT，不能访问任何业务接口；改密成功也不签发JWT。
    /// 业务编排由固定Managed引擎负责，租户、用户、密码状态均由可信宿主取得。
    /// </summary>
    internal static class FirstPasswordChangeService
    {
        internal const int RequiredCode = 1008;
        internal const string EngineKey = "platform-first-password-change";
        internal const string ReceiptTable = "mci_password_change_receipt";
        private static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(5);

        internal static DosResult<CurrentToken> Issue(string tenant, JObject user, TenantPasswordPolicy policy)
        {
            var state = PasswordCredentialState.Read(user);
            if (!state.Installed || !state.ChangeRequired) throw new InvalidOperationException("PasswordChangeStateRequired");
            EnsureReceiptReady(tenant);
            var challenge = OpaqueTokenSecurity.NewOpaqueValue(32);
            var expiresAt = DateTimeOffset.UtcNow.Add(Lifetime);
            var payload = new JObject
            {
                ["Protocol"] = "FirstPasswordChange/1", ["Tenant"] = tenant,
                ["UserId"] = user["Id"].ToString(), ["Revision"] = state.Revision,
                ["CredentialFingerprint"] = PasswordCredentialStateRuntime.CredentialFingerprint(user),
                ["ExpiresAt"] = expiresAt.ToString("O", CultureInfo.InvariantCulture)
            };
            if (!MicroiEngine.CacheTenant.Cache(tenant).GetIDatabase().StringSet(Key(tenant, challenge),
                    payload.ToString(Formatting.None), Lifetime, When.NotExists))
                throw new InvalidOperationException("PasswordChallengeUnavailable");
            return new DosResult<CurrentToken>(RequiredCode, null, "请先修改初始密码，再登录业务系统。")
            {
                DataAppend = new
                {
                    ReasonCode = "FirstPasswordChangeRequired", Challenge = challenge,
                    ExpiresAt = expiresAt.ToString("O", CultureInfo.InvariantCulture),
                    CompleteApiEngineKey = EngineKey,
                    PasswordPolicy = new { policy.MinimumLength, policy.MaximumLength, policy.RequireNumber,
                        policy.RequireUpperAndLower, policy.RequireSpecial }
                }
            };
        }

        internal static string ValidateRequest(JObject request)
        {
            if (request == null) return "首次改密请求无效。";
            var allowed = new[] { "Challenge", "RequestId", "NewPassword", "ConfirmPassword" };
            if (request.Properties().Any(p => !allowed.Contains(p.Name, StringComparer.Ordinal))) return "首次改密请求包含不支持的字段。";
            if (!Regex.IsMatch(request["Challenge"]?.Type == JTokenType.String ? request["Challenge"].ToString() : "", "^[A-Za-z0-9_-]{43}$"))
                return "首次改密票据无效或已过期，请重新登录。";
            if (!Regex.IsMatch(request["RequestId"]?.Type == JTokenType.String ? request["RequestId"].ToString() : "", "^[A-Za-z0-9-]{16,64}$"))
                return "请提供稳定的改密请求编号。";
            if (request["NewPassword"]?.Type != JTokenType.String || request["ConfirmPassword"]?.Type != JTokenType.String)
                return "请输入新密码并再次确认。";
            var password = request["NewPassword"].ToString();
            if (password.Length > 200 || string.IsNullOrWhiteSpace(password)) return "新密码不能为空白且不能超过200位。";
            return password.Equals(request["ConfirmPassword"].ToString(), StringComparison.Ordinal)
                ? null : "两次输入的新密码不一致。";
        }

        internal static async Task<DosResult> CompleteAsync(string tenant, JObject request)
        {
            var error = ValidateRequest(request); if (error != null) return new DosResult(0, null, error);
            try
            {
                tenant = EnterpriseDirectoryRuntime.FirstPasswordCompletionTenant(tenant, request.Value<string>("Challenge"));
                EnsureReceiptReady(tenant);
                var db = OsClientExtend.GetClient(tenant).Db;
                var challenge = request["Challenge"].ToString(); var requestId = request["RequestId"].ToString();
                var password = request["NewPassword"].ToString();
                var challengeHash = OpaqueTokenSecurity.HashOpaqueToken(challenge);
                var digest = RequestDigest(tenant, requestId, challengeHash, password);
                var priorRow = db.FromSql("SELECT * FROM mci_password_change_receipt WHERE RequestId=@RequestId")
                    .AddInParameter("RequestId", requestId).First<dynamic>();
                if (priorRow != null)
                {
                    var prior = JObject.FromObject((object)priorRow);
                    return OpaqueTokenSecurity.FixedEquals(prior["ChallengeHash"]?.ToString(), challengeHash)
                        && OpaqueTokenSecurity.FixedEquals(prior["RequestDigest"]?.ToString(), digest)
                        ? Completed(prior["Id"]?.ToString(), prior["CompletedAt"]?.ToString(), true)
                        : new DosResult(0, null, "改密请求编号已被另一内容使用，请查询原结果。 ");
                }
                var redis = MicroiEngine.CacheTenant.Cache(tenant).GetIDatabase();
                var raw = redis.StringGet(Key(tenant, challenge));
                if (!raw.HasValue || raw.ToString().Length > 4096) return InvalidChallenge();
                var proof = JObject.Parse(raw.ToString());
                if (proof["Protocol"]?.ToString() != "FirstPasswordChange/1"
                    || !OpaqueTokenSecurity.FixedEquals(proof["Tenant"]?.ToString(), tenant)
                    || !DateTimeOffset.TryParse(proof["ExpiresAt"]?.ToString(), CultureInfo.InvariantCulture,
                        DateTimeStyles.None, out var expiry) || expiry <= DateTimeOffset.UtcNow)
                    return InvalidChallenge();
                var id = proof["UserId"]?.ToString();
                var primary = PasswordCredentialStateRuntime.ReadPrimary(tenant, id);
                var state = PasswordCredentialState.Read(primary);
                if (!state.Installed || !state.ChangeRequired || proof["Revision"]?.Type != JTokenType.Integer
                    || proof["Revision"].Value<int>() != state.Revision
                    || !OpaqueTokenSecurity.FixedEquals(proof["CredentialFingerprint"]?.ToString(),
                        PasswordCredentialStateRuntime.CredentialFingerprint(primary))) return InvalidChallenge();
                var policyError = PasswordPolicyRules.Validate(password, TenantPasswordPolicyRuntime.Load(tenant));
                if (!string.IsNullOrEmpty(policyError)) return new DosResult(0, null, policyError);
                if (MatchesExistingPassword(primary, password)) return new DosResult(0, null, "新密码不能与初始密码相同。 ");

                // 跨API节点的一次性消费。错误策略/确认不会耗票，实际凭据变更最多执行一次。
                if (!OpaqueTokenSecurity.FixedEquals(redis.StringGetDelete(Key(tenant, challenge)).ToString(), raw.ToString()))
                    return InvalidChallenge();
                var hash = PasswordHashSecurity.HashPassword(password);
                var nextRevision = state.NextRevision();
                var revoked = await OnlineTerminalService.RevokeUserSessionsFromTrustedHostAsync(tenant, id, "登录密码已更新，请重新登录。");
                if (revoked.Code != 1) return new DosResult(0, null, "会话撤销未完成，请重新登录获取新的改密票据。 ");
                var receiptId = Guid.NewGuid().ToString("N"); var completedAt = DateTime.UtcNow;
                using (var transaction = db.BeginTransaction())
                {
                    var changed = transaction.FromSql(@"UPDATE sys_user SET Pwd=@Hash,PwdEncode=@Encoding,
PwdChangeRequired=0,PwdRevision=@NextRevision,UpdateTime=@Now
WHERE Id=@Id AND State=1 AND (IsDeleted IS NULL OR IsDeleted=0)
AND PwdChangeRequired=1 AND (PwdRevision=@Revision OR (PwdRevision IS NULL AND @Revision=0))
AND Pwd=@ExpectedPwd AND (PwdEncode=@ExpectedEncoding OR (PwdEncode IS NULL AND @ExpectedEncoding IS NULL))")
                        .AddInParameter("Hash", hash).AddInParameter("Encoding", PasswordHashSecurity.EncodingName)
                        .AddInParameter("NextRevision", nextRevision).AddInParameter("Now", completedAt).AddInParameter("Id", id)
                        .AddInParameter("Revision", state.Revision).AddInParameter("ExpectedPwd", primary["Pwd"]?.ToString())
                        .AddInParameter("ExpectedEncoding", primary["PwdEncode"]?.Type == JTokenType.Null ? null : primary["PwdEncode"]?.ToString())
                        .ExecuteNonQuery();
                    if (changed != 1) return new DosResult(0, null, "账号或密码状态已变化，请重新登录。");
                    var inserted = transaction.FromSql(@"INSERT INTO mci_password_change_receipt
(Id,RequestId,UserId,ChallengeHash,RequestDigest,CompletedAt,NewRevision)
VALUES (@Id,@RequestId,@UserId,@ChallengeHash,@RequestDigest,@CompletedAt,@NewRevision)")
                        .AddInParameter("Id", receiptId).AddInParameter("RequestId", requestId).AddInParameter("UserId", id)
                        .AddInParameter("ChallengeHash", challengeHash).AddInParameter("RequestDigest", digest)
                        .AddInParameter("CompletedAt", completedAt).AddInParameter("NewRevision", nextRevision).ExecuteNonQuery();
                    if (inserted != 1) throw new InvalidOperationException("PasswordChangeReceiptNotPersisted");
                    transaction.Commit();
                }
                // 新revision的服务端会话门禁独立阻断旧JWT；缓存撤销失败不能把已提交的密码声称为回滚。
                var after = await OnlineTerminalService.RevokeUserSessionsFromTrustedHostAsync(tenant, id, "登录密码已更新，请重新登录。");
                var result = Completed(receiptId, completedAt.ToString("O", CultureInfo.InvariantCulture), false);
                if (after.Code != 1) result.Msg = "密码已更新，请重新登录。旧会话缓存清理待管理员复核，凭据版本门禁仍有效。";
                return result;
            }
            catch
            {
                // 可能在提交后失去回执；不称回滚，不输出参数/SQL。仅使用原请求编号查询收据。
                return new DosResult(2, null, "暂未确认改密结果，请保留原请求编号并查询，不能更换编号重复提交。 ");
            }
        }

        internal static DosResult Inspect(string tenant, JObject request)
        {
            if (request == null || request.Properties().Count() != 2
                || request.Properties().Any(p => p.Name != "Challenge" && p.Name != "RequestId")
                || request["Challenge"]?.Type != JTokenType.String || request["RequestId"]?.Type != JTokenType.String
                || !Regex.IsMatch(request["Challenge"].ToString(), "^[A-Za-z0-9_-]{43}$")
                || !Regex.IsMatch(request["RequestId"].ToString(), "^[A-Za-z0-9-]{16,64}$")) return InvalidChallenge();
            try
            {
                tenant = EnterpriseDirectoryRuntime.FirstPasswordCompletionTenant(tenant, request.Value<string>("Challenge"));
                var row = OsClientExtend.GetClient(tenant).Db.FromSql("SELECT Id,ChallengeHash,CompletedAt FROM mci_password_change_receipt WHERE RequestId=@RequestId")
                    .AddInParameter("RequestId", request["RequestId"].ToString()).First<dynamic>();
                if (row != null)
                {
                    var receipt = JObject.FromObject((object)row);
                    if (!OpaqueTokenSecurity.FixedEquals(receipt["ChallengeHash"]?.ToString(),
                        OpaqueTokenSecurity.HashOpaqueToken(request["Challenge"].ToString()))) return InvalidChallenge();
                    return Completed(receipt["Id"]?.ToString(), receipt["CompletedAt"]?.ToString(), true);
                }
                // 没有收据不能推断原请求失败/从未执行，也不重置票据或生成另一请求。
                return new DosResult(2, null, "尚未查到已提交的改密收据，请使用同一请求编号稍后查询，或重新验证登录身份。");
            }
            catch { return new DosResult(2, null, "暂时无法确认原改密请求，请稍后查询。"); }
        }

        private static void EnsureReceiptReady(string tenant)
        {
            PasswordReceiptSchemaRuntime.EnsureReady(tenant);
        }
        private static string Key(string tenant, string challenge) => $"Microi:{tenant}:FirstPasswordChange:{OpaqueTokenSecurity.HashOpaqueToken(challenge)}";
        private static string RequestDigest(string tenant, string id, string challengeHash, string password)
        {
            var key = DiyToken.ResolveJwtSigningKey(OsClientExtend.GetClient(tenant));
            using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(key));
            return string.Concat(hmac.ComputeHash(Encoding.UTF8.GetBytes(id + "\n" + challengeHash + "\n" + password))
                .Select(value => value.ToString("x2", CultureInfo.InvariantCulture)));
        }
        private static bool MatchesExistingPassword(JObject user, string password)
        {
            var stored = user["Pwd"]?.ToString();
            if (PasswordHashSecurity.IsRecognizedHash(stored)) return PasswordHashSecurity.VerifyPassword(password, stored);
            var legacy = SysUserLogic.DecodeStoredPassword(stored, user["PwdEncode"]?.ToString() ?? "DES");
            if (legacy.Code != 1) throw new InvalidOperationException("PasswordChangeLegacyCredentialUnsupported");
            return OpaqueTokenSecurity.FixedEquals(password, legacy.Data);
        }
        private static DosResult InvalidChallenge() => new DosResult(0, null, "首次改密票据无效、已使用或已过期，请重新登录。");
        private static DosResult Completed(string id, string at, bool replay) => new DosResult(1,
            new { ReceiptId = id, CompletedAt = at, Replayed = replay, ReauthenticationRequired = true }, "密码已更新，请使用新密码重新登录。");
    }
}
