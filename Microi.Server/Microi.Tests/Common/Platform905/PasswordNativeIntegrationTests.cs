using Dos.ORM;
using Microi.net;
using Newtonsoft.Json.Linq;
namespace Microi.Tests.Common;

public sealed class PasswordNativeIntegrationTests
{
    // 企业目录授权与首次改密共用真实主库边界。测试只切换宿主主租户到自己的原生
    // SQLite，不修改账号或目录种子数据；退出时恢复，避免触碰本机共享租户配置。
    private sealed class MainTenantScope(string tenant) : IDisposable
    {
        private readonly string previous = SetMainTenant(tenant);
        private static string SetMainTenant(string tenant)
        {
            var original = OsClientDefault.OsClient;
            OsClientDefault.OsClient = tenant;
            return original;
        }
        public void Dispose() => OsClientDefault.OsClient = previous;
    }

    private static void Receipt(PasswordSqliteFixture f,string index="CREATE UNIQUE INDEX ux_request ON mci_password_change_receipt(RequestId)")
    {
        var client=OsClientExtend.ClientList[f.Tenant];client.OsClientModel["Id"]="fixture-persisted";
        client.OsClientModel["AuthSecret"]=Guid.NewGuid().ToString("N")+Guid.NewGuid().ToString("N");
        f.Run("CREATE TABLE mci_password_change_receipt(Id TEXT PRIMARY KEY,RequestId TEXT,UserId TEXT,ChallengeHash TEXT,RequestDigest TEXT,CompletedAt TEXT,NewRevision INTEGER)");
        f.Run(index);f.Run("INSERT INTO diy_table(Id,Name,IsDeleted) VALUES('receipt','mci_password_change_receipt',0)");
        foreach(var name in new[]{"RequestId","UserId","ChallengeHash","RequestDigest","CompletedAt","NewRevision"})
            f.Run("INSERT INTO diy_field(Id,TableId,Name,IsDeleted) VALUES(@name,'receipt',@name,0)",new(){["name"]=name});
    }

    [Theory]
    [InlineData("CREATE INDEX ix_request ON mci_password_change_receipt(RequestId)")]
    [InlineData("CREATE UNIQUE INDEX ux_request ON mci_password_change_receipt(RequestId,UserId)")]
    [InlineData("CREATE UNIQUE INDEX ux_request ON mci_password_change_receipt(RequestId) WHERE NewRevision>3")]
    public void RealPhysicalIndexReadRejectsNonUniqueCompositeAndFiltered(string index)
    {using var f=new PasswordSqliteFixture();Receipt(f,index);Assert.Throws<InvalidOperationException>(()=>PasswordReceiptSchemaRuntime.EnsureReady(f.Tenant));}

    [Theory][InlineData("PC")][InlineData("VSCode")][InlineData("MCP")]
    public async Task PendingAccountGetsShortChallengeWithoutAnySignedSessionForEveryIssuer(string clientType)
    {
        using var f=new PasswordSqliteFixture();using var memory=new PasswordMemorySessionScope();
        using var mainTenant=new MainTenantScope(f.Tenant);
        f.Seed(PasswordHashSecurity.HashPassword("Initial78"),required:1,revision:3);Receipt(f);
        var issued=await new DiyToken().GetAccessToken(new DiyTokenParam{OsClient=f.Tenant,_ClientType=clientType,
            CurrentUser=new JObject{["Id"]="user",["PwdChangeRequired"]=0,["PwdRevision"]=999}});
        Assert.Equal(1008,issued.Code);Assert.Null(issued.Data);Assert.NotNull(JObject.FromObject(issued.DataAppend)["Challenge"]);
        Assert.Equal(0,memory.CacheState.Writes);Assert.Empty(memory.CacheState.Values);
    }

