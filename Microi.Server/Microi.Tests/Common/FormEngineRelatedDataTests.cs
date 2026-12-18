using System.Reflection;
using System.Runtime.Loader;
using Dos.Common;
using Jint;
using Microsoft.AspNetCore.Mvc;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>
/// 执行生产 Controller 方法及其真实 DefaultParam / 可信参数判定；只替换 Token 与数据库边界。
/// 这组组件测试不冒充已部署 API / 实际数据库验收。
/// </summary>
public class FormEngineRelatedDataTests
{
    private static readonly Lazy<Type> ProbeType = new(CompileProductionMethods);

    [Theory]
    [InlineData(false, 0)]
    [InlineData(true, 1)]
    public async Task CommentSwitchIsReloadedFromParentTableAndCannotBeOverriddenByRequest(bool enabled, int expected)
    {
        var fixture = new RelatedDataFixture { CommentEnabled = enabled };
        var request = Request("DataComment");
        request["Content"] = "a comment";
        request["RequestId"] = Guid.NewGuid().ToString();
        request["EnableDataComment"] = !enabled;
        request["TableModel"] = new JObject { ["EnableDataComment"] = !enabled, ["DataCommentBeforeServerV8"] = "return {Code:1};" };
        var result = await Run(fixture, request, "AddFormComment");
        Assert.Equal(expected, result["Code"]!.Value<int>());
        Assert.Equal(enabled ? 1 : 0, fixture.WrittenComments.Count);
    }

    [Fact]
    public async Task ProcessedCommentReplaysByOriginalServerHashAndRejectsChangedBody()
    {
        var fixture = new RelatedDataFixture { CommentRequestHashAvailable = true };
        var request = Request("DataComment"); request["Content"] = "original submitted content";
        request["RequestId"] = Guid.NewGuid().ToString(); request["RequestHash"] = "client-forged";
        Assert.Equal(1, (await Run(fixture, request, "AddFormComment"))["Code"]!.Value<int>());
        var stored = Assert.Single(fixture.WrittenComments);
        stored["Content"] = "processed by trusted before event";
        stored["RequestHash"] = FormRelatedDataService.CreateCommentRequestHash("original submitted content", "");
        var replay = await Run(fixture, request, "AddFormComment");
        Assert.Equal(1, replay["Code"]!.Value<int>()); Assert.True(replay["Data"]!["Reused"]!.Value<bool>());
        Assert.True(replay["DataAppend"] is not JObject replayAppend || replayAppend["RecordActivities"] == null);
        request["Content"] = "different body";
        Assert.Equal(0, (await Run(fixture, request, "AddFormComment"))["Code"]!.Value<int>());
        Assert.Single(fixture.WrittenComments);
    }

    [Fact]
    public async Task NewCommentEventsRequirePhysicalRequestHashMetadataBeforeAnyWrite()
    {
        var fixture = new RelatedDataFixture { CommentBeforeServer = "return {Code:1};" };
        var request = Request("DataComment"); request["Content"] = "a comment"; request["RequestId"] = Guid.NewGuid().ToString();
        var result = await Run(fixture, request, "AddFormComment");
        Assert.Equal(0, result["Code"]!.Value<int>());
        Assert.Contains("RequestHash", result["Msg"]!.Value<string>()!);
        Assert.Empty(fixture.WrittenComments);
    }

    [Fact]
    public async Task CountsReadsParentFirstAndUsesTrustedFixedAuxiliaryQueries()
    {
        var f = new RelatedDataFixture();
        var r = await Run(f, "Counts");
        Assert.Equal(1, r["Code"]!.Value<int>());
        Assert.Equal(1, f.ParentReads);
        Assert.Equal(new[] { "authorize", "parent", "microi_datalog", "diy_comment", "mic_data_version" }, f.Calls);
        Assert.Equal(1, r["Data"]!["DataLog"]!.Value<int>());
        Assert.Equal(1, r["Data"]!["DataComment"]!.Value<int>());
        Assert.Equal(1, r["Data"]!["DataVersion"]!.Value<int>());
    }

