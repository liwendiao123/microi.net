using Jint;
using Microi.net;

namespace Microi.Tests.Common;

public sealed class V8PreparedScriptCacheTests
{
    [Theory]
    [InlineData(0, false)]
    [InlineData(20_000, false)]
    [InlineData(20_000, true)]
    public async Task CachedExecutablePreservesTheWrapperAndDoesNotShareGlobalState(int padding, bool unlimitedRuntime)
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
            using var engine = new V8Engine().CreateEngine(new CreateV8EngineParam { UnlimitedRuntime = unlimitedRuntime });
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

    [Fact]
    public async Task RecentLongScriptDigestsPreserveDistinctSourcesUnderParallelAccess()
    {
        var prefix = "/*" + new string('x', 20_000) + "*/";
        var sources = new[] { prefix + " 17", prefix + " 29" };
        var expected = sources.Select(source => V8Engine.PrepareExecutableScript(source)).ToArray();
        Assert.NotSame(expected[0].Program, expected[1].Program);

        await Parallel.ForEachAsync(Enumerable.Range(0, 64), TestContext.Current.CancellationToken, (iteration, _) =>
        {
            var index = iteration % sources.Length;
            var source = iteration % 3 == 0 ? new string(sources[index].AsSpan()) : sources[index];
            var prepared = V8Engine.PrepareExecutableScript(source);
            Assert.Same(expected[index].Program, prepared.Program);
            using var engine = new V8Engine().CreateEngine();
            Assert.Equal(index == 0 ? 17d : 29d, engine.Evaluate(prepared).AsNumber());
            return ValueTask.CompletedTask;
        });
    }

    [Fact]
    public async Task ConcurrentColdRequestsShareThePreparedProgram()
    {
        var source = $"/* {Guid.NewGuid():N} */ const values = [];\n"
            + string.Concat(Enumerable.Repeat("values.push(1);\n", 8192))
            + "values.length;";
        var ready = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var cancellation = TestContext.Current.CancellationToken;
        var attempts = Enumerable.Range(0, 16).Select(async _ =>
        {
            await ready.Task.WaitAsync(cancellation);
            return V8Engine.PrepareExecutableScript(source);
        }).ToArray();

        ready.SetResult();
        var prepared = await Task.WhenAll(attempts);

        Assert.All(prepared, result => Assert.Same(prepared[0].Program, result.Program));
        using var engine = new V8Engine().CreateEngine(new CreateV8EngineParam { UnlimitedRuntime = true });
        Assert.Equal(8192d, engine.Evaluate(prepared[0]).AsNumber());
    }
}