    [Theory]
    [InlineData("PC")]
    [InlineData("VSCode")]
    [InlineData("MCP")]
    public async Task UnavailableDirectoryHostCannotIssueChallengeOrSignedSession(string clientType)
    {
        using var f=new PasswordSqliteFixture();using var memory=new PasswordMemorySessionScope();
        using var mainTenant=new MainTenantScope("unavailable-"+Guid.NewGuid().ToString("N"));
        f.Seed(PasswordHashSecurity.HashPassword("Initial78"),required:1,revision:3);Receipt(f);
        var issued=await new DiyToken().GetAccessToken(new DiyTokenParam{OsClient=f.Tenant,_ClientType=clientType,
            CurrentUser=new JObject{["Id"]="user",["PwdChangeRequired"]=0,["PwdRevision"]=999}});
        // 缺少可信主库必须继续关闭授权，不能把探测失败当作“未安装目录”绕过。
        Assert.Equal(1002,issued.Code);Assert.Null(issued.Data);Assert.Null(issued.DataAppend);
        Assert.Equal(0,memory.CacheState.Writes);Assert.Empty(memory.CacheState.Values);Assert.Empty(memory.RedisState.Values);
    }

    [Fact] public async Task FirstChangeUsesRealAtomicSqlPersistsReceiptAndReplaysOnlyTheSameContent()
    {
        using var f=new PasswordSqliteFixture();using var memory=new PasswordMemorySessionScope();
        f.Seed(PasswordHashSecurity.HashPassword("Initial78"),required:1,revision:3);Receipt(f);
        var user=PasswordCredentialStateRuntime.ReadPrimary(f.Tenant,"user");
        var issue=FirstPasswordChangeService.Issue(f.Tenant,user,TenantPasswordPolicyRuntime.Load(f.Tenant));
        var challenge=JObject.FromObject(issue.DataAppend)["Challenge"]!.ToString();
        var request=new JObject{["Challenge"]=challenge,["RequestId"]=Guid.NewGuid().ToString("N"),["NewPassword"]="changed78",["ConfirmPassword"]="changed78"};
        Assert.Equal(0,(await FirstPasswordChangeService.CompleteAsync(f.Tenant,request)).Code);Assert.Single(memory.RedisState.Values);
        request["NewPassword"]=request["ConfirmPassword"]="Changed78";
        var completed=await FirstPasswordChangeService.CompleteAsync(f.Tenant,request);
        Assert.Equal(1,completed.Code);Assert.Equal("0",f.Value("PwdChangeRequired"));Assert.Equal("4",f.Value("PwdRevision"));
        Assert.True(PasswordHashSecurity.VerifyPassword("Changed78",f.Value("Pwd")));Assert.Empty(memory.RedisState.Values);
        Assert.Equal(1,(await FirstPasswordChangeService.CompleteAsync(f.Tenant,request)).Code);
        Assert.Equal(1,FirstPasswordChangeService.Inspect(f.Tenant,new JObject{["Challenge"]=challenge,["RequestId"]=request["RequestId"]}).Code);
        request["NewPassword"]=request["ConfirmPassword"]="Different78";
        Assert.Equal(0,(await FirstPasswordChangeService.CompleteAsync(f.Tenant,request)).Code);
        Assert.Equal(1L,f.Run("SELECT COUNT(*) FROM mci_password_change_receipt").Rows[0][0]);Assert.Equal("4",f.Value("PwdRevision"));
    }
    [Fact] public async Task CommittedPasswordWithLostAcknowledgementIsUnknownUntilOriginalReceiptInspection()
    {
        using var f=new PasswordSqliteFixture();using var memory=new PasswordMemorySessionScope();
        f.Seed(PasswordHashSecurity.HashPassword("Initial78"),required:1,revision:3);Receipt(f);
        var issue=FirstPasswordChangeService.Issue(f.Tenant,PasswordCredentialStateRuntime.ReadPrimary(f.Tenant,"user"),TenantPasswordPolicyRuntime.Load(f.Tenant));
        var challenge=JObject.FromObject(issue.DataAppend)["Challenge"]!.ToString();
        var request=new JObject{["Challenge"]=challenge,["RequestId"]=Guid.NewGuid().ToString("N"),["NewPassword"]="Changed78",["ConfirmPassword"]="Changed78"};
        // 实际 SQLite COMMIT 已完成后才丢失回执，不能把 Code2 当作回滚或重做凭据更新。
        f.LoseNextCommitAcknowledgement();
        Assert.Equal(2,(await FirstPasswordChangeService.CompleteAsync(f.Tenant,request)).Code);
        Assert.Equal("4",f.Value("PwdRevision"));Assert.Equal("0",f.Value("PwdChangeRequired"));
        Assert.True(PasswordHashSecurity.VerifyPassword("Changed78",f.Value("Pwd")));
        Assert.Equal(1,FirstPasswordChangeService.Inspect(f.Tenant,new JObject{["Challenge"]=challenge,["RequestId"]=request["RequestId"]}).Code);
        Assert.Equal(1L,f.Run("SELECT COUNT(*) FROM mci_password_change_receipt").Rows[0][0]);
        Assert.Empty(memory.RedisState.Values);
    }

