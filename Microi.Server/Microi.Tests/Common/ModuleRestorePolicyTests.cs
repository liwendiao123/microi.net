using Microi.net;
using Microi.net.Api;
using Newtonsoft.Json.Linq;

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
}
