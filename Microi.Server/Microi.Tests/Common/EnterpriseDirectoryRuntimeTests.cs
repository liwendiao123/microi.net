using System.Security.Claims;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class EnterpriseDirectoryRuntimeTests
{
    private sealed class DirectoryScope : IDisposable
    {
        internal readonly PasswordSqliteFixture Master = new();
        internal readonly PasswordSqliteFixture Child = new();
        private readonly PasswordMemorySessionScope memory = new();
        private readonly string previous = OsClientDefault.OsClient;
        internal DirectoryScope()
        {
            OsClientDefault.OsClient = Master.Tenant;
            Master.Seed(PasswordHashSecurity.HashPassword("SharedPassword78"), revision: 3);
            Child.Seed(PasswordHashSecurity.HashPassword("OldLocal78"), revision: 5);
            foreach (var fixture in new[] { Master, Child })
                foreach (var column in new[] { "Name TEXT", "Level INTEGER", "Jobs TEXT", "RoleIds TEXT",
                    "DeptId TEXT", "DeptIds TEXT", "DeptName TEXT", "EnterpriseDirectoryOnly INTEGER" })
                    fixture.Run("ALTER TABLE sys_user ADD COLUMN " + column);
            Master.Run("UPDATE sys_user SET State=1,Level=1,Jobs='[]',RoleIds='[]',EnterpriseDirectoryOnly=1");
            Child.Run("UPDATE sys_user SET State=1,Level=1,Jobs='[]',RoleIds='[\"role-child\"]',EnterpriseDirectoryOnly=0");
            foreach (var kind in new[] { "tenant", "membership", "job_grant" })
                Master.Run("CREATE TABLE mci_enterprise_directory_" + kind + "(Id TEXT PRIMARY KEY,Revision INTEGER,IsDeleted INTEGER,"
                    + "CreateTime TEXT,UpdateTime TEXT,UserId TEXT,UserName TEXT,"
                    + string.Join(",", EnterpriseDirectoryStore.Columns[kind].Concat(new[] { "RuntimeType", "RuntimeNetwork" })
                        .Distinct().Select(field => field + " TEXT")) + ")");
            Master.Run("INSERT INTO mci_enterprise_directory_tenant "
                + "(Id,Revision,IsDeleted,TargetOsClient,Mode,PolicyEpoch,PolicyJson,RuntimeType,RuntimeNetwork) "
                + "VALUES('policy',1,0,@target,'Managed',1,'{}',@type,@network)", Values());
            Master.Run("INSERT INTO mci_enterprise_directory_membership "
                + "(Id,Revision,IsDeleted,TargetOsClient,SourceUserId,TargetUserId,Enabled,RoleIdsJson,RuntimeType,RuntimeNetwork) "
                + "VALUES('member',1,0,@target,'user','user',1,'[\"role-child\"]',@type,@network)", Values());
        }
        private Dictionary<string, object?> Values() => new()
        {
            ["target"] = Child.Tenant, ["type"] = OsClientDefault.OsClientType, ["network"] = OsClientDefault.OsClientNetwork
        };
        internal JObject Local() => PasswordCredentialStateRuntime.ReadPrimary(Child.Tenant, "user");
        internal List<Claim> Claims() => new()
        {
            new(PasswordCredentialState.RevisionClaim, "5"),
            EnterpriseDirectoryRuntime.SessionClaim(Child.Tenant, "user"),
            EnterpriseDirectoryRuntime.AuthorizationSessionClaim(Child.Tenant, Local())
        };
        internal void PreparePasswordReceipts()
        {
            var client = OsClientExtend.ClientList[Master.Tenant];
            client.OsClientModel["Id"] = "enterprise-fixture";
            client.OsClientModel["AuthSecret"] = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
            Master.Run("CREATE TABLE mci_password_change_receipt(Id TEXT PRIMARY KEY,RequestId TEXT,UserId TEXT,"
                + "ChallengeHash TEXT,RequestDigest TEXT,CompletedAt TEXT,NewRevision INTEGER)");
            Master.Run("CREATE UNIQUE INDEX ux_enterprise_password_request ON mci_password_change_receipt(RequestId)");
            Master.Run("INSERT INTO diy_table(Id,Name,IsDeleted) VALUES('receipt','mci_password_change_receipt',0)");
            foreach (var field in new[] { "RequestId", "UserId", "ChallengeHash", "RequestDigest", "CompletedAt", "NewRevision" })
                Master.Run("INSERT INTO diy_field(Id,TableId,Name,IsDeleted) VALUES(@field,'receipt',@field,0)",
                    new() { ["field"] = field });
        }
        public void Dispose()
        {
            OsClientDefault.OsClient = previous;
            Child.Dispose();
            Master.Dispose();
            memory.Dispose();
        }
    }

    [Fact]
    public void Directory_presence_does_not_grant_master_session_but_explicit_child_membership_does()
    {
        using var scope = new DirectoryScope();
        Assert.False(EnterpriseDirectoryRuntime.AllowsSession(scope.Master.Tenant, "user",
            PasswordCredentialStateRuntime.ReadPrimary(scope.Master.Tenant, "user")));
        Assert.True(PasswordCredentialStateRuntime.AllowsSession(scope.Child.Tenant, "user", scope.Claims()));
    }

    [Fact]
    public void Real_store_CAS_rejects_stale_writers_and_cannot_skip_the_exit_state_machine()
    {
        using var scope = new DirectoryScope();
        var policy = EnterpriseDirectoryStore.Read("tenant", "policy");
        Assert.Equal(1, policy.Value<long>("Revision"));
        var changed = EnterpriseDirectoryStore.Cas("tenant", "policy", 1,
            new JObject { ["Mode"] = "Detaching", ["PolicyEpoch"] = 2 });
        Assert.Equal(2, changed.Value<long>("Revision"));
        Assert.Throws<InvalidOperationException>(() => EnterpriseDirectoryStore.Cas("tenant", "policy", 1,
            new JObject { ["Mode"] = "Managed", ["PolicyEpoch"] = 2 }));
        Assert.Throws<InvalidOperationException>(() => EnterpriseDirectoryStore.Cas("tenant", "policy", 2,
            new JObject { ["Mode"] = "Prepared", ["PolicyEpoch"] = 3 }));
        Assert.Equal("Detaching", EnterpriseDirectoryStore.Read("tenant", "policy").Value<string>("Mode"));
    }

    [Fact]
    public void Protocol_timestamps_fit_the_actual_varchar_25_DateTime_component_and_preserve_UTC()
    {
        using var scope = new DirectoryScope();
        var expiry = new DateTimeOffset(2030, 12, 31, 8, 30, 0, TimeSpan.FromHours(8)).AddMilliseconds(123);
        EnterpriseDirectoryStore.Cas("membership", "member", 1, new JObject { ["ExpiresTime"] = expiry.ToString("O") });
        var stored = scope.Master.Run("SELECT ExpiresTime FROM mci_enterprise_directory_membership WHERE Id='member'").Rows[0][0].ToString();
        Assert.Equal("2030-12-31T00:30:00.123Z", stored);
        Assert.True(stored!.Length <= 25);
    }

    [Theory]
    [InlineData("UPDATE mci_enterprise_directory_membership SET Enabled=0")]
    [InlineData("UPDATE mci_enterprise_directory_membership SET Revision=2")]
    [InlineData("UPDATE mci_enterprise_directory_membership SET ExpiresTime='2000-01-01T00:00:00Z'")]
    [InlineData("UPDATE mci_enterprise_directory_tenant SET Mode='Detaching'")]
    [InlineData("UPDATE sys_user SET State=2")]
    [InlineData("UPDATE sys_user SET PwdRevision=4")]
    [InlineData("UPDATE sys_user SET PwdChangeRequired=1")]
    [InlineData("UPDATE sys_user SET DeptId='different-department'")]
    public void Source_or_membership_change_revokes_existing_signed_session_before_eventual_sync(string sql)
    {
        using var scope = new DirectoryScope();
        var claims = scope.Claims();
        Assert.True(PasswordCredentialStateRuntime.AllowsSession(scope.Child.Tenant, "user", claims));
        scope.Master.Run(sql);
        Assert.False(PasswordCredentialStateRuntime.AllowsSession(scope.Child.Tenant, "user", claims));
    }

    [Fact]
    public void Managed_password_uses_enterprise_source_and_never_accepts_old_local_password()
    {
        using var scope = new DirectoryScope();
        var local = scope.Local();
        Assert.True(EnterpriseDirectoryRuntime.VerifyManagedPassword(scope.Child.Tenant, local,
            "SharedPassword78", null, local.Value<string>("Pwd")).IsPass);
        Assert.False(EnterpriseDirectoryRuntime.VerifyManagedPassword(scope.Child.Tenant, local,
            "OldLocal78", null, local.Value<string>("Pwd")).IsPass);
        Assert.False(EnterpriseDirectoryRuntime.VerifyManagedPassword(scope.Child.Tenant, local,
            null, local.Value<string>("Pwd"), local.Value<string>("Pwd")).IsPass);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(8)]
    [InlineData(-5)]
    public void Expired_membership_uses_the_same_instant_for_UTC_and_explicit_offsets(int offsetHours)
    {
        using var scope = new DirectoryScope();
        var expiry = DateTimeOffset.UtcNow.AddMinutes(-1).ToOffset(TimeSpan.FromHours(offsetHours))
            .ToString("yyyy-MM-dd'T'HH:mm:sszzz", System.Globalization.CultureInfo.InvariantCulture);
        scope.Master.Run("UPDATE mci_enterprise_directory_membership SET ExpiresTime=@expiry",
            new() { ["expiry"] = expiry });
        Assert.False(EnterpriseDirectoryRuntime.AllowsSession(scope.Child.Tenant, "user", scope.Local()));
    }

    [Fact]
    public void Corrupt_nonempty_membership_deadline_cannot_become_unlimited_access()
    {
        using var scope = new DirectoryScope();
        scope.Master.Run("UPDATE mci_enterprise_directory_membership SET ExpiresTime='invalid-date'");
        Assert.False(EnterpriseDirectoryRuntime.AllowsSession(scope.Child.Tenant, "user", scope.Local()));
    }

    [Fact]
    public async Task Child_first_change_challenge_changes_the_source_and_keeps_master_membership_separate()
    {
        using var scope = new DirectoryScope();
        scope.PreparePasswordReceipts();
        scope.Master.Run("UPDATE sys_user SET PwdChangeRequired=1");
        var required = EnterpriseDirectoryRuntime.IssueFirstPasswordChange(scope.Child.Tenant, scope.Local());
        Assert.Equal(1008, required.Code);
        Assert.Null(required.Data);
        var challenge = JObject.FromObject(required.DataAppend).Value<string>("Challenge");
        var request = new JObject
        {
            ["Challenge"] = challenge, ["RequestId"] = Guid.NewGuid().ToString("N"),
            ["NewPassword"] = "UpdatedShared78", ["ConfirmPassword"] = "UpdatedShared78"
        };
        Assert.Equal(1, (await FirstPasswordChangeService.CompleteAsync(scope.Child.Tenant, request)).Code);
        Assert.True(PasswordHashSecurity.VerifyPassword("UpdatedShared78", scope.Master.Value("Pwd")));
        Assert.True(PasswordHashSecurity.VerifyPassword("OldLocal78", scope.Child.Value("Pwd")));
        Assert.Equal("0", scope.Master.Value("PwdChangeRequired"));
        Assert.Equal("4", scope.Master.Value("PwdRevision"));
        Assert.False(EnterpriseDirectoryRuntime.AllowsSession(scope.Master.Tenant, "user",
            PasswordCredentialStateRuntime.ReadPrimary(scope.Master.Tenant, "user")));
        Assert.Equal(1, FirstPasswordChangeService.Inspect(scope.Child.Tenant,
            new JObject { ["Challenge"] = challenge, ["RequestId"] = request["RequestId"] }).Code);
    }

    [Fact]
    public void Verified_own_change_updates_only_source_credentials_and_revokes_old_unified_claims()
    {
        using var scope = new DirectoryScope();
        var previousClaims = scope.Claims();
        var changed = EnterpriseDirectoryRuntime.ChangeOwnPassword(scope.Child.Tenant, new JObject { ["Id"] = "user" },
            new SysUserParam { Id = "user", Pwd = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes("SharedPassword78")),
                NewPwd = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes("UpdatedShared78")) });
        Assert.Equal(1, changed.Code);
        Assert.True(PasswordHashSecurity.VerifyPassword("UpdatedShared78", scope.Master.Value("Pwd")));
        Assert.True(PasswordHashSecurity.VerifyPassword("OldLocal78", scope.Child.Value("Pwd")));
        Assert.False(PasswordCredentialStateRuntime.AllowsSession(scope.Child.Tenant, "user", previousClaims));
        Assert.Equal("5", scope.Child.Value("PwdRevision"));
    }

    [Fact]
    public void Preparing_independent_credentials_does_not_trigger_source_password_change()
    {
        using var scope = new DirectoryScope();
        var claims = scope.Claims();
        scope.Child.Run("UPDATE sys_user SET PwdChangeRequired=1");
        Assert.True(PasswordCredentialStateRuntime.AllowsSession(scope.Child.Tenant, "user", claims));
        Assert.False(PasswordCredentialState.Read(
            EnterpriseDirectoryRuntime.EffectiveCredentialUser(scope.Child.Tenant, scope.Local())).ChangeRequired);
    }

    [Fact]
    public void Changed_target_projection_cannot_reuse_a_token_even_if_cache_revocation_is_delayed()
    {
        using var scope = new DirectoryScope();
        var claims = scope.Claims();
        scope.Child.Run("UPDATE sys_user SET DeptId='new-local-department'");
        Assert.False(PasswordCredentialStateRuntime.AllowsSession(scope.Child.Tenant, "user", claims));
    }

    [Fact]
    public void Original_department_ID_mapping_is_required_before_a_new_session_can_use_transferred_permissions()
    {
        using var scope = new DirectoryScope();
        scope.Master.Run("CREATE TABLE mci_enterprise_directory_link(Kind TEXT,SourceId TEXT,TargetId TEXT,"
            + "TargetOsClient TEXT,RuntimeType TEXT,RuntimeNetwork TEXT,State TEXT,IsDeleted INTEGER)");
        scope.Master.Run("INSERT INTO mci_enterprise_directory_link VALUES('Department','source-department','original-local-id',"
            + "@target,@type,@network,'Active',0)", new()
            {
                ["target"] = scope.Child.Tenant, ["type"] = OsClientDefault.OsClientType, ["network"] = OsClientDefault.OsClientNetwork
            });
        scope.Master.Run("UPDATE sys_user SET DeptId='source-department'");
        scope.Child.Run("UPDATE sys_user SET DeptId='original-local-id'");
        Assert.True(PasswordCredentialStateRuntime.AllowsSession(scope.Child.Tenant, "user", scope.Claims()));
        scope.Master.Run("UPDATE sys_user SET DeptId='transferred-department'");
        Assert.False(EnterpriseDirectoryRuntime.AllowsSession(scope.Child.Tenant, "user", scope.Local()));
        Assert.False(PasswordCredentialStateRuntime.AllowsSession(scope.Child.Tenant, "user", scope.Claims()));
    }

    [Fact]
    public void Managed_controlled_fields_are_blocked_while_application_fields_remain_editable()
    {
        using var scope = new DirectoryScope();
        Assert.Throws<InvalidOperationException>(() => EnterpriseDirectoryRuntime.ValidateWrite(scope.Child.Tenant,
            "sys_user", "user", new JObject { ["RoleIds"] = "[]" }));
        Assert.Throws<InvalidOperationException>(() => EnterpriseDirectoryRuntime.ValidateWrite(scope.Child.Tenant,
            "sys_user", "user", new JObject { ["Pwd"] = "anything" }));
        EnterpriseDirectoryRuntime.ValidateWrite(scope.Child.Tenant, "sys_user", "user", new JObject { ["UiDensityScale"] = 95 });
    }
}
