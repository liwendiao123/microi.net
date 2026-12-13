using System.Reflection;
using Dos.Common;
using Microi.net;
using Newtonsoft.Json.Linq;
namespace Microi.Tests.Common;

public class LeftTreeRuntimeTests
{
    private static JObject Row(string id,string? parent, int sort=0) => new() { ["Id"]=id,["ParentId"]=parent,["Sort"]=sort };
    [Fact]
    public void MissingOfficialRoleLayoutRespectsMenuIdentityAndTenantDeletion()
    {
        const string menu = "03e8ad12-e43f-49d0-81f9-6a4ee118b555";
        using var fixture = new PasswordSqliteFixture();
        fixture.Run("CREATE TABLE sys_menu(Id TEXT,Url TEXT,DiyTableId TEXT,ComponentPath TEXT,IsDeleted INTEGER)");
        fixture.Run("CREATE TABLE diy_LeftJoinRightView(Id TEXT,GuanlianCD TEXT,IsDeleted INTEGER)");
        fixture.Run($"INSERT INTO sys_menu VALUES('{menu}','/system/role','2e4739d3-03f8-4ebe-8290-a8334b75d2f5','/diy/left-right/LeftTreeJoinRightForm',0)");
        var layout = OfficialDirectoryLayouts.ResolveMissing(fixture.Db, menu);
        Assert.Equal("DeptIds", layout.Value<string>("ZibiaoGLZD"));
        Assert.Null(OfficialDirectoryLayouts.ResolveMissing(fixture.Db, "different"));
        fixture.Run("UPDATE sys_menu SET Url='/custom'");
        Assert.Null(OfficialDirectoryLayouts.ResolveMissing(fixture.Db, menu));
        fixture.Run("UPDATE sys_menu SET Url='/system/role'");
        fixture.Run($"INSERT INTO diy_LeftJoinRightView VALUES('custom','{menu}',1)");
        Assert.Null(OfficialDirectoryLayouts.ResolveMissing(fixture.Db, menu));
    }

