using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class V8TenantIdentityInitializationTests
{
    [Fact]
    public void AnonymousApiEngineIdentityInitializesBothFacadesWithoutAddingAnIdentity()
    {
        // 真实匿名接口分支使用 new {}，不能依赖 dynamic 隐式转成 JObject。
        Verify(new { }, new JObject());
    }

    [Fact]
    public void MissingIdentityRemainsAnonymous()
    {
        Verify(null, new JObject());
    }

    [Fact]
    public void TrustedDtoKeepsOrdinaryUserPermissions()
    {
        Verify(new { Id = "ordinary", Level = 1, RoleIds = new[] { "creator" } },
            new JObject { ["Id"] = "ordinary", ["Level"] = 1, ["RoleIds"] = new JArray("creator") });
    }

    [Fact]
    public void JsonIdentityKeepsNativeJsonValuesAndDoesNotMutateItsSource()
    {
        var source = new JObject { ["Id"] = "ordinary", ["Level"] = 1,
            ["Rate"] = new JValue(1.234567890123456789m),
            ["Permissions"] = new JArray(new JObject { ["View"] = true }) };
        var expected = (JObject)source.DeepClone();
        Verify(source, expected);
        Assert.True(JToken.DeepEquals(expected, source));
    }

    [Theory]
    [InlineData("not-an-identity")]
    [InlineData(17)]
    public void ScalarIdentityCannotBeTreatedAsAnAuthorizedObject(object value)
    {
        var factory = new RecordingFactory();
        var parameter = new V8EngineParam { OsClient = "identity-fixture", CurrentUser = value };
        Assert.Throws<ArgumentException>(() => V8Engine.InitializeTenantIdentityFacades(parameter, factory));
        Assert.Equal(0, factory.Calls);
    }

    [Fact]
    public void ArrayIdentityCannotReachTheAiFactory()
    {
        var factory = new RecordingFactory();
        var parameter = new V8EngineParam { OsClient = "identity-fixture",
            CurrentUser = new[] { new { Id = "untrusted-array", Level = 9999 } } };
        Assert.Throws<ArgumentException>(() => V8Engine.InitializeTenantIdentityFacades(parameter, factory));
        Assert.Equal(0, factory.Calls);
    }

    private static void Verify(object? source, JObject expected)
    {
        var parameter = new V8EngineParam { OsClient = "identity-fixture", CurrentUser = source! };
        var factory = new RecordingFactory();
        V8Engine.InitializeTenantIdentityFacades(parameter, factory);
        Assert.IsType<V8TenantOcr>(parameter.OCR);
        Assert.Equal(1, factory.Calls);
        Assert.Equal("identity-fixture", factory.Tenant);
        Assert.True(JToken.DeepEquals(expected, Assert.IsType<JObject>(factory.User)));
    }

    private sealed class RecordingFactory : IV8TenantAiFactory
    {
        public int Calls { get; private set; }
        public string? Tenant { get; private set; }
        public object? User { get; private set; }

        public IV8AI Create(string osClient, object currentUser)
        {
            Calls++;
            Tenant = osClient;
            User = currentUser;
            return null!;
        }
    }
}
