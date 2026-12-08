using Microi.net;
using Microi.net.Api;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Controllers;
using Newtonsoft.Json.Linq;

namespace Dos.Common.Tests;

public class ApiEngineRoleAuthorizationTests
{
    private const string PersonalRoleId = "f41e38ff-8470-4689-a440-4f162bcfed84";

    [Fact]
    public void OnlyGetRole_RequiresAnExplicitApiEngineRole()
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);

        var blankPolicy = ApiEngineRoleAuthorization.Evaluate(user, "");
        var emptyPolicy = ApiEngineRoleAuthorization.Evaluate(user, "[]");

        Assert.False(blankPolicy.IsAllowed);
        Assert.False(emptyPolicy.IsAllowed);
        Assert.True(emptyPolicy.HasOnlyGet);
        Assert.False(emptyPolicy.HasExplicitRoles);
        Assert.False(emptyPolicy.HasMalformedPolicy);
    }

    [Theory]
    [InlineData("platform-current-user", "/apiengine/platform-current-user", "POST", null, null)]
    [InlineData("platform-current-user", "/api/SysUser/GetCurrentUser", "POST", null, null)]
    [InlineData("platform-sys-menu", "/apiengine/platform-sys-menu", "POST", " getsysmenustep ", "GetSysMenuStep")]
    [InlineData("platform-sys-menu", "/api/SysMenu/GetSysMenuStep--OsClient--tenant-a--", "POST", "DelSysMenu", "GetSysMenuStep")]
    [InlineData("platform-sys-menu", "/api/Os/GetDesktop", "GET", null, "GetSysMenuStep")]
    [InlineData("platform-sys-user-session", "/api/SysUser/RefreshToken", "POST", "SetPassword", "RefreshToken")]
    [InlineData("platform-sys-user-session", "/apiengine/platform-sys-user-session", "POST", "Logout", "Logout")]
    [InlineData("platform-sys-user-session", "/api/SysUser/TokenLogin", "GET", null, "TokenLogin")]
    [InlineData("platform-sys-config", "/apiengine/platform-sys-config", "POST", null, null)]
    [InlineData("platform-lang-bundle", "/api/FormEngine/GetLangBundle", "POST", null, null)]
    [InlineData("platform-login-wallpapers", "/api/FormEngine/GetLoginWallpapers", "POST", null, null)]
    [InlineData("microi-init", "/apiengine/microi-init", "POST", null, null)]
    public void OnlyGetRole_CanRunPlatformBootstrapWithLegacyEmptyRolePolicy(
        string key, string path, string method, string requestedAction, string expectedAction)
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);
        var original = user.DeepClone();
        var parameters = new JObject { ["Action"] = requestedAction };
        var request = new DefaultHttpContext().Request;
        request.Path = path;
        request.Method = method;

        // 旧 HTTP 路径与当前后台任务共用同一默认拒绝，存量包无需更改 ApiRole。
        Assert.False(ApiEngineRoleAuthorization.Evaluate(user, "[]").IsAllowed);
        var result = ApiEngineRoleAuthorization.EvaluateHttpRequest(user, "[]", key, request, parameters);

        Assert.True(result.IsAllowed);
        Assert.True(result.HasOnlyGet);
        Assert.True(JToken.DeepEquals(original, user));
        Assert.Equal(expectedAction, (string?)parameters["Action"]);
    }

    [Theory]
    [InlineData("platform-sys-menu", "/apiengine/platform-sys-menu", "POST", "AddSysMenu")]
    [InlineData("platform-sys-menu", "/apiengine/platform-sys-menu", "GET", "DelSysMenu")]
    [InlineData("platform-sys-menu", "/apiengine/platform-sys-menu", "POST", "GetSysRoleLimitByMenuId")]
    [InlineData("platform-sys-menu", "/api/SysMenu/GetSysMenuModel", "POST", "GetSysMenuStep")]
    [InlineData("platform-sys-menu", "/apiengine/platform-sys-menu", "POST", null)]
    [InlineData("platform-sys-user-session", "/apiengine/platform-sys-user-session", "POST", "SetPassword")]
    [InlineData("platform-sys-user-session", "/api/SysUser/GetSysUserPassword", "POST", "TokenLogin")]
    [InlineData("platform-sys-user-session", "/api/SysUser/RefreshToken", "GET", "RefreshToken")]
    [InlineData("platform-current-user", "/apiengine/platform-current-user", "DELETE", null)]
    [InlineData("business-write-engine", "/apiengine/platform-current-user", "POST", null)]
    [InlineData("platform-current-user", "/api/Custom/UnrelatedRoute", "POST", null)]
    [InlineData("business-query", "/apiengine/business-query", "GET", "Query")]
    public void OnlyGetRole_CannotUseBootstrapDefaultsForOtherActionsOrEngines(
        string key, string path, string method, string action)
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);
        var parameters = new JObject { ["Action"] = action, ["_RequestPath"] = "/api/SysMenu/GetSysMenuStep" };
        var request = new DefaultHttpContext().Request;
        request.Path = path;
        request.Method = method;

        Assert.False(ApiEngineRoleAuthorization.EvaluateHttpRequest(user, "", key, request, parameters).IsAllowed);
        Assert.Equal(action, (string?)parameters["Action"]);
    }

    [Theory]
    [InlineData("[\"another-role\"]", false)]
    [InlineData("not-json", false)]
    [InlineData("[]", true)]
    public void PlatformBootstrap_PreservesExplicitDenialsAndAccessKeyScopes(string policy, bool accessKey)
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);
        user["_AccessKeySession"] = accessKey;
        var request = new DefaultHttpContext().Request;
        request.Path = "/apiengine/platform-current-user";
        request.Method = "POST";

        Assert.False(ApiEngineRoleAuthorization.EvaluateHttpRequest(
            user, policy, "platform-current-user", request, new JObject()).IsAllowed);
    }

    [Fact]
    public void OnlyGetRole_CanRunAnExplicitlyAuthorizedApiEngine()
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);
        var policy = new JArray(new JObject
        {
            ["Id"] = PersonalRoleId,
            ["Name"] = "个人版角色"
        }).ToString();

        var result = ApiEngineRoleAuthorization.Evaluate(user, policy);

        Assert.True(result.IsAllowed);
        Assert.True(result.HasOnlyGet);
        Assert.True(result.HasExplicitRoles);
    }

    [Fact]
    public void AuthenticatedMarker_AllowsOnlyARealServerDerivedUser()
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);
        var policy = new JArray(ApiEngineRoleAuthorization.AuthenticatedRoleId).ToString();

        var result = ApiEngineRoleAuthorization.Evaluate(user, policy);
        var anonymous = ApiEngineRoleAuthorization.AddAuthenticatedVirtualRole(null, policy);

        Assert.True(result.IsAllowed);
        Assert.True(result.HasOnlyGet);
        Assert.True(result.HasExplicitRoles);
        Assert.Null(anonymous);
    }

    [Fact]
    public void AuthenticatedMarker_IsAddedToAnInvocationCloneOnly()
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);
        var policy = new JArray(new JObject
        {
            ["Id"] = ApiEngineRoleAuthorization.AuthenticatedRoleId,
            ["Name"] = "已登录用户"
        }).ToString();

        var invocationUser = ApiEngineRoleAuthorization.AddAuthenticatedVirtualRole(user, policy);

        Assert.NotSame(user, invocationUser);
        Assert.DoesNotContain(user["RoleIds"]!, role =>
            role["Id"]?.ToString() == ApiEngineRoleAuthorization.AuthenticatedRoleId);
        Assert.Contains(invocationUser["RoleIds"]!, role =>
            role["Id"]?.ToString() == ApiEngineRoleAuthorization.AuthenticatedRoleId);
        Assert.Contains(invocationUser["_Roles"]!, role =>
            role["Id"]?.ToString() == ApiEngineRoleAuthorization.AuthenticatedRoleId);
    }

    [Fact]
    public void ExplicitApiRole_RemovesOnlyGetFromTheInvocationCloneOnly()
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);
        user["_Roles"]![0]!["BaseLimit"] = new JArray("OnlyGet", "Special").ToString();
        var policy = new JArray(PersonalRoleId).ToString();

        var invocationUser = ApiEngineRoleAuthorization.PrepareInvocationUser(user, policy);

        Assert.NotSame(user, invocationUser);
        Assert.True(ApiEngineRoleAuthorization.HasOnlyGet(user));
        Assert.False(ApiEngineRoleAuthorization.HasOnlyGet(invocationUser));
        Assert.Contains("Special", invocationUser["_Roles"]![0]!["BaseLimit"]!.ToString());
    }

    [Fact]
    public void MissingApiRole_DoesNotNeutralizeOnlyGet()
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);

        var invocationUser = ApiEngineRoleAuthorization.PrepareInvocationUser(user, "[]");

        Assert.Same(user, invocationUser);
        Assert.True(ApiEngineRoleAuthorization.HasOnlyGet(invocationUser));
    }

    [Fact]
    public void ExplicitRole_UsesExactIdsInsteadOfSubstringMatches()
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);
        var policy = new JArray(PersonalRoleId + "-other").ToString();

        var result = ApiEngineRoleAuthorization.Evaluate(user, policy);

        Assert.False(result.IsAllowed);
        Assert.True(result.HasExplicitRoles);
    }

    [Fact]
    public void NormalRole_PreservesEmptyPolicyCompatibility()
    {
        var user = NewUser("ordinary-role", onlyGet: false);

        var result = ApiEngineRoleAuthorization.Evaluate(user, "[]");

        Assert.True(result.IsAllowed);
        Assert.False(result.HasOnlyGet);
        Assert.False(result.HasExplicitRoles);
    }

    [Fact]
    public void PlatformAdministrator_BypassesStaleApiRoleIds()
    {
        var user = NewUser("current-admin-role", onlyGet: false);
        user["Level"] = DiyCommon.MaxRoleLevel;

        var result = ApiEngineRoleAuthorization.Evaluate(
            user,
            new JArray("retired-admin-role").ToString());

        Assert.True(result.IsAllowed);
    }

    [Fact]
    public void MalformedRolePolicies_FailClosed()
    {
        var user = NewUser(PersonalRoleId, onlyGet: true);

        var malformedApiRole = ApiEngineRoleAuthorization.Evaluate(user, "not-json");
        user["_Roles"][0]["BaseLimit"] = "not-json";
        var malformedBaseLimit = ApiEngineRoleAuthorization.Evaluate(user, "[]");

        Assert.False(malformedApiRole.IsAllowed);
        Assert.True(malformedApiRole.HasMalformedPolicy);
        Assert.False(malformedBaseLimit.IsAllowed);
        Assert.True(malformedBaseLimit.HasMalformedPolicy);
    }

    [Theory]
    [InlineData("ApiEngine", "Run", true)]
    [InlineData("ApiEngine", "Run_FormData", true)]
    [InlineData("ApiEngine", "Run_Request_Get", true)]
    [InlineData("ApiEngine", "Run_Response_File", true)]
    [InlineData("ApiEngine", "Run_Response_Html", true)]
    [InlineData("ApiEngine", "Run_Response_Http", true)]
    [InlineData("ApiEngine", "Run_Response_Stream", true)]
    [InlineData("BackgroundTask", "RunApiEngine", true)]
    [InlineData("BackgroundTask", "Cancel", false)]
    [InlineData("FormEngine", "UptFormData", false)]
    [InlineData("ApiEngine", "StopHttp", false)]
    public void OnlyGetDeferral_IsLimitedToGuardedExecutionActions(
        string controller,
        string action,
        bool expected)
    {
        var descriptor = new ControllerActionDescriptor
        {
            ControllerName = controller,
            ActionName = action
        };

        Assert.Equal(
            expected,
            DiyFilter<dynamic>.DefersOnlyGetToApiEngineRoleAuthorization(descriptor));
    }

    [Fact]
    public void DynamicApiEngineRouteValues_DeferToExactEngineRoleAuthorization()
    {
        var descriptor = new ActionDescriptor();
        descriptor.RouteValues["controller"] = "ApiEngine";
        descriptor.RouteValues["action"] = "Run";

        Assert.True(DiyFilter<dynamic>.DefersOnlyGetToApiEngineRoleAuthorization(descriptor));
        Assert.True(DiyFilter<dynamic>.AllowsOnlyGetAction(descriptor));
    }

    [Fact]
    public void DynamicApiEnginePath_DeferWhenDescriptorHasNoRouteMetadata()
    {
        var descriptor = new ActionDescriptor();

        Assert.True(
            DiyFilter<dynamic>.DefersOnlyGetToApiEngineRoleAuthorization(
                descriptor,
                "/apiengine/app_fish_gateway"));
        Assert.True(
            DiyFilter<dynamic>.AllowsOnlyGetAction(
                descriptor,
                "/apiengine/app_fish_gateway"));
        Assert.False(
            DiyFilter<dynamic>.AllowsOnlyGetAction(
                descriptor,
                "/api/FormEngine/AddFormData"));
    }

    [Theory]
    [InlineData("SysUser", "RefreshLoginUser", true)]
    [InlineData("Ai", "RelayTokenSummary", true)]
    [InlineData("BackgroundTask", "List", true)]
    [InlineData("BackgroundTask", "RunApiEngine", true)]
    [InlineData("BackgroundTask", "ClearCompleted", false)]
    [InlineData("BackgroundTask", "Remove", false)]
    [InlineData("SysUser", "UptSysUser", false)]
    [InlineData("Ai", "UpdateModel", false)]
    public void OnlyGetActionAllowlist_IsExact(
        string controller,
        string action,
        bool expected)
    {
        var descriptor = new ControllerActionDescriptor
        {
            ControllerName = controller,
            ActionName = action
        };

        Assert.Equal(
            expected,
            DiyFilter<dynamic>.AllowsOnlyGetAction(descriptor));
    }

    [Theory]
    [InlineData("/api/SysUser/RefreshToken", "POST", true)]
    [InlineData("/api/SysUser/RefreshToken", "GET", false)]
    [InlineData("/api/SysUser/TokenLogin", "POST", true)]
    [InlineData("/api/SysUser/Logout", "POST", true)]
    [InlineData("/api/SysMenu/GetSysMenuStep", "POST", true)]
    [InlineData("/api/SysMenu/DelSysMenu", "POST", false)]
    [InlineData("/api/SysUser/SetPassword", "POST", false)]
    [InlineData("/api/SysLog/AddSysLog", "POST", false)]
    public void LegacyBootstrapDispatcher_DefersOnlyFixedStartupRoutes(
        string path, string method, bool expected)
    {
        var descriptor = new ControllerActionDescriptor
        {
            ControllerName = "LegacyMobileCompatibility",
            ActionName = "Run"
        };

        Assert.Equal(expected, DiyFilter<dynamic>.AllowsOnlyGetAction(descriptor, path, method));
    }

    private static JObject NewUser(string roleId, bool onlyGet)
    {
        return new JObject
        {
            ["Id"] = "user-1",
            ["RoleIds"] = new JArray(new JObject
            {
                ["Id"] = roleId,
                ["Name"] = "role"
            }),
            ["_Roles"] = new JArray(new JObject
            {
                ["Id"] = roleId,
                ["Name"] = "role",
                ["BaseLimit"] = onlyGet
                    ? new JArray("OnlyGet").ToString()
                    : new JArray().ToString()
            })
        };
    }
}