    [Fact] public void PrimaryPolicyIsDynamicAndTenantSpecific()
    {
        using var a=new PasswordSqliteFixture();using var b=new PasswordSqliteFixture();
        Assert.NotEmpty(TenantPasswordPolicyRuntime.Validate(a.Tenant,"lowercase7"));
        a.Run("UPDATE sys_config SET PwdContainUpperLower=0");
        Assert.Empty(TenantPasswordPolicyRuntime.Validate(a.Tenant,"lowercase7"));
        Assert.NotEmpty(TenantPasswordPolicyRuntime.Validate(b.Tenant,"lowercase7"));
        a.Run("INSERT INTO sys_config SELECT 'second',IsEnable,IsDeleted,PwdShortestLength,PwdContainNumber,PwdContainUpperLower,PwdContainSpecial,PwdForceFirstChange FROM sys_config");
        Assert.Throws<InvalidOperationException>(()=>TenantPasswordPolicyRuntime.Load(a.Tenant));
    }

    [Fact] public void CredentialAndRequiredFlagRollbackWithTheOriginalPasswordWrite()
    {
        using var f=new PasswordSqliteFixture();f.Seed();
        using(var tx=f.Db.BeginTransaction())
        {
            PasswordCredentialMutation.Record(tx,f.Tenant,"user","old",PasswordMutationKind.AdministratorReset);
            tx.FromSql("UPDATE sys_user SET Pwd='new' WHERE Id='user'").ExecuteNonQuery();
            tx.Rollback();
        }
        Assert.Equal("old",f.Value("Pwd"));Assert.Equal("0",f.Value("PwdChangeRequired"));Assert.Equal("0",f.Value("PwdRevision"));
        using(var tx=f.Db.BeginTransaction())
        {
            PasswordCredentialMutation.Record(tx,f.Tenant,"user","old",PasswordMutationKind.AdministratorReset);
            tx.FromSql("UPDATE sys_user SET Pwd='new' WHERE Id='user'").ExecuteNonQuery();tx.Commit();
        }
        Assert.Equal("new",f.Value("Pwd"));Assert.Equal("1",f.Value("PwdChangeRequired"));Assert.Equal("1",f.Value("PwdRevision"));
        using(var tx=f.Db.BeginTransaction())
            Assert.Throws<InvalidOperationException>(()=>PasswordCredentialMutation.Record(tx,f.Tenant,"user","old",PasswordMutationKind.VerifiedOwnChange));
        Assert.Equal("1",f.Value("PwdRevision"));
    }

    [Theory][InlineData(PasswordMutationKind.VerifiedOwnChange,0)][InlineData(PasswordMutationKind.EncodingRepair,1)]
    internal void StrongOwnChangeClearsPendingButEncodingRepairPreservesIt(PasswordMutationKind kind,int expected)
    {
        using var f=new PasswordSqliteFixture();f.Seed(required:1,revision:7);
        using(var tx=f.Db.BeginTransaction()){PasswordCredentialMutation.Record(tx,f.Tenant,"user","old",kind);tx.Commit();}
        Assert.Equal(expected.ToString(),f.Value("PwdChangeRequired"));Assert.Equal("8",f.Value("PwdRevision"));
    }

