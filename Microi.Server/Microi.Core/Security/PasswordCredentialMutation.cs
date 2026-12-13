using System;
using System.Linq;
using Dos.Common;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    internal enum PasswordMutationKind { Create, AdministratorReset, VerifiedOwnChange, EncodingRepair }

    /// <summary>Only trusted password writers can update server-owned state, within the original write transaction.</summary>
    internal static class PasswordCredentialMutation
    {
        internal static bool RequiredAfter(PasswordMutationKind kind, bool configured, bool existing)
        {
            switch (kind)
            {
                case PasswordMutationKind.Create:
                case PasswordMutationKind.AdministratorReset: return configured;
                case PasswordMutationKind.VerifiedOwnChange: return false;
                case PasswordMutationKind.EncodingRepair: return existing;
                default: throw new InvalidOperationException("PasswordMutationKindInvalid");
            }
        }

        // 可信写入方在同一事务保存凭据，这里同时维护编码标记与改密状态。
        internal static void Record(DbTrans tx, string tenant, string id, string expectedPassword, PasswordMutationKind kind, string encoding = null)
        {
            encoding ??= PasswordHashSecurity.EncodingName;
            if (encoding != PasswordHashSecurity.EncodingName && !((kind == PasswordMutationKind.Create || kind == PasswordMutationKind.AdministratorReset) && encoding == "DES"))
                throw new InvalidOperationException("PasswordMutationEncodingInvalid");
            if (tx == null || tx.IsCommitOrRollback || string.IsNullOrWhiteSpace(tenant) || string.IsNullOrWhiteSpace(id))
                throw new InvalidOperationException("PasswordMutationTransactionRequired");
            var raw = tx.FromSql("SELECT * FROM sys_user WHERE Id=@Id").AddInParameter("Id", id).First<dynamic>();
            var user = raw == null ? null : JObject.FromObject((object)raw);
            if (user == null || !OpaqueTokenSecurity.FixedEquals(user["Pwd"]?.ToString(), expectedPassword))
                throw new InvalidOperationException("PasswordCredentialChanged");
            var state = PasswordCredentialState.Read(user);
            var policy = TenantPasswordPolicyRuntime.Load(tenant);
            if (!state.Installed)
            {
                if (policy.ForceFirstPasswordChange) throw new InvalidOperationException("PasswordStateApplicationUpgradeRequired");
                if (user.Property("PwdEncode") != null
                    && !string.Equals(user.Value<string>("PwdEncode"), encoding, StringComparison.Ordinal))
                {
                    var encoded = tx.FromSql("UPDATE sys_user SET PwdEncode=@Encoding WHERE Id=@Id AND Pwd=@ExpectedPwd")
                        .AddInParameter("Encoding", encoding).AddInParameter("Id", id)
                        .AddSensitiveInParameter("ExpectedPwd", expectedPassword).ExecuteNonQuery();
                    if (encoded != 1) throw new InvalidOperationException("PasswordStateConcurrentChange");
                }
                return; // Tenant has not installed the new state columns; preserve legacy non-forced behaviour.
            }
            var next = state.NextRevision();
            var required = RequiredAfter(kind, policy.ForceFirstPasswordChange, state.ChangeRequired);
            var affected = tx.FromSql(@"UPDATE sys_user SET PwdChangeRequired=@Required,PwdRevision=@Next,
PwdEncode=@Encoding WHERE Id=@Id AND Pwd=@ExpectedPwd
AND (PwdRevision=@Previous OR (PwdRevision IS NULL AND @Previous=0))
AND (PwdChangeRequired=@OldRequired OR (PwdChangeRequired IS NULL AND @OldRequired=0))")
                .AddInParameter("Required", required ? 1 : 0).AddInParameter("Next", next)
                .AddInParameter("Encoding", encoding).AddInParameter("Id", id)
                .AddSensitiveInParameter("ExpectedPwd", expectedPassword).AddInParameter("Previous", state.Revision)
                .AddInParameter("OldRequired", state.ChangeRequired ? 1 : 0).ExecuteNonQuery();
            if (affected != 1) throw new InvalidOperationException("PasswordStateConcurrentChange");
        }

        internal static bool DeniesClientOperation(string table, bool write, JObject row)
        {
            // Receipts never accept generic CRUD, including administrator browser CRUD.
            if (string.Equals(table?.Trim(), FirstPasswordChangeService.ReceiptTable, StringComparison.OrdinalIgnoreCase)) return true;
            if (!write || !string.Equals(table?.Trim(), "sys_user", StringComparison.OrdinalIgnoreCase) || row == null) return false;
            return row.Properties().Any(p => p.Name.Equals("PwdRevision", StringComparison.OrdinalIgnoreCase)
                || p.Name.Equals("PwdChangeRequired", StringComparison.OrdinalIgnoreCase)
                || p.Name.Equals("EnterpriseDirectoryOnly", StringComparison.OrdinalIgnoreCase)
                || p.Name.Equals("PwdEncode", StringComparison.OrdinalIgnoreCase));
        }

        internal static void PrepareInitialForm(string tenant, JObject row)
        {
            var policy = TenantPasswordPolicyRuntime.Load(tenant);
            // Read physical columns and registered form fields together; a successful INSERT may not silently drop state.
            var db = OsClientExtend.GetClient(tenant).Db;
            var empty = db.FromSql("SELECT * FROM sys_user WHERE 1=0").ToDataTable();
            var hasRequired = empty.Columns.Contains("PwdChangeRequired");
            var hasRevision = empty.Columns.Contains("PwdRevision");
            if (hasRequired != hasRevision) throw new InvalidOperationException("PasswordStateApplicationUpgradeRequired");
            var installed = hasRequired && hasRevision;
            if (!installed)
            {
                if (policy.ForceFirstPasswordChange) throw new InvalidOperationException("PasswordStateApplicationUpgradeRequired");
                return;
            }
            // 历史元数据的 IsDeleted 可为 NULL；只取凭据状态所需字段，并逐个核对唯一性，防止重复行凑够数量。
            var tables = db.From<DiyTable>().Select(DiyTable._.Id)
                .Where(x => x.Name == "sys_user" && (x.IsDeleted == null || x.IsDeleted != 1)).ToList();
            if (tables.Count != 1) throw new InvalidOperationException("PasswordStateFormMetadataIncomplete");
            var tableId = tables[0].Id;
            var fields = db.From<DiyField>().Select(DiyField._.Name)
                .Where(x => x.TableId == tableId && (x.IsDeleted == null || x.IsDeleted != 1)
                    && (x.Name == "PwdChangeRequired" || x.Name == "PwdRevision")).ToList();
            if (fields.Count != 2
                || fields.Count(field => string.Equals(field.Name, "PwdChangeRequired", StringComparison.OrdinalIgnoreCase)) != 1
                || fields.Count(field => string.Equals(field.Name, "PwdRevision", StringComparison.OrdinalIgnoreCase)) != 1)
                throw new InvalidOperationException("PasswordStateFormMetadataIncomplete");
            row["PwdChangeRequired"] = policy.ForceFirstPasswordChange ? 1 : 0;
            row["PwdRevision"] = 1;
        }

        internal static void RevokeAroundCommit(DbTrans tx, string tenant, string id)
        {
            var before = OnlineTerminalService.RevokeUserSessionsFromTrustedHostAsync(tenant, id,
                "登录密码已更新，请重新登录。").GetAwaiter().GetResult();
            if (before.Code != 1) throw new InvalidOperationException("PasswordSessionsNotRevoked");
            tx.RegisterAfterCommit(() => {
                var after = OnlineTerminalService.RevokeUserSessionsFromTrustedHostAsync(tenant, id,
                    "登录密码已更新，请重新登录。").GetAwaiter().GetResult();
                if (after.Code != 1) throw new InvalidOperationException("PasswordSessionsAfterCommitPending");
            });
        }
    }
}
