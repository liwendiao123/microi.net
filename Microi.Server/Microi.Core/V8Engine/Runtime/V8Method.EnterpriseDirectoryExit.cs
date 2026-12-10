using System;
using System.Data;
using System.Linq;
using Dos.ORM;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        private const string ExitResetMember = "ExitReset";
        private const string ExitInactiveMember = "ExitInactive";

        internal static JObject RemoveEnterpriseMember(string target, JObject request)
        {
            var id = EnterpriseDirectoryPolicy.Identifier(request.Value<string>("MemberId"), "成员");
            using var control = EnterpriseDirectoryStore.Master.BeginTransaction(IsolationLevel.Serializable);
            ReadLockedEnterprisePolicy(control, target, request, "Managed");
            var affected = EnterpriseControlQuery(control, "SELECT * FROM " + EnterpriseDirectoryStore.Prefix
                + "membership WHERE Id=@id AND " + EnterpriseTargetScope, target)
                .AddInParameter("id", id).First<dynamic>();
            var member = affected == null ? null : JObject.FromObject((object)affected);
            if (member == null) throw new InvalidOperationException("该系统的成员关系不存在。");
            if (!EnterpriseDirectoryRuntime.IsLinkedMember(member))
                return new JObject { ["Removed"] = true, ["AlreadyRemoved"] = true };
            if (member.Value<long>("Revision") != request.Value<long?>("ExpectedRevision"))
                throw new InvalidOperationException("成员授权已变化，请重新读取后确认。");

            var targetUserId = member.Value<string>("TargetUserId");
            var local = TransferEnterpriseCredential(target, member, null, remove: true);
            var updated = ReadEnterpriseDirectoryRow(target, "User", targetUserId);
            EnterpriseControlQuery(control, "UPDATE " + EnterpriseDirectoryStore.Prefix
                + "link SET State='RetainedLocal',TargetHash=@hash,Revision=Revision+1 WHERE Kind='User' AND TargetId=@user AND " + EnterpriseTargetScope, target)
                .AddInParameter("user", targetUserId).AddInParameter("hash", EnterpriseDirectoryPolicy.Hash(updated)).ExecuteNonQuery();
            EnterpriseControlQuery(control, "UPDATE " + EnterpriseDirectoryStore.Prefix
                + "change SET Status='Superseded',Revision=Revision+1,LeaseOwner='',LeaseUntil=NULL "
                + "WHERE Kind='User' AND TargetId=@user AND Status IN ('Pending','Running','Failed','Conflict') AND " + EnterpriseTargetScope, target)
                .AddInParameter("user", targetUserId).ExecuteNonQuery();
            SaveEnterpriseTransfer(control, target, member, EnterpriseDirectoryRuntime.ReleasedMember, local.Revision);
            control.Commit();
            return new JObject { ["Removed"] = true, ["AccountRetained"] = updated != null };
        }

        internal static JObject ProcessEnterpriseExitBatch(string target, JObject request)
        {
            using var control = EnterpriseDirectoryStore.Master.BeginTransaction(IsolationLevel.Serializable);
            var policy = ReadLockedEnterprisePolicy(control, target, request, "Detaching", "Independent");
            if (string.IsNullOrWhiteSpace(policy.Value<string>("ExitPlanHash"))
                || policy.Value<string>("ExitPlanHash") != request.Value<string>("ExpectedHash"))
                throw new InvalidOperationException("退出计划已变化，请刷新系统状态。");
            var settings = JObject.Parse(policy.Value<string>("PolicyJson") ?? "{}");
            if (policy.Value<string>("Mode") == "Independent")
                return new JObject { ["Completed"] = true, ["Summary"] = settings["LastExit"]?.DeepClone() };

            const int batchSize = 20;
            const string memberTable = EnterpriseDirectoryStore.Prefix + "membership";
            const string pending = "COALESCE(AuthorizationSource,'') NOT IN ('Released','ExitPrepared','ExitReset','ExitInactive')";
            var members = EnterpriseControlQuery(control, "SELECT * FROM " + memberTable
                + " WHERE " + EnterpriseTargetScope + " AND " + pending + " ORDER BY Id"
                + EnterpriseDirectoryStore.Pagination(EnterpriseDirectoryStore.Master, 1, batchSize), target).ToList<dynamic>();
            foreach (var record in members)
            {
                var member = JObject.FromObject((object)record);
                var sourceId = member.Value<string>("SourceUserId");
                var raw = control.FromSql("SELECT * FROM sys_user WHERE Id=@source")
                    .AddInParameter("source", sourceId).First<dynamic>();
                var source = raw == null ? null : JObject.FromObject((object)raw);
                var migrated = TransferEnterpriseCredential(target, member, source, remove: false);
                var userId = member.Value<string>("TargetUserId");
                EnterpriseControlQuery(control, "UPDATE " + EnterpriseDirectoryStore.Prefix
                    + "link SET TargetHash=@hash,Revision=Revision+1 WHERE Kind='User' AND TargetId=@user AND " + EnterpriseTargetScope, target)
                    .AddInParameter("user", userId).AddInParameter("hash", EnterpriseDirectoryPolicy.Hash(ReadEnterpriseDirectoryRow(target, "User", userId)))
                    .ExecuteNonQuery();
                SaveEnterpriseTransfer(control, target, member, migrated.Outcome, migrated.Revision);
            }
            var remaining = EnterpriseControlQuery(control, "SELECT COUNT(*) FROM " + memberTable
                + " WHERE " + EnterpriseTargetScope + " AND " + pending, target).ToScalar<int>();
            if (remaining != 0)
            {
                control.Commit();
                return new JObject { ["Completed"] = false, ["Remaining"] = remaining };
            }

            var summary = new JObject();
            foreach (var status in new[] { EnterpriseDirectoryRuntime.ExitPreparedMember, ExitResetMember, ExitInactiveMember })
                summary[status] = EnterpriseControlQuery(control, "SELECT COUNT(*) FROM " + memberTable
                    + " WHERE " + EnterpriseTargetScope + " AND AuthorizationSource=@status", target)
                    .AddInParameter("status", status).ToScalar<int>();
            settings["LastExit"] = summary;
            EnterpriseControlQuery(control, "UPDATE " + memberTable
                + " SET AuthorizationSource='Released',Enabled=0,Revision=Revision+1 WHERE "
                + EnterpriseTargetScope + " AND AuthorizationSource IN ('ExitPrepared','ExitReset','ExitInactive')", target).ExecuteNonQuery();
            EnterpriseControlQuery(control, "UPDATE " + EnterpriseDirectoryStore.Prefix
                + "link SET State='RetainedLocal',Revision=Revision+1 WHERE " + EnterpriseTargetScope
                + " AND State IN ('Active','Prepared')", target).ExecuteNonQuery();
            EnterpriseControlQuery(control, "UPDATE " + EnterpriseDirectoryStore.Prefix
                + "job_grant SET Enabled=0,Revision=Revision+1 WHERE " + EnterpriseTargetScope + " AND Enabled=1", target).ExecuteNonQuery();
            EnterpriseControlQuery(control, "UPDATE " + EnterpriseDirectoryStore.Prefix
                + "change SET Status='Superseded',Revision=Revision+1,LeaseOwner='',LeaseUntil=NULL "
                + "WHERE Status IN ('Pending','Running','Failed','Conflict') AND " + EnterpriseTargetScope, target).ExecuteNonQuery();
            var finalized = EnterpriseControlQuery(control, "UPDATE " + EnterpriseDirectoryStore.Prefix
                + "tenant SET Mode='Independent',PolicyEpoch=PolicyEpoch+1,Revision=Revision+1,LastError='',"
                + "PolicyJson=@json,MappingJson='[]',UpdateTime=@now WHERE Id=@policy AND Revision=@revision AND " + EnterpriseTargetScope, target)
                .AddInParameter("policy", policy.Value<string>("Id")).AddInParameter("revision", policy.Value<long>("Revision"))
                .AddInParameter("json", settings.ToString(Formatting.None)).AddInParameter("now", DateTime.UtcNow).ExecuteNonQuery();
            if (finalized != 1) throw new InvalidOperationException("退出状态已变化，请刷新后继续。");
            control.Commit();
            return new JObject { ["Completed"] = true, ["Summary"] = summary.DeepClone() };
        }

        private static string EnterpriseTargetScope =>
            "TargetOsClient=@target AND RuntimeType=@type AND RuntimeNetwork=@network AND (IsDeleted=0 OR IsDeleted IS NULL)";

        private static SqlSection EnterpriseControlQuery(DbTrans transaction, string sql, string target)
        {
            var command = transaction.FromSql(sql).AddInParameter("target", target)
                .AddInParameter("type", OsClientDefault.OsClientType).AddInParameter("network", OsClientDefault.OsClientNetwork);
            command.SetCommandTimeout(5);
            return command;
        }

        private static JObject ReadLockedEnterprisePolicy(DbTrans control, string target, JObject request, params string[] modes)
        {
            // 主库策略行序列化退出、撤销和工作器准入。各子库的提交仍独立，可从尚未记录回执的成员继续。
            EnterpriseControlQuery(control, "UPDATE " + EnterpriseDirectoryStore.Prefix + "tenant SET Revision=Revision "
                + "WHERE Id=@id AND " + EnterpriseTargetScope, target).AddInParameter("id", request.Value<string>("PolicyId")).ExecuteNonQuery();
            var rows = EnterpriseControlQuery(control, "SELECT * FROM " + EnterpriseDirectoryStore.Prefix
                + "tenant WHERE " + EnterpriseTargetScope, target).ToList<dynamic>();
            var policy = rows.Count == 1 ? JObject.FromObject((object)rows[0]) : null;
            if (policy == null || policy.Value<string>("Id") != request.Value<string>("PolicyId")
                || !modes.Contains(policy.Value<string>("Mode")))
                throw new InvalidOperationException("系统纳管状态已变化，请刷新后重试。");
            return policy;
        }

        private static void SaveEnterpriseTransfer(DbTrans control, string target, JObject member, string outcome, int revision)
        {
            var changed = EnterpriseControlQuery(control, "UPDATE " + EnterpriseDirectoryStore.Prefix
                + "membership SET AuthorizationSource=@outcome,Enabled=0,IndependentCredentialRevision=@credential,"
                + "Revision=Revision+1,UpdateTime=@now WHERE Id=@id AND Revision=@revision AND " + EnterpriseTargetScope, target)
                .AddInParameter("outcome", outcome).AddInParameter("credential", revision).AddInParameter("now", DateTime.UtcNow)
                .AddInParameter("id", member.Value<string>("Id")).AddInParameter("revision", member.Value<long>("Revision")).ExecuteNonQuery();
            if (changed != 1) throw new InvalidOperationException("成员关系已变化，请刷新后继续。");
        }

        private static (string Outcome, int Revision) TransferEnterpriseCredential(string target, JObject member, JObject source, bool remove)
        {
            var userId = member.Value<string>("TargetUserId");
            using var transaction = OsClientExtend.GetClient(target).Db.BeginTransaction(IsolationLevel.Serializable);
            var raw = transaction.FromSql("SELECT * FROM sys_user WHERE Id=@id").AddInParameter("id", userId).First<dynamic>();
            var local = raw == null ? null : JObject.FromObject((object)raw);
            if (local == null || local.Value<int?>("IsDeleted") == 1) return (ExitInactiveMember, 0);
            if (string.Equals(local.Value<string>("Account"), "admin", StringComparison.OrdinalIgnoreCase))
                return (ExitInactiveMember, PasswordCredentialState.Read(local).Revision);
            var current = PasswordCredentialState.Read(local);
            if (!current.Installed) throw new InvalidOperationException("请先更新子系统的系统帐号应用，补齐密码状态字段。");

            var eligible = !remove && EnterpriseDirectoryRuntime.MemberIsCurrent(member)
                && EnterpriseDirectoryRuntime.MatchesMemberAuthorization(target, member, source, local);
            if (eligible && HasPreparedIndependentCredential(member, local, current))
                return (EnterpriseDirectoryRuntime.ExitPreparedMember, current.Revision);

            var credential = eligible ? ResolveIndependentCredential(source) : null;
            var enabled = credential != null;
            // 凭据仅在可信宿主中移交。无法安全移交时轮换旧口令并停用，防止旧口令在退出后复活。
            credential ??= PasswordHashSecurity.HashPassword(OpaqueTokenSecurity.NewOpaqueValue());
            var changed = transaction.FromSql("UPDATE sys_user SET Pwd=@pwd,State=@state,UpdateTime=@now WHERE Id=@id")
                .AddSensitiveInParameter("pwd", credential).AddInParameter("state", enabled ? 1 : 2)
                .AddInParameter("now", DateTime.UtcNow).AddInParameter("id", userId).ExecuteNonQuery();
            if (changed != 1) throw new InvalidOperationException("本地帐号已变化，请刷新后继续。");
            PasswordCredentialMutation.Record(transaction, target, userId, credential, PasswordMutationKind.AdministratorReset);
            PasswordCredentialMutation.RevokeAroundCommit(transaction, target, userId);
            transaction.Commit();
            return (enabled ? EnterpriseDirectoryRuntime.ExitPreparedMember : eligible ? ExitResetMember : ExitInactiveMember, current.NextRevision());
        }

        private static bool HasPreparedIndependentCredential(JObject member, JObject local, PasswordCredentialState current) =>
            current.Revision > (member.Value<int?>("AdoptedCredentialRevision") ?? 0)
            && current.Revision == member.Value<int?>("IndependentCredentialRevision")
            && PasswordHashSecurity.IsUsableHash(local.Value<string>("Pwd"));

        private static string ResolveIndependentCredential(JObject source)
        {
            var enterprise = PasswordCredentialState.Read(source);
            var shared = source.Value<string>("Pwd");
            var neverInitialized = source.Value<int?>("EnterpriseDirectoryOnly") == 1 && enterprise.Revision <= 1;
            return enterprise.Installed && !enterprise.ChangeRequired && !neverInitialized && PasswordHashSecurity.IsUsableHash(shared) ? shared : null;
        }
    }
}
