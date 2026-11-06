using System.Reflection;
using System.Runtime.Loader;
using Dos.Common;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>执行生产完整授权入口及字段权限，避免只测委托子方法而漏掉提前成功的管理员/菜单分支。</summary>
public class TableChildEntryAuthorizationTests
{
    private static readonly Lazy<Type> Probe = new(Compile);

    // This method is compiled in the real, friend-authorized Microi.Tests assembly.
    // Generated probes keep unique identities and can only forward the same DTO
    // assignment here; production authentication and marker visibility stay intact.
    public static void SetAuthorizedTableChildForeignKey(DiyTableRowParam param, string fieldName)
        => param._AuthorizedTableChildForeignKey = fieldName;

    internal static MethodDeclarationSyntax RewriteMarkerAssignments(MethodDeclarationSyntax method)
        => (MethodDeclarationSyntax)new MarkerAssignmentRewriter().Visit(method)!;

    private sealed class MarkerAssignmentRewriter : CSharpSyntaxRewriter
    {
        public override SyntaxNode? VisitAssignmentExpression(AssignmentExpressionSyntax node)
        {
            if (node.IsKind(SyntaxKind.SimpleAssignmentExpression)
                && node.Left is MemberAccessExpressionSyntax member
                && member.Name.Identifier.Text == nameof(DiyTableRowParam._AuthorizedTableChildForeignKey))
            {
                return SyntaxFactory.InvocationExpression(
                    SyntaxFactory.ParseExpression("global::Microi.Tests.Common.TableChildEntryAuthorizationTests.SetAuthorizedTableChildForeignKey"),
                    SyntaxFactory.ArgumentList(SyntaxFactory.SeparatedList(new[]
                    {
                        SyntaxFactory.Argument((ExpressionSyntax)Visit(member.Expression)!),
                        SyntaxFactory.Argument((ExpressionSyntax)Visit(node.Right)!)
                    }))).WithTriviaFrom(node);
            }
            return base.VisitAssignmentExpression(node);
        }
    }

    [Fact]
    public async Task AuthorizationProbesDoNotPolluteTrustedInstallationIdentity()
    {
        var fixture = Fixture(false);
        Assert.True(await Run(fixture, Param(fixture, "Add"), "Add"));
        await new TableChildDelegatedAuthorizationTests().ParentReadAllowsExactOwnedChildAtEachSupportedDepth(1);
        var actualTestAssembly = typeof(TableChildEntryAuthorizationTests).Assembly;
        Assert.Single(AppDomain.CurrentDomain.GetAssemblies().Where(assembly =>
            assembly.GetName().Name == actualTestAssembly.GetName().Name));
        // Run the original diagnostics after both long-lived probes have loaded.
        // Their production fail-closed verifier and all original assertions remain.
        var diagnostics = new FixedStepInstallationDiagnosticsTests();
        diagnostics.Dependency_content_mismatch_reports_actual_trusted_identity_and_both_hashes();
        diagnostics.Dependency_missing_manifest_does_not_read_or_expose_unapproved_file_hash();
        diagnostics.Dependency_failure_witness_is_detached_and_cleared_after_success();
    }

    [Theory]
    [InlineData(false, "Read")][InlineData(true, "Read")]
    [InlineData(false, "List")][InlineData(true, "List")]
    [InlineData(false, "Add")][InlineData(true, "Add")]
    [InlineData(false, "Edit")][InlineData(true, "Edit")]
    [InlineData(false, "Delete")][InlineData(true, "Delete")]
    public async Task ContextIsValidatedAndForeignKeyIsForcedBeforeAdminOrExplicitMenuShortcut(bool admin, string operation)
    {
        var f = Fixture(admin); var p = Param(f, operation);
        p._SearchEqual = new() { ["ParentId"] = "forged-parent" };
        Assert.True(await Run(f, p, operation));
        Assert.Equal("row-0", p._SearchEqual["ParentId"]);
        if (operation is "Add" or "Edit")
        {
            Assert.Equal("row-0", p._RowModel["ParentId"]!.Value<string>());
            Assert.Equal("ParentId", p._AuthorizedTableChildForeignKey);
        }
    }

