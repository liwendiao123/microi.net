using Microi.net;

namespace Microi.Tests.Mcp;

public class MenuIconDefaultsTests
{
    [Theory]
    [InlineData("客户管理", "UserFilled")]
    [InlineData("产品管理", "Goods")]
    [InlineData("合同管理", "DocumentChecked")]
    [InlineData("回款管理", "Wallet")]
    public void NamesSelectRegisteredSemanticIcons(string name, string expected) =>
        Assert.Equal(expected, McpMenuIconDefaults.Resolve(name));

    [Fact]
    public void UnknownNamesDisperseDeterministicallyAndImagesRemainIndependent()
    {
        var icons = Enumerable.Range(0, 20).Select(i => McpMenuIconDefaults.Resolve("模块" + i)).ToHashSet();
        Assert.True(icons.Count > 5);
        Assert.Equal(McpMenuIconDefaults.Resolve("模块甲"), McpMenuIconDefaults.Resolve("模块甲"));
        Assert.Equal("Calendar", McpMenuIconDefaults.Resolve("客户管理", "Calendar", "https://example.test/icon.webp"));
        Assert.Equal("UserFilled", McpMenuIconDefaults.Resolve("客户管理", null, "https://example.test/icon.webp"));
        Assert.Equal("el-icon-star-on", McpMenuIconDefaults.Resolve("客户管理", null, "el-icon-star-on"));
    }

    [Theory]
    [InlineData("https://example.test/icon.png")]
    [InlineData("<svg onload=alert(1)>")]
    [InlineData("javascript:alert(1)")]
    public void SidebarClassRejectsUrlsAndMarkup(string value) =>
        Assert.Throws<ArgumentException>(() => McpMenuIconDefaults.Resolve("客户管理", value));
}
