using Jint;
using Microi.net;

namespace Microi.Tests.Common;

public sealed class V8PreparedScriptCacheTests
{
    [Theory]
    [InlineData(0)]
    [InlineData(20_000)]
    public async Task CachedExecutablePreservesTheWrapperAndDoesNotShareGlobalState(int padding)
    {
        var source = "/*" + new string('x', padding) + """
            */
            const value = await Promise.resolve(input);
            return [value].map(value => value * 2)[0];
            """;
        var cancellation = TestContext.Current.CancellationToken;
        var first = V8Engine.PrepareExecutableScript(source, out var firstOffset);
        Assert.Equal(1, firstOffset);
        await Parallel.ForEachAsync(Enumerable.Range(0, 32), cancellation, async (i, token) =>
        {
            var prepared = V8Engine.PrepareExecutableScript(new string(source.AsSpan()), out var offset);
            Assert.Equal(firstOffset, offset);
            Assert.Same(first.Program, prepared.Program);
            using var engine = new V8Engine().CreateEngine();
            engine.SetValue("input", i);
            Assert.Equal(i * 2d, (await engine.EvaluateAsync(prepared, token)).AsNumber());
        });
    }

    [Fact]
    public void AwaitInAnOrdinaryScriptRemainsUnwrappedAndDoesNotCacheAReturnValue()
    {
        const string source = "/* await is only a comment */ globalThis.counter = (globalThis.counter || 0) + 1;";
        using var engine = new V8Engine().CreateEngine();
        var prepared = V8Engine.PrepareExecutableScript(source, out var offset);
        Assert.Equal(0, offset);
        Assert.Equal(1, engine.Evaluate(prepared).AsNumber());
        Assert.Equal(2, engine.Evaluate(V8Engine.PrepareExecutableScript(source)).AsNumber());
    }
}