    [Theory]
    [InlineData(false, "forged-field")][InlineData(true, "forged-field")]
    [InlineData(false, "foreign-parent")][InlineData(true, "foreign-parent")]
    [InlineData(false, "foreign-child")][InlineData(true, "foreign-child")]
    [InlineData(false, "readonly-relation")][InlineData(true, "readonly-relation")]
    [InlineData(false, "missing-parent")][InlineData(true, "missing-parent")]
    [InlineData(false, "view-mode")][InlineData(true, "view-mode")]
    public async Task ExistingChildPermissionsNeverBypassInvalidAggregateContext(bool admin, string mutation)
    {
        var f = Fixture(admin); var p = Param(f, "Edit");
        switch (mutation)
        {
            case "forged-field": p._TableChildAuth.ParentFieldId = "forged"; break;
            case "foreign-parent": p._TableChildAuth.ParentValue = "another-parent"; break;
            case "foreign-child": p.Id = "another-child"; break;
            case "readonly-relation": f.Fields.Single(x => x.Id == "relation-1").Readonly = 1; break;
            case "missing-parent": p._TableChildAuth.ParentRowId = "another-parent"; break;
            case "view-mode": p._TableChildAuth.ParentFormMode = "View"; break;
        }
        Assert.False(await Run(f, p, "Edit"));
        Assert.Null(p._AuthorizedTableChildForeignKey);
    }

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public async Task IndependentChildMenuWithoutContextRetainsOriginalGrant(bool admin)
    {
        var f = Fixture(admin); var p = Param(f, "Add"); p._TableChildAuth = null;
        Assert.True(await Run(f, p, "Add"));
        Assert.Equal("forged-parent", p._RowModel["ParentId"]!.Value<string>());
        Assert.Null(p._AuthorizedTableChildForeignKey);
    }

    [Fact]
    public async Task AnonymousChildContextCannotBorrowStandaloneAnonymousAddShortcut()
    {
        var fixture = Fixture(false); var request = Param(fixture, "Add"); request._IsAnonymous = true;
        Assert.False(await Run(fixture, request, "Add"));
        request._TableChildAuth = null;
        Assert.True(await Run(fixture, request, "Add"));
    }

    [Fact]
    public async Task AdministratorWithoutRoleOrCachedMenusStillValidatesExactDatabaseParentBinding()
    {
        var f = Fixture(true); f.Snapshot.EffectiveRoleIds.Clear(); f.Snapshot.Menus.Clear(); f.Snapshot.RoleLimits.Clear();
        var p = Param(f, "Add");
        Assert.True(await Run(f, p, "Add"));
        Assert.Equal("row-0", p._RowModel["ParentId"]!.Value<string>());
        p = Param(f, "Add"); p._TableChildAuth.ParentSysMenuId = "forged-menu";
        Assert.False(await Run(f, p, "Add"));
    }

    [Theory]
    [InlineData(true, 0)][InlineData(false, 0)]
    [InlineData(true, 1)][InlineData(false, 1)]
    public async Task ProtectedParentOrChildStillRequiresRealAdministratorAndValidRelation(bool admin, int table)
    {
        var fixture = Fixture(admin);
        fixture.RenameTable(table, table == 0 ? "sys_osclients" : "diy_table");
        var request = Param(fixture, "Add");
        Assert.Equal(admin, await Run(fixture, request, "Add"));
        if (admin) Assert.Equal("row-0", request._RowModel["ParentId"]!.Value<string>());
    }

