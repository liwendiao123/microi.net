using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class ModuleActionPermissionTests
{
    private static JObject Menu() => new()
    {
        ["Id"] = "orders", ["DiyTableId"] = "orders-table", ["SqlWhere"] = "private",
        ["MoreBtns"] = """[{"Id":"close","V8CodeShow":"return true"},{"Id":"review","V8Code":"private"}]"""
    };

    [Theory]
    [InlineData("orders", "Menu", "[\"Read\",\"close\"]", 1)]
    [InlineData("other", "Menu", "[\"Read\",\"close\"]", 0)]
    [InlineData("orders", "Table", "[\"Read\",\"close\"]", 0)]
    [InlineData("orders", "Menu", "[\"Read\",\"closeOther\"]", 0)]
    [InlineData("orders", "Menu", "[\"close\"]", 0)]
    [InlineData("orders", "Menu", "bad", 0)]
    public void OnlyCurrentMenuAndExactGrantsMatch(string fk, string type, string permission, int code)
    {
        var snapshot = new FormEngineAuthorizationSnapshot
        {
            IsActiveUser = true, EffectiveRoleIds = { "role" },
            RoleLimits = { new SysRoleLimit { FkId = fk, RoleId = "role", Type = type, Permission = permission } }
        };
        var result = V8Method.ProjectModuleActions(Menu(), snapshot, "close");
        Assert.Equal(code, result.Code);
        Assert.DoesNotContain("private", result.Data?.ToString() ?? "");
        snapshot.EffectiveRoleIds.Clear();
        Assert.Equal(0, V8Method.ProjectModuleActions(Menu(), snapshot, "close").Code);
    }

    [Fact]
    public void AdminStillNeedsActiveAccountAndUniqueRegisteredAction()
    {
        var snapshot = new FormEngineAuthorizationSnapshot { IsActiveUser = true, UserLevel = DiyCommon.MaxRoleLevel };
        var menu = Menu();
        Assert.Equal(1, V8Method.ProjectModuleActions(menu, snapshot, "review").Code);
        Assert.Equal(0, V8Method.ProjectModuleActions(menu, snapshot, "unknown").Code);
        menu["PageBtns"] = """[{"Id":"CLOSE"}]""";
        Assert.Equal(0, V8Method.ProjectModuleActions(menu, snapshot, "close").Code);
        snapshot.IsActiveUser = false;
        Assert.Equal(0, V8Method.ProjectModuleActions(Menu(), snapshot, "close").Code);
    }
}
