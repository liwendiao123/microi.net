using System;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;

namespace Microi.net
{
    public partial class V8Method
    {
        private static readonly TimeSpan EnterpriseSwitchLifetime = TimeSpan.FromSeconds(60);

        private sealed class EnterpriseSwitchException : InvalidOperationException
        {
            public EnterpriseSwitchException(string message) : base(message) { }
        }

        /// <summary>在 SaaS 登记的 HTTP(S) 入口之间使用短期授权码、PKCE S256 和 DiyToken 建立目标会话。</summary>
        public DosResult EnterpriseDirectorySessionAtom(dynamic input)
        {
            var trusted = RequireTrustedApiEngine(EnterpriseDirectoryPolicy.SessionKey);
            if (trusted != null) return trusted;
            try
            {
                var request = ParseEnterpriseDirectoryRequest((object)input);
                var action = request.Value<string>("Action");
                if (action == "Begin" || action == "Redeem")
                    return CompleteEnterpriseSwitchStep(action, request);
                var denied = ResolveTrustedManagedCurrentUser(EnterpriseDirectoryPolicy.SessionKey, true, 0,
                    out var tenant, out var actor);
                if (denied != null) return denied;
                if (!EnterpriseDirectoryRuntime.Installed()) return new DosResult(1, new { Systems = new object[0] });
                var primary = PasswordCredentialStateRuntime.ReadPrimary(tenant, actor.Value<string>("Id"));
                var current = DiyToken.GetCurrentToken(false).GetAwaiter().GetResult();
                if (current?.CurrentUser?.Value<string>("Id") != actor.Value<string>("Id")
                    || current.OsClient != tenant || UserAccessKeySecurity.IsSession(actor))
                    return new DosResult(1001, null, "请使用个人登录会话切换系统。");
                var member = EnterpriseDirectoryRuntime.ManagedMember(tenant, primary);
                var sourceId = tenant == OsClientDefault.OsClient ? primary.Value<string>("Id") : member?.Value<string>("SourceUserId");
                if (string.IsNullOrEmpty(sourceId)) return new DosResult(1, new { Systems = new object[0] });
                if (action == "Authorize")
                {
                    var grant = ReadEnterpriseSwitchGrant("authorize", request, "Source", tenant);
                    if (grant.Value<string>("SourceId") != sourceId || grant.Value<string>("SourceUserId") != primary.Value<string>("Id"))
                        throw new EnterpriseSwitchException("企业身份与授权请求不匹配，请返回原系统重新发起。");
                    RequireCurrentEnterpriseSwitch(grant);
                    ConsumeEnterpriseSwitchGrant("authorize", request);
                    return CreateEnterpriseSwitchGrant("redeem", grant, grant.Value<string>("DestinationUrl"));
                }
                var candidates = EnterpriseDirectoryStore.Master.FromSql(
                    "SELECT TargetOsClient,TargetUserId FROM " + EnterpriseDirectoryStore.Prefix
                    + "membership WHERE SourceUserId=@source AND Enabled=1 AND IsDeleted=0 "
                    + "AND RuntimeType=@type AND RuntimeNetwork=@network")
                    .AddInParameter("source", sourceId).AddInParameter("type", OsClientDefault.OsClientType)
                    .AddInParameter("network", OsClientDefault.OsClientNetwork).ToList<dynamic>();
                var systems = new JArray();
                foreach (var candidate in candidates)
                {
                    var item = JObject.FromObject((object)candidate);
                    var target = item.Value<string>("TargetOsClient");
                    if (CanOfferEnterpriseSwitchTarget(target, item.Value<string>("TargetUserId")))
                        systems.Add(new JObject { ["OsClient"] = target, ["Current"] = target == tenant });
                }
                if (action == "Systems") return new DosResult(1, new { Systems = systems });
                if (action != "Switch") return new DosResult(0, null, "不支持的系统切换操作。");
                var destination = request.Value<string>("Target");
                if (destination == tenant || !systems.OfType<JObject>().Any(system => system.Value<string>("OsClient") == destination))
                    return new DosResult(0, null, "没有目标系统的有效成员资格，或目录尚未同步完成。");
                var sourceUrl = EnterpriseSwitchAddress(tenant);
                var destinationUrl = EnterpriseSwitchAddress(destination);
                RequireEnterpriseSwitchOrigin(sourceUrl);
                if (SameEnterpriseSwitchOrigin(sourceUrl, destinationUrl))
                    throw new EnterpriseSwitchException("请在 SaaS 引擎为两个系统登记不同的访问来源，例如同一 IP 的不同端口。");
                var switchGrant = new JObject
                {
                    ["Source"] = tenant, ["Destination"] = destination, ["SourceId"] = sourceId,
                    ["SourceUserId"] = primary.Value<string>("Id"), ["SourceCredential"] = PasswordCredentialStateRuntime.CredentialFingerprint(primary),
                    ["SourceUrl"] = sourceUrl.AbsoluteUri, ["DestinationUrl"] = destinationUrl.AbsoluteUri
                };
                return CreateEnterpriseSwitchGrant("begin", switchGrant, destinationUrl.AbsoluteUri);
            }
            catch (EnterpriseSwitchException failure)
            {
                return new DosResult(0, null, failure.Message);
            }
            catch (Exception)
            {
                return new DosResult(0, null, "系统切换未完成，请核对当前成员资格和目录同步状态。");
            }
        }

