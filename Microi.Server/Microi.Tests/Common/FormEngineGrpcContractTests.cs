using System.Text.Json;
using Microi.Grpc.V1;
using Microi.net.Api;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ActionConstraints;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.Extensions.DependencyInjection;

namespace Microi.Tests.Common;

public sealed class FormEngineGrpcContractTests
{
    [Fact]
    public void SessionMethodsUseAliasesOwnedByOfficialSaasEngine()
    {
        var methods = ApiEngine.Descriptor.Methods.Select(method => method.Name).ToArray();
        Assert.Equal(new[] { "Invoke", "Login", "RefreshToken", "Logout" }, methods);
        Assert.Equal("Invoke", Assert.Single(Microi.Grpc.V1.Controller.Descriptor.Methods).Name);
        var resource = Path.Combine(TestProjectPaths.ServerRoot(), "OfficialApplications", "Resource", "app.microi.saas-engine.json");
        using var package = JsonDocument.Parse(File.ReadAllText(resource));
        var engines = package.RootElement.GetProperty("SysApiEngines").EnumerateArray();
        var session = Assert.Single(engines, engine =>
            engine.GetProperty("ApiEngineKey").GetString() == "platform-sys-user-session");
        var paths = session.GetProperty("ApiRoutes").GetString()!.Split(';');
        Assert.All(methods.Skip(1), name => Assert.Contains($"/api/SysUser/{name}", paths));
    }

    [Fact]
    public void PublishedMethodsMatchAuthenticatedProductionMvcActions()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddControllers().AddApplicationPart(typeof(FormEngineController).Assembly);
        using var provider = services.BuildServiceProvider();
        var actions = provider.GetRequiredService<IActionDescriptorCollectionProvider>().ActionDescriptors.Items
            .OfType<ControllerActionDescriptor>().ToArray();
        Assert.True(actions.Length > FormEngine.Descriptor.Methods.Count);
        Assert.Equal(6, FormEngine.Descriptor.Methods.Count);
        foreach (var method in FormEngine.Descriptor.Methods)
        {
            var route = $"api/FormEngine/{method.Name}";
            var action = Assert.Single(actions, candidate =>
                candidate.ControllerTypeInfo.AsType() == typeof(FormEngineController)
                && candidate.ActionName == method.Name
                && candidate.AttributeRouteInfo?.Template == route
                && candidate.ActionConstraints?.OfType<HttpMethodActionConstraint>()
                    .Any(constraint => constraint.HttpMethods.Contains("POST")) == true);
            Assert.DoesNotContain(action.EndpointMetadata, metadata => metadata is IAllowAnonymous);
            Assert.Contains(action.FilterDescriptors, descriptor =>
                descriptor.Filter is ServiceFilterAttribute { ServiceType: var type }
                && type == typeof(DiyFilter<object>));
        }
    }
}
