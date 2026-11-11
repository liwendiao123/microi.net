using Microi.net;
using Microi.net.Api;
using Newtonsoft.Json.Linq;
using Dos.ORM;
using System.Data;

namespace Microi.Tests.Common;

public sealed class ModuleRestorePolicyTests
{
    private static JObject Snapshot()
    {
        var module=JObject.Parse("""{"Id":"old","Name":"Notifications","Url":"/notifications","ParentId":"parent","OpenType":"MicroService","ComponentPath":"/micro-app/host","MicroServiceId":"service","MicroServicePageId":"page","MicroServiceRoutePath":"/notifications","IsDeleted":1,"ImportTemplate":"","PageBtns":"[]"}""");
        var duplicate=(JObject)module.DeepClone();duplicate["Id"]="duplicate";duplicate["IsDeleted"]=0;duplicate["ImportTemplate"]=JValue.CreateNull();
        return new JObject{["Protocol"]="ModuleRestore/1",["Tenant"]="fixture",["Module"]=module,["Duplicate"]=duplicate,
            ["Permissions"]=JArray.Parse("""[{"Id":"original-link","FkId":"old","RoleId":"user","Type":"Menu","IsDeleted":0},{"Id":"duplicate-link","FkId":"duplicate","RoleId":"admin","Type":"Menu","IsDeleted":0}]"""),
            ["AdministratorRoleIds"]=new JArray("admin"),["DuplicateReferences"]=new JArray(),["ParentAvailable"]=true,["RouteConflict"]=false,["RetirePermissionIds"]=new JArray("duplicate-link")};
    }

