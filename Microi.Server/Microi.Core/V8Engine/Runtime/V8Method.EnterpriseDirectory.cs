using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Data;
using System.Linq;
using System.IO;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;
using Dos.Common;
using Dos.ORM;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        private static readonly ConditionalWeakTable<DbSession, ConcurrentDictionary<string, (DateTime Expires, string[] Fields)>> EnterpriseColumns =
            new ConditionalWeakTable<DbSession, ConcurrentDictionary<string, (DateTime, string[])>>();
        private static readonly ConditionalWeakTable<DbSession, EnterpriseDatabaseIdentity> EnterpriseDatabases =
            new ConditionalWeakTable<DbSession, EnterpriseDatabaseIdentity>();
        private sealed class EnterpriseDatabaseIdentity
        {
            internal string Hash;
        }
        internal static JObject ParseEnterpriseDirectoryRequest(object input)
        {
            if (!(input is string json)) return JsonHelper.ToJObject(input) ?? new JObject();
            if (json.Length > 16777216) throw new ArgumentException("目录请求超过安全范围。");
            // Jint嵌套对象不能用CLR反射序列化；固定接口显式传JSON文本，并保留日期样式名称的字符串类型。
            using var reader = new JsonTextReader(new StringReader(json)) { DateParseHandling = DateParseHandling.None };
            return JObject.Load(reader);
        }
        /// <summary>固定企业目录接口的可信跨租户原子；目标来自当前分区登记及持久纳管策略。</summary>
        public DosResult EnterpriseDirectoryAtom(dynamic input)
        {
            var engineKey = V8TenantContext.Current?.ApiEngineKey;
            if (engineKey != EnterpriseDirectoryPolicy.EngineKey && engineKey != EnterpriseDirectoryPolicy.WorkerKey)
                return new DosResult(0, null, "企业目录原子只能由官方目录接口调用。");
            var hashInput = ParseEnterpriseDirectoryRequest((object)input);
            if (hashInput?.Value<string>("Action") == "Hash")
            {
                if ((hashInput["Value"]?.ToString(Formatting.None).Length ?? 0) > 16777216)
                    return new DosResult(0, null, "目录摘要输入超过安全范围。");
                return new DosResult(1, EnterpriseDirectoryPolicy.Hash(hashInput["Value"]));
            }
            var denied = ResolveTrustedManagedCurrentUser(engineKey, true, 0, out var owner, out var actor);
            if (denied != null) return denied;
            var background = V8TrustedExecutionContext.CurrentBackgroundTask;
            if (background != null)
            {
                var backgroundDenied = RequireTrustedBackgroundTask(new JObject
                {
                    ["BackgroundTaskId"] = background["Id"]?.DeepClone(),
                    ["FencingToken"] = background["FencingToken"]?.DeepClone()
                }, owner, out _);
                if (backgroundDenied != null) return backgroundDenied;
            }
            try
            {
                var request = hashInput;
                var action = request.Value<string>("Action");
                var master = string.Equals(owner, OsClientDefault.OsClient, StringComparison.OrdinalIgnoreCase);
                var administrator = PlatformAdministratorSecurity.IsCurrentPlatformAdministrator(owner, actor);
                if (action == "Actor")
                    return new DosResult(1, new
                    {
                        Protocol = EnterpriseDirectoryPolicy.Protocol,
                        Owner = owner,
                        ActorId = actor.Value<string>("Id"),
                        IsMaster = master,
                        Administrator = administrator,
                        Installed = EnterpriseDirectoryStore.Installed(EnterpriseDirectoryStore.Master),
                        RuntimeType = OsClientDefault.OsClientType,
                        RuntimeNetwork = OsClientDefault.OsClientNetwork,
                        LifecycleVersion = 2,
                        DirectoryPaging = 1,
                        BackgroundTaskId = V8TrustedExecutionContext.CurrentBackgroundTask?.Value<string>("Id")
                    });
                if (!master || !administrator || UserAccessKeySecurity.IsSession(actor))
                    return new DosResult(0, null, "只有当前部署主租户的有效管理员可以管理企业目录。");
                if (action == "Tenants")
                    return new DosResult(1, ReadEnterpriseDirectoryTenants(owner));
                if (action == "ReadStore")
                    return new DosResult(1, EnterpriseDirectoryStore.Read(request.Value<string>("Kind"), request.Value<string>("Id")));
                if (action == "ListStore")
                    return new DosResult(1, EnterpriseDirectoryStore.List(request.Value<string>("Kind"),
                        request["Filters"] as JObject, request.Value<int?>("Page") ?? 1, request.Value<int?>("Take") ?? 100));
                if (action == "CasStore")
                    return new DosResult(1, EnterpriseDirectoryStore.Cas(request.Value<string>("Kind"),
                        request.Value<string>("Id"), request.Value<long?>("ExpectedRevision") ?? 0, request["Values"] as JObject,
                        request["Admission"] as JObject));
                if (action == "Hash")
                    return new DosResult(1, EnterpriseDirectoryPolicy.Hash(request["Value"]));
                if (action == "EnsureWorker")
                    return EnsureEnterpriseDirectoryWorker(owner, actor);
                if (action == "QueuePreparation")
                    return QueueEnterprisePreparation(owner, actor, request);
                if (action == "WorkerContext")
                {
                    var trustedTask = V8TrustedExecutionContext.CurrentBackgroundTask;
                    if (engineKey != EnterpriseDirectoryPolicy.WorkerKey || trustedTask == null)
                        return new DosResult(0, null, "目录工作器需要真实持久后台上下文。");
                    var check = RequireTrustedBackgroundTask(new JObject
                    {
                        ["BackgroundTaskId"] = trustedTask["Id"]?.DeepClone(),
                        ["FencingToken"] = trustedTask["FencingToken"]?.DeepClone()
                    }, owner, out _);
                    return check ?? new DosResult(1, new
                    {
                        TaskId = trustedTask.Value<string>("Id"),
                        Fence = trustedTask.Value<long>("FencingToken")
                    });
                }
                var target = EnterpriseDirectoryPolicy.Identifier(request.Value<string>("Target"), "目标系统");
                ValidateEnterpriseDirectoryTarget(owner, target);
                if (action == "Browse")
                    return new DosResult(1, EnterpriseDirectoryStore.Browse(EnterpriseDirectoryStore.Master,
                        request.Value<string>("Kind"), target, request.Value<int?>("Page") ?? 1, request.Value<string>("Search")));
                if (action == "ReadRows")
                    return new DosResult(1, ReadEnterpriseDirectoryRows(target, request.Value<string>("Kind"),
                        request.Value<int?>("Page") ?? 1, request.Value<int?>("Take") ?? 100, request.Value<string>("Search"),
                        request.Value<bool?>("Picker") == true, request["Departments"] as JArray));
                if (action == "ReadRow")
                    return new DosResult(1, ReadEnterpriseDirectoryRow(target, request.Value<string>("Kind"), request.Value<string>("Id")));
                if (action == "ReadForEdit")
                    return new DosResult(1, ReadEnterpriseDirectoryEdit(owner, target, request));
                if (action == "ApplyRow" || action == "ApplyMembership")
                    return new DosResult(1, ApplyEnterpriseDirectoryRow(owner, target, actor, request));
                if (action == "RoleCatalog")
                    return new DosResult(1, ReadEnterpriseRoleCatalog(target));
                if (action == "AdoptionReadiness")
                    return new DosResult(1, EnterpriseAdoptionReadiness(target));
                if (action == "ExitReadiness")
                    return new DosResult(1, EnterpriseExitReadiness(target));
                if (action == "ProcessExitBatch")
                    return new DosResult(1, ProcessEnterpriseExitBatch(target, request));
                if (action == "RemoveMember")
                    return new DosResult(1, RemoveEnterpriseMember(target, request));
                if (action == "StageIndependentCredential")
                    return StageEnterpriseIndependentCredential(target, request);
                if (action == "RevokeManagedSessions")
                {
                    var policy = EnterpriseDirectoryRuntime.Policy(target);
                    if (policy?.Value<string>("Mode") != "Detaching") throw new InvalidOperationException("请先冻结退出纳管状态。");
                    foreach (var member in ReadEnterpriseMemberships(target))
                    {
                        var revoked = OnlineTerminalService.RevokeUserSessionsFromTrustedHostAsync(target,
                            member.Value<string>("TargetUserId"), "系统退出统一管理，请使用已准备的独立登录方式")
                            .GetAwaiter().GetResult();
                        if (revoked.Code != 1) throw new InvalidOperationException("部分会话撤销尚未确认，请继续恢复退出任务。");
                    }
                    return new DosResult(1);
                }
                return new DosResult(0, null, "企业目录动作不受支持。");
            }
            catch (Exception error)
            {
                if (error is ArgumentException || error is InvalidOperationException)
                    return new DosResult(0, null, error.Message);
                return new DosResult(0, new { ErrorType = error.GetType().Name }, "企业目录操作失败，请检查安装状态或稍后重试。");
            }
        }

        private static JArray ReadEnterpriseDirectoryTenants(string owner)
        {
            var rows = EnterpriseDirectoryStore.Master.FromSql(
                "SELECT Id,OsClient,OsClientType,OsClientNetwork FROM sys_osclients "
                + "WHERE IsEnable=1 AND (IsDeleted=0 OR IsDeleted IS NULL) AND OsClientType=@type AND OsClientNetwork=@network ORDER BY OsClient")
                .AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork).ToList<dynamic>();
            return new JArray(rows.Select(row => JObject.FromObject((object)row))
                .Where(row => !string.Equals(row.Value<string>("OsClient"), owner, StringComparison.OrdinalIgnoreCase))
                .Select(row => new JObject
                {
                    ["Id"] = row["Id"], ["OsClient"] = row["OsClient"],
                    ["OsClientType"] = row["OsClientType"], ["OsClientNetwork"] = row["OsClientNetwork"]
                }));
        }

        private static void ValidateEnterpriseDirectoryTarget(string owner, string target)
        {
            if (string.Equals(owner, target, StringComparison.OrdinalIgnoreCase)) return;
            var count = EnterpriseDirectoryStore.Master.FromSql(
                "SELECT COUNT(*) FROM sys_osclients WHERE OsClient=@target AND OsClientType=@type AND OsClientNetwork=@network "
                + "AND IsEnable=1 AND (IsDeleted=0 OR IsDeleted IS NULL)")
                .AddInParameter("target", target).AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork).ToScalar<int>();
            if (count != 1) throw new InvalidOperationException("目标系统不在当前运行分区的唯一有效登记范围。");
            if (EnterprisePhysicalDatabaseIdentity(EnterpriseDirectoryStore.Master)
                == EnterprisePhysicalDatabaseIdentity(OsClientExtend.GetClient(target).Db))
                throw new InvalidOperationException("目标与主租户指向同一物理数据库，不能作为独立系统纳管。");
        }

        private static string EnterprisePhysicalDatabaseIdentity(DbSession database) =>
            EnterpriseDatabases.GetValue(database, current =>
            {
                var provider = current.Db.DbProvider.DatabaseType;
                var sql = provider switch
                {
                    DatabaseType.MySql => "SELECT CONCAT(@@hostname,':',@@port,':',DATABASE())",
                    DatabaseType.SqlServer => "SELECT CONCAT(CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')),':',DB_NAME())",
                    DatabaseType.SqlServer9 => "SELECT CONCAT(CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')),':',DB_NAME())",
                    DatabaseType.PostgreSql => "SELECT CONCAT(inet_server_addr(),':',inet_server_port(),':',current_database())",
                    DatabaseType.Oracle => "SELECT SYS_CONTEXT('USERENV','SERVER_HOST')||':'||SYS_CONTEXT('USERENV','DB_NAME')||':'||SYS_CONTEXT('USERENV','CURRENT_SCHEMA') FROM DUAL",
                    _ => throw new InvalidOperationException("当前数据库提供商尚未支持独立目录纳管身份核对。")
                };
                var identity = current.FromSql(sql).ToScalar<string>();
                if (string.IsNullOrWhiteSpace(identity)) throw new InvalidOperationException("无法核对目标数据库身份。");
                return new EnterpriseDatabaseIdentity { Hash = EnterpriseDirectoryPolicy.Hash(new JArray(provider.ToString(), identity)) };
            }).Hash;

        private static string[] EnterpriseDirectoryReadFields(string kind, DbSession database)
        {
            var table = EnterpriseDirectoryPolicy.Table(kind);
            var cache = EnterpriseColumns.GetOrCreateValue(database);
            if (cache.TryGetValue(kind, out var cached) && cached.Expires > DateTime.UtcNow) return cached.Fields;
            var candidates = kind switch
            {
                "User" => new[] { "Id", "Account", "Name", "Email", "Phone", "Avatar", "HeadImgUrl", "State", "DeptId", "DeptName", "DeptIds", "Jobs", "RoleIds", "Level", "IsDeleted", "EnterpriseDirectoryOnly", "PwdRevision" },
                "Department" => new[] { "Id", "Name", "ParentId", "Code", "Sort", "State", "IsDeleted" },
                "Job" => new[] { "Id", "JobName", "JobLevel", "Depts", "IsDeleted" },
                _ => new[] { "Id", "Name", "Remark", "BaseLimit", "Level", "DeptIds", "IsDeleted" }
            };
            var fields = candidates.Where(field => database.ColumnExists(table, field)).ToArray();
            cache[kind] = (DateTime.UtcNow.AddSeconds(15), fields);
            return fields;
        }

        private static JArray ReadEnterpriseDirectoryRows(string target, string kind, int page, int take, string search, bool picker = false, JArray departments = null)
        {
            var database = OsClientExtend.GetClient(target).Db;
            var table = EnterpriseDirectoryPolicy.Table(kind);
            var fields = EnterpriseDirectoryReadFields(kind, database);
            if (fields.Length == 0) throw new InvalidOperationException("目标目录结构尚未安装。");
            page = Math.Max(1, page);
            take = Math.Min(100, Math.Max(1, take));
            var searchFields = fields.Intersect(new[] { "Name", "Account", "JobName", "DeptName", "Code", "Phone", "Email" }).ToArray();
            var keyword = (search ?? "").Trim();
            if (keyword.Length > 100) throw new ArgumentException("搜索词不能超过 100 个字符。");
            var searching = keyword.Length != 0 && searchFields.Length > 0;
            var filter = searching
                ? " AND (" + string.Join(" OR ", searchFields.Select(field => "LOWER(" + field + ") LIKE @search ESCAPE '!'")) + ")"
                : "";
            // 选人只发送显示与授权判断所需列，部门列表只接受参数化的稳定 Id。
            var ids = Array.Empty<string>();
            if (picker && kind == "User")
            {
                if (departments?.Count > 900) throw new ArgumentException("组织范围过大，请分批选择。");
                ids = departments?.Select(item => EnterpriseDirectoryPolicy.Identifier(item.ToString(), "组织")).Distinct().ToArray() ?? ids;
                if (ids.Length > 0) filter += " AND DeptId IN (" + string.Join(",", ids.Select((_, i) => "@dept" + i)) + ")";
                filter += " AND State=1 AND Account IS NOT NULL AND TRIM(Account)<>'' AND LOWER(TRIM(Account))<>'admin'";
                fields = fields.Intersect(new[] { "Id", "Account", "Name", "State", "DeptId", "DeptName", "Level" }).ToArray();
            }
            var command = database.FromSql("SELECT " + string.Join(",", fields) + " FROM " + table
                + " WHERE (IsDeleted=0 OR IsDeleted IS NULL)" + filter + " ORDER BY Id"
                + EnterpriseDirectoryStore.Pagination(database, page, take));
            if (searching)
                command.AddInParameter("search", "%" + keyword.ToLowerInvariant().Replace("!", "!!").Replace("%", "!%").Replace("_", "!_").Replace("[", "![") + "%");
            return JArray.FromObject(command.ToList<dynamic>());
        }

        private static JObject ReadEnterpriseDirectoryRow(string target, string kind, string id)
        {
            EnterpriseDirectoryPolicy.Identifier(id, "目录记录");
            var database = OsClientExtend.GetClient(target).Db;
            var row = database.FromSql("SELECT " + string.Join(",", EnterpriseDirectoryReadFields(kind, database))
                + " FROM " + EnterpriseDirectoryPolicy.Table(kind) + " WHERE Id=@id")
                .AddInParameter("id", id).First<dynamic>();
            return row == null ? null : JObject.FromObject((object)row);
        }

        internal static JObject ReadEnterpriseDirectoryEdit(string owner, string target, JObject request)
        {
            var kind = request.Value<string>("Kind");
            EnterpriseDirectoryPolicy.Table(kind);
            var id = EnterpriseDirectoryPolicy.Identifier(request.Value<string>("Id"), "目录记录");
            var editTarget = target;
            var scope = kind == "Role" ? "Role" : "Source";
            if (kind != "Role" && !string.Equals(owner, target, StringComparison.OrdinalIgnoreCase))
            {
                if (EnterpriseDirectoryRuntime.Policy(target)?.Value<string>("Mode") != "Managed")
                    throw new InvalidOperationException("目标系统已变更纳管状态，请刷新目录。");
                var member = kind == "User" ? EnterpriseDirectoryRuntime.Membership(target, id) : null;
                var link = EnterpriseDirectoryRuntime.ActiveLink(target, kind, id);
                if (EnterpriseDirectoryRuntime.IsLinkedMember(member) || link != null)
                {
                    var sourceId = member?.Value<string>("SourceUserId") ?? link?.Value<string>("SourceId");
                    if (kind == "User" && (!EnterpriseDirectoryRuntime.IsLinkedMember(member) || sourceId != link?.Value<string>("SourceId")))
                        throw new InvalidOperationException("该账号的目录映射尚未一致，请在同步与恢复中核对。");
                    id = sourceId;
                    editTarget = owner;
                }
                else scope = "Local";
            }
            var row = ReadEnterpriseDirectoryRow(editTarget, kind, id);
            if (row == null || row.Value<int?>("IsDeleted") == 1)
                throw new InvalidOperationException("记录已不存在，请刷新目录。");
            var roleCatalog = kind == "Role" ? ReadEnterpriseRoleCatalog(editTarget) : null;
            var permissions = roleCatalog == null ? null : new JArray(roleCatalog["Limits"].Where(limit => limit.Value<string>("RoleId") == id));
            return new JObject
            {
                ["Target"] = editTarget, ["Scope"] = scope, ["Row"] = row, ["Hash"] = EnterpriseDirectoryPolicy.Hash(row),
                ["RoleCatalog"] = roleCatalog, ["PermissionHash"] = permissions == null ? null : EnterpriseDirectoryPolicy.Hash(permissions)
            };
        }

        private static JObject ApplyEnterpriseDirectoryRow(string owner, string target, JObject actor, JObject request)
        {
            var kind = request.Value<string>("Kind");
            var table = EnterpriseDirectoryPolicy.Table(kind);
            var id = EnterpriseDirectoryPolicy.Identifier(request.Value<string>("Id"), "目录记录");
            var patch = EnterpriseDirectoryPolicy.ValidatePatch(kind, request["Patch"] as JObject);
            var expectedHash = request.Value<string>("ExpectedHash") ?? "";
            var localOnly = request.Value<bool?>("LocalOnly") == true;
            var applyMembership = request.Value<string>("Action") == "ApplyMembership";
            using var admission = string.Equals(owner, target, StringComparison.OrdinalIgnoreCase)
                ? null : EnterpriseDirectoryStore.Master.BeginTransaction(IsolationLevel.Serializable);
            if (!string.Equals(owner, target, StringComparison.OrdinalIgnoreCase))
            {
                var policyRow = admission.FromSql("SELECT * FROM " + EnterpriseDirectoryStore.Prefix + "tenant WHERE Id=@id")
                    .AddInParameter("id", request.Value<string>("PolicyId")).SetCommandTimeout(5).First<dynamic>();
                var policy = policyRow == null ? null : JObject.FromObject((object)policyRow);
                if (policy == null || policy.Value<string>("TargetOsClient") != target
                    || policy.Value<string>("Mode") != "Managed"
                    || policy.Value<long>("PolicyEpoch") != request.Value<long>("PolicyRevision")
                    || policy.Value<string>("RuntimeType") != OsClientDefault.OsClientType
                    || policy.Value<string>("RuntimeNetwork") != OsClientDefault.OsClientNetwork)
                    throw new InvalidOperationException("纳管策略已变化，旧同步任务不可继续写入。");
                if (localOnly && (kind == "Role" || applyMembership || !EnterpriseDirectoryRuntime.IsLocallyOwned(target, kind, id, admission)))
                    throw new InvalidOperationException("该记录已由企业目录接管，请重新打开后编辑。");
                if (applyMembership)
                {
                    var member = EnterpriseDirectoryRuntime.Membership(target, id, admission);
                    if (!EnterpriseDirectoryRuntime.IsLinkedMember(member))
                        throw new InvalidOperationException("该成员已经移出，旧同步任务不能恢复授权。");
                }
                if (!string.IsNullOrEmpty(request.Value<string>("ChangeId")))
                {
                    var leaseRow = admission.FromSql("SELECT Status,Revision,LeaseOwner,LeaseUntil,TargetOsClient,PolicyRevision,RuntimeType,RuntimeNetwork FROM "
                        + EnterpriseDirectoryStore.Prefix + "change WHERE Id=@id")
                        .AddInParameter("id", request.Value<string>("ChangeId")).SetCommandTimeout(5).First<dynamic>();
                    var lease = leaseRow == null ? null : JObject.FromObject((object)leaseRow);
                    if (lease?.Value<string>("Status") != "Running"
                        || lease.Value<long>("Revision") != request.Value<long>("LeaseRevision")
                        || lease.Value<string>("LeaseOwner") != request.Value<string>("LeaseOwner")
                        || lease.Value<string>("TargetOsClient") != target
                        || lease.Value<long>("PolicyRevision") != request.Value<long>("PolicyRevision")
                        || lease.Value<string>("RuntimeType") != OsClientDefault.OsClientType
                        || lease.Value<string>("RuntimeNetwork") != OsClientDefault.OsClientNetwork
                        || !EnterpriseDirectoryPolicy.IsDeadlineCurrent(lease?["LeaseUntil"], DateTime.UtcNow))
                        throw new InvalidOperationException("同步租约已失效，陈旧工作器不能写入。");
                }
            }
            var database = OsClientExtend.GetClient(target).Db;
            var readFields = EnterpriseDirectoryReadFields(kind, database);
            using var transaction = database.BeginTransaction(IsolationLevel.Serializable);
            var found = transaction.FromSql("SELECT " + string.Join(",", readFields) + " FROM " + table + " WHERE Id=@id")
                .AddInParameter("id", id).First<dynamic>();
            var current = found == null ? null : JObject.FromObject((object)found);
            if (current != null && (kind == "User" ? EnterpriseDirectoryPolicy.IsProtectedAccount(current)
                : kind == "Role" && (current.Value<int?>("Level") ?? 0) >= DiyCommon.MaxRoleLevel))
                throw new InvalidOperationException("受保护的系统管理员账号或角色不能纳入普通目录同步。");
            if ((localOnly && current == null) || (current == null ? "" : EnterpriseDirectoryPolicy.Hash(current)) != expectedHash)
                throw new InvalidOperationException("目标数据已变化，请重新对账后再提交。");
            var payload = (JObject)patch.DeepClone();
            if (localOnly)
            {
                var editable = kind == "User" ? new[] { "Name", "Email", "Phone" }
                    : kind == "Department" ? new[] { "Name" } : new[] { "JobName" };
                if (payload.Properties().Any(property => !editable.Contains(property.Name)))
                    throw new InvalidOperationException("企业目录只编辑本地基础资料。帐号状态和组织权限请在子系统原菜单维护。");
            }
            if (kind == "Department" && current == null && string.IsNullOrWhiteSpace(payload.Value<string>("Code")))
            {
                var parentId = payload.Value<string>("ParentId") ?? "";
                var parent = transaction.FromSql("SELECT Code FROM sys_dept WHERE Id=@id AND IsDeleted=0")
                    .AddInParameter("id", parentId).First<dynamic>();
                var prefix = parent == null ? "" : JObject.FromObject((object)parent).Value<string>("Code");
                if (parent != null && string.IsNullOrWhiteSpace(prefix))
                    throw new InvalidOperationException("上级组织编码为空，请先修复上级组织。");
                // 使用主库串行事务读取同级编码范围；新企业组织沿用平台数字路径语义，不制造空编码。
                var siblingQuery = transaction.FromSql("SELECT Code FROM sys_dept WHERE "
                    + (parent == null ? "(ParentId IS NULL OR ParentId='' OR ParentId=@empty OR ParentId=@ulidEmpty)" : "ParentId=@parent")
                    + " AND IsDeleted=0");
                if (parent == null) siblingQuery.AddInParameter("empty", Guid.Empty.ToString()).AddInParameter("ulidEmpty", DiyCommon.UlidEmpty);
                else siblingQuery.AddInParameter("parent", parentId);
                var siblings = siblingQuery.ToList<dynamic>();
                var maximum = 0;
                foreach (var sibling in siblings)
                {
                    var code = JObject.FromObject((object)sibling).Value<string>("Code");
                    var sequence = 0;
                    var valid = parent == null ? int.TryParse(code?.Replace("-", ""), out sequence)
                        : SysDeptLogic.TryParseDirectChildSequence(code, prefix, out sequence);
                    if (valid) maximum = Math.Max(maximum, sequence);
                }
                payload["Code"] = (prefix ?? "") + checked(maximum + 1).ToString(System.Globalization.CultureInfo.InvariantCulture) + "-";
            }
            if (kind == "Role")
            {
                if (payload["BaseLimit"] != null)
                {
                    var limits = JArray.Parse(payload.Value<string>("BaseLimit"));
                    if (limits.Any(value => value.Type != JTokenType.String
                        || !new[] { "Add", "Edit", "Del", "Special", "OnlyGet" }.Contains(value.ToString())))
                        throw new ArgumentException("基础权限包含不支持的项目。");
                }
                if (payload["DeptIds"] != null)
                {
                    var departments = PlatformAdministratorSecurity.ParseRoleIds(payload.Value<string>("DeptIds"));
                    foreach (var department in departments)
                        if (transaction.FromSql("SELECT COUNT(*) FROM sys_dept WHERE Id=@id AND IsDeleted=0")
                            .AddInParameter("id", department).ToScalar<int>() != 1)
                            throw new ArgumentException("角色组织范围不属于目标系统。");
                }
            }
            if (kind == "User" && payload["Account"] != null)
            {
                var account = payload.Value<string>("Account")?.Trim();
                if (string.IsNullOrEmpty(account) || account.Length < 2 || account.Length > 20)
                    throw new ArgumentException("账号长度必须为2至20位。");
                if (transaction.FromSql("SELECT COUNT(*) FROM sys_user WHERE Account=@account AND Id<>@id")
                    .AddInParameter("account", account).AddInParameter("id", id).ToScalar<int>() > 0)
                    throw new InvalidOperationException("账号已存在，请明确处理账号冲突。");
                payload["Account"] = account;
            }
            if (applyMembership)
            {
                if (kind != "User" || current == null) throw new ArgumentException("企业成员必须绑定已存在的本地账号。");
                var roleIds = EnterpriseDirectoryPolicy.ParseIds(request["RoleIds"]);
                var roles = roleIds.Length == 0 ? new List<SysRole>()
                    : database.From<SysRole>().Where(role => role.Id.In(roleIds) && role.IsDeleted != 1).ToList();
                if (roles.Count != roleIds.Length || roles.Any(role => role.Level >= DiyCommon.MaxRoleLevel))
                    throw new InvalidOperationException("角色已删除、不属于目标系统或包含平台管理权限。");
                payload["RoleIds"] = JsonConvert.SerializeObject(roleIds);
                payload["Level"] = roles.Select(role => role.Level).DefaultIfEmpty(1).Max();
            }
            payload["UpdateTime"] = DateTime.UtcNow;
            string sql;
            if (current == null)
            {
                payload["Id"] = id;
                payload["CreateTime"] = DateTime.UtcNow;
                payload["IsDeleted"] = 0;
                if (kind == "User")
                {
                    payload["Pwd"] = PasswordHashSecurity.HashPassword(Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N"));
                    payload["PwdEncode"] = PasswordHashSecurity.EncodingName;
                    payload["Level"] = 1;
                    payload["RoleIds"] = "[]";
                    PasswordCredentialMutation.PrepareInitialForm(target, payload);
                    if (target == owner && database.ColumnExists(table, "EnterpriseDirectoryOnly"))
                        payload["EnterpriseDirectoryOnly"] = 1;
                }
                if (kind == "Role") payload["Level"] = 1;
                sql = "INSERT INTO " + table + " (" + string.Join(",", payload.Properties().Select(property => property.Name))
                    + ") VALUES (" + string.Join(",", payload.Properties().Select((property, index) => "@p" + index)) + ")";
            }
            else
                sql = "UPDATE " + table + " SET " + string.Join(",", payload.Properties()
                    .Select((property, index) => property.Name + "=@p" + index)) + " WHERE Id=@id";
            if (request.Value<bool?>("ConfirmOnly") == true)
            {
                if (current == null || payload.Properties().Where(property => property.Name != "UpdateTime")
                    .Any(property => !JToken.DeepEquals(property.Value, current[property.Name])))
                    throw new InvalidOperationException("未知结果的独立回读与预期不一致。");
            }
            else
            {
                var command = transaction.FromSql(sql).AddInParameter("id", id);
                // 超时设置返回基类 Section；单独调用以保留后续普通/敏感参数绑定需要的 SqlSection 类型。
                command.SetCommandTimeout(5);
                var parameterIndex = 0;
                foreach (var property in payload.Properties())
                {
                    var parameterName = "p" + parameterIndex++;
                    if (property.Name == "Pwd")
                        command.AddSensitiveInParameter(parameterName, EnterpriseDirectoryStore.Scalar(property.Value));
                    else command.AddInParameter(parameterName, EnterpriseDirectoryStore.Scalar(property.Value));
                }
                if (command.ExecuteNonQuery() != 1) throw new InvalidOperationException("目录写入未完成。");
            }
            if (kind == "Role" && request["RoleDetails"] is JObject details)
                ApplyEnterpriseRoleDetails(transaction, database, target, id, current?.Value<int>("Level") ?? 1,
                    details, request.Value<string>("ExpectedPermissionHash"));
            if (kind == "Department" && (target == owner || localOnly) && patch["Name"] != null && request.Value<bool?>("ConfirmOnly") != true)
                transaction.FromSql("UPDATE sys_user SET DeptName=@name WHERE DeptId=@id AND IsDeleted=0")
                    .AddInParameter("name", patch.Value<string>("Name")).AddInParameter("id", id).ExecuteNonQuery();
            transaction.Commit();
            admission?.Commit();
            if (kind == "User")
            {
                var securityFields = new[] { "State", "DeptId", "DeptIds", "Jobs", "RoleIds", "Level" };
                var securityChanged = current == null || payload.Properties().Any(property =>
                    securityFields.Contains(property.Name) && !JToken.DeepEquals(property.Value, current[property.Name]));
                if (securityChanged || request.Value<bool?>("ConfirmOnly") == true)
                {
                    var revoked = OnlineTerminalService.RevokeUserSessionsFromTrustedHostAsync(target, id, "企业目录身份或授权已变化")
                        .GetAwaiter().GetResult();
                    if (revoked.Code != 1) throw new InvalidOperationException("目录已保存，会话撤销待恢复，请先回读结果。");
                }
                else new SysUserLogic().RefreshLoginUser(id, target).GetAwaiter().GetResult();
            }
            if (kind == "Role") FormEngineAuthorizationCache.InvalidateAsync(target).GetAwaiter().GetResult();
            var result = ReadEnterpriseDirectoryRow(target, kind, id);
            return new JObject { ["Id"] = id, ["Row"] = result, ["Hash"] = EnterpriseDirectoryPolicy.Hash(result) };
        }

        private static JObject ReadEnterpriseRoleCatalog(string target)
        {
            var database = OsClientExtend.GetClient(target).Db;
            var menus = database.FromSql("SELECT Id,Name,ParentId,Url,MoreBtns,ExportMoreBtns,BatchSelectMoreBtns,PageBtns,PageTabs,FormBtns "
                + "FROM sys_menu WHERE IsDeleted=0 ORDER BY Sort,Id").ToList<dynamic>();
            var roles = database.FromSql("SELECT Id,Name,Level,DeptIds FROM sys_role WHERE IsDeleted=0 ORDER BY Name,Id").ToList<dynamic>();
            var limits = database.FromSql("SELECT Id,RoleId,FkId,Type,Permission FROM sys_rolelimit ORDER BY Id").ToList<dynamic>();
            var safeMenus = new JArray(menus.Select(value =>
            {
                var menu = JObject.FromObject((object)value);
                foreach (var group in new[] { "MoreBtns", "ExportMoreBtns", "BatchSelectMoreBtns", "PageBtns", "PageTabs", "FormBtns" })
                {
                    JArray buttons;
                    try { buttons = string.IsNullOrWhiteSpace(menu.Value<string>(group)) ? new JArray() : JArray.Parse(menu.Value<string>(group)); }
                    catch { throw new InvalidOperationException("目标菜单按钮定义损坏，请先修复原菜单。"); }
                    menu[group] = new JArray(buttons.OfType<JObject>().Select(button => new JObject
                    {
                        ["Id"] = button["Id"]?.DeepClone(), ["Name"] = button["Name"]?.DeepClone()
                    }));
                }
                return menu;
            }));
            var tables = database.FromSql("SELECT Id,Name,Description FROM diy_table WHERE IsDeleted=0 ORDER BY Name").ToList<dynamic>();
            var departments = database.FromSql("SELECT Id,Name,ParentId FROM sys_dept WHERE IsDeleted=0 ORDER BY Id").ToList<dynamic>();
            return new JObject
            {
                ["Menus"] = safeMenus, ["Roles"] = JArray.FromObject(roles), ["Limits"] = JArray.FromObject(limits),
                ["Tables"] = new JArray(tables.Select(value =>
                {
                    var table = JObject.FromObject((object)value);
                    table["CanRead"] = PlatformResourceSecurity.CanGrantDirectTablePermission(table.Value<string>("Name"), "Read", 1);
                    return table;
                })),
                ["Departments"] = JArray.FromObject(departments)
            };
        }

        private static void ApplyEnterpriseRoleDetails(DbTrans transaction, DbSession database, string target,
            string roleId, int level, JObject details, string expectedHash)
        {
            if (details.Properties().Any(property => property.Name != "Menu" && property.Name != "Table" && property.Name != "Mcp"))
                throw new ArgumentException("角色权限包含未知分支。");
            var stored = transaction.FromSql("SELECT Id,RoleId,FkId,Type,Permission FROM sys_rolelimit WHERE RoleId=@role ORDER BY Id")
                .AddInParameter("role", roleId).ToList<dynamic>();
            if (EnterpriseDirectoryPolicy.Hash(JArray.FromObject(stored)) != expectedHash)
                throw new InvalidOperationException("目标角色权限已变化，请重新读取后保存。");
            var catalog = ReadEnterpriseRoleCatalog(target);
            var menus = catalog["Menus"].OfType<JObject>().ToDictionary(menu => menu.Value<string>("Id"), StringComparer.OrdinalIgnoreCase);
            foreach (var branch in details.Properties())
            {
                var type = branch.Name == "Mcp" ? McpRolePermissionPolicy.LimitType : branch.Name;
                var grants = new List<SysRoleLimits>();
                if (branch.Name == "Mcp")
                    grants.Add(new SysRoleLimits { Id = McpRolePermissionPolicy.LimitKey,
                        Permission = McpRolePermissionPolicy.Parse(branch.Value).Serialize() });
                else
                {
                    if (!(branch.Value is JArray array) || array.Count > 10000)
                        throw new ArgumentException("角色权限列表无效。");
                    if (branch.Name == "Table")
                        grants = SysRoleLogic.NormalizeEnterpriseTableGrants(database, array, level, target);
                    else
                    {
                        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                        foreach (var token in array.OfType<JObject>())
                        {
                            var menuId = EnterpriseDirectoryPolicy.Identifier(token.Value<string>("Id"), "菜单");
                            if (!seen.Add(menuId) || !menus.TryGetValue(menuId, out var menu))
                                throw new ArgumentException("菜单不属于目标系统或存在重复。");
                            var allowed = new HashSet<string>(new[] { "Read", "Add", "Edit", "Del", "Export", "Import" }, StringComparer.Ordinal);
                            foreach (var group in new[] { "MoreBtns", "ExportMoreBtns", "BatchSelectMoreBtns", "PageBtns", "PageTabs", "FormBtns" })
                                foreach (var button in menu[group].OfType<JObject>())
                                    if (!string.IsNullOrEmpty(button.Value<string>("Id"))) allowed.Add(button.Value<string>("Id"));
                            var permission = JArray.Parse(token.Value<string>("Permission") ?? "[]");
                            if (permission.Any(value => value.Type != JTokenType.String || !allowed.Contains(value.ToString())))
                                throw new ArgumentException("菜单权限或按钮不属于目标系统。");
                            if (permission.Count > 0 && !permission.Any(value => value.ToString() == "Read"))
                                permission.Insert(0, "Read");
                            grants.Add(new SysRoleLimits { Id = menuId, Permission = permission.ToString(Formatting.None) });
                        }
                        if (grants.Count != array.Count) throw new ArgumentException("菜单权限必须为对象列表。");
                    }
                }
                transaction.FromSql("DELETE FROM sys_rolelimit WHERE RoleId=@role AND Type=@type")
                    .AddInParameter("role", roleId).AddInParameter("type", type).ExecuteNonQuery();
                foreach (var grant in grants)
                    transaction.FromSql("INSERT INTO sys_rolelimit (Id,RoleId,FkId,Type,Permission,CreateTime) VALUES (@id,@role,@fk,@type,@permission,@now)")
                        .AddInParameter("id", Guid.NewGuid().ToString("N")).AddInParameter("role", roleId)
                        .AddInParameter("fk", grant.Id).AddInParameter("type", type)
                        .AddInParameter("permission", grant.Permission).AddInParameter("now", DateTime.UtcNow).ExecuteNonQuery();
            }
        }

        private static DosResult EnsureEnterpriseDirectoryWorker(string owner, JObject actor)
        {
            return MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam
            {
                OsClient = owner, Key = "EnterpriseDirectory:Worker",
                Expiry = TimeSpan.FromSeconds(10), AcquireTimeout = TimeSpan.FromSeconds(2)
            }, () =>
            {
                var active = BackgroundTaskStore.FindActiveByApiEngineKey(owner, EnterpriseDirectoryPolicy.WorkerKey);
                if (active != null) return Task.FromResult(new DosResult(1, new { TaskId = active.Id, Existing = true }));
                var created = BackgroundTaskService.StartApiEngine(owner, actor.Value<string>("Id"), "企业目录自动同步",
                    new JObject { ["ApiEngineKey"] = EnterpriseDirectoryPolicy.WorkerKey }, actor,
                    new JObject
                    {
                        ["IdempotencyKey"] = "enterprise-directory:" + Guid.NewGuid().ToString("N"),
                        ["ConcurrencyKey"] = "enterprise-directory:" + owner,
                        ["MaxAttempts"] = 10, ["RetryOnFailure"] = true
                    });
                return Task.FromResult(new DosResult(1, new { TaskId = created.Id, Existing = false }));
            }).GetAwaiter().GetResult();
        }

        private static DosResult QueueEnterprisePreparation(string owner, JObject actor, JObject request)
        {
            var planId = EnterpriseDirectoryPolicy.Identifier(request.Value<string>("PlanId"), "接入计划");
            var resolutions = request["Resolutions"] as JArray ?? throw new ArgumentException("处置清单无效。");
            if (resolutions.Count > 60000) throw new ArgumentException("处置清单超过单计划安全范围。");
            var plan = EnterpriseDirectoryStore.Read("plan", planId);
            if (plan == null || (plan.Value<string>("Status") != "Planned" && plan.Value<string>("Status") != "Preparing"))
                throw new InvalidOperationException("当前接入计划不能排队。");
            var resolutionHash = EnterpriseDirectoryPolicy.Hash(resolutions);
            if (plan.Value<string>("Status") == "Preparing" && plan.Value<string>("ResolutionHash") != resolutionHash)
                throw new InvalidOperationException("正在准备的计划已冻结另一份处置清单。");
            var frozen = plan.Value<string>("Status") == "Preparing" ? plan
                : EnterpriseDirectoryStore.Cas("plan", planId, plan.Value<long>("Revision"), new JObject
                {
                    ["Status"] = "Preparing", ["ResolutionHash"] = resolutionHash
                });
            var active = BackgroundTaskStore.FindActiveByApiEngineKey(owner, EnterpriseDirectoryPolicy.EngineKey);
            if (active != null && JObject.Parse(active.ParamJson ?? "{}").Value<string>("PlanId") == planId)
                return new DosResult(1, new { Queued = true, TaskId = active.Id, PlanId = planId });
            var task = BackgroundTaskService.StartApiEngine(owner, actor.Value<string>("Id"), "企业目录接入准备",
                new JObject
                {
                    ["ApiEngineKey"] = EnterpriseDirectoryPolicy.EngineKey, ["Action"] = "Prepare",
                    ["PlanId"] = planId, ["Resolutions"] = resolutions.DeepClone(),
                    ["RequestId"] = request.Value<string>("RequestId")
                }, actor, new JObject
                {
                    ["IdempotencyKey"] = "enterprise-prepare:" + planId + ":" + Guid.NewGuid().ToString("N"),
                    ["ConcurrencyKey"] = "enterprise-prepare:" + plan.Value<string>("TargetOsClient"),
                    ["MaxAttempts"] = 10, ["RetryOnFailure"] = true
                });
            try
            {
                EnterpriseDirectoryStore.Cas("plan", planId, frozen.Value<long>("Revision"),
                    new JObject { ["PreparationTaskId"] = task.Id });
            }
            catch (InvalidOperationException)
            {
                if (EnterpriseDirectoryStore.Read("plan", planId)?.Value<string>("Status") != "Prepared") throw;
            }
            return new DosResult(1, new { Queued = true, TaskId = task.Id, PlanId = planId });
        }

        private static List<JObject> ReadEnterpriseMemberships(string target)
        {
            return EnterpriseDirectoryStore.Master.FromSql("SELECT * FROM " + EnterpriseDirectoryStore.Prefix
                + "membership WHERE TargetOsClient=@target AND RuntimeType=@type AND RuntimeNetwork=@network AND IsDeleted=0")
                .AddInParameter("target", target).AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork).ToList<dynamic>()
                .Select(value => JObject.FromObject((object)value)).ToList();
        }

        private static JObject EnterpriseExitReadiness(string target)
        {
            var pending = new JArray();
            foreach (var member in ReadEnterpriseMemberships(target))
            {
                if (!EnterpriseDirectoryRuntime.IsLinkedMember(member)) continue;
                var user = ReadEnterpriseDirectoryRow(target, "User", member.Value<string>("TargetUserId"));
                if (user == null) { pending.Add(new JObject { ["MemberId"] = member["Id"], ["Reason"] = "原系统人员记录缺失" }); continue; }
                if (user.Value<int?>("State") != 1) continue;
                var revision = user.Value<long?>("PwdRevision") ?? 0;
                var source = EnterpriseDirectoryStore.Master.FromSql("SELECT State,IsDeleted FROM sys_user WHERE Id=@id")
                    .AddInParameter("id", member.Value<string>("SourceUserId")).First<dynamic>();
                var person = source == null ? null : JObject.FromObject((object)source);
                if (member.Value<int?>("Enabled") != 1 || person?.Value<int?>("State") != 1 || person.Value<int?>("IsDeleted") == 1)
                    pending.Add(new JObject { ["MemberId"] = member["Id"], ["Name"] = user["Name"], ["Reason"] = "请先同步停用状态" });
                else if (revision <= (member.Value<long?>("AdoptedCredentialRevision") ?? 0)
                    || revision != (member.Value<long?>("IndependentCredentialRevision") ?? 0))
                    pending.Add(new JObject { ["MemberId"] = member["Id"], ["Name"] = user["Name"], ["Reason"] = "尚未准备新的独立登录口令，不能恢复旧密码" });
            }
            return new JObject { ["Ready"] = pending.Count == 0, ["Pending"] = pending };
        }

        private static JObject EnterpriseAdoptionReadiness(string target)
        {
            var pending = new JArray();
            var database = OsClientExtend.GetClient(target).Db;
            if (!database.ColumnExists("sys_user", "PwdRevision") || !database.ColumnExists("sys_user", "PwdChangeRequired")
                || database.FromSql("SELECT COUNT(*) FROM sys_apiengine WHERE ApiEngineKey=@key AND IsEnable=1 AND IsDeleted=0")
                    .AddInParameter("key", EnterpriseDirectoryPolicy.SessionKey).ToScalar<int>() != 1)
                pending.Add(new JObject { ["Reason"] = "请先在目标系统更新系统账号应用，补齐密码状态与统一会话接口。" });
            var identity = EnterprisePhysicalDatabaseIdentity(database);
            var managed = EnterpriseDirectoryStore.List("tenant", new JObject { ["Mode"] = "Managed" }, 1, 100);
            foreach (var policy in managed.OfType<JObject>())
                if (policy.Value<string>("TargetOsClient") != target
                    && EnterprisePhysicalDatabaseIdentity(OsClientExtend.GetClient(policy.Value<string>("TargetOsClient")).Db) == identity)
                    pending.Add(new JObject { ["Reason"] = "目标数据库已由另一系统标识纳管，不能重复接入。" });
            foreach (var member in ReadEnterpriseMemberships(target))
            {
                if (!EnterpriseDirectoryRuntime.IsLinkedMember(member)) continue;
                if (member.Value<int?>("Enabled") != 1) continue;
                var sourceRaw = EnterpriseDirectoryStore.Master.FromSql("SELECT * FROM sys_user WHERE Id=@id")
                    .AddInParameter("id", member.Value<string>("SourceUserId")).First<dynamic>();
                var source = sourceRaw == null ? null : JObject.FromObject((object)sourceRaw);
                if (source == null || source.Value<int?>("IsDeleted") == 1)
                {
                    pending.Add(new JObject { ["SourceUserId"] = member["SourceUserId"], ["Reason"] = "企业人员已不存在，请重新核对身份。" });
                    continue;
                }
                if (source.Value<int?>("State") != 1) continue;
                var local = ReadEnterpriseDirectoryRow(target, "User", member.Value<string>("TargetUserId"));
                var state = PasswordCredentialState.Read(source);
                var reason = local == null ? "原系统账号缺失"
                    : EnterpriseDirectoryPolicy.IsProtectedAccount(source) ? "不能绑定主租户管理员"
                    : !state.Installed ? "企业源密码状态字段未完整安装"
                    : source.Value<int?>("EnterpriseDirectoryOnly") == 1 && state.Revision <= 1 ? "请先设置企业统一密码"
                    : string.IsNullOrWhiteSpace(source.Value<string>("Pwd")) ? "企业源登录凭据缺失"
                    : !PasswordHashSecurity.IsRecognizedHash(source.Value<string>("Pwd"))
                        && SysUserLogic.DecodeStoredPassword(source.Value<string>("Pwd"), source.Value<string>("PwdEncode")).Code != 1
                        ? "请通过系统账号设置现代统一密码后接入" : null;
                if (reason != null) pending.Add(new JObject
                {
                    ["SourceUserId"] = member["SourceUserId"], ["TargetUserId"] = member["TargetUserId"], ["Reason"] = reason
                });
            }
            return new JObject { ["Ready"] = pending.Count == 0, ["Pending"] = pending };
        }

        internal static DosResult StageEnterpriseIndependentCredential(string target, JObject request)
        {
            var id = EnterpriseDirectoryPolicy.Identifier(request.Value<string>("MemberId"), "成员");
            var expectedRevision = request.Value<long>("ExpectedRevision");
            var password = request.Value<string>("Password");
            var validation = TenantPasswordPolicyRuntime.Validate(target, password);
            if (!string.IsNullOrEmpty(validation)) throw new ArgumentException(validation);

            var policyId = EnterpriseDirectoryRuntime.Policy(target)?.Value<string>("Id");
            if (policyId == null) throw new InvalidOperationException("目标系统当前不允许预设退出密码。");
            using var admission = EnterpriseDirectoryStore.Master.BeginTransaction(IsolationLevel.Serializable);
            ReadLockedEnterprisePolicy(admission, target, new JObject { ["PolicyId"] = policyId }, "Managed");
            var rawMember = EnterpriseControlQuery(admission, "SELECT * FROM " + EnterpriseDirectoryStore.Prefix
                + "membership WHERE Id=@id AND " + EnterpriseTargetScope, target).AddInParameter("id", id).First<dynamic>();
            var member = rawMember == null ? null : JObject.FromObject((object)rawMember);
            if (!EnterpriseDirectoryRuntime.IsLinkedMember(member) || !EnterpriseDirectoryRuntime.MemberIsCurrent(member)
                || member.Value<long>("Revision") != expectedRevision)
                throw new InvalidOperationException("成员关系已变化，请刷新后重试。");

            var userId = member.Value<string>("TargetUserId");
            var database = OsClientExtend.GetClient(target).Db;
            if (!database.ColumnExists("sys_user", "PwdRevision") || !database.ColumnExists("sys_user", "PwdChangeRequired"))
                throw new InvalidOperationException("请先更新目标系统的成对密码状态字段。");
            var readFields = EnterpriseDirectoryReadFields("User", database);
            using var transaction = database.BeginTransaction(IsolationLevel.Serializable);
            var rawUser = transaction.FromSql("SELECT " + string.Join(",", readFields) + " FROM sys_user WHERE Id=@id")
                .AddInParameter("id", userId).First<dynamic>();
            var current = rawUser == null ? null : JObject.FromObject((object)rawUser);
            var currentHash = EnterpriseDirectoryPolicy.Hash(current);
            if (!PasswordResetSecurity.IsResettable(current) || EnterpriseDirectoryPolicy.IsProtectedAccount(current)
                || currentHash != request.Value<string>("ExpectedHash"))
                throw new InvalidOperationException("目标账号已变化、停用或受系统保护。");

            var prepared = PasswordHashSecurity.HashPassword(password);
            var changed = transaction.FromSql("UPDATE sys_user SET Pwd=@pwd,PwdEncode=@encoding WHERE Id=@id")
                .AddSensitiveInParameter("pwd", prepared).AddInParameter("encoding", PasswordHashSecurity.EncodingName)
                .AddInParameter("id", userId).ExecuteNonQuery();
            if (changed != 1) throw new InvalidOperationException("预设密码未写入目标账号。");
            PasswordCredentialMutation.Record(transaction, target, userId, prepared, PasswordMutationKind.AdministratorReset);
            PasswordCredentialMutation.RevokeAroundCommit(transaction, target, userId);
            var credentialRevision = transaction.FromSql("SELECT PwdRevision FROM sys_user WHERE Id=@id")
                .AddInParameter("id", userId).ToScalar<int>();
            current["PwdRevision"] = credentialRevision;
            EnterpriseControlQuery(admission, "UPDATE " + EnterpriseDirectoryStore.Prefix
                + "link SET TargetHash=@next,Revision=Revision+1 WHERE Kind='User' AND State='Active' "
                + "AND TargetId=@user AND TargetHash=@previous AND " + EnterpriseTargetScope, target)
                .AddInParameter("user", userId).AddInParameter("previous", currentHash)
                .AddInParameter("next", EnterpriseDirectoryPolicy.Hash(current)).ExecuteNonQuery();

            changed = EnterpriseControlQuery(admission, "UPDATE " + EnterpriseDirectoryStore.Prefix
                + "membership SET IndependentCredentialRevision=@credential,Revision=Revision+1,UpdateTime=@now "
                + "WHERE Id=@id AND Revision=@revision AND " + EnterpriseTargetScope, target)
                .AddInParameter("id", id).AddInParameter("revision", expectedRevision)
                .AddInParameter("credential", credentialRevision).AddInParameter("now", DateTime.UtcNow).ExecuteNonQuery();
            if (changed != 1) throw new InvalidOperationException("成员关系已变化，请刷新后重试。");
            transaction.Commit();
            admission.Commit();
            return new DosResult(1, new { MemberId = id, Revision = expectedRevision + 1, IndependentCredentialReady = true });
        }
    }
}
