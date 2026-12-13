using System;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>Fixed server-form event atom. No password, owner, tenant or policy arguments are accepted.</summary>
        public DosResult PrepareSysUserFormPassword()
        {
            try
            {
                var context = PasswordFormSubmissionScope.Current;
                if (context == null || context.DbTrans.IsCommitOrRollback)
                    return new DosResult(0, null, "密码准备只能由系统账号的正式服务器提交前事件调用。");
                if (!context.TryPreparePassword())
                    return new DosResult(0, null, "本次账号密码已经由可信提交处理，不能重复编码。");
                var form = context.Form;
                var tenant = context.OsClient;
                var pwd = form["Pwd"];
                if (pwd == null || pwd.Type == JTokenType.Null || (pwd.Type == JTokenType.String && pwd.ToString() == ""))
                { form.Remove("Pwd"); return new DosResult(1); }
                if (pwd.Type != JTokenType.String || pwd.ToString().Length > 200)
                    return new DosResult(0, null, "密码格式不支持或超过200位。");
                // 只接受原生注册范围的一次性证明；HTTP 的摘要/标志或 V8 对象均不能生成此证明。
                if (context.FormSubmitAction == "Insert" && PasswordPreparedCredentialScope.Consume(tenant, form))
                {
                    PasswordCredentialMutation.PrepareInitialForm(tenant, form);
                    form["PwdEncode"] = PasswordHashSecurity.EncodingName;
                    return new DosResult(1);
                }
                JObject old = null;
                var id = form["Id"]?.ToString();
                if (context.FormSubmitAction == "Update")
                {
                    if (string.IsNullOrWhiteSpace(id)) return new DosResult(0, null, "修改账号缺少真实记录身份。");
                    var raw = context.DbTrans.FromSql("SELECT * FROM sys_user WHERE Id=@Id").AddInParameter("Id", id).First<dynamic>();
                    old = raw == null ? null : JObject.FromObject((object)raw);
                    if (old == null) return new DosResult(0, null, "当前账号不存在。");
                    // A form may send the unchanged value previously loaded by an administrator. It is not a new password.
                    if (OpaqueTokenSecurity.FixedEquals(old["Pwd"]?.ToString(), pwd.ToString()))
                    { form.Remove("Pwd"); return new DosResult(1); }
                    var actor = context.CurrentUser == null ? null : JObject.FromObject((object)context.CurrentUser);
                    if (actor?["Id"]?.ToString() == id)
                        return new DosResult(0, null, "修改本人密码请使用个人中心的验证旧密码/强身份改密入口。");
                }
                if (PasswordHashSecurity.IsRecognizedHash(pwd.ToString()))
                    return new DosResult(0, null, "不能把已有密码摘要作为新密码提交。");
                var error = TenantPasswordPolicyRuntime.Validate(tenant, pwd.ToString());
                if (!string.IsNullOrEmpty(error)) return new DosResult(0, null, error);
                // 管理员发放的初始口令须能由原管理员入口回显。由主库复核操作者，客户端不能指定编码。
                // 本人改密、注册与找回继续走各自的单向凭据链路，已存摘要不能通过重标编码恢复原文。
                var reversible = TenantAdminCredentialSecurity.CanIssueRecoverable(tenant, context.CurrentUser);
                var encoding = reversible ? "DES" : PasswordHashSecurity.EncodingName;
                var encoded = reversible ? TenantAdminCredentialSecurity.EncodeIssuedPassword(pwd.ToString()) : PasswordHashSecurity.HashPassword(pwd.ToString());
                if (old == null) PasswordCredentialMutation.PrepareInitialForm(tenant, form);
                else
                {
                    PasswordCredentialMutation.RevokeAroundCommit(context.DbTrans, tenant, id);
                    PasswordCredentialMutation.Record(context.DbTrans, tenant, id, old["Pwd"]?.ToString(),
                        PasswordMutationKind.AdministratorReset, encoding);
                }
                form["Pwd"] = encoded;
                form["PwdEncode"] = encoding;
                return new DosResult(1);
            }
            catch (Exception exception)
            {
                var code = "PASSWORD_PREPARATION_UNAVAILABLE";
                var message = "密码策略或凭据状态暂不可用，本次保存未确认，请由管理员复核原记录。";
                if (exception is InvalidOperationException)
                {
                    switch (exception.Message)
                    {
                        case "PasswordStateFormMetadataIncomplete":
                            code = "PASSWORD_STATE_METADATA_INCOMPLETE";
                            message = "系统账号应用的密码状态元数据缺失或重复，请更新系统账号应用后重试；不要修改密码脚本或直接写入密码。";
                            break;
                        case "PasswordStateApplicationUpgradeRequired":
                            code = "PASSWORD_STATE_APPLICATION_UPGRADE_REQUIRED";
                            message = "系统账号应用的密码状态结构尚未完整安装，请通过支持成对安装密码状态列的应用商城更新后重试。";
                            break;
                        case "PasswordPolicyActiveConfigurationAmbiguous":
                            code = "PASSWORD_POLICY_CONFIGURATION_AMBIGUOUS";
                            message = "当前租户存在多条有效系统设置，请管理员核对启用记录后重试。";
                            break;
                        case "PasswordPolicyMinimumLengthInvalid":
                        case "PasswordPolicyIntegerInvalid":
                        case "PasswordPolicyFlagInvalid":
                        case "PasswordPolicyDuplicateField":
                            code = "PASSWORD_POLICY_CONFIGURATION_INVALID";
                            message = "当前租户密码策略字段格式无效，请管理员核对有效系统设置后重试。";
                            break;
                    }
                }
                // 仅记录固定诊断码和异常类型，不打印密码、设置正文、SQL或连接信息。
                var diagnosticId = Guid.NewGuid().ToString("N");
                Console.WriteLine($"Microi：[SysUserPasswordPrepare] {code} {exception.GetType().Name} {diagnosticId}");
                return new DosResult(0, null, message)
                {
                    DataAppend = new { CredentialCode = code, DiagnosticId = diagnosticId }
                };
            }
        }
    }
}