    [Fact] public void InspectAndRestoreRequestAreNarrowAndDifferent()
    {
        Assert.True(V8McpLogic.ValidateModuleRestoreRequest(JObject.Parse("""{"Action":"Inspect","ModuleId":"old","DuplicateModuleId":"duplicate"}""")));
        var restore=new JObject{["Action"]="Restore",["ModuleId"]="old",["ExpectedHash"]=new string('a',64),["RetirePermissionIds"]=new JArray(),["ConfirmExecution"]="later"};
        Assert.True(V8McpLogic.ValidateModuleRestoreRequest(restore));
        foreach(var property in new[]{"OsClient","CurrentUser","Sql","TableName","Field","IsDeleted"}){var invalid=(JObject)restore.DeepClone();invalid[property]="injected";Assert.False(V8McpLogic.ValidateModuleRestoreRequest(invalid));}
    }
    [Theory]
    [InlineData("{\"Action\":\"Inspect\",\"ModuleId\":\"old\",\"ExpectedHash\":\"x\"}")]
    [InlineData("{\"Action\":\"Inspect\",\"ModuleId\":\"old\",\"DuplicateModuleId\":\"old\"}")]
    [InlineData("{\"Action\":\"Restore\",\"ModuleId\":\"old\",\"RetirePermissionIds\":[]}")]
    [InlineData("{\"Action\":\"Inspect\",\"ModuleId\":\"x;drop\"}")]
    public void InvalidRequestFailsClosed(string json)=>Assert.False(V8McpLogic.ValidateModuleRestoreRequest(JObject.Parse(json)));
    [Fact] public void OriginalPermissionsAndUnrelatedConfigurationArePreserved()
    {
        var before=Snapshot();Assert.Equal("",V8McpLogic.ValidateModuleRestoreSnapshot(before,false));
        Assert.Equal(new[]{"duplicate-link"},V8McpLogic.EligibleModuleRestoreLinks(before));
        var after=(JObject)before.DeepClone();after["Module"]!["IsDeleted"]=0;after["Duplicate"]!["IsDeleted"]=1;after["Permissions"]![1]!["IsDeleted"]=1;
        Assert.Equal("",V8McpLogic.ValidateModuleRestoreSnapshot(after,true));
        Assert.Equal(V8McpLogic.ModuleRestoreHash(before),V8McpLogic.ModuleRestoreHash(V8McpLogic.ModuleRestorePriorState(after)));
        Assert.True(JToken.DeepEquals(before["Permissions"]![0],after["Permissions"]![0]));
        Assert.True(JToken.DeepEquals(before["Module"]!["PageBtns"],after["Module"]!["PageBtns"]));
    }
    [Fact] public void HashIsCanonicalAndBindsConfigurationPermissionsAndReferences()
    {
        var source=Snapshot();var hash=V8McpLogic.ModuleRestoreHash(source);Assert.Matches("^[a-f0-9]{64}$",hash);
        var reordered=new JObject(source.Properties().Reverse().Select(p=>new JProperty(p.Name,p.Value.DeepClone())));Assert.Equal(hash,V8McpLogic.ModuleRestoreHash(reordered));
        foreach(var mutate in new Action<JObject>[] {s=>s["Module"]!["PageBtns"]="changed",s=>s["Permissions"]![0]!["RoleId"]="other",s=>s["DuplicateReferences"]=new JArray(new JObject{["Table"]="sys_config",["Id"]="config",["Fields"]=new JArray("HomeMenuId")})}){var changed=(JObject)source.DeepClone();mutate(changed);Assert.NotEqual(hash,V8McpLogic.ModuleRestoreHash(changed));}
    }
    [Theory]
    [InlineData("RouteConflict","RouteConflict")]
    [InlineData("ParentAvailable","ParentUnavailable")]
    public void RouteAndParentFailuresPreventRestore(string field,string reason)
    {var snapshot=Snapshot();snapshot[field]=field=="RouteConflict";Assert.Equal(reason,V8McpLogic.ValidateModuleRestoreSnapshot(snapshot,false));}
    [Fact] public void DuplicateWithChildrenPreferencesOrUnknownJsonReferencesIsNotRetired()
    {var snapshot=Snapshot();snapshot["DuplicateReferences"]=new JArray(new JObject{["Table"]="sys_menu",["Id"]="child",["Fields"]=new JArray("ParentId")});Assert.Equal("DuplicateHasReferences",V8McpLogic.ValidateModuleRestoreSnapshot(snapshot,false));}
    [Fact] public void NonAdministratorPermissionIsNotSilentlyRemovedOrMigrated()
    {var snapshot=Snapshot();snapshot["Permissions"]![1]!["RoleId"]="user";Assert.Equal("DuplicateHasNonAdministratorPermissions",V8McpLogic.ValidateModuleRestoreSnapshot(snapshot,false));}
    [Fact] public void UnlistedPermissionCannotBeRetiredAndChangedDuplicateIsNotEquivalent()
    {
        var snapshot=Snapshot();snapshot["RetirePermissionIds"]=new JArray();Assert.Equal("RetirePermissionMismatch",V8McpLogic.ValidateModuleRestoreSnapshot(snapshot,false));
        snapshot=Snapshot();snapshot["Duplicate"]!["PageBtns"]="[{\"Id\":\"new-business-action\"}]";Assert.Equal("DuplicateNotEquivalent",V8McpLogic.ValidateModuleRestoreSnapshot(snapshot,false));
    }
    [Fact] public void SingleSoftDeletedMenuCanRestoreWithoutDuplicate()
    {var snapshot=Snapshot();snapshot["Duplicate"]=JValue.CreateNull();snapshot["RetirePermissionIds"]=new JArray();Assert.Equal("",V8McpLogic.ValidateModuleRestoreSnapshot(snapshot,false));}
    [Fact] public async Task AnonymousRejectedBeforeAnyDatabaseRead()
    {var result=await V8McpLogic.RestoreModule(new JObject{["Action"]="Inspect",["ModuleId"]="old"},null,CancellationToken.None);Assert.Equal(0,result.Code);Assert.Null(result.Data);}
    [Fact] public void DelegatedFullDevelopmentRoleCannotEnterRestoreControlPlane()
    {
        var auth=new McpRoleAuthorization();auth.Grants.Add(new McpRoleGrant{RoleId="developer",Policy=new(){Enabled=true,Scope="Full",CanWrite=true,CanDelete=true}});
        Assert.False(McpRoleRequestAuthorization.CanEnter(auth,"RestoreModule",V8McpScope.Admin));
        Assert.Equal(V8McpScope.Admin,McpRoleActionCatalog.Scopes["RestoreModule"]);
    }

