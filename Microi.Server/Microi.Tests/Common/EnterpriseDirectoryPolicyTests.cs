using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class EnterpriseDirectoryPolicyTests
{
    [Theory]
    [InlineData("xinghai-oa.microi.net", "https://xinghai-oa.microi.net/")]
    [InlineData("https://xinghai-biz.microi.net:443/", "https://xinghai-biz.microi.net/")]
    [InlineData("192.0.2.10:61600", "http://192.0.2.10:61600/")]
    [InlineData("192.0.2.10:61651/office/", "http://192.0.2.10:61651/office/")]
    [InlineData("http://oa.example:8081/work/", "http://oa.example:8081/work/")]
    [InlineData("https://192.0.2.10:8443/work/", "https://192.0.2.10:8443/work/")]
    [InlineData("http://[2001:db8::1]:61651/", "http://[2001:db8::1]:61651/")]
    public void Domain_switch_resolves_registered_http_and_https_addresses(string address, string expected)
    {
        Assert.Equal(expected, V8Method.ParseEnterpriseSwitchAddress(address).AbsoluteUri);
    }

    [Theory]
    [InlineData("")]
    [InlineData("//host.example/")]
    [InlineData("ftp://host.example/")]
    [InlineData("https://admin@xinghai-biz.microi.net/")]
    [InlineData("https://xinghai-biz.microi.net/?OsClient=wrong")]
    [InlineData("https://xinghai-biz.microi.net/#/login")]
    [InlineData("http://192.0.2.10:0/")]
    [InlineData("http://192.0.2.10:65536/")]
    [InlineData("http://host.example\\@other.example/")]
    public void Domain_switch_requires_clean_authoritative_http_or_https_addresses(string address)
    {
        Assert.ThrowsAny<InvalidOperationException>(() => V8Method.ParseEnterpriseSwitchAddress(address));
    }

    [Theory]
    [InlineData("http://192.0.2.10:61651", true)]
    [InlineData("http://192.0.2.10:61600", false)]
    [InlineData("https://192.0.2.10:61651", false)]
    [InlineData("http://192.0.2.11:61651", false)]
    [InlineData("http://192.0.2.10:61651/office/", false)]
    [InlineData("http://192.0.2.10:61651, http://192.0.2.11:61651", false)]
    [InlineData("null", false)]
    [InlineData("", false)]
    public void Domain_switch_binds_browser_origin_to_registered_scheme_host_and_port(string origin, bool expected)
    {
        var address = V8Method.ParseEnterpriseSwitchAddress("192.0.2.10:61651/office/");
        Assert.Equal(expected, V8Method.MatchesEnterpriseSwitchOrigin(address, origin));
    }

    [Fact]
    public void Domain_switch_uses_pkce_s256_and_rejects_other_verifiers()
    {
        const string verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        const string challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
        Assert.True(V8Method.MatchesEnterpriseSwitchChallenge(verifier, challenge));
        Assert.False(V8Method.MatchesEnterpriseSwitchChallenge(verifier + "A", challenge));
        Assert.False(V8Method.MatchesEnterpriseSwitchChallenge(verifier, "A" + challenge.Substring(1)));
    }

    [Theory]
    [InlineData("2026-11-17T00:01:00Z", true)]
    [InlineData("2026-11-17T08:01:00+08:00", true)]
    [InlineData("2026-11-16T19:01:00-05:00", true)]
    [InlineData("2026-11-17T00:00:00Z", false)]
    [InlineData("2026-11-17T07:59:00+08:00", false)]
    [InlineData("invalid-date", false)]
    [InlineData("", false)]
    public void Lease_deadlines_compare_UTC_instants_and_fail_closed(string deadline, bool expected)
    {
        Assert.Equal(expected, EnterpriseDirectoryPolicy.IsDeadlineCurrent(new JValue(deadline),
            new DateTime(2026, 11, 17, 0, 0, 0, DateTimeKind.Utc)));
    }

    [Fact]
    public void Real_Jint_boundary_preserves_nested_scalars_JSON_relations_and_date_shaped_names()
    {
        JObject? captured = null;
        var engine = new Jint.Engine();
        engine.SetValue("receive", new Action<string>(json => captured = V8Method.ParseEnterpriseDirectoryRequest(json)));
        engine.Execute("""receive(JSON.stringify({Action:'ApplyRow',Patch:{Name:'2026-11-17T00:00:00Z',Jobs:'[]',State:1}}));""");
        var patch = EnterpriseDirectoryPolicy.ValidatePatch("User", (JObject)captured!["Patch"]!);
        Assert.Equal("[]", patch.Value<string>("Jobs"));
        Assert.Equal(JTokenType.String, patch["Name"]!.Type);
        Assert.Equal(1, patch.Value<int>("State"));
    }
    [Theory]
    [InlineData("platform-enterprise-directory")]
    [InlineData("platform-enterprise-session")]
    public void Credential_and_session_protocol_parameters_never_enter_engine_logs(string key)
    {
        var logged = ApiEngineLogParameters.Serialize(new JObject
        {
            ["ApiEngineKey"] = key, ["Password"] = "Secret-that-must-not-be-logged",
            ["Action"] = "StageIndependentCredential", ["Token"] = "opaque-session"
        });
        Assert.DoesNotContain("Secret-that-must-not-be-logged", logged);
        Assert.DoesNotContain("opaque-session", logged);
        Assert.Contains("Suppressed", logged);
    }
    [Theory]
    [InlineData("Pwd")]
    [InlineData("PwdEncode")]
    [InlineData("RoleIds")]
    [InlineData("Level")]
    [InlineData("_CurrentUser")]
    [InlineData("OsClient")]
    [InlineData("name")]
    public void User_profile_sync_cannot_write_credentials_privilege_or_transport_identity(string field)
    {
        Assert.Throws<ArgumentException>(() =>
            EnterpriseDirectoryPolicy.ValidatePatch("User", new JObject { [field] = "injected" }));
    }

    [Fact]
    public void Profile_patch_preserves_explicit_clear_and_disabled_values()
    {
        var patch = new JObject { ["Name"] = "张三", ["Phone"] = "", ["DeptId"] = JValue.CreateNull(), ["State"] = 2 };
        var validated = EnterpriseDirectoryPolicy.ValidatePatch("User", patch);
        Assert.Equal("", validated.Value<string>("Phone"));
        Assert.Equal(JTokenType.Null, validated["DeptId"]!.Type);
        Assert.Equal(2, validated.Value<int>("State"));
        validated["Name"] = "李四";
        Assert.Equal("张三", patch.Value<string>("Name"));
    }

    [Fact]
    public void Snapshot_hash_is_canonical_but_detects_changed_array_order_and_explicit_null()
    {
        Assert.Equal(
            EnterpriseDirectoryPolicy.Hash(JObject.Parse("""{"b":2,"a":{"y":1,"x":0}}""")),
            EnterpriseDirectoryPolicy.Hash(JObject.Parse("""{"a":{"x":0,"y":1},"b":2}""")));
        Assert.NotEqual(EnterpriseDirectoryPolicy.Hash(new JArray("A", "B")),
            EnterpriseDirectoryPolicy.Hash(new JArray("B", "A")));
        Assert.NotEqual(EnterpriseDirectoryPolicy.Hash(new JObject()),
            EnterpriseDirectoryPolicy.Hash(new JObject { ["Name"] = JValue.CreateNull() }));
    }

    [Fact]
    public void Local_identifiers_are_scoped_and_never_assumed_globally_unique()
    {
        var first = EnterpriseDirectoryPolicy.ObjectKey("main", "oa", "User", "same-id");
        Assert.NotEqual(first, EnterpriseDirectoryPolicy.ObjectKey("main", "erp", "User", "same-id"));
        Assert.NotEqual(first, EnterpriseDirectoryPolicy.ObjectKey("main", "oa", "Department", "same-id"));
        Assert.Equal(first, EnterpriseDirectoryPolicy.ObjectKey("MAIN", "OA", "User", "same-id"));
    }

    [Theory]
    [InlineData("Independent", "Managed")]
    [InlineData("Managed", "Independent")]
    [InlineData("Detaching", "Prepared")]
    public void Adoption_and_exit_cannot_skip_required_state_transitions(string before, string after)
    {
        Assert.False(EnterpriseDirectoryPolicy.CanTransition(before, after));
    }

    [Fact]
    public void Role_sync_cannot_promote_to_platform_administrator()
    {
        Assert.Throws<ArgumentException>(() =>
            EnterpriseDirectoryPolicy.ValidatePatch("Role", new JObject { ["Level"] = 9999 }));
        Assert.True(EnterpriseDirectoryPolicy.IsProtectedAccount(new JObject { ["Account"] = "ADMIN", ["Level"] = 1 }));
        Assert.True(EnterpriseDirectoryPolicy.IsProtectedAccount(new JObject { ["Account"] = "operator", ["Level"] = 9999 }));
        Assert.False(EnterpriseDirectoryPolicy.IsProtectedAccount(new JObject { ["Account"] = "employee", ["Level"] = 1 }));
    }

    [Theory]
    [InlineData("a';DROP TABLE sys_user;--")]
    [InlineData("../other")]
    [InlineData("")]
    [InlineData("租户")]
    public void Identifiers_reject_sql_paths_empty_and_non_protocol_characters(string value)
    {
        Assert.Throws<ArgumentException>(() => EnterpriseDirectoryPolicy.Identifier(value));
    }

    [Theory]
    [InlineData("UPDATE `sys_user` SET Name=@name WHERE Id=@id")]
    [InlineData("SELECT 1; DELETE FROM [sys_rolelimit] WHERE RoleId=@id")]
    [InlineData("INSERT INTO diy_job (Id) VALUES (@id)")]
    [InlineData("UPDATE employee SET State=1 FROM sys_user employee")]
    [InlineData("/*!50000 UPDATE sys_user SET State=1 */")]
    [InlineData("CALL update_directory(@id)")]
    [InlineData("UPDATE LOW_PRIORITY IGNORE sys_user SET Name=@name")]
    [InlineData("UPDATE Biz_Order o,sys_user u SET u.Name=@name WHERE o.Id=@id")]
    [InlineData("DELETE o,u FROM Biz_Order o JOIN sys_user u ON o.UserId=u.Id")]
    [InlineData("LOAD DATA INFILE '/tmp/import' INTO TABLE sys_user")]
    [InlineData("COPY sys_user FROM '/tmp/import'")]
    [InlineData("BULK INSERT sys_user FROM @file")]
    public void Raw_sql_recognizes_directory_mutations_including_read_result_and_alias_paths(string sql)
    {
        Assert.True(EnterpriseDirectorySqlGuard.WouldMutateDirectory(sql));
    }

    [Theory]
    [InlineData("SELECT Id,Name FROM sys_user WHERE Id=@id")]
    [InlineData("UPDATE Biz_Order SET Remark='update sys_user' WHERE Id=@id")]
    [InlineData("/* update sys_user */ SELECT Id FROM Biz_Order")]
    [InlineData("UPDATE Biz_Order o JOIN sys_user u ON o.UserId=u.Id SET o.OwnerName=u.Name WHERE o.Id=@id")]
    [InlineData("INSERT INTO Biz_Order (OwnerName) SELECT Name FROM sys_user WHERE Id=@id")]
    public void Raw_sql_does_not_confuse_literals_comments_and_reads_with_directory_mutations(string sql)
    {
        Assert.False(EnterpriseDirectorySqlGuard.WouldMutateDirectory(sql));
    }
}