    [Fact]
    public async Task HiddenReadonlyForeignKeyIsServerInjectedButOtherReadonlyFieldsRemainDenied()
    {
        var f = Fixture(false);
        f.Fields.Single(x => x.Id == "fk-1").Readonly = 1;
        f.Snapshot.FieldPermissionMenus.Add(new FormEngineAuthorizationMenuSnapshot
        {
            Id = "menu-1", DiyTableId = "table-1",
            FieldPermissions = "{\"Version\":1,\"Enabled\":true,\"Rules\":[{\"Everyone\":true,\"Fields\":[{\"Name\":\"ParentId\",\"Visible\":false,\"Editable\":false},{\"Name\":\"Secret\",\"Editable\":false}]}]}"
        });
        var p = Param(f, "Add");
        Assert.True(await Run(f, p, "Add")); Assert.Equal("row-0", p._RowModel["ParentId"]!.Value<string>());
        p = Param(f, "Add"); p._RowModel["Secret"] = "forged";
        Assert.False(await Run(f, p, "Add"));
        var untrusted = JObject.FromObject(new { _AuthorizedTableChildForeignKey = "Secret" }).ToObject<DiyTableRowParam>()!;
        Assert.Null(untrusted._AuthorizedTableChildForeignKey);
    }

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public async Task BatchRowsAreIndependentlyBoundAndAnyForeignRowIsDenied(bool admin)
    {
        var f = Fixture(admin);
        foreach (var row in new[] { Param(f, "Add"), Param(f, "Add") })
        {
            Assert.True(await Run(f, row, "Add")); Assert.Equal("row-0", row._RowModel["ParentId"]!.Value<string>());
        }
        var foreign = Param(f, "Edit"); foreign.Id = "foreign-row";
        Assert.False(await Run(f, foreign, "Edit"));
    }

    private static TableChildDelegationFixture Fixture(bool admin)
    {
        var fixture = new TableChildDelegationFixture(1);
        fixture.Snapshot.UserLevel = admin ? 9999 : 1;
        fixture.Snapshot.RoleLimits[0].Permission = "[\"Read\",\"Add\",\"Edit\",\"Del\"]";
        fixture.Snapshot.Menus.Add(new FormEngineAuthorizationMenuSnapshot { Id = "menu-1", ModuleEngineKey = "module-1", DiyTableId = "table-1" });
        fixture.Snapshot.RoleLimits.Add(new SysRoleLimit { Type = "Menu", FkId = "menu-1", Permission = "[\"Read\",\"Add\",\"Edit\",\"Del\"]" });
        return fixture;
    }
    private static DiyTableRowParam Param(TableChildDelegationFixture fixture, string operation)
    {
        var p = fixture.NewParam(); p._TableChildAuth.ParentFormMode = "Edit";
        if (operation == "Add") p.Id = null;
        p._RowModel = new JObject { ["Name"] = "child", ["ParentId"] = "forged-parent" };
        return p;
    }
    private static Task<bool> Run(TableChildDelegationFixture fixture, DiyTableRowParam param, string operation)
    {
        var probe = Activator.CreateInstance(Probe.Value, fixture)!;
        return (Task<bool>)Probe.Value.GetMethod("Run")!.Invoke(probe, new object[] { param, operation })!;
    }

