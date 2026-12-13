using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class SysUserPasswordPreparationTests
{
    private static Dos.Common.DosResult Prepare(PasswordSqliteFixture fixture, JObject form, string action = "Insert")
    {
        using var transaction = fixture.Db.BeginTransaction();
        using var scope = PasswordFormSubmissionScope.Enter(new V8EngineParam
        {
            EventName = "FormSubmitBefore",
            FormSubmitAction = action,
            OsClient = fixture.Tenant,
            DbTrans = transaction,
            TableModel = new DiyTable { Name = "sys_user" },
            Form = form,
            CurrentUser = new JObject { ["Id"] = "fixture-admin" }
        });
        return new V8Method().PrepareSysUserFormPassword();
    }

    private static JObject NewAccount() => new()
    {
        ["Id"] = "new-account",
        ["Account"] = "fixture-account",
        ["Pwd"] = "  Abcdef78@  "
    };

    [Fact]
    public void VerifiedPlatformAdminIssuesRecoverableInitialCredential()
    {
        using var fixture = new PasswordSqliteFixture();
        fixture.Run("ALTER TABLE sys_user ADD COLUMN Level INTEGER");
        fixture.Run("ALTER TABLE sys_user ADD COLUMN RoleIds TEXT");
        fixture.Run("INSERT INTO sys_user(Id,Account,Level,State,IsDeleted) VALUES('issuer','admin',9999,1,0)");
        using var transaction = fixture.Db.BeginTransaction();
        var form = NewAccount();
        using var scope = PasswordFormSubmissionScope.Enter(new V8EngineParam
        {
            EventName = "FormSubmitBefore", FormSubmitAction = "Insert", OsClient = fixture.Tenant,
            DbTrans = transaction, TableModel = new DiyTable { Name = "sys_user" }, Form = form,
            CurrentUser = new JObject { ["Id"] = "issuer", ["Level"] = 9999 }
        });
        var result = new V8Method().PrepareSysUserFormPassword();
        Assert.Equal(1, result.Code);
        Assert.Equal("DES", form.Value<string>("PwdEncode"));
        Assert.Equal("  Abcdef78@  ", SysUserLogic.DecodeStoredPassword(form.Value<string>("Pwd"), "DES").Data);
        Assert.Equal(1, form.Value<int>("PwdChangeRequired"));
    }

    [Fact]
    public void SystemAccountCreationHashesExactlyThePasswordEntered()
    {
        using var fixture = new PasswordSqliteFixture();
        var form = NewAccount();
        var result = Prepare(fixture, form);

        Assert.Equal(1, result.Code);
        Assert.Equal(PasswordHashSecurity.EncodingName, form.Value<string>("PwdEncode"));
        var hash = form.Value<string>("Pwd");
        Assert.True(PasswordHashSecurity.VerifyPassword("  Abcdef78@  ", hash));
        Assert.False(PasswordHashSecurity.VerifyPassword("Abcdef78@", hash));
        Assert.Null(SysUserLogic.DecodeStoredPassword(hash, PasswordHashSecurity.EncodingName).Data);
        Assert.Equal(1, form.Value<int>("PwdRevision"));
        Assert.Equal(1, form.Value<int>("PwdChangeRequired"));
    }

    [Fact]
    public void AdministratorFormResetPreparesAHashForAnExistingDesAccount()
    {
        using var fixture = new PasswordSqliteFixture();
        using var sessions = new PasswordMemorySessionScope();
        var legacyCipher = Dos.Common.EncryptHelper.DESEncode("Legacy78@");
        fixture.Seed(legacyCipher, revision: 2);
        fixture.Run("UPDATE sys_user SET PwdEncode='DES' WHERE Id='user'");
        var form = NewAccount();
        form["Id"] = "user";

        Assert.Equal("Legacy78@", SysUserLogic.DecodeStoredPassword(legacyCipher, "DES").Data);
        var result = Prepare(fixture, form, "Update");

        Assert.Equal(1, result.Code);
        Assert.Equal(PasswordHashSecurity.EncodingName, form.Value<string>("PwdEncode"));
        Assert.True(PasswordHashSecurity.VerifyPassword("  Abcdef78@  ", form.Value<string>("Pwd")));
    }

    [Theory]
    [InlineData("0")]
    [InlineData("NULL")]
    public void ExistingMinimalMetadataDoesNotRequireUnrelatedNewEntityColumns(string deletedValue)
    {
        using var fixture = new PasswordSqliteFixture();
        fixture.Run("DROP TABLE diy_table");
        fixture.Run("DROP TABLE diy_field");
        fixture.Run("CREATE TABLE diy_table(Id TEXT,Name TEXT,IsDeleted INTEGER)");
        fixture.Run("CREATE TABLE diy_field(Id TEXT,TableId TEXT,Name TEXT,IsDeleted INTEGER)");
        fixture.Run($"INSERT INTO diy_table VALUES('users','sys_user',{deletedValue})");
        fixture.Run($"INSERT INTO diy_field VALUES('required','users','PwdChangeRequired',{deletedValue})");
        fixture.Run($"INSERT INTO diy_field VALUES('revision','users','PwdRevision',{deletedValue})");

        var result = Prepare(fixture, NewAccount());

        Assert.Equal(1, result.Code);
    }

    [Fact]
    public void MissingCredentialMetadataReturnsAnActionableCodeWithoutPasswordMaterial()
    {
        using var fixture = new PasswordSqliteFixture();
        fixture.Run("DELETE FROM diy_field WHERE Name='PwdRevision'");

        var result = Prepare(fixture, NewAccount());

        Assert.Equal(0, result.Code);
        Assert.Contains("系统账号应用", result.Msg);
        var diagnostic = JObject.FromObject(result.DataAppend);
        Assert.Equal("PASSWORD_STATE_METADATA_INCOMPLETE", diagnostic.Value<string>("CredentialCode"));
        Assert.DoesNotContain("Abcdef78", JObject.FromObject(result).ToString());
    }

    [Fact]
    public void DuplicateMetadataCannotSubstituteForTheMissingStateField()
    {
        using var fixture = new PasswordSqliteFixture();
        fixture.Run("UPDATE diy_field SET Name='PwdChangeRequired' WHERE Name='PwdRevision'");

        var result = Prepare(fixture, NewAccount());

        Assert.Equal(0, result.Code);
        Assert.Equal("PASSWORD_STATE_METADATA_INCOMPLETE",
            JObject.FromObject(result.DataAppend).Value<string>("CredentialCode"));
    }

    [Fact]
    public void HashAndEncodingArePairedInTheOriginalCreateTransaction()
    {
        using var fixture = new PasswordSqliteFixture();
        var hash = PasswordHashSecurity.HashPassword("Abcdef78@");
        fixture.Seed(hash);
        fixture.Run("UPDATE sys_user SET PwdEncode='DES' WHERE Id='user'");
        using (var transaction = fixture.Db.BeginTransaction())
        {
            PasswordCredentialMutation.Record(transaction, fixture.Tenant, "user", hash, PasswordMutationKind.Create);
            transaction.Commit();
        }

        Assert.Equal(PasswordHashSecurity.EncodingName, fixture.Value("PwdEncode"));
        Assert.True(PasswordHashSecurity.VerifyPassword("Abcdef78@", fixture.Value("Pwd")));
        Assert.Equal("1", fixture.Value("PwdRevision"));
        Assert.Equal("1", fixture.Value("PwdChangeRequired"));
    }

    [Fact]
    public void LegacyAccountTableWithoutStateColumnsStillStoresTheHashEncoding()
    {
        using var fixture = new PasswordSqliteFixture();
        fixture.Run("UPDATE sys_config SET PwdForceFirstChange=0");
        fixture.Run("DROP TABLE sys_user");
        fixture.Run("CREATE TABLE sys_user(Id TEXT,Pwd TEXT,PwdEncode TEXT)");
        var hash = PasswordHashSecurity.HashPassword("Abcdef78@");
        fixture.Run("INSERT INTO sys_user VALUES('user',@pwd,'DES')", new() { ["pwd"] = hash });
        using (var transaction = fixture.Db.BeginTransaction())
        {
            PasswordCredentialMutation.Record(transaction, fixture.Tenant, "user", hash, PasswordMutationKind.Create);
            transaction.Commit();
        }

        Assert.Equal(PasswordHashSecurity.EncodingName, fixture.Value("PwdEncode"));
        Assert.True(PasswordHashSecurity.VerifyPassword("Abcdef78@", fixture.Value("Pwd")));
    }

    [Fact]
    public void PartialPhysicalInstallationFailsWithAnUpgradeDiagnostic()
    {
        using var fixture = new PasswordSqliteFixture();
        fixture.Run("DROP TABLE sys_user");
        fixture.Run("CREATE TABLE sys_user(Id TEXT,Pwd TEXT,PwdEncode TEXT,PwdRevision INTEGER)");

        var result = Prepare(fixture, NewAccount());

        Assert.Equal(0, result.Code);
        Assert.Equal("PASSWORD_STATE_APPLICATION_UPGRADE_REQUIRED",
            JObject.FromObject(result.DataAppend).Value<string>("CredentialCode"));
    }

    [Fact]
    public void ExistingHashWithLegacyDesMetadataIsRecognizedWithoutAttemptingRecovery()
    {
        var hash = PasswordHashSecurity.HashPassword("Abcdef78@");

        var result = SysUserLogic.DecodeStoredPassword(hash, "DES");

        Assert.Equal(0, result.Code);
        Assert.Null(result.Data);
        Assert.Contains("单向", result.Msg);
    }
}
