using System;
using System.Linq;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>同一部署内从本人有效会话切换到明确授权的系统；不向URL传递凭据。</summary>
        public DosResult EnterpriseDirectorySessionAtom(dynamic input)
        {
            var denied = ResolveTrustedManagedCurrentUser(EnterpriseDirectoryPolicy.SessionKey, true, 0,
                out var tenant, out var actor);
            if (denied != null) return denied;
            try
            {
                var request = ParseEnterpriseDirectoryRequest((object)input);
                if (!EnterpriseDirectoryRuntime.Installed()) return new DosResult(1, new { Systems = new object[0] });
                var primary = PasswordCredentialStateRuntime.ReadPrimary(tenant, actor.Value<string>("Id"));
                var current = DiyToken.GetCurrentToken(false).GetAwaiter().GetResult();
                if (current?.CurrentUser?.Value<string>("Id") != actor.Value<string>("Id")
                    || current.OsClient != tenant) return new DosResult(1001, null, "当前登录已失效。");
                var member = EnterpriseDirectoryRuntime.ManagedMember(tenant, primary);
                var sourceId = tenant == OsClientDefault.OsClient ? primary.Value<string>("Id") : member?.Value<string>("SourceUserId");
                if (string.IsNullOrEmpty(sourceId)) return new DosResult(1, new { Systems = new object[0] });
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
                    ValidateEnterpriseDirectoryTarget(OsClientDefault.OsClient, target);
                    var local = PasswordCredentialStateRuntime.ReadPrimary(target, item.Value<string>("TargetUserId"));
                    if (EnterpriseDirectoryRuntime.Policy(target)?.Value<string>("Mode") == "Managed"
                        && EnterpriseDirectoryRuntime.AllowsSession(target, item.Value<string>("TargetUserId"), local))
                        systems.Add(new JObject { ["OsClient"] = target, ["Current"] = target == tenant });
                }
                if (request.Value<string>("Action") == "Systems") return new DosResult(1, new { Systems = systems });
                if (request.Value<string>("Action") != "Switch") return new DosResult(0, null, "不支持的系统切换操作。");
                var destination = request.Value<string>("Target");
                if (!systems.OfType<JObject>().Any(system => system.Value<string>("OsClient") == destination))
                    return new DosResult(0, null, "没有目标系统的有效成员资格，或目录尚未同步完成。");
                var targetMember = EnterpriseDirectoryStore.Master.FromSql(
                    "SELECT TargetUserId FROM " + EnterpriseDirectoryStore.Prefix
                    + "membership WHERE SourceUserId=@source AND TargetOsClient=@target AND RuntimeType=@type "
                    + "AND RuntimeNetwork=@network AND Enabled=1 AND IsDeleted=0")
                    .AddInParameter("source", sourceId).AddInParameter("target", destination)
                    .AddInParameter("type", OsClientDefault.OsClientType).AddInParameter("network", OsClientDefault.OsClientNetwork)
                    .First<dynamic>();
                var targetId = JObject.FromObject((object)targetMember).Value<string>("TargetUserId");
                var user = PasswordCredentialStateRuntime.ReadPrimary(destination, targetId);
                PopulateEnterpriseSessionProjection(user, destination);
                // 仍由原有DiyToken签发目标会话，成员资格、密码状态和权限在签发锁内再次复核。
                var issued = new DiyToken().GetAccessToken(new DiyTokenParam
                {
                    OsClient = destination, CurrentUser = user, _ClientType = "PC",
                    Did = DiyHttpContext.Current?.Request.Headers["did"].ToString()
                }).GetAwaiter().GetResult();
                if (issued.Code != 1) return new DosResult(issued.Code, null, issued.Msg) { DataAppend = issued.DataAppend };
                return new DosResult(1, new { OsClient = destination, Token = issued.Data.Token });
            }
            catch (Exception)
            {
                return new DosResult(0, null, "系统切换未完成，请核对当前成员资格和目录同步状态。");
            }
        }

        private static void PopulateEnterpriseSessionProjection(JObject user, string tenant)
        {
            new SysUserLogic().GetSysUserOtherInfo(user, tenant).GetAwaiter().GetResult();
            SysUserLogic.SanitizeLoginProjection(user);
        }
    }
}