    [Fact] public void FormPasswordAtomRequiresRealHostScopeAndDoesNotAcceptAClientHash()
    {
        using var f=new PasswordSqliteFixture();using var tx=f.Db.BeginTransaction();
        var method=new V8Method();Assert.Equal(0,method.PrepareSysUserFormPassword().Code);
        var form=new JObject{["Id"]="new",["Account"]="a",["Pwd"]="Abcdef78"};
        PasswordCredentialMutation.PrepareInitialForm(f.Tenant,form);
        using(PasswordFormSubmissionScope.Enter(new V8EngineParam{EventName="FormSubmitBefore",FormSubmitAction="Insert",OsClient=f.Tenant,
            DbTrans=tx,TableModel=new DiyTable{Name="sys_user"},Form=form,CurrentUser=new JObject{["Id"]="admin"}}))
        {
            Assert.NotNull(PasswordFormSubmissionScope.Current);
            Assert.Equal(1,method.PrepareSysUserFormPassword().Code);
            Assert.Equal(PasswordHashSecurity.EncodingName,form["PwdEncode"]!.ToString());
            Assert.True(PasswordHashSecurity.VerifyPassword("Abcdef78",form["Pwd"]!.ToString()));
            Assert.Equal(1,form["PwdChangeRequired"]!.Value<int>());Assert.Equal(1,form["PwdRevision"]!.Value<int>());
            var preparedPassword=form["Pwd"]!.ToString();
            Assert.Equal(0,method.PrepareSysUserFormPassword().Code);
            Assert.Equal(preparedPassword,form["Pwd"]!.ToString());
            using(PasswordFormSubmissionScope.Enter(new V8EngineParam{OsClient=f.Tenant})) Assert.Equal(0,method.PrepareSysUserFormPassword().Code);
        }
        Assert.Equal(0,method.PrepareSysUserFormPassword().Code);
    }

    [Fact] public void ServerPreparedHashHasOnlyOneUseAndDoesNotSkipFormEvents()
    {
        using var f=new PasswordSqliteFixture();using var tx=f.Db.BeginTransaction();
        var form=new JObject{["Id"]="new",["Account"]="a",["Pwd"]=PasswordHashSecurity.HashPassword("Abcdef78")};
        var hash=form["Pwd"]!.ToString();
        using(PasswordPreparedCredentialScope.Enter(f.Tenant,form,"Abcdef78"))
        using(PasswordFormSubmissionScope.Enter(new V8EngineParam{EventName="FormSubmitBefore",FormSubmitAction="Insert",OsClient=f.Tenant,
            DbTrans=tx,TableModel=new DiyTable{Name="sys_user"},Form=form}))
        { Assert.Equal(1,new V8Method().PrepareSysUserFormPassword().Code);Assert.Equal(hash,form["Pwd"]!.ToString());
          Assert.Equal(0,new V8Method().PrepareSysUserFormPassword().Code); }
        Assert.False(PasswordPreparedCredentialScope.Consume(f.Tenant,form));
    }

    [Theory][InlineData("mci_password_change_receipt")][InlineData("MCI_PASSWORD_CHANGE_RECEIPT")]
    public void ReceiptCannotBeReadOrMutatedThroughGenericClientCrud(string table)
    { Assert.True(PasswordCredentialMutation.DeniesClientOperation(table,false,null));Assert.True(PasswordCredentialMutation.DeniesClientOperation(table,true,null)); }

    [Theory][InlineData("PwdRevision")][InlineData("pwdchangerequired")][InlineData("PWDENCODE")]
    public void ClientCannotClearFirstChangeOrChooseStoredEncoding(string field)
    { Assert.True(PasswordCredentialMutation.DeniesClientOperation("sys_user",true,new JObject{[field]=0})); }
}
