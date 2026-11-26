using Microi.net.Api;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class BackendWorkloadBindingTests
{
    [Fact]
    public void ApplicationsUseOnlyTheirOwnRegisteredCredentials()
    {
        var binding = JObject.Parse("""
            {
              "AppKey": "existing-java",
              "PublisherKey": "legacy-test-publisher",
              "CallerKey": "legacy-test-caller",
              "Applications": {
                "probe-python": { "PublisherKey": "python-test-publisher", "CallerKey": "python-test-caller" },
                "probe-php": { "PublisherKey": "php-test-publisher", "CallerKey": "php-test-caller" }
              }
            }
            """);
        foreach (var language in new[] { "python", "php" })
        {
            string? appKey = $"probe-{language}";
            var registration = JavaWorkloadRelay.SelectApplication(binding, ref appKey);
            Assert.NotNull(registration);
            Assert.Equal($"{language}-test-publisher", registration.Value<string>("PublisherKey"));
            Assert.Equal($"{language}-test-caller", registration.Value<string>("CallerKey"));
        }
        foreach (var missing in new[] { "other-app", "probe-Python", "../existing-java" })
        {
            string? appKey = missing;
            Assert.Null(JavaWorkloadRelay.SelectApplication(binding, ref appKey));
        }
        string? legacyApp = null;
        Assert.Same(binding, JavaWorkloadRelay.SelectApplication(binding, ref legacyApp));
        Assert.Equal("existing-java", legacyApp);
    }

    [Fact]
    public void ScopedRegistrationAndDefaultSelectionFailClosed()
    {
        var binding = JObject.Parse("""
            {
              "DefaultAppKey": "probe-dotnet",
              "Applications": { "probe-dotnet": { "CallerKey": "dotnet-test" }, "probe-java": 3 }
            }
            """);
        string? defaultApp = null;
        Assert.Equal("dotnet-test", JavaWorkloadRelay.SelectApplication(binding, ref defaultApp)?.Value<string>("CallerKey"));
        Assert.Equal("probe-dotnet", defaultApp);
        string? malformedApp = "probe-java";
        Assert.Null(JavaWorkloadRelay.SelectApplication(binding, ref malformedApp));
        string? noDefault = null;
        binding.Remove("DefaultAppKey");
        Assert.Null(JavaWorkloadRelay.SelectApplication(binding, ref noDefault));
    }

    [Fact]
    public void WorkloadBindingsAreExcludedFromTheV8SettingsProjection()
    {
        var projection = Microi.net.TenantSystemSettingsSecurity.CreateV8Projection([
            new() { Key = "Microi.JavaWorkload.Binding", IsEnabled = true, Value = "legacy-binding" },
            new() { Key = "microi.javaworkload.binding.probe-java", IsEnabled = true, Value = "scoped-binding" },
            new() { Key = "Demo.Setting", IsEnabled = true, Value = "ordinary-setting", ValueType = "String" }
        ]);
        Assert.Null(projection["Microi.JavaWorkload.Binding"]);
        Assert.Null(projection["microi.javaworkload.binding.probe-java"]);
        Assert.Equal("ordinary-setting", projection.Value<string>("Demo.Setting"));
    }
}