    [Theory]
    [InlineData("Counts", false)]
    [InlineData("DataLog", false)]
    [InlineData("DataComment", false)]
    [InlineData("DataVersion", false)]
    [InlineData("Counts", true)]
    [InlineData("DataComment", true)]
    public async Task TableChildDelegationReachesBothAuthorizationAndParentRead(string type, bool nested)
    {
        var fixture = new RelatedDataFixture();
        var request = Request(type);
        var context = TableChildContext(nested);
        request["_TableChildAuth"] = context;

        var result = await Run(fixture, request);

        Assert.Equal(1, result["Code"]!.Value<int>());
        var authorization = Assert.Single(fixture.ParentAuthorizationArguments);
        var read = Assert.Single(fixture.ParentReadArguments);
        // 执行真实 HTTP 身份归一化和完整服务；只在真实权限/存储边界观察参数，
        // 不能靠 trusted 调用绕过父模块 Read、父记录范围或嵌套链复核。
        Assert.Equal(context.ToString(), JObject.FromObject(authorization._TableChildAuth!).ToString());
        Assert.Same(authorization._TableChildAuth, read._TableChildAuth);
        Assert.Equal("actor", authorization._CurrentUser["Id"]!.Value<string>());
        Assert.Equal("tenant-a", authorization.OsClient);
        Assert.False(authorization._TrustedServerInvocation);
        Assert.All(fixture.AuxiliaryArguments, argument => Assert.Null(argument._TableChildAuth));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task DeniedTableChildContextCannotReachParentOrAuxiliaryReads(bool nested)
    {
        var fixture = new RelatedDataFixture { MenuAllowed = false };
        var request = Request("Counts");
        request["_TableChildAuth"] = TableChildContext(nested);
        request["_TrustedServerInvocation"] = true;
        request["_InvokeType"] = "Server";

        var result = await Run(fixture, request);

        Assert.Equal(0, result["Code"]!.Value<int>());
        Assert.NotNull(Assert.Single(fixture.ParentAuthorizationArguments)._TableChildAuth);
        Assert.Empty(fixture.ParentReadArguments);
        Assert.Empty(fixture.AuxiliaryArguments);
    }

    [Fact]
    public async Task TableChildDelegationStillRequiresCurrentParentRecordVisibility()
    {
        var fixture = new RelatedDataFixture { ParentOwner = "another-user" };
        var request = Request("Counts");
        request["_TableChildAuth"] = TableChildContext(true);

        var result = await Run(fixture, request);

        Assert.Equal(0, result["Code"]!.Value<int>());
        Assert.NotNull(Assert.Single(fixture.ParentReadArguments)._TableChildAuth);
        Assert.Empty(fixture.AuxiliaryArguments);
    }

    [Fact]
    public async Task DirectUnauthorizedChildRequestDoesNotAcquireDelegation()
    {
        var fixture = new RelatedDataFixture { MenuAllowed = false };

        var result = await Run(fixture, Request("Counts"));

        Assert.Equal(0, result["Code"]!.Value<int>());
        Assert.Null(Assert.Single(fixture.ParentAuthorizationArguments)._TableChildAuth);
        Assert.Empty(fixture.ParentReadArguments);
        Assert.Empty(fixture.AuxiliaryArguments);
    }

    private static JObject TableChildContext(bool nested) => new()
    {
        ["ParentSysMenuId"] = "aggregate-menu", ["ParentTableId"] = "aggregate-table",
        ["ParentFieldId"] = "child-field", ["ParentRowId"] = "aggregate-row",
        ["ParentValue"] = "aggregate-row", ["ParentFormMode"] = "View",
        ["Parent"] = nested ? new JObject
        {
            ["ParentSysMenuId"] = "root-menu", ["ParentTableId"] = "root-table",
            ["ParentFieldId"] = "aggregate-field", ["ParentRowId"] = "root-row",
            ["ParentValue"] = "root-row", ["ParentFormMode"] = "View", ["Parent"] = null
        } : null
    };

    [Theory]
    [InlineData("DataLog", "microi_datalog")]
    [InlineData("DataComment", "diy_comment")]
    [InlineData("DataVersion", "mic_data_version")]
    public async Task DetailReadsOnlyOneAuthorizedParentsAuxiliaryTable(string type, string table)
    {
        var f = new RelatedDataFixture();
        var r = await Run(f, type);
        Assert.Equal(1, r["Code"]!.Value<int>());
        Assert.Equal(new[] { "authorize", "parent", table }, f.Calls);
        Assert.Single((JArray)r["Data"]!);
        Assert.Equal("owned", r["Data"]![0]!["Id"]!.Value<string>());
    }

    [Theory]
    [InlineData("Counts")]
    [InlineData("DataLog")]
    [InlineData("DataComment")]
    [InlineData("DataVersion")]
    public async Task SameMenuOtherOwnerIsDeniedByParentDataFilterBeforeAnyAuxiliaryRead(string type)
    {
        var f = new RelatedDataFixture { ParentOwner = "another-user" };
        var r = await Run(f, type);
        Assert.Equal(0, r["Code"]!.Value<int>());
        Assert.Equal(1, f.ParentReads);
        Assert.Empty(f.AuxiliaryArguments);
        Assert.Equal(JTokenType.Null, r["Data"]!.Type);
    }

    [Theory]
    [InlineData("Counts")]
    [InlineData("DataVersion")]
    public async Task MissingParentCannotExposeHistoricalRecords(string type)
    {
        var f = new RelatedDataFixture { ParentExists = false };
        var r = await Run(f, type);
        Assert.NotEqual(1, r["Code"]!.Value<int>());
        Assert.Equal(1, f.ParentReads);
        Assert.Empty(f.AuxiliaryArguments);
    }

    [Fact]
    public async Task RequestCannotSelectForeignTenantUserTableConditionsOrTrust()
    {
        var f = new RelatedDataFixture();
        var request = Request("DataLog");
        request["OsClient"] = "foreign-tenant";
        request["_CurrentUser"] = new JObject { ["Id"] = "attacker", ["Level"] = 9999 };
        request["_InvokeType"] = "Server";
        request["_TrustedServerInvocation"] = true;
        request["FormEngineKey"] = "sys_osclients";
        request["_Where"] = new JArray();
        request["_PageSize"] = 999999;
        request["_SelectFields"] = new JArray("Content", "Data", "Secret");
        var r = await Run(f, request);
        Assert.Equal(1, r["Code"]!.Value<int>());
        var p = Assert.Single(f.AuxiliaryArguments);
        Assert.Equal("tenant-a", p.OsClient);
        Assert.Equal("actor", p._CurrentUser["Id"]!.Value<string>());
        Assert.Equal("microi_datalog", p.FormEngineKey);
        Assert.Equal(200, p._PageSize);
        Assert.DoesNotContain("foreign-tenant", r.ToString());
        Assert.DoesNotContain("attacker", r.ToString());
    }

    [Theory]
    [InlineData("sys_osclients")]
    [InlineData("DataLog; DROP TABLE test")]
    [InlineData("")]
    public async Task UnknownRelatedTypesNeverReachAuxiliaryTables(string type)
    {
        var f = new RelatedDataFixture();
        var r = await Run(f, type);
        Assert.Equal(0, r["Code"]!.Value<int>());
        Assert.Empty(f.AuxiliaryArguments);
    }

    [Fact]
    public async Task ParentMenuDenialCannotBeOverriddenByRequestTrustFlags()
    {
        var f = new RelatedDataFixture { MenuAllowed = false };
        var request = Request("Counts"); request["_TrustedServerInvocation"] = true;
        var r = await Run(f, request);
        Assert.Equal(0, r["Code"]!.Value<int>());
        Assert.Equal(0, f.ParentReads);
        Assert.Empty(f.AuxiliaryArguments);
    }

    [Theory]
    [InlineData("DataLog")]
    [InlineData("DataVersion")]
    public async Task ParentMaskedFieldCannotBeRecoveredThroughHistoricalPayload(string type)
    {
        var f = new RelatedDataFixture();
        var r = await Run(f, type);
        Assert.Equal(1, r["Code"]!.Value<int>());
        Assert.DoesNotContain("HISTORICAL-PRIVATE-PHONE", r.ToString());
        Assert.DoesNotContain("RAW-CHANGE-CONTENT", r.ToString());
    }

    [Fact]
    public async Task AuxiliaryFailureIsNotReportedAsSuccessfulEmptyHistory()
    {
        var f = new RelatedDataFixture { FailAuxiliaryTable = "mic_data_version" };
        var r = await Run(f, "Counts");
        Assert.Equal(0, r["Code"]!.Value<int>());
    }

    [Theory]
    [InlineData("Counts")]
    [InlineData("DataComment")]
    public async Task LegacyCommentWithoutParentTableBindingNeverFallsBackToRowIdOnly(string type)
    {
        var f = new RelatedDataFixture { CommentTableBound = false };
        var r = await Run(f, type);
        Assert.Equal(type == "Counts" ? 1 : 0, r["Code"]!.Value<int>());
        Assert.DoesNotContain(f.AuxiliaryArguments, p => p.FormEngineKey == "diy_comment");
        Assert.Equal("CommentParentTableBindingUnavailable", r["DataAppend"]!["DataCommentUnavailableReason"]!.Value<string>());
        if(type == "Counts") Assert.Equal(JTokenType.Null, r["Data"]!["DataComment"]!.Type);
    }

    private static JObject Request(string type) => new()
    {
        ["RelatedType"] = type, ["ParentFormEngineKey"] = "table-a",
        ["ParentTableRowId"] = "same-row-id", ["_SysMenuId"] = "menu-a", ["_Lang"] = "zh-CN"
    };

    [Fact]
    public async Task AdministratorVersionListNeverReadsBodyAndDetailReadsOnlySelectedVersion()
    {
        var f = new RelatedDataFixture { IsAdministrator = true, ParentTableName = "sys_apiengine" };
        var list = await Run(f, "DataVersion");
        Assert.Equal("OnDemand", list["DataAppend"]!["HistoryContentMode"]!.Value<string>());
        Assert.DoesNotContain("Data", f.AuxiliaryArguments[0]._SelectFields);
        Assert.Empty(f.WrittenComments);
        var request = Request("DataVersion"); request["VersionId"] = "owned";
        var detail = await Run(f, request);
        Assert.Equal("Authorized", detail["DataAppend"]!["HistoryContentMode"]!.Value<string>());
        Assert.Equal(1, f.AuxiliaryArguments[^1]._PageSize);
        Assert.Contains("return 1", detail.ToString());
        Assert.DoesNotContain("HISTORICAL-PRIVATE-PHONE", detail.ToString());
        Assert.Empty(f.WrittenComments);
    }

    [Fact]
    public async Task AdministratorBusinessVersionListOffersOnDemandWithoutReadingBody()
    {
        var f = new RelatedDataFixture { IsAdministrator = true, ParentTableName = "sys_config" };
        var result = await Run(f, "DataVersion");
        Assert.Equal("OnDemand", result["DataAppend"]!["HistoryContentMode"]!.Value<string>());
        Assert.DoesNotContain("Data", Assert.Single(f.AuxiliaryArguments)._SelectFields);
    }

    [Fact]
    public async Task AdministratorLogListOffersOnDemandWithoutReadingContent()
    {
        var f = new RelatedDataFixture { IsAdministrator = true, ParentTableName = "ordinary_table" };
        var result = await Run(f, "DataLog");
        Assert.Equal("OnDemand", result["DataAppend"]!["HistoryContentMode"]!.Value<string>());
        Assert.DoesNotContain("Content", Assert.Single(f.AuxiliaryArguments)._SelectFields);
        Assert.Equal("原作者", (string?)result["Data"]![0]!["UserName"]);
        Assert.DoesNotContain("Title", f.AuxiliaryArguments[0]._SelectFields);
        Assert.DoesNotContain("Avatar", f.AuxiliaryArguments[0]._SelectFields);
        Assert.Null(result["Data"]![0]!["OperatorProfile"]);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public async Task SummaryCannotRequestOperatorInformation(bool admin, bool key)
    {
        var f = new RelatedDataFixture { IsAdministrator = admin, AccessKeySession = key };
        var request = Request("DataLog");
        request["_SelectFields"] = new JArray("UserName", "UserId", "Avatar", "OperatorProfile");
        request["UserId"] = "original-author";
        var result = await Run(f, request);
        Assert.Equal("MetadataOnly", (string?)result["DataAppend"]!["HistoryContentMode"]);
        Assert.Equal(new[] { "Id", "Type", "CreateTime" }, Assert.Single(f.AuxiliaryArguments)._SelectFields);
        Assert.DoesNotContain("原作者", result.ToString());
        Assert.DoesNotContain("original-author", result.ToString());
        Assert.DoesNotContain("OperatorProfile", result.ToString());
    }

    [Fact]
    public async Task LogOperatorUsesOnlyAuthorizedStoredIdsAndCurrentDirectory()
    {
        using var db = new PasswordSqliteFixture();
        var userColumns = db.Run("SELECT * FROM sys_user LIMIT 0").Columns;
        foreach (var column in new[] { "Name", "TenantId", "DeptName", "Avatar", "RoleIds" })
            if (!userColumns.Contains(column)) db.Run($"ALTER TABLE sys_user ADD COLUMN {column} TEXT");
        db.Run("CREATE TABLE sys_role (Id TEXT PRIMARY KEY, Name TEXT, TenantId TEXT, IsDeleted INTEGER)");
        db.Run("""
            INSERT INTO sys_user (Id,Name,Account,TenantId,State,IsDeleted,RoleIds,DeptName,Avatar,Pwd) VALUES
            ('actor','查看者','reader','company',1,0,'[]','后台','',''),
            ('original-author','现姓名','worker','company',1,0,'["r1",{"Id":"r2"},"r1","other","removed"]','质检','[{"Path":"/current.png","Metadata":"PRIVATE-EXTRA"}]','DO-NOT-RETURN'),
            ('another-user','其他租户','foreign','other',1,0,'[]','外部','','')
            """);
        db.Run("INSERT INTO sys_role VALUES ('r1','审核员','company',0),('r2','值班长','company',0),('other','外部','other',0),('removed','已删','company',1)");
        var commands = new List<string>();
        db.OnExecuting = commands.Add;
        var f = new RelatedDataFixture { IsAdministrator = true, DirectoryTenant = db.Tenant, LogRoles = "[\"log-reader\"]" };
        var request = Request("DataLog");
        request["UserId"] = "another-user";
        request["OperatorProfile"] = new JObject { ["Name"] = "fake" };
        var row = (await Run(f, request))["Data"]![0]!;
        Assert.Equal("原作者", (string?)row["UserName"]);
        Assert.Equal("/current.png", (string?)row["Avatar"]);
        var card = (JObject)row["OperatorProfile"]!;
        Assert.Equal("现姓名", (string?)card["Name"]);
        Assert.Equal("worker", (string?)card["Account"]);
        Assert.Equal("质检", (string?)card["DeptName"]);
        Assert.Equal(new[] { "审核员", "值班长" }, card["RoleNames"]!.Values<string>());
        Assert.Equal(4, card.Count);
        Assert.DoesNotContain("DO-NOT-RETURN", row.ToString());
        Assert.DoesNotContain("PRIVATE-EXTRA", row.ToString());
        Assert.Equal(2, commands.Count);
        commands.Clear();
        var page = Enumerable.Range(0, 200).Select(i => new JObject { ["UserId"] = i == 199 ? "another-user" : "original-author" }).ToList();
        FormLogOperatorDirectory.Attach(db.Tenant, "actor", page);
        Assert.Equal(2, commands.Count);
        Assert.Equal(199, page.Count(p => p["OperatorProfile"] != null));
        Assert.Null(page.Last()["Avatar"]);
        Assert.Null(page.Last()["OperatorProfile"]);
        db.Run("UPDATE sys_user SET Avatar='[broken' WHERE Id='original-author'");
        var damaged = (await Run(f, request))["Data"]![0]!;
        Assert.Equal("worker", (string?)damaged["OperatorProfile"]!["Account"]);
        Assert.True(string.IsNullOrEmpty((string?)damaged["Avatar"]));
        db.Run("UPDATE sys_user SET IsDeleted=1 WHERE Id='original-author'");
        var old = (await Run(f, request))["Data"]![0]!;
        Assert.Equal("原作者", (string?)old["UserName"]);
        Assert.Null(old["OperatorProfile"]);
        Assert.Null(old["Avatar"]);
    }

    [Theory]
    [InlineData("log-reader", "different-role", "actor", true, false)]
    [InlineData("granted", "granted", "actor", true, true)]
    [InlineData("log-reader", "log-reader", "other", true, false)]
    [InlineData("log-reader", "log-reader", "actor", false, false)]
    [InlineData("log-reader", "log-reader", null, true, false)]
    public async Task LogRoleUsesCurrentParentAuthorization(string required, string effective, string? viewer, bool active, bool visible)
    {
        // 令牌始终携带旧的 log-reader，只有父表授权时重新核实过的有效角色生效。
        var f = new RelatedDataFixture {
            IsAdministrator = true, LogRoles = new JArray(required).ToString(),
            Authorization = viewer == null ? null : new FormEngineAuthorizationSnapshot
            {
                IsActiveUser = active, UserId = viewer, EffectiveRoleIds = new() { effective }
            }
        };
        var request = Request("DataLog");
        request["_AuthorizationSnapshot"] = new JObject { ["UserId"] = "actor", ["IsActiveUser"] = true, ["EffectiveRoleIds"] = new JArray(required) };
        var result = await Run(f, request);
        Assert.Equal(visible, result["Data"]![0]!["UserName"] != null);
        Assert.Equal(visible ? 1 : 0, f.DirectoryReads);
    }

    [Fact]
    public async Task LogRoleAcceptsStoredRoleObjects()
    {
        var f = new RelatedDataFixture { IsAdministrator = true, LogRoles = """[{"Id":"LOG-reader"}]""" };
        var result = await Run(f, "DataLog");
        Assert.Equal("原作者", (string?)result["Data"]![0]!["UserName"]);
    }

    [Theory]
    [InlineData("invalid")]
    [InlineData("[\"another-role\"]")]
    [InlineData("[{}]")]
    public async Task LogRoleCannotBeOverriddenByTheRequest(string roles)
    {
        var f = new RelatedDataFixture { IsAdministrator = true, LogRoles = roles };
        var req = Request("DataLog");
        req["DataLogRole"] = new JArray("log-reader");
        var result = await Run(f, req);
        Assert.Null(result["Data"]![0]!["UserName"]);
        Assert.Equal(0, f.DirectoryReads);
    }

    [Fact]
    public async Task AdministratorBusinessVersionReadsOnlyTheSelectedProjectedSnapshot()
    {
        var f=new RelatedDataFixture { IsAdministrator=true, StoredVersion="""{"Id":"same-row-id","Name":"previous","Phone":"OLD-PRIVATE-PHONE","Pwd":"OLD-PASSWORD","Unknown":"OLD-UNKNOWN","Settings":{"Display":"before","Token":"OLD-TOKEN"}}""" };
        var request=Request("DataVersion");request["VersionId"]="owned";
        var result=await Run(f,request);
        Assert.Equal(1,(int)result["Code"]!);Assert.Equal("Authorized",(string?)result["DataAppend"]!["HistoryContentMode"]);Assert.Equal("Data",(string?)result["DataAppend"]!["HistoryContentKind"]);
        var snapshot=JObject.Parse((string)result["Data"]![0]!["Data"]!);
        Assert.Equal("previous",(string?)snapshot["Name"]);Assert.Equal("before",(string?)snapshot["Settings"]!["Display"]);
        Assert.DoesNotContain("OLD-",result.ToString());Assert.Null(snapshot["Phone"]);Assert.Null(snapshot["Pwd"]);Assert.Null(snapshot["Unknown"]);
        Assert.Equal(1,Assert.Single(f.AuxiliaryArguments)._PageSize);Assert.Equal(1,f.ParentReads);
    }

    [Fact]
    public async Task AdministratorLogDetailUsesCurrentFieldLabelsAndNeverLeaksMasks()
    {
        var f=new RelatedDataFixture { IsAdministrator=true, StoredLog="""[{"Name":"Name","Label":"OLD-LABEL","OVal":"before","NVal":"after"},{"Name":"Phone","OVal":"OLD-PRIVATE"},{"Name":"Pwd","NVal":"OLD-SECRET"}]""" };
        var request=Request("DataLog");request["LogId"]="owned";var result=await Run(f,request);
        Assert.Equal(1,(int)result["Code"]!);Assert.Equal("Authorized",(string?)result["DataAppend"]!["HistoryContentMode"]);
        var changes=JArray.Parse((string)result["Data"]![0]!["Content"]!);Assert.Single(changes);Assert.Equal("字段Name",(string?)changes[0]!["Label"]);
        Assert.DoesNotContain("OLD-",result.ToString());Assert.Equal(1,Assert.Single(f.AuxiliaryArguments)._PageSize);
        Assert.Equal(0, f.DirectoryReads);
        Assert.Null(result["Data"]![0]!["UserName"]);
    }

    [Theory]
    [InlineData("DataVersion","VersionId")][InlineData("DataLog","LogId")]
    public async Task AdministratorSaasSafeMetadataHistoryIsReadableWithoutInfrastructureSecrets(string type,string idField)
    {
        var f=new RelatedDataFixture{IsAdministrator=true,ParentTableName="sys_osclients",StoredVersion="""{"Id":"same-row-id","ClientName":"previous-client","RedisHost":"OLD-ENDPOINT","TranslateKey":"OLD-CREDENTIAL"}""",StoredLog="""[{"Name":"ClientName","OVal":"previous-client","NVal":"current-client"},{"Name":"RedisHost","OVal":"OLD-ENDPOINT"}]"""};
        var request=Request(type);request[idField]="owned";var result=await Run(f,request);
        Assert.Equal(1,(int)result["Code"]!);Assert.Equal("Authorized",(string?)result["DataAppend"]!["HistoryContentMode"]);
        Assert.Contains("previous-client",result.ToString());Assert.DoesNotContain("OLD-",result.ToString());Assert.Equal(1,f.ParentReads);
    }

    [Theory]
    [InlineData("DataLog","LogId")][InlineData("DataVersion","VersionId")]
    public async Task OrdinaryAndAccessKeyIdentitiesCannotReadHistoryBodies(string type,string idField)
    {
        foreach(var accessKey in new[]{false,true})
        {
            var f=new RelatedDataFixture { IsAdministrator=accessKey,AccessKeySession=accessKey };
            var request=Request(type);request[idField]="owned";
            var result=await Run(f,request);Assert.NotEqual(1,(int)result["Code"]!);Assert.Empty(f.AuxiliaryArguments);
        }
    }

    [Fact]
    public async Task ForeignLogIdAndRemovedParentFieldsNeverExposeContent()
    {
        var f=new RelatedDataFixture { IsAdministrator=true,RemoveNameInProjection=true,StoredLog="""[{"Name":"Name","OVal":"OLD-DELETED"}]""" };
        var request=Request("DataLog");request["LogId"]="other-table";var denied=await Run(f,request);Assert.NotEqual(1,(int)denied["Code"]!);
        request["LogId"]="owned";var result=await Run(f,request);Assert.Equal(1,(int)result["Code"]!);Assert.Empty(JArray.Parse((string)result["Data"]![0]!["Content"]!));Assert.DoesNotContain("OLD-DELETED",result.ToString());
    }

    [Theory]
    [InlineData(false, "sys_apiengine", "owned")]
    [InlineData(true, "sys_osclients", "owned")]
    [InlineData(true, "sys_apiengine", "other-table")]
    public async Task VersionBodyRequiresLiveAdministratorCodeTableAndExactParent(bool admin, string table, string id)
    {
        var f = new RelatedDataFixture { IsAdministrator = admin, ParentTableName = table };
        var request = Request("DataVersion"); request["VersionId"] = id;
        var result = await Run(f, request);
        Assert.NotEqual(1, result["Code"]!.Value<int>());
        Assert.DoesNotContain("return 1", result.ToString());
    }

    [Theory]
    [InlineData("647b78a5-ae91-4b4a-8d49-abd98405c5dc")]
    [InlineData("01M2FC0G2XBTD08V5PBPVYV63X")]
    public async Task CommentWriteBindsParentAuthorAndReplyAndReusesRequestId(string requestId)
    {
        var f = new RelatedDataFixture();
        var request = Request("DataComment");
        request["RequestId"] = requestId; request["Content"] = "测试评论";
        request["ParentCommentId"] = "owned"; request["TableId"] = "forged-table";
        request["UserId"] = "forged-user"; request["ReplyToContent"] = "forged-content";
        var first = await Run(f, request, "AddFormComment");
        Assert.Equal(1, first["Code"]!.Value<int>());
        var row = Assert.Single(f.WrittenComments);
        Assert.Equal("canonical-table-a", row["ParentTableId"]!.Value<string>());
        Assert.Equal("actor", row["UserId"]!.Value<string>());
        Assert.Equal("original-author", row["ReplyToUserId"]!.Value<string>());
        Assert.Equal("RAW-CHANGE-CONTENT", row["ReplyToContent"]!.Value<string>());
        var second = await Run(f, request, "AddFormComment");
        Assert.Equal(1, second["Code"]!.Value<int>()); Assert.Single(f.WrittenComments);
    }

    [Theory]
    [InlineData("not-an-id")]
    [InlineData("01M2FC0G2XBTD08V5PBPVYV63X-extra")]
    public async Task InvalidCommentSubmissionIdDoesNotWrite(string id)
    {
        var fixture = new RelatedDataFixture();
        var request = Request("DataComment"); request["RequestId"] = id; request["Content"] = "测试";
        Assert.NotEqual(1, (await Run(fixture, request, "AddFormComment"))["Code"]!.Value<int>());
        Assert.Empty(fixture.WrittenComments);
    }

    [Theory]
    [InlineData("other-table", true)]
    [InlineData("owned", false)]
    public async Task UnauthorizedReplyOrParentCannotWriteComment(string reply, bool readable)
    {
        var f = new RelatedDataFixture { ParentExists = readable };
        var request = Request("DataComment"); request["ParentCommentId"] = reply;
        request["RequestId"] = Guid.NewGuid().ToString(); request["Content"] = "测试";
        var result = await Run(f, request, "AddFormComment");
        Assert.NotEqual(1, result["Code"]!.Value<int>()); Assert.Empty(f.WrittenComments);
    }

    private static Task<JObject> Run(RelatedDataFixture fixture, string type) => Run(fixture, Request(type));
    private static async Task<JObject> Run(RelatedDataFixture fixture, JObject request, string method = "GetFormRelatedData")
    {
        var probe = Activator.CreateInstance(ProbeType.Value, fixture)!;
        fixture.IsTrusted = argument => (bool)ProbeType.Value.GetMethod("CheckTrust")!.Invoke(probe, new[] { argument })!;
        var task = (Task<JsonResult>)ProbeType.Value.GetMethod(method)!.Invoke(probe, new object[] { request })!;
        return JObject.FromObject((await task).Value!);
    }

    private static Type CompileProductionMethods()
    {
        var root = FindRoot();
        var path = Environment.GetEnvironmentVariable("TEST_RELATED_CONTROLLER_SOURCE")
            ?? Path.Combine(root, "Microi.Server/Microi.net.Api/Controllers/FormEngineController.cs");
        var syntax = CSharpSyntaxTree.ParseText(File.ReadAllText(path)).GetRoot();
        var names = new[] { "GetFormRelatedData", "AddFormComment", "DefaultParam", "SetCurrentUserParam", "EnsureLang", "GetRequestLang" };
        var methods = names.Select(name => syntax.DescendantNodes().OfType<MethodDeclarationSyntax>()
            .Single(m => m.Identifier.Text == name).ToFullString());
        var formPath = Path.Combine(root, "Microi.Server/Microi.net/FormEngine/FormEngine.cs");
        // 公开工作区没有私仓源码时，执行其正式程序集的同一私有判定，不跳过用例。
        var trust = File.Exists(formPath)
            ? CSharpSyntaxTree.ParseText(File.ReadAllText(formPath)).GetRoot().DescendantNodes()
                .OfType<MethodDeclarationSyntax>().Single(m => m.Identifier.Text == "IsTrustedServerFormEngineArgument").ToFullString()
            : """
                private static bool IsTrustedServerFormEngineArgument(object argument) {
                    var type = Type.GetType("Microi.net.FormEngine, Microi.net", true);
                    var method = type.GetMethod("IsTrustedServerFormEngineArgument", System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic);
                    return (bool)method.Invoke(null, new[] {argument});
                }
                """;
        // 只有 I/O 边界被替换：DefaultParam 和可信标记判定均从生产源码原样编译，
        // 所以伪造租户测试不会因测试自行实现一份“正确清洗器”而虚假通过。
        var source = """
            using System; using System.Linq; using System.Collections.Generic; using System.Threading.Tasks;
            using Dos.Common; using Microi.net; using Newtonsoft.Json.Linq;
            using Microsoft.AspNetCore.Mvc; using Microsoft.AspNetCore.Http;
            using Microi.Tests.Common;
            using Microi.Tests.Generated;
            public class RelatedDataProbe : Controller {
                public RelatedDataFixture MicroiEngine {get;}
                private FormRelatedDataRuntime FormRelatedDataService => new(MicroiEngine);
                public RelatedDataFixture.TokenSource DiyToken => MicroiEngine.Token;
                public RelatedDataProbe(RelatedDataFixture fixture) { MicroiEngine=fixture; ControllerContext=new ControllerContext {HttpContext=new DefaultHttpContext()}; }
                private Task<JObject> MergeRequestParam(JObject param) => Task.FromResult(param);
                public bool CheckTrust(object argument) => IsTrustedServerFormEngineArgument(argument);
            """ + string.Join("\n", methods) + trust + "}";
        var refs = ((string?)AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") ?? "")
            .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
            .Concat(new[] { typeof(RelatedDataFixture).Assembly.Location, typeof(DiyTableRowParam).Assembly.Location, typeof(FormEngine).Assembly.Location,
                typeof(DosResult).Assembly.Location, typeof(Dos.ORM.DbTrans).Assembly.Location, typeof(JObject).Assembly.Location, typeof(Controller).Assembly.Location,
                typeof(Microsoft.CSharp.RuntimeBinder.Binder).Assembly.Location })
            .Distinct(StringComparer.OrdinalIgnoreCase).Select(p => MetadataReference.CreateFromFile(p));
        // Controller 依赖内部身份转交原子；一并编译真实源码，保留可访问边界和全部安全断言，
        // 不将内部生产 API 改成 public，也不在测试里手写替代身份处理实现。
        var identityHelper = File.ReadAllText(Path.Combine(root,
            "Microi.Server/Microi.Core/Runtime/HttpOwnedIdentityTransfer.cs"));
        // 执行完整生产服务，仅替换数据库与主库身份复核边界；不在测试里重写业务逻辑。
        var servicePath = Environment.GetEnvironmentVariable("TEST_RELATED_SERVICE_SOURCE")
            ?? Path.Combine(root,"Microi.Server/Microi.Core/FormEngine/FormRelatedDataService.cs");
        var service = File.ReadAllText(servicePath)
            .Replace("namespace Microi.net", "namespace Microi.Tests.Generated")
            .Replace("public static class FormRelatedDataService", "public class FormRelatedDataRuntime")
            .Replace("FormLogOperatorDirectory.Attach(", "MicroiEngine.AttachLogOperators(")
            .Replace("public static Task<object>", "public Task<object>")
            .Replace("private static async Task<object>", "private async Task<object>")
            .Replace("public Task<object> GetAsync", "public RelatedDataFixture MicroiEngine {get;} public RelatedDataFixture PlatformAdministratorSecurity => MicroiEngine; public FormRelatedDataRuntime(RelatedDataFixture f) {MicroiEngine=f;} public Task<object> GetAsync");
        service = "using Microi.net; using Microi.Tests.Common;\n" + service;
        var compilation = CSharpCompilation.Create("RelatedDataProbe_" + Guid.NewGuid().ToString("N"),
            new[] { CSharpSyntaxTree.ParseText(source), CSharpSyntaxTree.ParseText(identityHelper), CSharpSyntaxTree.ParseText(service) }, refs,
            new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary));
        using var stream = new MemoryStream(); var emitted = compilation.Emit(stream);
        Assert.True(emitted.Success, string.Join(Environment.NewLine, emitted.Diagnostics));
        stream.Position=0;
        return AssemblyLoadContext.Default.LoadFromStream(stream).GetType("RelatedDataProbe")!;
    }

    private static string FindRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir != null; dir = dir.Parent)
            if (Directory.Exists(Path.Combine(dir.FullName, "Microi.Server"))) return dir.FullName;
        throw new DirectoryNotFoundException("无法定位生产源码根");
    }
}

