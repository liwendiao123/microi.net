using System;
using System.Collections.Generic;
using System.IdentityModel.Tokens.Jwt;
using System.Linq;
using System.Threading.Tasks;
using Dos.Common;
using Dos.ORM;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;

namespace Microi.net
{
    /// <summary>同部署子系统入口的权威登记与请求级身份委托。目标权限始终属于目标系统。</summary>
    internal static class SaasPortalMountRuntime
    {
        private const string Membership = EnterpriseDirectoryStore.Prefix + "membership";
        private const string DirectoryPolicy = EnterpriseDirectoryStore.Prefix + "tenant";
        private const string ActivePartition =
            "OsClientType=@type AND OsClientNetwork=@network AND IsEnable=1 AND (IsDeleted=0 OR IsDeleted IS NULL)";
        private const string MountColumns = "Id,OsClient,ClientName,PortalMountEnabled,PortalMountTitle,PortalMountRevision";
        internal const string GrantPrefix = "mcip1-";
        internal static readonly TimeSpan GrantLifetime = TimeSpan.FromMinutes(4);
        private static string Owner => OsClientDefault.OsClient;

        internal sealed class Mount
        {
            public string Id { get; set; }
            public string OsClient { get; set; }
            public string ClientName { get; set; }
            public int? PortalMountEnabled { get; set; }
            public string PortalMountTitle { get; set; }
            public string PortalMountRevision { get; set; }
            public string Key => OsClient?.ToLowerInvariant();
            public bool Enabled => PortalMountEnabled == 1;
            public string Title => string.IsNullOrWhiteSpace(PortalMountTitle)
                ? string.IsNullOrWhiteSpace(ClientName) ? OsClient : ClientName
                : PortalMountTitle;
            public string Revision => PortalMountRevision ?? "";
        }

        internal sealed class Grant
        {
            public string SourceUserId { get; set; }
            public string SourceSessionId { get; set; }
            public string TargetUserId { get; set; }
            public string TargetKey { get; set; }
            public string MembershipId { get; set; }
            public long MembershipRevision { get; set; }
            public string MountRevision { get; set; }
            public string MountId { get; set; }
        }

        private sealed class MemberIdentity
        {
            internal string MembershipId { get; set; }
            internal long MembershipRevision { get; set; }
            internal JObject Profile { get; set; }
        }

        /// <summary>仅由可信 HTTP 宿主设置的单请求身份，无法由 Header 或业务 JSON 构造。</summary>
        internal sealed class RequestIdentity
        {
            internal RequestIdentity(string sourceUserId, string target, JObject targetUser)
            {
                SourceUserId = sourceUserId;
                Tenant = target;
                TargetUser = targetUser;
            }

            internal string SourceUserId { get; }
            internal string Tenant { get; }
            internal JObject TargetUser { get; }

            internal CurrentToken ToCurrentToken() =>
                new CurrentToken { OsClient = Tenant, CurrentUser = (JObject)TargetUser.DeepClone() };
        }

        internal static bool ValidKey(string key) =>
            key != null && key.Length >= 1 && key.Length <= 50
            && key.All(character => character is >= 'a' and <= 'z' || character is >= '0' and <= '9'
                                                                  || character == '_' || character == '-');

        internal static bool ValidGrant(string token) =>
            token?.Length == GrantPrefix.Length + 43 && token.StartsWith(GrantPrefix, StringComparison.Ordinal)
            && token.Skip(GrantPrefix.Length).All(character => character is >= 'a' and <= 'z' or >= 'A' and <= 'Z'
                or >= '0' and <= '9' or '_' or '-');

        internal static bool HasSchema()
        {
            var db = EnterpriseDirectoryStore.Master;
            return db.ColumnExists("sys_osclients", "PortalMountEnabled")
                && db.ColumnExists("sys_osclients", "PortalMountTitle")
                && db.ColumnExists("sys_osclients", "PortalMountRevision");
        }

        internal static bool IsMaster(string tenant) =>
            !string.IsNullOrWhiteSpace(Owner) && string.Equals(Owner, tenant, StringComparison.OrdinalIgnoreCase);