    private static (JObject Definition, JArray Engines) VirtualSettings()
    {
        var engines = JArray.Parse(File.ReadAllText(Path.Combine(TestProjectPaths.ServerRoot(), "Microi.Tests", "Fixtures", "ModuleRestore", "legacy-personal-settings.json")));
        foreach (var engine in engines.OfType<JObject>())
        { engine["Id"] = engine["ApiEngineKey"]!.Value<string>(); engine["ApiAddress"] = "/apiengine/" + engine["ApiEngineKey"]; engine["IsEnable"] = 1; engine["IsDeleted"] = 0; }
        return (new JObject { ["Name"] = "rpt_user_setting", ["ReportId"] = "legacy-report", ["ApiReplace"] = "{\"Insert\":\"\",\"Update\":\"/apiengine/upt-personal-setting\",\"Delete\":\"\",\"Select\":\"/apiengine/get-personal-setting\"}" }, engines);
    }
    [Fact] public void KnownVirtualReportRequiresTheActualBoundAndAuditedLegacyEngines()
    {
        var proof = VirtualSettings(); Assert.True(V8McpLogic.IsKnownVirtualPersonalSettings(proof.Definition, proof.Engines));
        foreach (var mutate in new Action<JObject, JArray>[] {
            (d,e)=>d["DataBaseId"]="external", (d,e)=>d["ApiReplace"]="{\"Select\":\"/arbitrary\"}",
            (d,e)=>e[0]!["ApiAddress"]="/other", (d,e)=>e[0]!["ApiV8Code"]="return V8.Db.FromSql('SELECT * FROM unknown').ToArray();",
            (d,e)=>e[0]!["IsEnable"]=0, (d,e)=>e[0]!["StopHttp"]=1, (d,e)=>e[0]!["ApiRoutes"]="/shadow",
            (d,e)=>e.Add(e[0]!.DeepClone()), (d,e)=>d["ReportId"]="" })
        { var changed=VirtualSettings();mutate(changed.Definition,changed.Engines);Assert.False(V8McpLogic.IsKnownVirtualPersonalSettings(changed.Definition,changed.Engines)); }
        foreach(var e in proof.Engines.OfType<JObject>())e["ApiV8Code"]="\uFEFF"+e["ApiV8Code"]!.Value<string>()!.Replace("\n","\r\n")+"\r\n";
        Assert.True(V8McpLogic.IsKnownVirtualPersonalSettings(proof.Definition,proof.Engines));
    }
    [Fact] public void VirtualReportDefinitionAndCurrentEngineRouteAreBoundIntoTheRestoreHash()
    {
        var proof=VirtualSettings(); var snapshot=Snapshot();
        snapshot["VirtualReferenceMappings"]=new JArray(new JObject{["Definition"]=proof.Definition,["Engines"]=proof.Engines,["PhysicalSource"]="sys_user"});
        var original=V8McpLogic.ModuleRestoreHash(snapshot);
        snapshot["VirtualReferenceMappings"]![0]!["Engines"]![0]!["ApiRoutes"]="/new";
        Assert.NotEqual(original,V8McpLogic.ModuleRestoreHash(snapshot));
    }
    [Fact] public void RealOrmDynamicMaterializationPreservesNullableMetadataTypes()
    {
        var table=new DataTable();table.Columns.Add("Id",typeof(string));table.Columns.Add("IsDeleted",typeof(int));table.Columns.Add("Level",typeof(decimal));table.Columns.Add("UpdateTime",typeof(DateTime));
        table.Rows.Add("first",DBNull.Value,9999m,new DateTime(2026,11,11));table.Rows.Add("second",1,0m,DBNull.Value);
        using var reader=table.CreateDataReader();
        var rows=JArray.FromObject(EntityUtils.ReaderToEnumerable<dynamic>(reader).ToList());
        Assert.Equal(JTokenType.Null,rows[0]!["IsDeleted"]!.Type);
        Assert.Equal(9999,rows[0]!.Value<int?>("Level"));
        Assert.Equal("2026-11-11 00:00:00",rows[0]!["UpdateTime"]);
        Assert.Equal(1,rows[1]!.Value<int?>("IsDeleted"));
    }
    [Fact] public void RestoreDiagnosticRetainsStageAndProviderShapeWithoutExceptionMessages()
    {
        var diagnostic=V8McpLogic.ModuleRestoreFailureDiagnostic("Inspect","Read:rpt_user_setting","diagnostic-id",false,
            new InvalidOperationException("Password=must-not-log;SELECT * FROM private"));
        Assert.Equal("Read:rpt_user_setting",diagnostic["Stage"]);
        Assert.Equal(typeof(InvalidOperationException).FullName,diagnostic["Exceptions"]![0]!["Type"]);
        Assert.DoesNotContain("must-not-log",diagnostic.ToString());Assert.DoesNotContain("SELECT",diagnostic.ToString());
        Assert.False(diagnostic.Value<bool>("Persisted"));
    }
}