        private static bool CanOfferEnterpriseSwitchTarget(string target, string userId)
        {
            try
            {
                if (EnterpriseDirectoryRuntime.Policy(target)?.Value<string>("Mode") != "Managed") return false;
                EnterpriseSwitchAddress(target);
                var local = PasswordCredentialStateRuntime.ReadPrimary(target, userId);
                return PasswordResetSecurity.IsResettable(local)
                    && EnterpriseDirectoryRuntime.AllowsSession(target, userId, local);
            }
            catch
            {
                return false;
            }
        }

        private static Uri EnterpriseSwitchAddress(string tenant)
        {
            ValidateEnterpriseDirectoryTarget(OsClientDefault.OsClient, tenant);
            var values = EnterpriseDirectoryStore.Master.FromSql(
                "SELECT DomainName FROM sys_osclients WHERE OsClient=@tenant AND OsClientType=@type AND OsClientNetwork=@network "
                + "AND IsEnable=1 AND (IsDeleted=0 OR IsDeleted IS NULL)")
                .AddInParameter("tenant", tenant).AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork).ToList<dynamic>();
            if (values.Count != 1) throw new EnterpriseSwitchException("系统访问地址登记无效，请在 SaaS 引擎核对当前运行分区。");
            return ParseEnterpriseSwitchAddress(JObject.FromObject((object)values[0]).Value<string>("DomainName"));
        }

        internal static Uri ParseEnterpriseSwitchAddress(string value)
        {
            var address = (value ?? "").Trim();
            var implicitScheme = !address.Contains("://");
            if (address.Length == 0 || Regex.IsMatch(address, @"[\s\\?#]")
                || !Uri.TryCreate(implicitScheme ? "https://" + address : address, UriKind.Absolute, out var uri)
                || !uri.IsWellFormedOriginalString() || uri.Port < 1
                || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)
                || uri.HostNameType is not (UriHostNameType.Dns or UriHostNameType.IPv4 or UriHostNameType.IPv6)
                || uri.UserInfo.Length != 0)
                throw new EnterpriseSwitchException("请在 SaaS 引擎登记有效的系统访问地址，支持 HTTP、HTTPS 或 IP:端口。");

