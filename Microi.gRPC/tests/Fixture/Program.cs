using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microi.net.Api;

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    EnvironmentName = Environments.Development
});
using var key = RSA.Create(2048);
var request = new CertificateRequest("CN=host.docker.internal", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
var addresses = new SubjectAlternativeNameBuilder();
addresses.AddDnsName("host.docker.internal");
addresses.AddDnsName("localhost");
addresses.AddIpAddress(IPAddress.Loopback);
request.CertificateExtensions.Add(addresses.Build());
using var issued = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddHours(2));
using var certificate = X509CertificateLoader.LoadPkcs12(issued.Export(X509ContentType.Pfx), null);
var output = builder.Configuration["FixtureCertificate"];
if (output != null) File.WriteAllText(output, certificate.ExportCertificatePem());
builder.WebHost.ConfigureKestrel(options =>
{
    options.ListenLocalhost(builder.Configuration.GetValue("FixturePort", 5082), listen => listen.Protocols = HttpProtocols.Http2);
    if (output != null)
        options.Listen(IPAddress.Any, builder.Configuration.GetValue("FixtureTlsPort", 5083), listen =>
        {
            listen.Protocols = HttpProtocols.Http2;
            listen.UseHttps(certificate);
        });
});
builder.Services.AddControllers();
FormEngineGrpcHttpContextAccessor.Register(builder.Services);
builder.Services.AddScoped<PlatformGrpcDispatcher>();
builder.Services.AddGrpc();
var app = builder.Build();
app.Use(async (context, next) =>
{
    await next(context);
    if (!ReferenceEquals(context, context.RequestServices.GetRequiredService<IHttpContextAccessor>().HttpContext))
        throw new InvalidOperationException("Dispatch did not preserve the original request context.");
});
FormEngineGrpcDispatch.Capture(app);
app.UseRouting();
app.Use(async (context, next) =>
{
    var fixtureKey = context.Request.Path.Value switch
    {
        "/fixture/echo" or "/apiengine/fixture-echo" => "fixture-echo",
        "/apiengine/fixture-private" => "fixture-private",
        "/apiengine/fixture-stopped" => "fixture-stopped",
        "/apiengine/fixture-disabled" => "fixture-disabled",
        "/apiengine/fixture-file" => "fixture-file",
        "/apiengine/fixture-key-conflict" => "different-key",
        _ => null
    };
    if (fixtureKey != null) context.Items[DynamicRoute.ResolvedApiEngineKeyItem] = fixtureKey;
    await next(context);
});
app.Use(FormEngineGrpcDispatch.RequireMappedController);
app.MapControllers();
app.MapGrpcService<FormEngineGrpcService>();
app.MapGrpcService<ApiEngineGrpcService>();
app.MapGrpcService<ControllerGrpcService>();
await app.RunAsync();
