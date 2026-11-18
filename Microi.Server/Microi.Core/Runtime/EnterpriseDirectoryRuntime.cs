using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using Dos.Common;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>受管字段和会话的可信边界。主库不可用时不能沿用无限期旧授权。</summary>
    internal static class EnterpriseDirectoryRuntime
    {
        internal const string CredentialRevisionClaim = "MicroiEnterpriseCredentialRevision";
        internal const string AuthorizationClaim = "MicroiEnterpriseAuthorization";
        private static readonly ConcurrentDictionary<string, (DateTime Expires, bool Installed)> Installation =
            new ConcurrentDictionary<string, (DateTime, bool)>(StringComparer.OrdinalIgnoreCase);

        internal static bool Installed()
        {
            var owner = OsClientDefault.OsClient;
            if (Installation.TryGetValue(owner, out var cached) && cached.Expires > DateTime.UtcNow)
                return cached.Installed;
            var installed = EnterpriseDirectoryStore.Installed(EnterpriseDirectoryStore.Master);
            Installation[owner] = (DateTime.UtcNow.AddSeconds(5), installed);
            return installed;
        }

        internal static JObject Policy(string target)
        {
            if (!Installed()) return null;
            var rows = EnterpriseDirectoryStore.Master.FromSql(
                "SELECT * FROM " + EnterpriseDirectoryStore.Prefix + "tenant WHERE TargetOsClient=@target "
                + "AND RuntimeType=@type AND RuntimeNetwork=@network AND (IsDeleted=0 OR IsDeleted IS NULL)")
                .AddInParameter("target", target).AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork).ToList<dynamic>();
            if (rows.Count > 1) throw new InvalidOperationException("企业目录存在重复纳管策略。");
            return rows.Count == 0 ? null : JObject.FromObject((object)rows[0]);
        }

        internal static JObject Membership(string target, string userId)
        {
            var rows = EnterpriseDirectoryStore.Master.FromSql(
                "SELECT * FROM " + EnterpriseDirectoryStore.Prefix + "membership "
                + "WHERE TargetOsClient=@target AND TargetUserId=@user AND RuntimeType=@type AND RuntimeNetwork=@network "
                + "AND (IsDeleted=0 OR IsDeleted IS NULL)")
                .AddInParameter("target", target).AddInParameter("user", userId)
                .AddInParameter("type", OsClientDefault.OsClientType).AddInParameter("network", OsClientDefault.OsClientNetwork).ToList<dynamic>();
            if (rows.Count > 1) throw new InvalidOperationException("企业成员存在重复身份映射。");
            return rows.Count == 0 ? null : JObject.FromObject((object)rows[0]);
        }

        internal static bool AllowsSession(string tenant, string userId, JObject primaryUser, IEnumerable<Claim> claims = null)
        {
            try
            {
                if (primaryUser?.Value<int?>("EnterpriseDirectoryOnly") == 1
                    && string.Equals(tenant, OsClientDefault.OsClient, StringComparison.OrdinalIgnoreCase))
                    return false;
                var policy = Policy(tenant);
                if (policy?.Value<string>("Mode") == "Detaching") return false;
                if (policy?.Value<string>("Mode") != "Managed") return true;
                if (EnterpriseDirectoryPolicy.IsProtectedAccount(primaryUser)) return true;
                var localObjects = JObject.Parse(policy.Value<string>("PolicyJson") ?? "{}")["LocalObjects"] as JObject;
                if ((localObjects?["User"] as JArray)?.Any(value => value.ToString() == userId) == true) return true;
                var membership = Membership(tenant, userId);
                if (membership?.Value<int?>("Enabled") != 1) return false;
                if (!EnterpriseDirectoryPolicy.IsDeadlineCurrent(membership["ExpiresTime"], DateTime.UtcNow, allowEmpty: true))
                    return false;
                var sourceId = membership.Value<string>("SourceUserId");
                var person = PasswordCredentialStateRuntime.ReadPrimary(OsClientDefault.OsClient, sourceId);
                if (person?.Value<int?>("State") != 1 || person.Value<int?>("IsDeleted") == 1) return false;
                if (!MatchesSharedAuthorizationProjection(tenant, person, primaryUser)) return false;
                if (claims != null && claims.FirstOrDefault(claim => claim.Type == CredentialRevisionClaim)?.Value
                    != (person.Value<long?>("PwdRevision") ?? 0).ToString(System.Globalization.CultureInfo.InvariantCulture))
                    return false;
                if (claims != null && (PasswordCredentialState.Read(person).ChangeRequired
                    || claims.FirstOrDefault(claim => claim.Type == AuthorizationClaim)?.Value
                    != AuthorizationHash(policy, membership, person, primaryUser))) return false;
                var expectedRoles = PlatformAdministratorSecurity.ParseRoleIds(membership.Value<string>("RoleIdsJson"));
                var jobs = PlatformAdministratorSecurity.ParseRoleIds(person.Value<string>("Jobs"));
                var grants = EnterpriseDirectoryStore.Master.FromSql(
                    "SELECT SourceJobId,RoleIdsJson FROM " + EnterpriseDirectoryStore.Prefix + "job_grant "
                    + "WHERE TargetOsClient=@target AND RuntimeType=@type AND RuntimeNetwork=@network AND Enabled=1 AND IsDeleted=0")
                    .AddInParameter("target", tenant).AddInParameter("type", OsClientDefault.OsClientType)
                    .AddInParameter("network", OsClientDefault.OsClientNetwork).ToList<dynamic>();
                foreach (var grantValue in grants)
                {
                    var grant = JObject.FromObject((object)grantValue);
                    if (jobs.Contains(grant.Value<string>("SourceJobId")))
                        expectedRoles.AddRange(PlatformAdministratorSecurity.ParseRoleIds(grant.Value<string>("RoleIdsJson")));
                }
                return expectedRoles.ToHashSet(StringComparer.OrdinalIgnoreCase).SetEquals(
                    PlatformAdministratorSecurity.ParseRoleIds(primaryUser.Value<string>("RoleIds")));
            }
            catch { return false; }
        }

        internal static void ValidateWrite(string tenant, string table, string id, JObject values)
        {
            if (string.IsNullOrWhiteSpace(table)) return;
            if (string.IsNullOrWhiteSpace(tenant)) tenant = V8TenantContext.Current?.OsClient ?? DiyToken.GetCurrentOsClient();
            var normalized = table.ToLowerInvariant();
            if (normalized.StartsWith(EnterpriseDirectoryStore.Prefix, StringComparison.Ordinal))
                throw new InvalidOperationException("企业目录运行记录只能由受控目录协议修改。");
            if (normalized != "sys_user" && normalized != "sys_dept" && normalized != "diy_job"
                && normalized != "sys_role" && normalized != "sys_rolelimit") return;
            var policy = Policy(tenant);
            if (policy?.Value<string>("Mode") != "Managed" && policy?.Value<string>("Mode") != "Detaching") return;
            var kind = normalized == "sys_user" ? "User" : normalized == "sys_dept" ? "Department"
                : normalized == "diy_job" ? "Job" : "Role";
            var localObjects = JObject.Parse(policy.Value<string>("PolicyJson") ?? "{}")["LocalObjects"] as JObject;
            if (!string.IsNullOrEmpty(id) && (localObjects?[kind] as JArray)?.Any(value => value.ToString() == id) == true) return;
            if (normalized == "sys_user" && !string.IsNullOrWhiteSpace(id))
            {
                var user = OsClientExtend.GetClient(tenant).Db.FromSql(
                    "SELECT Id,Account,Level FROM sys_user WHERE Id=@id").AddInParameter("id", id).First<dynamic>();
                if (user != null && EnterpriseDirectoryPolicy.IsProtectedAccount(JObject.FromObject((object)user))) return;
            }
            if (normalized == "sys_role" && !string.IsNullOrWhiteSpace(id))
            {
                var level = OsClientExtend.GetClient(tenant).Db.FromSql("SELECT Level FROM sys_role WHERE Id=@id")
                    .AddInParameter("id", id).ToScalar<int>();
                if (level >= DiyCommon.MaxRoleLevel) return;
            }
            var shared = normalized == "sys_user"
                ? new[] { "Account", "Name", "Email", "Phone", "Avatar", "HeadImgUrl", "State", "DeptId", "DeptName", "DeptCode",
                    "DeptIds", "Jobs", "JobLevel", "RoleIds", "Level", "Pwd", "NewPwd", "PwdEncode", "PwdRevision",
                    "PwdChangeRequired", "EnterpriseDirectoryOnly", "IsDeleted" }
                : normalized == "sys_dept" ? new[] { "Name", "ParentId", "Code", "Sort", "State", "IsCompany", "IsDeleted" }
                : normalized == "diy_job" ? new[] { "JobName", "JobLevel", "Depts", "IsDeleted" }
                : new[] { "Name", "Remark", "BaseLimit", "Level", "DeptIds", "RolePermissionDetails", "SysRoleLimits", "TableRoleLimits", "IsDeleted" };
            if (normalized != "sys_rolelimit" && !string.IsNullOrWhiteSpace(id) && values != null
                && !values.Properties().Any(property => shared.Contains(property.Name))) return;
            throw new InvalidOperationException("该系统目录已统一纳管，请在主租户目录中修改，或通过企业成员授权办理。");
        }

        internal static JObject MutationFields(object parameter)
        {
            var result = JObject.FromObject(parameter);
            foreach (var property in result.Properties().ToArray())
                if (property.Name.StartsWith("_", StringComparison.Ordinal) || property.Value.Type == JTokenType.Null)
                    property.Remove();
            return result;
        }

        internal static SysUserLogic.EncodePwdResult VerifyManagedPassword(
            string tenant, JObject localUser, string password, string preEncodedPassword, string localEncodedPassword)
        {
            if (string.Equals(tenant, OsClientDefault.OsClient, StringComparison.OrdinalIgnoreCase)) return null;
            var policy = Policy(tenant);
            if (policy?.Value<string>("Mode") != "Managed" || EnterpriseDirectoryPolicy.IsProtectedAccount(localUser))
                return null;
            var membership = Membership(tenant, localUser.Value<string>("Id"));
            if (membership == null && AllowsSession(tenant, localUser.Value<string>("Id"), localUser)) return null;
            if (!AllowsSession(tenant, localUser.Value<string>("Id"), localUser)
                || !string.IsNullOrEmpty(preEncodedPassword))
                return new SysUserLogic.EncodePwdResult { IsPass = false };
            var source = EnterpriseDirectoryStore.Master.FromSql("SELECT * FROM sys_user WHERE Id=@id")
                .AddInParameter("id", membership.Value<string>("SourceUserId")).First<dynamic>();
            if (source == null) return new SysUserLogic.EncodePwdResult { IsPass = false };
            var sourceUser = JObject.FromObject((object)source);
            var verified = VerifySourcePassword(sourceUser, password);
            if (verified && DiyHttpContext.Current != null)
                DiyHttpContext.Current.Items["EnterpriseDirectoryPassword:" + tenant + ":" + localUser.Value<string>("Id")]
                    = sourceUser.Value<long?>("PwdRevision") ?? 0;
            return new SysUserLogic.EncodePwdResult { IsPass = verified, EncodePwd = localEncodedPassword };
        }

        private static bool VerifySourcePassword(JObject source, string password)
        {
            if (PasswordHashSecurity.IsRecognizedHash(source.Value<string>("Pwd")))
                return PasswordHashSecurity.VerifyPassword(password, source.Value<string>("Pwd"));
            var legacy = SysUserLogic.DecodeStoredPassword(source.Value<string>("Pwd"), source.Value<string>("PwdEncode"));
            return legacy.Code == 1 && OpaqueTokenSecurity.FixedEquals(password, legacy.Data);
        }

        internal static Claim SessionClaim(string tenant, string userId)
        {
            if (Policy(tenant)?.Value<string>("Mode") != "Managed") return null;
            var member = Membership(tenant, userId);
            if (member == null) return null;
            var revision = EnterpriseDirectoryStore.Master.FromSql("SELECT PwdRevision FROM sys_user WHERE Id=@id")
                .AddInParameter("id", member.Value<string>("SourceUserId")).ToScalar<long>();
            if (DiyHttpContext.Current?.Items.TryGetValue("EnterpriseDirectoryPassword:" + tenant + ":" + userId, out var proof) == true
                && Convert.ToInt64(proof) != revision)
                throw new InvalidOperationException("统一密码在登录期间已变化，请重新登录。");
            return new Claim(CredentialRevisionClaim, revision.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }

        internal static JObject ManagedMember(string tenant, JObject localUser)
        {
            if (string.Equals(tenant, OsClientDefault.OsClient, StringComparison.OrdinalIgnoreCase)
                || EnterpriseDirectoryPolicy.IsProtectedAccount(localUser)
                || Policy(tenant)?.Value<string>("Mode") != "Managed") return null;
            return Membership(tenant, localUser.Value<string>("Id"));
        }

        // 子系统保留自己的凭据版本用于退出；运行中的统一身份以企业源的改密状态为准。
        internal static JObject EffectiveCredentialUser(string tenant, JObject localUser)
        {
            var member = ManagedMember(tenant, localUser);
            return member == null ? localUser
                : PasswordCredentialStateRuntime.ReadPrimary(OsClientDefault.OsClient, member.Value<string>("SourceUserId"));
        }

        internal static bool AllowsLocalCredentialState(string tenant, JObject localUser, IEnumerable<Claim> claims)
        {
            if (ManagedMember(tenant, localUser) == null)
                return PasswordCredentialState.Read(localUser).AllowsSession(claims);
            var local = (JObject)localUser.DeepClone();
            local["PwdChangeRequired"] = 0;
            return PasswordCredentialState.Read(local).AllowsSession(claims);
        }

        internal static Claim AuthorizationSessionClaim(string tenant, JObject localUser)
        {
            var member = ManagedMember(tenant, localUser);
            if (member == null) return null;
            return new Claim(AuthorizationClaim, AuthorizationHash(Policy(tenant), member,
                PasswordCredentialStateRuntime.ReadPrimary(OsClientDefault.OsClient, member.Value<string>("SourceUserId")), localUser));
        }

        private static string AuthorizationHash(JObject policy, JObject member, JObject person, JObject localUser) =>
            EnterpriseDirectoryPolicy.Hash(new JObject
            {
                ["PolicyEpoch"] = policy["PolicyEpoch"], ["MembershipRevision"] = member["Revision"],
                ["Source"] = new JObject(new[] { "Id", "State", "IsDeleted", "DeptId", "DeptIds", "Jobs" }
                    .Select(field => new JProperty(field, person[field]?.DeepClone()))),
                ["Target"] = new JObject(new[] { "RoleIds", "Level", "DeptId", "DeptIds", "Jobs", "State" }
                    .Select(field => new JProperty(field, localUser[field]?.DeepClone())))
            });

        internal static DosResult<CurrentToken> IssueFirstPasswordChange(string tenant, JObject localUser)
        {
            var member = ManagedMember(tenant, localUser);
            var sourceTenant = member == null ? tenant : OsClientDefault.OsClient;
            var person = EffectiveCredentialUser(tenant, localUser);
            var result = FirstPasswordChangeService.Issue(sourceTenant, person, TenantPasswordPolicyRuntime.Load(sourceTenant));
            if (member != null)
            {
                var challenge = JObject.FromObject(result.DataAppend).Value<string>("Challenge");
                // 只由可信签发入口生成路由；浏览器仍向原子系统提交，既不换全局租户也不传源Token。
                MicroiEngine.CacheTenant.Cache(tenant).GetIDatabase().StringSet(
                    FirstPasswordRouteKey(tenant, challenge), sourceTenant, TimeSpan.FromHours(1));
            }
            return result;
        }

        internal static string FirstPasswordCompletionTenant(string tenant, string challenge)
        {
            if (tenant == OsClientDefault.OsClient || string.IsNullOrEmpty(challenge) || challenge.Length != 43) return tenant;
            var route = MicroiEngine.CacheTenant.Cache(tenant).GetIDatabase().StringGet(FirstPasswordRouteKey(tenant, challenge));
            return route.HasValue && route.ToString() == OsClientDefault.OsClient ? OsClientDefault.OsClient : tenant;
        }

        private static string FirstPasswordRouteKey(string tenant, string challenge) =>
            $"Microi:{tenant}:EnterpriseDirectory:FirstChange:{OpaqueTokenSecurity.HashOpaqueToken(challenge)}";

        private static string[] RelationIds(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return Array.Empty<string>();
            var result = new List<string>();
            void Visit(JToken item)
            {
                if (item == null || item.Type == JTokenType.Null) return;
                if (item is JArray array) { foreach (var child in array) Visit(child); return; }
                if (item is JObject entity) { Visit(entity["Id"]); return; }
                if (item.Type != JTokenType.String) throw new InvalidOperationException("组织或岗位关联格式无效。");
                if (!string.IsNullOrEmpty(item.ToString())) result.Add(item.ToString());
                if (result.Count > 500) throw new InvalidOperationException("组织或岗位关联数量超限。");
            }
            Visit(JToken.Parse(value));
            return result.Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        }

        private static bool MatchesSharedAuthorizationProjection(string tenant, JObject source, JObject local)
        {
            var sourceDepartments = RelationIds(source.Value<string>("DeptIds"));
            var sourceJobs = RelationIds(source.Value<string>("Jobs"));
            var primaryDepartment = source.Value<string>("DeptId") ?? "";
            var sourceIds = sourceDepartments.Concat(sourceJobs).Concat(string.IsNullOrEmpty(primaryDepartment)
                ? Array.Empty<string>() : new[] { primaryDepartment }).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
            var mappings = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (sourceIds.Length > 0)
            {
                var query = EnterpriseDirectoryStore.Master.FromSql(
                    "SELECT Kind,SourceId,TargetId FROM " + EnterpriseDirectoryStore.Prefix + "link "
                    + "WHERE TargetOsClient=@target AND RuntimeType=@type AND RuntimeNetwork=@network AND State='Active' "
                    + "AND IsDeleted=0 AND Kind IN ('Department','Job') AND SourceId IN ("
                    + string.Join(",", sourceIds.Select((value, index) => "@source" + index)) + ")")
                    .AddInParameter("target", tenant).AddInParameter("type", OsClientDefault.OsClientType)
                    .AddInParameter("network", OsClientDefault.OsClientNetwork);
                for (var index = 0; index < sourceIds.Length; index++) query.AddInParameter("source" + index, sourceIds[index]);
                foreach (var raw in query.ToList<dynamic>())
                {
                    var link = JObject.FromObject((object)raw);
                    var key = link.Value<string>("Kind") + ":" + link.Value<string>("SourceId");
                    if (mappings.ContainsKey(key)) return false;
                    mappings[key] = link.Value<string>("TargetId");
                }
            }
            string Target(string kind, string id) => string.IsNullOrEmpty(id) ? "" :
                mappings.TryGetValue(kind + ":" + id, out var mapped) ? mapped : null;
            // 源组织/岗位已经变化但副本尚未收敛时，不签发带旧部门数据权限的新会话。
            return (local.Value<string>("DeptId") ?? "") == Target("Department", primaryDepartment)
                && sourceDepartments.All(id => Target("Department", id) != null)
                && sourceJobs.All(id => Target("Job", id) != null)
                && sourceDepartments.Select(id => Target("Department", id)).ToHashSet(StringComparer.OrdinalIgnoreCase)
                    .SetEquals(RelationIds(local.Value<string>("DeptIds")))
                && sourceJobs.Select(id => Target("Job", id)).ToHashSet(StringComparer.OrdinalIgnoreCase)
                    .SetEquals(RelationIds(local.Value<string>("Jobs")));
        }

        internal static DosResult ChangeOwnPassword(string tenant, JObject actor, SysUserParam parameter)
        {
            if (string.IsNullOrEmpty(parameter.NewPwd)) return null;
            var local = PasswordCredentialStateRuntime.ReadPrimary(tenant, actor.Value<string>("Id"));
            var member = ManagedMember(tenant, local);
            if (member == null) return null;
            if (parameter.Id != actor.Value<string>("Id") || string.IsNullOrEmpty(parameter.Pwd))
                return new DosResult(0, null, "统一密码只能由本人验证旧密码后修改。");
            if (!AllowsSession(tenant, parameter.Id, local))
                return new DosResult(0, null, "当前企业成员资格已变化，请重新登录。");
            string Decode(string value)
            {
                try { return V8Base64.Base64ToString(value); } catch { return value; }
            }
            var sourceTenant = OsClientDefault.OsClient;
            var source = EffectiveCredentialUser(tenant, local);
            var oldPassword = Decode(parameter.Pwd);
            var password = Decode(parameter.NewPwd);
            if (!VerifySourcePassword(source, oldPassword)) return new DosResult(0, null, "旧密码错误。");
            var error = TenantPasswordPolicyRuntime.Validate(sourceTenant, password);
            if (!string.IsNullOrEmpty(error)) return new DosResult(0, null, error);
            var prepared = PasswordHashSecurity.HashPassword(password);
            using var transaction = EnterpriseDirectoryStore.Master.BeginTransaction();
            // 不修改本地成员、角色和历史引用；源凭据CAS与现有改密状态机共用同一事务。
            PasswordCredentialMutation.Record(transaction, sourceTenant, source.Value<string>("Id"),
                source.Value<string>("Pwd"), PasswordMutationKind.VerifiedOwnChange);
            var changed = transaction.FromSql("UPDATE sys_user SET Pwd=@pwd,UpdateTime=@now WHERE Id=@id AND Pwd=@old")
                .AddSensitiveInParameter("pwd", prepared).AddInParameter("now", DateTime.UtcNow)
                .AddInParameter("id", source.Value<string>("Id")).AddSensitiveInParameter("old", source.Value<string>("Pwd"))
                .ExecuteNonQuery();
            if (changed != 1) return new DosResult(0, null, "统一凭据已变化，请重新登录后重试。");
            PasswordCredentialMutation.RevokeAroundCommit(transaction, sourceTenant, source.Value<string>("Id"));
            transaction.Commit();
            return new DosResult(1, new { ReauthenticationRequired = true }, "统一密码已更新，请重新登录。");
        }
    }
}
