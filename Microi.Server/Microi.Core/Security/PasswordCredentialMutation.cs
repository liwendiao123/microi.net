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

        // This method changes state/encoding, not Pwd. The native caller writes the prepared hash in this same transaction.
        internal static void Record(DbTrans tx, string tenant, string id, string expectedPassword, PasswordMutationKind kind)
        {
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
                return; // Tenant has not installed the new state columns; preserve legacy non-forced behaviour.
            }
            var next = state.NextRevision();
            var required = RequiredAfter(kind, policy.ForceFirstPasswordChange, state.ChangeRequired);
            var affected = tx.FromSql(@"UPDATE sys_user SET PwdChangeRequired=@Required,PwdRevision=@Next,
PwdEncode=@Encoding WHERE Id=@Id AND Pwd=@ExpectedPwd
AND (PwdRevision=@Previous OR (PwdRevision IS NULL AND @Previous=0))
AND (PwdChangeRequired=@OldRequired OR (PwdChangeRequired IS NULL AND @OldRequired=0))")
                .AddInParameter("Required", required ? 1 : 0).AddInParameter("Next", next)
                .AddInParameter("Encoding", PasswordHashSecurity.EncodingName).AddInParameter("Id", id)
                .AddInParameter("ExpectedPwd", expectedPassword).AddInParameter("Previous", state.Revision)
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
            var installed = empty.Columns.Contains("PwdChangeRequired") && empty.Columns.Contains("PwdRevision");
            if (!installed)
            {
                if (policy.ForceFirstPasswordChange) throw new InvalidOperationException("PasswordStateApplicationUpgradeRequired");
                return;
            }
            var table = db.From<DiyTable>().Where(x => x.Name == "sys_user" && x.IsDeleted != 1).First();
            if (table == null || db.From<DiyField>().Where(x => x.TableId == table.Id && x.IsDeleted != 1
                && (x.Name == "PwdChangeRequired" || x.Name == "PwdRevision")).Count() != 2)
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