/// <summary>有界数据库替身；按查询条件执行筛选，故同 Id 异表及投影失败能被真实断言捕获。</summary>
public class RelatedDataFixture
{
    public RelatedDataFixture FormEngine => this;
    public TokenSource Token { get; } = new();
    public List<string> Calls { get; } = new();
    public List<DiyTableRowParam> AuxiliaryArguments { get; } = new();
    public List<DiyTableRowParam> ParentAuthorizationArguments { get; } = new();
    public List<DiyTableRowParam> ParentReadArguments { get; } = new();
    public Func<object, bool> IsTrusted { get; set; } = _ => false;
    public bool MenuAllowed { get; set; } = true;
    public bool ParentExists { get; set; } = true;
    public string ParentOwner { get; set; } = "actor";
    public int ParentReads { get; private set; }
    public string? FailAuxiliaryTable { get; set; }
    public bool CommentTableBound { get; set; } = true;
    public bool? CommentEnabled { get; set; }
    public bool CommentRequestHashAvailable { get; set; }
    public string? CommentBeforeServer { get; set; }
    public string CommentBindingField { get; set; } = "ParentTableId";
    public bool IsAdministrator { get; set; }
    public string? DirectoryTenant { get; set; }
    public string? LogRoles { get; set; }
    public FormEngineAuthorizationSnapshot? Authorization { get; set; } = new()
    {
        IsActiveUser = true, UserId = "actor", EffectiveRoleIds = new() { "log-reader" }
    };
    public int DirectoryReads { get; private set; }
    public void AttachLogOperators(string tenant, string viewerId, List<JObject> rows)
    {
        Assert.Equal("tenant-a", tenant);
        Assert.Equal("actor", viewerId);
        DirectoryReads++;
        // 只替换租户到数据库的映射，运行与线上相同的目录查询和结果投影。
        if (DirectoryTenant != null) FormLogOperatorDirectory.Attach(DirectoryTenant, viewerId, rows);
    }
    public bool AccessKeySession { get; set; }
    public bool RemoveNameInProjection { get; set; }
    public string? StoredVersion { get; set; }
    public string? StoredLog { get; set; }
    public string ParentTableName { get; set; } = "ordinary_table";
    public List<JObject> WrittenComments { get; } = new();
    public bool IsCurrentPlatformAdministrator(string osClient, JObject user) => IsAdministrator;
    public Task<DosResult<dynamic>> GetDiyTable(string id, string osClient, string lang) =>
        Task.FromResult(new DosResult<dynamic>(1, new JObject { ["Id"] = id, ["Name"] = ParentTableName, ["EnableDataComment"] = CommentEnabled,
            ["DataCommentBeforeServerV8"] = CommentBeforeServer, ["EnableDataLog"] = 1, ["DataLogRole"] = LogRoles }));
    public Task<DosResult> AddFormDataAsync(DiyTableRowParam p)
    {
        Assert.Equal("diy_comment", p.FormEngineKey); Assert.True(IsTrusted(p));
        Assert.Equal(p._RowModel["Id"]!.Value<string>(), p.Id);
        WrittenComments.Add((JObject)p._RowModel.DeepClone());
        return Task.FromResult(new DosResult(1));
    }