    [Fact] public async Task SnapshotUsesNormalClientOwnerAndMenuForEveryPageWithCompleteStableCounts()
    {
        var engine=DispatchProxy.Create<IFormEngine,ScopeEngine>();var proxy=(ScopeEngine)(object)engine;
        proxy.Pages.Add(Enumerable.Range(0,100).Select(i=>Row("n"+i,i==0?null:"n"+(i-1))).ToList());
        proxy.Pages.Add(new(){Row("n100","n99")});proxy.Counts.AddRange(new[]{101,101});
        var user=new JObject{["Id"]="actual-user"};
        var rows=await LeftTreeScopeRuntime.ReadAuthorizedSnapshotAsync(engine,"actual-tenant",user,"left-menu","business_tree","ParentId","Id","Sort");
        Assert.Equal(101,rows.Count);Assert.Equal(2,proxy.Queries.Count);
        foreach(var query in proxy.Queries)
        {
            Assert.Equal("actual-tenant",query.OsClient);Assert.Equal("Client",query._InvokeType);Assert.False(query._TrustedServerInvocation);
            Assert.Equal("actual-user",query._CurrentUser["Id"]!.ToString());Assert.NotSame(user,query._CurrentUser);
            Assert.Equal("left-menu",query._SysMenuId);Assert.Equal("business_tree",query.FormEngineKey);Assert.Null(query._AuthorizationPolicy);
            Assert.Equal(100,query._PageSize);Assert.Equal(new[]{"Sort","Id"},query._OrderBys.Keys);
        }
        Assert.Equal(101,LeftTreeScopeRuntime.ResolveValues(rows,"ParentId","Id","Sort","n0").Count);
    }
    [Theory][InlineData("denied")][InlineData("changed")][InlineData("incomplete")][InlineData("duplicate")][InlineData("budget")]
    public async Task SnapshotNeverPromotesUnauthorizedOrPartialPagesToACompleteScope(string mode)
    {
        var engine=DispatchProxy.Create<IFormEngine,ScopeEngine>();var proxy=(ScopeEngine)(object)engine;
        proxy.Pages.Add(Enumerable.Range(0,100).Select(i=>Row("n"+i,null)).ToList());
        proxy.Pages.Add(new(){Row(mode=="duplicate"?"n0":"last",null)});proxy.Counts.AddRange(new[]{101,mode=="changed"?102:101});
        if(mode=="denied")proxy.Code=0;
        if(mode=="incomplete")proxy.Pages[0].RemoveAt(99);
        if(mode=="budget")proxy.Counts[0]=10001;
        await Assert.ThrowsAsync<InvalidOperationException>(()=>LeftTreeScopeRuntime.ReadAuthorizedSnapshotAsync(engine,"t",new JObject{["Id"]="u"},"m","tree","ParentId","Id","Sort"));
    }
    [Fact] public void SortAndAuthorizedIntersectionDoNotCrossAnInvisibleMiddleNode()
    {
        var rows=new[]{Row("root",null),Row("late","root",4),Row("early","root",1),Row("hidden-child","invisible"),Row("orphan","missing")};
        Assert.Equal(new[]{"root","early","late"},LeftTreeScopeRuntime.ResolveValues(rows,"ParentId","Id","Sort","root"));
        Assert.Throws<InvalidOperationException>(()=>LeftTreeScopeRuntime.ResolveValues(rows,"ParentId","Id","Sort","invisible"));
        var missing=(JObject)rows[0].DeepClone();missing.Remove("ParentId");
        Assert.Throws<InvalidOperationException>(()=>LeftTreeScopeRuntime.ResolveValues(new[]{missing},"ParentId","Id","Sort","root"));
    }
    public class ScopeEngine : DispatchProxy
    {
        public readonly List<List<JObject>> Pages=new();public readonly List<int> Counts=new();public readonly List<DiyTableRowParam> Queries=new();public int Code=1;
        protected override object? Invoke(MethodInfo? targetMethod,object?[]? args)
        {
            if(targetMethod?.Name!="GetTableDataAsync")throw new InvalidOperationException("unexpected runtime call");
            var query=(DiyTableRowParam)args![0]!;Queries.Add(query);var index=Queries.Count-1;
            return Task.FromResult(new DosResultList<dynamic>(Code,Pages[index].Cast<dynamic>().ToList()){DataCount=Counts[index]});
        }
    }
    private static void Config(PasswordSqliteFixture f,int? enabled=1)
    {
        f.Run("CREATE TABLE diy_LeftJoinRightView(Id TEXT,IsDeleted INTEGER,GuanlianCD TEXT,RightLoadDescendants INTEGER,ShuxingGLCD TEXT,GuanlianBD TEXT,FubiaoGLZD TEXT,ZibiaoGLZD TEXT,GuanlianPPLJ TEXT)");
        f.Run("INSERT INTO diy_LeftJoinRightView VALUES('configuration',0,'[\"root-menu\",\"right-menu\"]',@enabled,'[\"root-menu\",\"left-menu\"]','business_tree','Id','DeptId','=')",new(){["enabled"]=enabled});
    }
    [Fact] public async Task FullResolverUsesRealMetadataSqlExactMenuAndOrdinaryAuthorizationAtBothSides()
    {
        using var f=new PasswordSqliteFixture();Config(f);var engine=DispatchProxy.Create<IFormEngine,FullScopeEngine>();
        var proxy=(FullScopeEngine)(object)engine;using var memory=new PasswordMemorySessionScope(engine);
        var result=await LeftTreeScopeRuntime.ResolveAsync(f.Tenant,new JObject{["Id"]="ordinary-owner"},"right-menu","parent");
        Assert.Equal(1,result.Code);var data=JObject.FromObject(result.Data);
        Assert.Equal(new[]{"parent","child"},data["Values"]!.Values<string>());Assert.Equal("configuration",data["ConfigId"]!.ToString());
        Assert.Equal(new[]{"right-menu","left-menu"},proxy.Authorization.Select(q=>q._SysMenuId));
        Assert.All(proxy.Authorization.Concat(proxy.Reads),q=>{Assert.Equal(f.Tenant,q.OsClient);Assert.Equal("ordinary-owner",q._CurrentUser["Id"]!.ToString());Assert.Equal("Client",q._InvokeType);Assert.False(q._TrustedServerInvocation);});
    }
    [Theory][InlineData(null)][InlineData(0)] public async Task MissingOrFalseFlagNeverStartsADescendantSnapshot(int? enabled)
    {
        using var f=new PasswordSqliteFixture();Config(f,enabled);var engine=DispatchProxy.Create<IFormEngine,FullScopeEngine>();
        var proxy=(FullScopeEngine)(object)engine;using var memory=new PasswordMemorySessionScope(engine);
        Assert.Equal(0,(await LeftTreeScopeRuntime.ResolveAsync(f.Tenant,new JObject{["Id"]="u"},"right-menu","parent")).Code);
        Assert.Single(proxy.Authorization);Assert.Empty(proxy.Reads);
    }
    [Theory][InlineData("duplicate")][InlineData("substring")][InlineData("denied-left")][InlineData("wrong-binding")]
    public async Task FullResolverRejectsDuplicateSubstringConfigurationDeniedMenuAndWrongBinding(string mode)
    {
        using var f=new PasswordSqliteFixture();Config(f);var engine=DispatchProxy.Create<IFormEngine,FullScopeEngine>();
        var proxy=(FullScopeEngine)(object)engine;proxy.Mode=mode;using var memory=new PasswordMemorySessionScope(engine);
        if(mode=="duplicate")f.Run("INSERT INTO diy_LeftJoinRightView SELECT 'dupe',IsDeleted,GuanlianCD,RightLoadDescendants,ShuxingGLCD,GuanlianBD,FubiaoGLZD,ZibiaoGLZD,GuanlianPPLJ FROM diy_LeftJoinRightView");
        if(mode=="substring")f.Run("UPDATE diy_LeftJoinRightView SET GuanlianCD='[\"root-menu\",\"right-menu-evil\"]'");
        Assert.Equal(0,(await LeftTreeScopeRuntime.ResolveAsync(f.Tenant,new JObject{["Id"]="u"},"right-menu","parent")).Code);
        Assert.Empty(proxy.Reads);
    }
    public class FullScopeEngine:DispatchProxy
    {
        internal string Mode="";internal List<DiyTableRowParam> Authorization=new(),Reads=new();
        protected override object? Invoke(MethodInfo? method,object?[]? args)
        {
            switch(method!.Name)
            {
                case "AuthorizeClientMenuMetadataOperationAsync":var permission=(DiyTableRowParam)args![0]!;Authorization.Add(permission);return Task.FromResult(new DosResult(Mode=="denied-left"&&permission._SysMenuId=="left-menu"?0:1));
                case "GetSysMenuModel":return Task.FromResult(new DosResult<dynamic>(1,new{Id="left-menu",DiyTableId=Mode=="wrong-binding"?"other":"tree"}));
                case "GetDiyTable":return Task.FromResult(new DosResult<dynamic>(1,new{Id="tree",Name="business_tree",IsTree=1,TreeParentField="ParentId"}));
                case "GetDiyField":return Task.FromResult(new DosResultList<JObject>(1,new[]{"Id","ParentId","Sort"}.Select(name=>new JObject{["Name"]=name}).ToList()));
                case "GetTableDataAsync":Reads.Add((DiyTableRowParam)args![0]!);return Task.FromResult(new DosResultList<dynamic>(1,new List<dynamic>{Row("parent",null),Row("child","parent"),Row("private-grandchild","invisible-parent")}){DataCount=3});
                default:throw new InvalidOperationException("unexpected native contract call "+method.Name);
            }
        }
    }
}