        private static List<Mount> Catalog()
        {
            return EnterpriseDirectoryStore.Master
                .FromSql("SELECT " + MountColumns + " FROM sys_osclients WHERE " + ActivePartition
                    + " AND LOWER(OsClient)<>@owner ORDER BY OsClient")
                .AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork)
                .AddInParameter("owner", Owner.ToLowerInvariant()).ToList<Mount>()
                .Where(mount => ValidKey(mount.Key)).GroupBy(mount => mount.Key)
                .Where(group => group.Count() == 1).Select(group => group.Single()).ToList();
        }

        internal static Mount Find(string key, string registrationId = null)
        {
            if (!ValidKey(key) || IsMaster(key)) return null;
            // 直接使用主库当前分区的唯一登记，避免把缓存中的已撤销挂载恢复为可访问状态。
            var selector = registrationId == null ? "LOWER(OsClient)=@selector" : "Id=@selector";
            var rows = EnterpriseDirectoryStore.Master.FromSql("SELECT " + MountColumns
                    + " FROM sys_osclients WHERE " + ActivePartition + " AND " + selector)
                .AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork)
                .AddInParameter("selector", registrationId ?? key).ToList<Mount>();
            return rows.Count == 1 && rows[0].Key == key ? rows[0] : null;
        }

        internal static object Inspect()
        {
            var available = HasSchema();
            return new
            {
                Available = available,
                RuntimeType = OsClientDefault.OsClientType,
                RuntimeNetwork = OsClientDefault.OsClientNetwork,
                Systems = available ? Catalog().Select(AdminProjection).ToList() : new List<object>()
            };
        }

        private static object AdminProjection(Mount mount) => new
        {
            mount.Key, mount.OsClient, mount.Title, mount.Enabled, mount.Revision,
            DisplayTitle = mount.PortalMountTitle ?? ""
        };

        internal static DosResult Change(string actorId, string key, bool enabled, string title, string revision)
        {
            if (!HasSchema()) return new DosResult(0, null, "请先更新应用商城中的 SaaS 引擎。");
            title = (title ?? "").Trim();
            if (title.Length > 120 || title.Any(char.IsControl) || revision == null || revision.Length > 32)
                return new DosResult(0, null, "菜单名称或版本无效。");
            var mount = Find(key);
            if (mount == null) return new DosResult(0, null, "找不到当前分区的唯一子系统登记。");
            if (!string.Equals(mount.Revision, revision, StringComparison.Ordinal))
                return new DosResult(0, AdminProjection(mount), "挂载已被修改，请刷新后重试。");
            if (enabled && EnterpriseDirectoryRuntime.Policy(mount.OsClient)?.Value<string>("Mode") != "Managed")
                return new DosResult(0, null, "先通过企业统一目录完成该子系统的纳管。");
            if (mount.Enabled == enabled && (mount.PortalMountTitle ?? "") == title)
                return new DosResult(1, AdminProjection(mount));

            // 每次实际变更使用新版本。停用后重新启用，也不会恢复先前签发的委托票据。
            var next = Guid.NewGuid().ToString("N");
            var affected = EnterpriseDirectoryStore.Master.FromSql("UPDATE sys_osclients SET "
                    + "PortalMountEnabled=@enabled, PortalMountTitle=@title, PortalMountRevision=@next"
                    + " WHERE Id=@id AND " + ActivePartition + " AND COALESCE(PortalMountRevision,'')=@revision")
                .AddInParameter("enabled", enabled ? 1 : 0).AddInParameter("title", title)
                .AddInParameter("next", next).AddInParameter("id", mount.Id)
                .AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork)
                .AddInParameter("revision", revision).ExecuteNonQuery();
            var actual = Find(key);
            if (affected != 1 || actual?.Revision != next)
                return new DosResult(0, null, "挂载配置变化，请回读当前状态。");
            MicroiEngine.QueueSysLog(new SysLogParam
            {
                OsClient = Owner,
                Type = "SaaS子系统",
                Title = enabled ? "启用主工作台入口" : "关闭主工作台入口",
                Content = $"操作人 {actorId}，子系统 {actual.OsClient}，版本 {next}"
            });
            return new DosResult(1, AdminProjection(actual));
        }

        internal static object ListFor(string sourceUserId)
        {
            if (!HasSchema() || !EnterpriseDirectoryRuntime.Installed()) return Array.Empty<object>();
            var memberRows = EnterpriseDirectoryStore.Master.FromSql(
                    $"SELECT s.OsClient,s.ClientName,s.PortalMountTitle,m.ExpiresTime FROM {Membership} m "
                    + $"INNER JOIN {DirectoryPolicy} p ON p.TargetOsClient=m.TargetOsClient"
                    + " AND p.RuntimeType=m.RuntimeType AND p.RuntimeNetwork=m.RuntimeNetwork"
                    + " INNER JOIN sys_osclients s ON s.OsClient=m.TargetOsClient"
                    + " AND s.OsClientType=m.RuntimeType AND s.OsClientNetwork=m.RuntimeNetwork"
                    + " WHERE m.SourceUserId=@user AND m.Enabled=1 AND m.IsDeleted=0"
                    + " AND p.Mode='Managed' AND p.IsDeleted=0 AND s.PortalMountEnabled=1 AND s.IsEnable=1"
                    + " AND (s.IsDeleted=0 OR s.IsDeleted IS NULL) AND LOWER(s.OsClient)<>@owner"
                    + " AND m.RuntimeType=@type AND m.RuntimeNetwork=@network ORDER BY s.OsClient")
                .AddInParameter("user", sourceUserId).AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("owner", Owner.ToLowerInvariant())
                .AddInParameter("network", OsClientDefault.OsClientNetwork).ToList<dynamic>();
            return memberRows.Select(row => JObject.FromObject((object)row))
                .Select(row => (Mount: row.ToObject<Mount>(), Deadline: row["ExpiresTime"]))
                .Where(row => ValidKey(row.Mount.Key)).GroupBy(row => row.Mount.Key)
                .Where(group => group.Count() == 1 && EnterpriseDirectoryPolicy
                    .IsDeadlineCurrent(group.Single().Deadline, DateTime.UtcNow, allowEmpty: true))
                .Select(group => group.Single().Mount)
                .Select(mount => new { mount.Key, mount.Title }).ToList();
        }

        private static async Task<MemberIdentity> TargetUser(Mount mount, string sourceUserId)
        {
            if (mount?.Enabled != true || string.IsNullOrEmpty(mount.Revision)) return null;
            var matches = EnterpriseDirectoryStore.Master.FromSql(
                    $"SELECT TargetUserId FROM {Membership} WHERE SourceUserId=@source AND TargetOsClient=@target "
                    + "AND Enabled=1 AND IsDeleted=0 AND RuntimeType=@type AND RuntimeNetwork=@network")
                .AddInParameter("source", sourceUserId).AddInParameter("target", mount.OsClient)
                .AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork).ToList<dynamic>();
            if (matches.Count != 1) return null;
            var targetId = JObject.FromObject((object)matches[0]).Value<string>("TargetUserId");
            var target = PasswordCredentialStateRuntime.ReadPrimary(mount.OsClient, targetId);
            var member = EnterpriseDirectoryRuntime.ManagedMember(mount.OsClient, target);
            var membershipId = member?.Value<string>("Id");
            if (member?.Value<string>("SourceUserId") != sourceUserId
                || string.IsNullOrEmpty(membershipId)
                || !EnterpriseDirectoryRuntime.AllowsSession(mount.OsClient, targetId, target))
                return null;
            // 保持既有 OnlyGet、菜单权限和目标端显示所用的用户投影，永远从目标库加载。
            await new SysUserLogic().GetSysUserOtherInfo(target, mount.OsClient).ConfigureAwait(false);
            SysUserLogic.SanitizeLoginProjection(target);
            return new MemberIdentity
            {
                MembershipId = membershipId,
                MembershipRevision = member.Value<long>("Revision"),
                Profile = target
            };
        }

        internal static async Task<DosResult> Open(CurrentToken source, string key)
        {
            var sessionId = DiyToken.GetLoginSessionId(source.Token);
            if (string.IsNullOrEmpty(sessionId) || !HasSchema()) return new DosResult(0, null, "主会话或挂载配置不可用。");
            var mount = Find(key);
            var sourceUserId = source.CurrentUser.Value<string>("Id");
            var target = await TargetUser(mount, sourceUserId).ConfigureAwait(false);
            if (target == null) return new DosResult(0, null, "没有可用的子系统成员权限。");

            // 短票据只有专用网关可使用。共享 Redis 只保存摘要键与会话引用，不复制主 DiyToken。
            var token = GrantPrefix + OpaqueTokenSecurity.NewOpaqueValue();
            var grant = new Grant
            {
                SourceUserId = sourceUserId,
                SourceSessionId = sessionId,
                TargetUserId = target.Profile.Value<string>("Id"),
                TargetKey = mount.Key,
                MembershipId = target.MembershipId,
                MembershipRevision = target.MembershipRevision,
                MountRevision = mount.Revision,
                MountId = mount.Id
            };
            if (!await Cache().StringSetAsync(GrantKey(token), JsonConvert.SerializeObject(grant), GrantLifetime,
                    when: When.NotExists).ConfigureAwait(false))
                return new DosResult(0, null, "暂时无法建立子系统会话。");
            return new DosResult(1, new
            {
                mount.Key, mount.OsClient, mount.Title, Grant = token,
                ExpiresIn = (int)GrantLifetime.TotalSeconds
            });
        }

        private static IDatabase Cache() => MicroiEngine.CacheTenant.Cache(Owner).GetIDatabase();

        private static string GrantKey(string token) => "Microi:" + Owner + ":SaasPortal:v1:"
            + OsClientDefault.OsClientType + ":" + OsClientDefault.OsClientNetwork + ":"
            + OpaqueTokenSecurity.HashOpaqueToken(token);

        internal static async Task<RequestIdentity> Resolve(string key, string token)
        {
            if (!ValidKey(key) || !ValidGrant(token)) return null;
            var value = await Cache().StringGetAsync(GrantKey(token)).ConfigureAwait(false);
            if (value.IsNullOrEmpty) return null;
            var grant = JsonConvert.DeserializeObject<Grant>(value.ToString());
            if (grant == null || grant.TargetKey != key) return null;
            var mount = Find(key, grant.MountId);
            if (mount?.Enabled != true || mount.Id != grant.MountId || mount.Revision != grant.MountRevision)
                return null;
            if (!await SourceSessionIsCurrent(grant).ConfigureAwait(false)) return null;
            var user = await TargetUser(mount, grant.SourceUserId).ConfigureAwait(false);
            // 旧票据在成员被移出、重新绑定或修改角色后失效，即使目标用户 Id 仍然相同。
            return user != null && user.Profile.Value<string>("Id") == grant.TargetUserId
                && user.MembershipId == grant.MembershipId && user.MembershipRevision == grant.MembershipRevision
                ? new RequestIdentity(grant.SourceUserId, mount.OsClient, user.Profile)
                : null;
        }

        private static async Task<bool> SourceSessionIsCurrent(Grant grant)
        {
            var cache = MicroiEngine.CacheTenant.Cache(Owner);
            var current = await cache.GetAsync<CurrentToken>(
                LoginSessionCacheKeys.User(Owner, grant.SourceUserId)).ConfigureAwait(false);
            if (current?.CurrentUser?.Value<string>("Id") != grant.SourceUserId) return false;
            var next = current.Tokens?.Where(item => item != null
                    && DiyToken.GetLoginSessionId(item.Token) == grant.SourceSessionId
                    && DiyToken.GetActiveCachedTokenEntry(current, item.Token) != null)
                .OrderByDescending(item => item.UpdateTime).FirstOrDefault();
            if (next == null) return false;
            var jwt = new JwtSecurityTokenHandler().ReadJwtToken(next.Token);
            var clientType = jwt.Claims.FirstOrDefault(claim => claim.Type == "ClientType")?.Value;
            return string.Equals(clientType, "PC", StringComparison.OrdinalIgnoreCase)
                && jwt.ValidTo > DateTime.UtcNow
                && DateTime.Now - next.UpdateTime <= DiyToken.ResolveClientTokenLifetime(OsClientExtend.GetClient(Owner), clientType)
                && PasswordCredentialStateRuntime.AllowsSession(Owner, grant.SourceUserId, jwt.Claims);
        }
    }
}