    public class TokenSource
    {
        public Task<TokenContext> GetCurrentToken() => Task.FromResult(new TokenContext());
        public string GetCurrentOsClient() => "tenant-a";
    }
    public class TokenContext
    {
        public string OsClient => "tenant-a";
        public JObject CurrentUser => new() { ["Id"] = "actor", ["Level"] = 10, ["RoleIds"] = new JArray("log-reader") };
    }

    public Task<DosResult> AuthorizeClientTableOperationAsync(DiyTableRowParam param, string operation)
    {
        ParentAuthorizationArguments.Add(param);
        Calls.Add("authorize"); Assert.Equal("Client", param._InvokeType); Assert.False(param._TrustedServerInvocation);
        Assert.Equal("Read", operation); Assert.Equal("tenant-a", param.OsClient);
        param.TableId = "canonical-table-a";
        param._AuthorizationSnapshot = Authorization;
        return Task.FromResult(new DosResult(MenuAllowed ? 1 : 0, null, MenuAllowed ? "" : "PARENT_MENU_FORBIDDEN"));
    }

    public Task<DosResult<dynamic>> GetFormDataAsync(object argument)
    {
        var param=Assert.IsType<DiyTableRowParam>(argument); Calls.Add("parent"); ParentReads++;
        ParentReadArguments.Add(param);
        Assert.Equal("Client", param._InvokeType); Assert.False(IsTrusted(param));
        Assert.Equal("actor", param._CurrentUser["Id"]!.Value<string>());
        if (!ParentExists) return Task.FromResult(new DosResult<dynamic>(2, null));
        // 运行真实 Jint throw 语义，模拟 FormEngine 已执行的父记录 DataFilter 边界。
        using var engine = new Engine();
        engine.SetValue("owner", ParentOwner); engine.SetValue("actor", "actor");
        try { engine.Execute("if(owner!==actor)throw new Error('PARENT_ROW_FORBIDDEN');"); }
        catch { return Task.FromResult(new DosResult<dynamic>(0, null, "PARENT_ROW_FORBIDDEN")); }
        var raw=new JObject { ["Id"]="same-row-id", ["Name"]="current", ["ClientName"]="current-client", ["RedisHost"]="current-host", ["TranslateKey"]="current-credential", ["Phone"]="current-phone", ["ApiV8Code"]="return 2;", ["Settings"]=new JObject{["Display"]="current"}, ["Pwd"]="current-password" };
        param._HistoryProjection?.Begin(param,raw,new[]{"Name","ClientName","RedisHost","TranslateKey","Phone","ApiV8Code","Settings","Pwd"}.Select(name=>new JObject{["Name"]=name,["Label"]="字段"+name,["Component"]="Text"}));
        var projected=(JObject)raw.DeepClone();projected["Phone"]="***";
        if(RemoveNameInProjection)projected.Remove("Name");
        if(AccessKeySession)param._CurrentUser["_AccessKeySession"]=true;
        param._HistoryProjection?.Complete(param,projected,Array.Empty<string>());
        return Task.FromResult(new DosResult<dynamic>(1, projected));
    }

