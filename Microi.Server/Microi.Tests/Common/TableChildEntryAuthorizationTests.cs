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

    // 动态探针保留唯一程序集身份，仅把不可见 internal 调用转发至真实友元测试程序集。
    // 生产拒绝策略原样执行，不为夹具放宽权限或改成公开类型。
    public static bool DeniesClientCredentialMutation(string table, bool write, JObject row)
        => PasswordCredentialMutation.DeniesClientOperation(table, write, row);

    // 动态探针沿真实私有实现转发，避免新增依赖被省略；不复制策略或改变生产可见性。
    public static bool PreservesFrameworkStatusConfiguration(DiyTableRowParam param, object table, string operation)
    {
        var method = typeof(FormEngine).GetMethod("PreserveFrameworkStatusConfiguration", BindingFlags.Instance | BindingFlags.NonPublic);
        Assert.NotNull(method);
        var operationType = method.GetParameters()[2].ParameterType;
        return (bool)method.Invoke(new FormEngine(), new[] { (object)param, table, Enum.Parse(operationType, operation) })!;
    }

    internal static MethodDeclarationSyntax RewriteMarkerAssignments(MethodDeclarationSyntax method)
        => (MethodDeclarationSyntax)new MarkerAssignmentRewriter().Visit(method)!;

    private sealed class MarkerAssignmentRewriter : CSharpSyntaxRewriter
    {
        public override SyntaxNode? VisitInvocationExpression(InvocationExpressionSyntax node)
        {
            if (node.Expression is IdentifierNameSyntax statusCall
                && statusCall.Identifier.Text == "PreserveFrameworkStatusConfiguration"
                && node.ArgumentList.Arguments.Count == 3)
            {
                var arguments = node.ArgumentList.Arguments;
                var operation = arguments[2].WithExpression(SyntaxFactory.ParseExpression(
                    "(" + arguments[2].Expression.ToString() + ").ToString()"));
                return node.WithExpression(SyntaxFactory.ParseExpression(
                    "global::Microi.Tests.Common.TableChildEntryAuthorizationTests.PreservesFrameworkStatusConfiguration"))
                    .WithArgumentList(node.ArgumentList.WithArguments(arguments.Replace(arguments[2], operation)))
                    .WithTriviaFrom(node);
            }
            if (node.Expression is MemberAccessExpressionSyntax member
                && member.Expression is IdentifierNameSyntax owner
                && owner.Identifier.Text == nameof(PasswordCredentialMutation)
                && member.Name.Identifier.Text == nameof(PasswordCredentialMutation.DeniesClientOperation)
                && node.ArgumentList.Arguments.Count == 3)
            {
                return node.WithExpression(SyntaxFactory.ParseExpression(
                    "global::Microi.Tests.Common.TableChildEntryAuthorizationTests.DeniesClientCredentialMutation"))
                    .WithArgumentList((ArgumentListSyntax)Visit(node.ArgumentList)!)
                    .WithTriviaFrom(node);
            }
            return base.VisitInvocationExpression(node);
        }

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
    [InlineData("Add", 1)]
    [InlineData("Edit", 1)]
    [InlineData("Add", 2)]
    [InlineData("Edit", 2)]
    public async Task EditableExistingParentAllowsChildSavesFromView(string operation, int depth)
    {
        var fixture = new TableChildDelegationFixture(depth);
        fixture.Snapshot.RoleLimits[0].Permission = "[\"Read\",\"Edit\"]";
        var request = fixture.NewParam();
        if (operation == "Add") request.Id = "new-child";

        Assert.True(await Run(fixture, request, operation));
        Assert.Equal("row-" + (depth - 1), request._RowModel.Value<string>("ParentId"));
        Assert.Equal("ParentId", request._AuthorizedTableChildForeignKey);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    public async Task EditableParentViewAllowsDeletingOwnedChildWithoutSavingItsFields(int depth)
    {
        var fixture = new TableChildDelegationFixture(depth);
        fixture.Snapshot.RoleLimits[0].Permission = "[\"Read\",\"Edit\"]";
        var request = fixture.NewParam();

        Assert.True(await Run(fixture, request, "Delete"));
        Assert.Equal("row-" + (depth - 1), request._SearchEqual["ParentId"]);
        Assert.Null(request._AuthorizedTableChildForeignKey);
    }

    [Theory]
    [InlineData("Add")]
    [InlineData("Edit")]
    [InlineData("Delete")]
    public async Task ViewStillRequiresParentEditEvenWithAnIndependentChildGrant(string operation)
    {
        var fixture = Fixture(false);
        fixture.Snapshot.RoleLimits[0].Permission = "[\"Read\"]";
        var request = Param(fixture, operation);
        request._TableChildAuth.ParentFormMode = "View";

        Assert.False(await Run(fixture, request, operation));
        Assert.Null(request._AuthorizedTableChildForeignKey);
    }

    [Theory]
    [InlineData("View", "DeleteByWhere")]
    [InlineData("View", "EditByWhere")]
    [InlineData("View", "Import")]
    [InlineData("", "Add")]
    [InlineData("unknown", "Edit")]
    [InlineData("unknown", "Delete")]
    public async Task ViewRejectsConditionWritesImportAndUnknownParentModes(string parentMode, string operation)
    {
        var fixture = Fixture(true);
        var request = Param(fixture, operation);
        request._TableChildAuth.ParentFormMode = parentMode;
        Assert.False(await Run(fixture, request, operation));
    }

    [Theory]
    [InlineData("missing-id")]
    [InlineData("mixed-parents")]
    [InlineData("missing-parent")]
    [InlineData("readonly")]
    [InlineData("wrong-menu")]
    public async Task ParentViewDeletionValidatesTheEntireRelationEvenForAdmin(string reason)
    {
        var fixture = Fixture(true);
        var request = fixture.NewParam();
        switch (reason)
        {
            case "missing-id": request.Id = null; break;
            case "mixed-parents": request.Ids = ["row-1", "another-child"]; break;
            case "missing-parent": request._TableChildAuth.ParentRowId = "another-parent"; break;
            case "readonly": fixture.Fields.Single(f => f.Id == "relation-1").Readonly = 1; break;
            case "wrong-menu": request._SysMenuId = "another-menu"; break;
        }
        Assert.False(await Run(fixture, request, "Delete"));
    }

    [Theory]
    [InlineData("new-child", true, false, true)]
    [InlineData("row-1", true, false, true)]
    [InlineData("new-child", false, false, false)]
    [InlineData("row-1", false, false, false)]
    [InlineData("row-1", true, true, false)]
    [InlineData("new-child", true, true, false)]
    public async Task FieldUploadUnderParentViewAuthorizesNewAndExistingChildRecords(
        string childId, bool canEditParent, bool readOnlyRelation, bool expected)
    {
        var fixture = Fixture(false);
        if (!canEditParent) fixture.Snapshot.RoleLimits[0].Permission = "[\"Read\"]";
        if (readOnlyRelation) fixture.Fields.Single(f => f.Id == "relation-1").Readonly = 1;
        var request = fixture.NewParam();
        request.Id = childId;

        var probe = Activator.CreateInstance(Probe.Value, fixture)!;
        var result = await (Task<DosResult>)Probe.Value.GetMethod("AuthorizeClientTableOperationAsync")!
            .Invoke(probe, [request, "Upload"])!;
        Assert.Equal(expected ? 1 : 0, result.Code);
        Assert.Equal(expected ? "ParentId" : null, request._AuthorizedTableChildForeignKey);
    }

    [Theory]
    [InlineData(false, "forged-field")][InlineData(true, "forged-field")]
    [InlineData(false, "foreign-parent")][InlineData(true, "foreign-parent")]
    [InlineData(false, "foreign-child")][InlineData(true, "foreign-child")]
    [InlineData(false, "readonly-relation")][InlineData(true, "readonly-relation")]
    [InlineData(false, "missing-parent")][InlineData(true, "missing-parent")]
    public async Task ExistingChildPermissionsNeverBypassInvalidAggregateContext(bool admin, string mutation)
    {
        var f = Fixture(admin); var p = Param(f, "Edit");
        p._TableChildAuth.ParentFormMode = "View";
        switch (mutation)
        {
            case "forged-field": p._TableChildAuth.ParentFieldId = "forged"; break;
            case "foreign-parent": p._TableChildAuth.ParentValue = "another-parent"; break;
            case "foreign-child": p.Id = "another-child"; break;
            case "readonly-relation": f.Fields.Single(x => x.Id == "relation-1").Readonly = 1; break;
            case "missing-parent": p._TableChildAuth.ParentRowId = "another-parent"; break;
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

    [Theory]
    [InlineData("PwdEncode")][InlineData("pwdencode")]
    [InlineData("PwdRevision")][InlineData("PWDREVISION")]
    [InlineData("PwdChangeRequired")][InlineData("pWdChAnGeReQuIrEd")]
    [InlineData("EnterpriseDirectoryOnly")][InlineData("enterprisedirectoryonly")]
    public async Task ActualEntryStillRejectsForgedCredentialStateBeforeAdministratorShortcut(string field)
    {
        var fixture = Fixture(true);
        fixture.RenameTable(1, "sys_user");
        var request = Param(fixture, "Edit"); request._TableChildAuth = null;
        request._RowModel[field] = 0;
        Assert.False(await Run(fixture, request, "Edit"));
        Assert.Null(request._AuthorizedTableChildForeignKey);
    }

    [Fact]
    public async Task ActualEntryKeepsOrdinaryAdministratorAccountEditsAllowed()
    {
        var fixture = Fixture(true); fixture.RenameTable(1, "sys_user");
        var request = Param(fixture, "Edit"); request._TableChildAuth = null;
        Assert.True(await Run(fixture, request, "Edit"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SysUserUptFormDataPayloadRemainsSparseThroughAuthorization(bool echoesDirectoryState)
    {
        var fixture = Fixture(true);
        fixture.RenameTable(1, "sys_user");
        var identity = Param(fixture, "Edit");
        var formData = new JObject { ["Id"] = identity.Id, ["Name"] = "updated-name" };
        if (echoesDirectoryState) formData["EnterpriseDirectoryOnly"] = 0;
        var request = await new FormEngine().DynamicParamToDiyParam(new JObject
        {
            ["FormEngineKey"] = "sys_user",
            ["Id"] = identity.Id,
            ["OsClient"] = identity.OsClient,
            ["_InvokeType"] = "Client",
            ["_CurrentUser"] = identity._CurrentUser.DeepClone(),
            ["_FormData"] = formData
        });
        request._AuthorizationSnapshot = fixture.Snapshot;

        Assert.Equal("updated-name", request._RowModel.Value<string>("Name"));
        Assert.False(request._RowModel.ContainsKey("Pwd"));
        Assert.Equal(!echoesDirectoryState, await Run(fixture, request, "Edit"));
    }

    [Fact]
    public void VisibilityBridgeDoesNotRewriteUnrelatedPolicyLikeCalls()
    {
        var method = (MethodDeclarationSyntax)SyntaxFactory.ParseMemberDeclaration(
            "bool Run() => other.DeniesClientOperation(table, true, row);")!;
        Assert.Equal(method.ToFullString(), RewriteMarkerAssignments(method).ToFullString());
    }

    [Fact]
    public async Task ActualEntryKeepsFrameworkStatusGuardBeforeAdministratorShortcut()
    {
        var fixture = Fixture(true); fixture.RenameTable(1, "sys_config");
        var request = Param(fixture, "Add"); request._TableChildAuth = null;
        request._RowModel["FrameworkStatusWidgets"] = "forged-layout";
        Assert.False(await Run(fixture, request, "Add"));
        Assert.Equal("forged-layout", (string)request._RowModel["FrameworkStatusWidgets"]!);
    }

    [Fact]
    public async Task ActualEntryStripsFrameworkStatusNullEchoAndKeepsUnrelatedAdministratorChanges()
    {
        var fixture = Fixture(true); fixture.RenameTable(1, "sys_config");
        var request = Param(fixture, "Add"); request._TableChildAuth = null;
        request._RowModel["FrameworkStatusWidgets"] = JValue.CreateNull();
        Assert.True(await Run(fixture, request, "Add"));
        Assert.Null(request._RowModel.Property("FrameworkStatusWidgets"));
        Assert.Equal("child", (string)request._RowModel["Name"]!);
    }

    [Fact]
    public async Task ActualEntryDoesNotApplyFrameworkConfigurationPolicyToBusinessSameNamedColumn()
    {
        var fixture = Fixture(true);
        var request = Param(fixture, "Add"); request._TableChildAuth = null;
        request._RowModel["FrameworkStatusWidgets"] = "business-value";
        Assert.True(await Run(fixture, request, "Add"));
        Assert.Equal("business-value", (string)request._RowModel["FrameworkStatusWidgets"]!);
    }

    [Fact]
    public void FrameworkBridgeDoesNotRewriteAnUnrelatedObjectsSameNamedMethod()
    {
        var method = (MethodDeclarationSyntax)SyntaxFactory.ParseMemberDeclaration(
            "bool Run() => other.PreserveFrameworkStatusConfiguration(param, table, operation);")!;
        Assert.Equal(method.ToFullString(), RewriteMarkerAssignments(method).ToFullString());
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
        var names = new[] { "AuthorizeClientTableOperationAsync", "TryParseClientTableOperation", "AuthorizeClientTableCoreAsync", "AuthorizeDelegatedTableChildAsync", "IsNewTableChildParent", "IsValidTableChildContextChain", "GetRequestedRowIds", "IsWriteOperation", "IsReadOperation", "GetRequiredPermission", "HasPermission", "FindAuthorizationMenu", "ResolveAuthorizationMenu", "IsWithinMenuRowScopeAsync", "IsWithinAuthorizationPolicyAsync", "ToJObject", "ParseRoleIds", "ParseStringIds" };
        var methods = names.Select(name => RewriteMarkerAssignments(syntax.DescendantNodes().OfType<MethodDeclarationSyntax>().Single(x => x.Identifier.Text == name)).ToFullString()
            .Replace("DbSession authorizationDb = null;", "TableChildDelegationFixture authorizationDb = null;"));
        var fieldPath = Environment.GetEnvironmentVariable("TEST_TABLECHILD_FIELDS_SOURCE")
            ?? Path.Combine(root, "Microi.Server/Microi.net/FormEngine/FormEngineFieldPermission.cs");
        var fieldMethod = CSharpSyntaxTree.ParseText(File.ReadAllText(fieldPath)).GetRoot().DescendantNodes().OfType<MethodDeclarationSyntax>()
            .Single(x => x.Identifier.Text == "AuthorizeClientTableAsync");
        var rewrittenFieldMethod = RewriteMarkerAssignments(fieldMethod).ToFullString();
        var source = """
            using System; using System.Linq; using System.Collections.Generic; using System.Threading.Tasks;
            using Dos.Common; using Dos.ORM; using Microi.net; using Newtonsoft.Json.Linq; using Microi.Tests.Common;
            public class ChildEntryProbe {
             private enum ClientTableOperation { Read,List,Add,Edit,Delete,EditByWhere,DeleteByWhere,Import,Export,Upload }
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
            """ + string.Join("\n", methods) + rewrittenFieldMethod + "}";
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
