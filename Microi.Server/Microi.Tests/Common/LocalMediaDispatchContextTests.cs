using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class LocalMediaDispatchContextTests
{
    private static JObject Parameters() => new()
    { ["Action"] = "Load", ["BusinessId"] = "b1", ["RequestHash"] = "", ["NativeTaskId"] = "" };

    [Fact]
    public void CallerFlagsCannotCreateNativeContext()
    {
        var input = Parameters();
        input["_TrustedServerInvocation"] = true;
        Assert.False(LocalMediaDispatchContext.Matches("hook", "tenant", "owner", input));
    }
    [Theory]
    [InlineData("Action")]
    [InlineData("BusinessId")]
    [InlineData("RequestHash")]
    [InlineData("NativeTaskId")]
    public void NativeLoadContextCannotBeRebound(string field)
    {
        using var scope = LocalMediaDispatchContext.Enter("hook", "Load", "tenant", "owner", "b1", null, null, 0);
        var input = Parameters();
        Assert.True(LocalMediaDispatchContext.Matches("hook", "tenant", "owner", input));
        input[field] = "forged";
        Assert.False(LocalMediaDispatchContext.Matches("hook", "tenant", "owner", input));
    }
    [Fact]
    public async Task ContextFlowsAcrossAwaitButNotAfterDispose()
    {
        using (LocalMediaDispatchContext.Enter("hook", "Load", "tenant", "owner", "b1", null, null, 0))
        {
            await Task.Yield();
            Assert.True(LocalMediaDispatchContext.Matches("hook", "tenant", "owner", Parameters()));
            Assert.False(LocalMediaDispatchContext.Matches("different-hook", "tenant", "owner", Parameters()));
            Assert.False(LocalMediaDispatchContext.Matches("hook", "different-tenant", "owner", Parameters()));
            Assert.False(LocalMediaDispatchContext.Matches("hook", "tenant", "different-owner", Parameters()));
        }
        Assert.False(LocalMediaDispatchContext.Matches("hook", "tenant", "owner", Parameters()));
    }
}
