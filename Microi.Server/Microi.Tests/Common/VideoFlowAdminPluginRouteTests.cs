using Microi.net;

namespace Microi.Tests;

public class VideoFlowAdminPluginRouteTests
{
    // 插件代码安装属于真实管理员的固定桥协议；创作者与流式导演不能借此安装代码。
    [Theory]
    [InlineData("admin", "GET", "/api/microi/admin/plugins", false, true)]
    [InlineData("admin", "POST", "/api/microi/admin/plugins/install", false, true)]
    [InlineData("creator", "GET", "/api/microi/admin/plugins", false, false)]
    [InlineData("creator", "POST", "/api/microi/admin/plugins/install", false, false)]
    [InlineData("admin", "GET", "/api/microi/admin/plugins", true, false)]
    [InlineData("admin", "POST", "/api/microi/admin/plugins/install", true, false)]
    [InlineData("admin", "POST", "/api/microi/admin/plugins", false, false)]
    [InlineData("admin", "GET", "/api/microi/admin/plugins/install", false, false)]
    [InlineData("admin", "DELETE", "/api/microi/admin/plugins/install", false, false)]
    [InlineData("admin", "POST", "/api/microi/admin/plugins/install/extra", false, false)]
    [InlineData("administrator", "POST", "/api/microi/admin/plugins/install", false, false)]
    public void Plugin_routes_preserve_exact_administrator_method_and_stream_boundaries(
        string scope, string method, string path, bool stream, bool allowed)
    {
        Assert.Equal(allowed, AiVideoFlowRuntime.IsRouteAllowed(scope, method, path, stream));
    }
}