    public Task<DosResultList<dynamic>> GetTableDataCountAsync(object argument) => Query(argument, true);
    public Task<DosResultList<dynamic>> GetTableDataAsync(object argument) => Query(argument, false);
    public Task<DosResultList<JObject>> GetDiyField(DiyFieldParam p)
    {
        Assert.True(ParentReads > 0);
        Assert.Equal("diy_comment",p.TableName); Assert.Equal("tenant-a",p.OsClient);
        var fields = CommentTableBound
            ? new List<JObject>{new(){["Name"]=CommentBindingField,["Type"]="varchar(36)"}}
            : new List<JObject>{new(){["Name"]="TableRowId",["Type"]="varchar(50)"}};
        if (CommentRequestHashAvailable) fields.Add(new JObject { ["Name"] = "RequestHash", ["Type"] = "varchar(64)" });
        return Task.FromResult(new DosResultList<JObject>{Code=1,Data=fields});
    }
    private Task<DosResultList<dynamic>> Query(object argument, bool count)
    {
        var p = argument as DiyTableRowParam ?? ((JObject)argument).ToObject<DiyTableRowParam>()!;
        Calls.Add(p.FormEngineKey);
        if (!IsTrusted(argument)) return Task.FromResult(new DosResultList<dynamic> { Code=0, Msg="AUXILIARY_TABLE_FORBIDDEN" });
        AuxiliaryArguments.Add(p);
        if(p.FormEngineKey==FailAuxiliaryTable) return Task.FromResult(new DosResultList<dynamic>{Code=0,Msg="AUXILIARY_QUERY_FAILED"});
        Assert.Equal("tenant-a",p.OsClient); Assert.Equal("Server",p._InvokeType);
        var rows = new[] { "canonical-table-a", "canonical-table-b" }.Select((table,index) => new JObject
        {
            ["Id"]=index==0?"owned":"other-table", ["DataId"]="same-row-id", ["TableRowId"]="same-row-id",
            ["TableId"]=table, ["ParentTableId"]=table, ["CreateTime"]="2026-09-10 00:00:00", ["CreateUserName"]="用户",
            ["Type"]="Update", ["Action"]="Update", ["Version"]=1,
            ["Data"]="{\"Id\":\"same-row-id\",\"ApiV8Code\":\"return 1;\",\"Phone\":\"HISTORICAL-PRIVATE-PHONE\"}",
            ["Content"]="RAW-CHANGE-CONTENT", ["UserId"]="original-author", ["UserName"]="原作者", ["ParentCommentId"]=""
        }).ToList();
        if(p.FormEngineKey=="mic_data_version"&&StoredVersion!=null)foreach(var row in rows)row["Data"]=StoredVersion;
        if(p.FormEngineKey=="microi_datalog"&&StoredLog!=null)foreach(var row in rows)row["Content"]=StoredLog;
        if (p.FormEngineKey == "diy_comment") rows.AddRange(WrittenComments);
        foreach (JArray condition in JArray.FromObject(p._Where))
        {
            Assert.Equal("=",condition[1]!.Value<string>());
            rows=rows.Where(r=>r[condition[0]!.Value<string>()!]!.ToString()==condition[2]!.ToString()).ToList();
        }
        var total=rows.Count;
        if(p._SelectFields?.Count>0) rows=rows.Select(r=>new JObject(r.Properties().Where(prop=>p._SelectFields.Contains(prop.Name)).Select(prop=>new JProperty(prop.Name,prop.Value)))).ToList();
        return Task.FromResult(new DosResultList<dynamic>{Code=1,Data=rows.Cast<dynamic>().ToList(),DataCount=total});
    }
}
