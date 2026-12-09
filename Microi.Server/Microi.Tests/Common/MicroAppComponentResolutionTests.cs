using System.Reflection;
using Dos.Common;
using Microi.net;
using Microi.net.Api;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class MicroAppComponentResolutionTests
{
    private const string ComponentPath = "/loctek/BOM.vue";

    [Theory]
    [InlineData("/loctek/BOM.vue")]
    [InlineData("@/views/loctek/BOM.vue")]
    [InlineData("/src/views/loctek/BOM/index.vue")]
    [InlineData("~\\views\\loctek\\BOM")]
    public void HistoricalFieldAliasesNormalizeToTheSameComponent(string input)
    {
        Assert.Equal("/loctek/bom", MicroAppComponentResolver.NormalizeLegacyPath(input));
    }

    [Theory]
    [InlineData("https://elsewhere/loctek/BOM.vue")]
    [InlineData("/loctek/../BOM.vue")]
    [InlineData("/loctek/%2e%2e/BOM.vue")]
    [InlineData("/")]
    public void LegacyPathRejectsUrlsAndTraversal(string input)
    {
        Assert.Null(MicroAppComponentResolver.NormalizeLegacyPath(input));
    }

    [Fact]
    public async Task ResolvesOneEnabledPageOnlyAfterTheExactMenuFieldAndRecordChecks()
    {
        using var database = CreateMetadata();
        var formEngine = DispatchProxy.Create<IFormEngine, FormCalls>();
        var calls = (FormCalls)formEngine;
        calls.Tenant = database.Tenant;
        var resolver = new MicroAppComponentResolver(formEngine);

        var page = await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request());

        Assert.NotNull(page);
        Assert.Equal("/bom", page.Value<string>("RoutePath"));
        Assert.Equal("published-app", page.Value<string>("MicroServiceKey"));
        Assert.DoesNotContain(page.Properties(), property => property.Name == "RouteMetaJson");
        Assert.Equal(new[] { "menu", "field", "row" }, calls.Steps);

        calls.Steps.Clear();
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request() with { MenuId = "wrong-menu" }));
        Assert.Empty(calls.Steps);

        calls.MenuAllowed = false;
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request()));
        Assert.Equal(new[] { "menu" }, calls.Steps);
        calls.MenuAllowed = true;

        calls.Steps.Clear();
        calls.TableAllowed = false;
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request()));
        Assert.Equal(new[] { "menu", "field" }, calls.Steps);
        calls.TableAllowed = true;

        calls.Steps.Clear();
        calls.HideField = true;
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request()));
        Assert.Equal(new[] { "menu", "field" }, calls.Steps);
        calls.HideField = false;

        calls.Steps.Clear();
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request() with { ComponentPath = "/loctek/BOM2" }));
        Assert.Equal(new[] { "menu", "field" }, calls.Steps);

        calls.Steps.Clear();
        calls.RecordCount = 0;
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request()));
        Assert.Equal(new[] { "menu", "field", "row" }, calls.Steps);

        calls.RecordCount = 2;
        Assert.NotNull(await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request()));
        calls.CountFailed = true;
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request()));

        calls.Steps.Clear();
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request() with { RecordId = "" }));
        Assert.Equal(new[] { "menu", "field", "add" }, calls.Steps);
        calls.AddAllowed = true;
        Assert.NotNull(await resolver.ResolveAsync(database.Db, database.Tenant, User(), Request() with { RecordId = "" }));
    }

    [Fact]
    public async Task DisabledDeletedAndAmbiguousPagesAreNotReturned()
    {
        using var database = CreateMetadata();
        var formEngine = DispatchProxy.Create<IFormEngine, FormCalls>();
        ((FormCalls)formEngine).Tenant = database.Tenant;
        var resolver = new MicroAppComponentResolver(formEngine);
        var request = Request();
        database.Run("UPDATE sys_microiservice_page SET IsEnable=0 WHERE Id='page'");
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), request));

        database.Run("UPDATE sys_microiservice_page SET IsEnable=1,IsDeleted=1 WHERE Id='page'");
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), request));

        database.Run("UPDATE sys_microiservice_page SET IsDeleted=0 WHERE Id='page'");
        database.Run("""
            INSERT INTO sys_microiservice_page
            SELECT 'duplicated-alias',MicroServiceId,MicroServiceKey,PageKey,PageTitle,'/another',EntryPath,1,0,
                '{"meta":{"LegacyComponentPath":"/loctek/BOM.vue"}}'
            FROM sys_microiservice_page WHERE Id='page'
            """);
        Assert.Null(await resolver.ResolveAsync(database.Db, database.Tenant, User(), request));
    }

    [Fact]
    public async Task ComponentProtocolRejectsAnonymousCrossTenantAndIncompleteCalls()
    {
        var body = new JObject
        {
            ["LegacyComponentPath"] = ComponentPath,
            ["SysMenuId"] = "menu",
            ["TableId"] = "table",
            ["FieldId"] = "field",
            ["RecordId"] = "row"
        };
        Assert.Equal(1001, (await MicroAppController.ResolveFormComponentAsync(null!, "tenant", body)).Code);
        var token = new CurrentToken { OsClient = "tenant", Token = "test-session", CurrentUser = User() };
        var wrongTenant = await MicroAppController.ResolveFormComponentAsync(token, "other-tenant", body);
        Assert.Equal("TENANT_MISMATCH", JObject.FromObject((object)wrongTenant.Data).Value<string>("ReasonCode"));
        body.Remove("SysMenuId");
        var missingContext = await MicroAppController.ResolveFormComponentAsync(token, "tenant", body);
        Assert.Equal("MICRO_APP_COMPONENT_CONTEXT_REQUIRED", JObject.FromObject((object)missingContext.Data).Value<string>("ReasonCode"));
    }

    [Fact]
    public void ComponentUsesAnEnabledManagedServiceWithACurrentVersion()
    {
        var service = new JObject
        {
            ["Id"] = "service",
            ["StorageMode"] = "file",
            ["BuildVersion"] = "v1.1.76",
            ["IsEnable"] = 1
        };
        Assert.True(MicroAppController.IsTrustedComponentService(service, "service"));
        Assert.False(MicroAppController.IsTrustedComponentService(service, "other-service"));
        service["IsEnable"] = 0;
        Assert.False(MicroAppController.IsTrustedComponentService(service, "service"));
        service["IsEnable"] = 1;
        service["StorageMode"] = "external";
        service["MsUrl"] = "https://elsewhere.example/application";
        Assert.False(MicroAppController.IsTrustedComponentService(service, "service"));
        service["StorageMode"] = "db";
        service["BuildVersion"] = "";
        Assert.False(MicroAppController.IsTrustedComponentService(service, "service"));
    }

    private static JObject User() => new() { ["Id"] = "member", ["Level"] = 1 };
    private static MicroAppComponentResolver.Request Request() => new("menu", "table", "field", "row", ComponentPath, null);

    private static PasswordSqliteFixture CreateMetadata()
    {
        var database = new PasswordSqliteFixture();
        database.Run("CREATE TABLE sys_menu(Id TEXT PRIMARY KEY,DiyTableId TEXT,IsDeleted INTEGER)");
        database.Run("""
            CREATE TABLE sys_microiservice_page(
                Id TEXT PRIMARY KEY, MicroServiceId TEXT, MicroServiceKey TEXT, PageKey TEXT, PageTitle TEXT,
                RoutePath TEXT, EntryPath TEXT, IsEnable INTEGER, IsDeleted INTEGER, RouteMetaJson TEXT
            );
            """);
        database.Run("INSERT INTO sys_menu VALUES('menu','table',0)");
        database.Run("""
            INSERT INTO diy_field(Id,TableId,Name,Component,Visible,IsDeleted,Config)
            VALUES('field','table','DevComponent47','DevComponent',1,0,'{"DevComponentName":"BOM","DevComponentPath":"/loctek/BOM.vue"}')
            """);
        database.Run("""
            INSERT INTO sys_microiservice_page VALUES
                ('page','service','published-app','bom','BOM','/bom','index.html',1,0,
                    '{"LegacyComponentPaths":["/loctek/BOM","@/views/loctek/BOM.vue"],"SourceFile":"private-file"}'),
                ('other','service','published-app','bom-detail','BOM 明细','/bom-detail','index.html',1,0,
                    '{"LegacyComponentPaths":["/loctek/BOM2.vue"]}')
            """);
        return database;
    }

    public class FormCalls : DispatchProxy
    {
        public string Tenant { get; set; } = "";
        public bool MenuAllowed { get; set; } = true;
        public bool TableAllowed { get; set; } = true;
        public bool HideField { get; set; }
        public int RecordCount { get; set; } = 1;
        public bool CountFailed { get; set; }
        public bool AddAllowed { get; set; }
        public List<string> Steps { get; } = new();

        protected override object Invoke(MethodInfo? method, object?[]? arguments)
        {
            var param = Assert.IsType<DiyTableRowParam>(arguments![0]);
            Assert.Equal(Tenant, param.OsClient);
            Assert.Equal("member", param._CurrentUser.Value<string>("Id"));
            Assert.Equal("menu", param._SysMenuId);
            Assert.Equal("table", param.TableId);
            Assert.Equal("Client", param._InvokeType);
            Assert.False(param._TrustedServerInvocation);
            switch (method!.Name)
            {
                case nameof(IFormEngine.AuthorizeClientMenuMetadataOperationAsync):
                    Steps.Add("menu");
                    return Task.FromResult(new DosResult(MenuAllowed ? 1 : 0));
                case nameof(IFormEngine.AuthorizeClientTableMetadataOperationAsync):
                    Steps.Add("field");
                    if (HideField)
                        param._FieldPermission = ModuleFieldPermission.Resolve(
                            """{"Enabled":true,"Version":1,"Rules":[{"Everyone":true,"Fields":[{"Name":"DevComponent47","Visible":false}]}]}""",
                            new FormEngineAuthorizationSnapshot { UserId = "member" });
                    return Task.FromResult(new DosResult(TableAllowed ? 1 : 0));
                case nameof(IFormEngine.GetTableDataCountAsync):
                    Steps.Add("row");
                    var where = Assert.Single(Assert.IsType<DiyWhere[]>(param._Where));
                    Assert.Equal("Id", where.Name);
                    Assert.Equal("=", where.Type);
                    Assert.Equal("row", where.Value);
                    return Task.FromResult(new DosResultList<dynamic>(CountFailed ? 0 : 1, null, null, RecordCount));
                case nameof(IFormEngine.AuthorizeClientTableOperationAsync):
                    Steps.Add("add");
                    Assert.Equal("Add", arguments[1]);
                    return Task.FromResult(new DosResult(AddAllowed ? 1 : 0));
                default:
                    throw new InvalidOperationException(method.Name);
            }
        }
    }
}
