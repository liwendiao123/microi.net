using System.Reflection;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class V8FirstAdditionalHookPackageGateTests
{
    [Theory]
    [InlineData("app.microi.sys_user.json", "platform-account-directory-tree-options", "platform-account-directory-tree-hook")]
    [InlineData("app.microi.sys-config.json", "platform-framework-status", "platform-framework-status-custom-hook")]
    public void PublishedHookPair_RequiresCompleteOwnedPrivateDefault(string resource, string coreKey, string hookKey)
    {
        var package = Load(resource);
        Assert.True(Accepts(resource, package));
        foreach (var key in new[] { coreKey, hookKey })
        {
            var missing = (JObject)package.DeepClone();
            Engine(missing, key).Remove();
            Assert.False(Accepts(resource, missing));
        }
        var wrongOwner = (JObject)package.DeepClone();
        wrongOwner["ResourcePolicies"]!["ApiEngines"]![hookKey]!["Ownership"] = "Platform";
        Assert.False(Accepts(resource, wrongOwner));
        foreach (var change in new[] { "StopHttp", "AllowAnonymous", "Body" })
        {
            var unsafeHook = (JObject)package.DeepClone();
            var hook = Engine(unsafeHook, hookKey);
            if (change == "Body") hook["ApiV8Code"] = "/* OFFICIAL_CREATE_IF_MISSING_API_ENGINE_NOTICE_V1 */ return { Code : 0 };";
            else hook[change] = change == "StopHttp" ? 0 : 1;
            Assert.False(Accepts(resource, unsafeHook));
        }
        var arbitraryHook = (JObject)package.DeepClone();
        var extra = (JObject)Engine(arbitraryHook, hookKey).DeepClone();
        extra["Id"] = "extra-hook-regression";
        extra["ApiEngineKey"] = "platform-unreviewed-custom-hook";
        ((JArray)arbitraryHook["SysApiEngines"]!).Add(extra);
        arbitraryHook["ResourcePolicies"]!["ApiEngines"]!["platform-unreviewed-custom-hook"] = new JObject
        {
            ["Ownership"] = "Tenant", ["UpgradePolicy"] = "CreateIfMissing"
        };
        Assert.False(Accepts(resource, arbitraryHook));
    }

    [Fact]
    public void FrameworkStatusClosure_RequiresSignalrBoundaryAndRejectsExtraManagedKey()
    {
        const string resource = "app.microi.sys-config.json";
        var package = Load(resource);
        Assert.True(Accepts(resource, package));
        var missingLive = (JObject)package.DeepClone();
        Engine(missingLive, "platform-framework-status-live").Remove();
        Assert.False(Accepts(resource, missingLive));
        var wrongTransport = (JObject)package.DeepClone();
        Engine(wrongTransport, "platform-framework-status-live")["ResponseType"] = "JSON";
        Assert.False(Accepts(resource, wrongTransport));
        var missingProof = (JObject)package.DeepClone();
        var live = Engine(missingProof, "platform-framework-status-live");
        live["ApiV8Code"] = live["ApiV8Code"]!.ToString().Replace("V8.Method.RequireApiEngineSocketContext()", "null");
        Assert.False(Accepts(resource, missingProof));
        var extraManaged = (JObject)package.DeepClone();
        var extra = (JObject)Engine(extraManaged, "platform-framework-status").DeepClone();
        extra["Id"] = "extra-managed-regression";
        extra["ApiEngineKey"] = "platform-unreviewed-status-provider";
        ((JArray)extraManaged["SysApiEngines"]!).Add(extra);
        extraManaged["ResourcePolicies"]!["ApiEngines"]!["platform-unreviewed-status-provider"] = new JObject
        {
            ["Ownership"] = "Platform", ["UpgradePolicy"] = "Managed"
        };
        Assert.False(Accepts(resource, extraManaged));
    }

    private static JObject Engine(JObject package, string key) => Assert.Single(
        package["SysApiEngines"]!.Children<JObject>(), item => item["ApiEngineKey"]?.ToString() == key);

    private static bool Accepts(string resource, JObject package) => Assert.IsType<bool>(typeof(OfficialApplicationPackageValidation)
        .GetMethod("HasPackagedV8FirstApplicationRuntime", BindingFlags.NonPublic | BindingFlags.Static)!
        .Invoke(null, new object[] { resource, package }));

    private static JObject Load(string resource)
    {
        var all = Assert.IsAssignableFrom<IReadOnlyDictionary<string, string>>(typeof(OfficialApplicationPackageValidation)
            .GetMethod("LoadBundledResources", BindingFlags.NonPublic | BindingFlags.Static)!.Invoke(null, null));
        return JObject.Parse(all[resource]);
    }
}