            // 裸域名沿用 HTTPS。旧版 SaaS 登记的裸 IP 按 HTTP 解析，显式协议始终优先。
            if (implicitScheme && uri.HostNameType is UriHostNameType.IPv4 or UriHostNameType.IPv6)
                return new Uri("http://" + address, UriKind.Absolute);
            return uri;
        }

        private static bool SameEnterpriseSwitchOrigin(Uri first, Uri second) =>
            first.Scheme == second.Scheme && first.Port == second.Port
            && string.Equals(first.IdnHost, second.IdnHost, StringComparison.OrdinalIgnoreCase);

        internal static bool MatchesEnterpriseSwitchOrigin(Uri address, string origin) =>
            !string.IsNullOrEmpty(origin)
            && Regex.IsMatch(origin, @"\Ahttps?://[^/\\?#@\s,]+\z", RegexOptions.IgnoreCase)
            && Uri.TryCreate(origin, UriKind.Absolute, out var requestOrigin)
            && SameEnterpriseSwitchOrigin(address, requestOrigin);

        private static void RequireEnterpriseSwitchOrigin(Uri address)
        {
            var context = DiyHttpContext.Current;
            if (context == null || context.Request.Method != "POST"
                || !MatchesEnterpriseSwitchOrigin(address, context.Request.Headers["Origin"].ToString()))
                throw new EnterpriseSwitchException("当前站点与 SaaS 登记的访问来源不一致，请从登记地址打开系统。");
            context.Response.Headers["Cache-Control"] = "no-store";
        }

        private static IDatabase EnterpriseSwitchCache() => MicroiEngine.CacheTenant.Cache(OsClientDefault.OsClient).GetIDatabase();

        private static string EnterpriseSwitchKey(string stage, string code) =>
            $"Microi:{OsClientDefault.OsClient}:EnterpriseSwitch:{OsClientDefault.OsClientType}:{OsClientDefault.OsClientNetwork}:{stage}:{OpaqueTokenSecurity.HashOpaqueToken(code)}";

        private static bool IsEnterpriseSwitchValue(string value) =>
            value != null && value.Length == 43 && Regex.IsMatch(value, @"\A[A-Za-z0-9_-]{43}\z");

        internal static bool MatchesEnterpriseSwitchChallenge(string verifier, string challenge)
        {
            if (!IsEnterpriseSwitchValue(verifier) || !IsEnterpriseSwitchValue(challenge)) return false;
            using var hash = SHA256.Create();
            var derived = Convert.ToBase64String(hash.ComputeHash(Encoding.ASCII.GetBytes(verifier)))
                .TrimEnd('=').Replace('+', '-').Replace('/', '_');
            return OpaqueTokenSecurity.FixedEquals(derived, challenge);
        }

        private static DosResult CreateEnterpriseSwitchGrant(string stage, JObject grant, string url)
        {
            var code = OpaqueTokenSecurity.NewOpaqueValue();
            if (!EnterpriseSwitchCache().StringSet(EnterpriseSwitchKey(stage, code),
                grant.ToString(Formatting.None), EnterpriseSwitchLifetime, When.NotExists))
                throw new InvalidOperationException("一次性授权码签发失败。");
            return new DosResult(1, new { Stage = stage, Url = url, Code = code, State = grant.Value<string>("State") });
        }

        private static JObject ReadEnterpriseSwitchGrant(string stage, JObject request, string tenantField, string tenant)
        {
            var code = request.Value<string>("Code");
            if (!IsEnterpriseSwitchValue(code)) throw new EnterpriseSwitchException("授权码格式无效，请返回原系统重新发起。");
            var value = EnterpriseSwitchCache().StringGet(EnterpriseSwitchKey(stage, code));
            if (value.IsNullOrEmpty) throw new EnterpriseSwitchException("授权码已过期或已使用，请返回原系统重新发起。");
            var grant = JObject.Parse(value.ToString());
            var address = EnterpriseSwitchAddress(tenant);
            RequireEnterpriseSwitchOrigin(address);
            if (grant.Value<string>(tenantField) != tenant || grant.Value<string>(tenantField + "Url") != address.AbsoluteUri)
                throw new EnterpriseSwitchException("授权码与当前系统不匹配，请返回原系统重新发起。");
            return grant;
        }

        private static void ConsumeEnterpriseSwitchGrant(string stage, JObject request)
        {
            // 先核对域名与 PKCE，再由 Redis 原子领取。同一授权码在并发或多节点下只允许消费一次。
            if (EnterpriseSwitchCache().StringGetDelete(EnterpriseSwitchKey(stage, request.Value<string>("Code"))).IsNullOrEmpty)
                throw new EnterpriseSwitchException("授权码已过期或已使用，请返回原系统重新发起。");
        }

        private static JObject RequireCurrentEnterpriseSwitch(JObject grant)
        {
            var source = grant.Value<string>("Source");
            var destination = grant.Value<string>("Destination");
            var sourceId = grant.Value<string>("SourceId");
            var sourceUserId = grant.Value<string>("SourceUserId");
            var sourceUser = PasswordCredentialStateRuntime.ReadPrimary(source, sourceUserId);
            var currentSourceId = source == OsClientDefault.OsClient ? sourceUserId
                : EnterpriseDirectoryRuntime.ManagedMember(source, sourceUser)?.Value<string>("SourceUserId");
            if (currentSourceId != sourceId || !EnterpriseDirectoryRuntime.AllowsSession(source, sourceUserId, sourceUser)
                || !OpaqueTokenSecurity.FixedEquals(grant.Value<string>("SourceCredential"), PasswordCredentialStateRuntime.CredentialFingerprint(sourceUser))
                || EnterpriseSwitchAddress(source).AbsoluteUri != grant.Value<string>("SourceUrl")
                || EnterpriseSwitchAddress(destination).AbsoluteUri != grant.Value<string>("DestinationUrl")
                || EnterpriseDirectoryRuntime.Policy(destination)?.Value<string>("Mode") != "Managed")
                throw new InvalidOperationException("原会话身份或系统授权已变化。");
            var matches = EnterpriseDirectoryStore.Master.FromSql(
                "SELECT TargetUserId FROM " + EnterpriseDirectoryStore.Prefix
                + "membership WHERE SourceUserId=@source AND TargetOsClient=@target AND RuntimeType=@type "
                + "AND RuntimeNetwork=@network AND Enabled=1 AND IsDeleted=0")
                .AddInParameter("source", sourceId).AddInParameter("target", destination)
                .AddInParameter("type", OsClientDefault.OsClientType).AddInParameter("network", OsClientDefault.OsClientNetwork)
                .ToList<dynamic>();
            if (matches.Count != 1) throw new InvalidOperationException("目标成员资格无效。");
            var targetId = JObject.FromObject((object)matches[0]).Value<string>("TargetUserId");
            var user = PasswordCredentialStateRuntime.ReadPrimary(destination, targetId);
            if (!EnterpriseDirectoryRuntime.AllowsSession(destination, targetId, user))
                throw new InvalidOperationException("目标系统成员资格或目录同步状态已变化。");
            return user;
        }

        private static DosResult CompleteEnterpriseSwitchStep(string action, JObject request)
        {
            var tenant = V8TenantContext.Current.OsClient;
            var state = request.Value<string>("State");
            if (!IsEnterpriseSwitchValue(state)) throw new InvalidOperationException("授权状态无效。");
            var stage = action == "Begin" ? "begin" : "redeem";
            var grant = ReadEnterpriseSwitchGrant(stage, request, "Destination", tenant);
            if (action == "Begin")
            {
                var challenge = request.Value<string>("Challenge");
                if (!IsEnterpriseSwitchValue(challenge)) throw new InvalidOperationException("PKCE 参数无效。");
                ConsumeEnterpriseSwitchGrant(stage, request);
                grant["State"] = state;
                grant["Challenge"] = challenge;
                return CreateEnterpriseSwitchGrant("authorize", grant, grant.Value<string>("SourceUrl"));
            }
            if (!OpaqueTokenSecurity.FixedEquals(state, grant.Value<string>("State"))
                || !MatchesEnterpriseSwitchChallenge(request.Value<string>("Verifier"), grant.Value<string>("Challenge")))
                throw new InvalidOperationException("授权码与发起请求不匹配。");
            var user = RequireCurrentEnterpriseSwitch(grant);
            ConsumeEnterpriseSwitchGrant(stage, request);
            PopulateEnterpriseSessionProjection(user, tenant);
            var issued = new DiyToken().GetAccessToken(new DiyTokenParam
            {
                OsClient = tenant, CurrentUser = user, _ClientType = "PC",
                Did = DiyHttpContext.Current.Request.Headers["did"].ToString()
            }).GetAwaiter().GetResult();
            if (issued.Code != 1) return new DosResult(issued.Code, null, issued.Msg) { DataAppend = issued.DataAppend };
            return new DosResult(1, new { OsClient = tenant, Token = issued.Data.Token });
        }

        private static void PopulateEnterpriseSessionProjection(JObject user, string tenant)
        {
            new SysUserLogic().GetSysUserOtherInfo(user, tenant).GetAwaiter().GetResult();
            SysUserLogic.SanitizeLoginProjection(user);
        }
    }
}