    private static Type Compile()
    {
        var root = Root();
        var path = Environment.GetEnvironmentVariable("TEST_TABLECHILD_AUTHORIZATION_SOURCE")
            ?? Path.Combine(root, "Microi.Server/Microi.net/FormEngine/FormEngineAuthorization.cs");
        var syntax = CSharpSyntaxTree.ParseText(File.ReadAllText(path)).GetRoot();
        var names = new[] { "AuthorizeClientTableCoreAsync", "AuthorizeDelegatedTableChildAsync", "IsNewTableChildParent", "IsValidTableChildContextChain", "GetRequestedRowIds", "IsWriteOperation", "IsReadOperation", "GetRequiredPermission", "HasPermission", "FindAuthorizationMenu", "ResolveAuthorizationMenu", "IsWithinMenuRowScopeAsync", "IsWithinAuthorizationPolicyAsync", "ToJObject", "ParseRoleIds", "ParseStringIds" };
        var methods = names.Select(name => RewriteMarkerAssignments(syntax.DescendantNodes().OfType<MethodDeclarationSyntax>().Single(x => x.Identifier.Text == name)).ToFullString()
            .Replace("DbSession authorizationDb = null;", "TableChildDelegationFixture authorizationDb = null;"));
        var fieldPath = Environment.GetEnvironmentVariable("TEST_TABLECHILD_FIELDS_SOURCE")
            ?? Path.Combine(root, "Microi.Server/Microi.net/FormEngine/FormEngineFieldPermission.cs");
        var fieldMethod = CSharpSyntaxTree.ParseText(File.ReadAllText(fieldPath)).GetRoot().DescendantNodes().OfType<MethodDeclarationSyntax>()
            .Single(x => x.Identifier.Text == "AuthorizeClientTableAsync").ToFullString();
        var source = """
            using System; using System.Linq; using System.Collections.Generic; using System.Threading.Tasks;
            using Dos.Common; using Microi.net; using Newtonsoft.Json.Linq; using Microi.Tests.Common;
            public class ChildEntryProbe {
             private enum ClientTableOperation { Read,List,Add,Edit,Delete,EditByWhere,DeleteByWhere,Import,Export }
             private readonly TableChildDelegationFixture fixture;
             private TableChildDelegationFixture OsClient => fixture;
             public ChildEntryProbe(TableChildDelegationFixture value){fixture=value;}
             private Task<DosResult<dynamic>> GetDiyTable(string key,string tenant,string lang) => fixture.GetDiyTable(key,tenant);
             private Task<DosResultList<dynamic>> GetDiyTableRow<T>(DiyTableRowParam p) => fixture.GetRows(p);
             private Task<DosResult<dynamic>> GetDiyTableRowModel<T>(DiyTableRowParam p) => fixture.GetRow(p);
             private bool IsAuthorizationSnapshotBound(DiyTableRowParam p)=>ReferenceEquals(p._AuthorizationSnapshot,fixture.Snapshot);
             private Task<FormEngineAuthorizationSnapshot> GetAuthorizationSnapshotAsync(DiyTableRowParam p,List<string> roles,TableChildDelegationFixture db)=>Task.FromResult(fixture.Snapshot);
             private static bool TryApplyProtectedTableReadCompatibility(DiyTableRowParam p,string t,ClientTableOperation o)=>false;
             private static bool ApplySysUserReadBoundary(DiyTableRowParam p)=>false;
             private static bool ApplySysUserMutationBoundary(DiyTableRowParam p,ClientTableOperation o,TableChildDelegationFixture db)=>false;
             private static FormEngineAuthorizationPolicy BuildLegacyAuthorizationPolicy(FormEngineAuthorizationSnapshot s,string id,ClientTableOperation o)=>null;
             private Task<bool> TryAuthorizeGrantedMenuSingleRowReadAsync(DiyTableRowParam p,JObject t,FormEngineAuthorizationSnapshot s)=>Task.FromResult(false);
             private FormEngineAuthorizationSnapshot LoadAnonymousFieldPermissionSnapshot(string tenant)=>fixture.Snapshot;
             public Task<bool> Run(DiyTableRowParam p,string operation)=>AuthorizeClientTableAsync(p,fixture.ChildTable,(ClientTableOperation)Enum.Parse(typeof(ClientTableOperation),operation));
            """ + string.Join("\n", methods) + fieldMethod + "}";
        var references = ((string?)AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") ?? "").Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
            .Concat(new[] { typeof(TableChildDelegationFixture).Assembly.Location, typeof(DiyTableRowParam).Assembly.Location,
                typeof(DosResult).Assembly.Location, typeof(Dos.ORM.Entity).Assembly.Location, typeof(JObject).Assembly.Location, typeof(Microsoft.CSharp.RuntimeBinder.Binder).Assembly.Location })
            .Distinct(StringComparer.OrdinalIgnoreCase).Select(x => MetadataReference.CreateFromFile(x));
        var probeName = "ChildEntryProbe_" + Guid.NewGuid().ToString("N");
        var compilation = CSharpCompilation.Create(probeName, new[] { CSharpSyntaxTree.ParseText(source) },
            references, new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary));
        using var stream = new MemoryStream(); var emitted = compilation.Emit(stream);
        Assert.True(emitted.Success, string.Join(Environment.NewLine, emitted.Diagnostics.Where(x => x.Severity == DiagnosticSeverity.Error)));
        stream.Position = 0;
        var context = new AssemblyLoadContext(probeName, isCollectible: true);
        context.Resolving += (_, name) => AppDomain.CurrentDomain.GetAssemblies().FirstOrDefault(assembly => assembly.GetName().FullName == name.FullName);
        return context.LoadFromStream(stream).GetType("ChildEntryProbe")!;
    }
    private static string Root()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory != null; directory = directory.Parent)
            if (Directory.Exists(Path.Combine(directory.FullName, "Microi.Server"))) return directory.FullName;
        throw new DirectoryNotFoundException();
    }
}
