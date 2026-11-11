using Microi.net;
using Microi.net.Payments;
using Newtonsoft.Json.Linq;
using System.Net;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Microi.Tests.Common;

public sealed class PaymentGatewayKernelBoundaryTests
{
    [Fact]
    public void NativeMerchantVaultNeverEntersEditableV8Projection()
    {
        var rows=new[]
        {
            new TenantSystemSettingValue{Key="PaymentGateway.Revision.channel.1",IsEnabled=true,IsSecret=true,SecretCipher="must-not-decrypt",TenantOsClient="fixture"},
            new TenantSystemSettingValue{Key="PaymentGateway.Head.channel",IsEnabled=true,IsSecret=false,Value="private-head"},
            new TenantSystemSettingValue{Key="Integration.Visible",IsEnabled=true,IsSecret=false,Value="preserved",ValueType="String"}
        };
        var projection=TenantSystemSettingsSecurity.CreateV8Projection(rows);
        Assert.Equal("preserved",projection["Integration.Visible"]?.Value<string>());
        Assert.Single(projection.Properties());
        Assert.True(TenantSystemSettingsSecurity.IsNativePaymentManagedKey("paymentgateway.Revision.x.1"));
        Assert.False(TenantSystemSettingsSecurity.IsNativePaymentManagedKey("Integration.PaymentGateway.x"));
    }
    [Fact]
    public async Task HostProofIsOneUseAndPaymentParametersAreNeverLogged()
    {
        var payload=new JObject{{"Secret","not-loggable"}};
        await TrustedPaymentScope.DispatchAsync("fixture","fixed-payment","Apply",payload,()=>
        {
            Assert.DoesNotContain("not-loggable",ApiEngineLogParameters.Serialize(payload));
            var projected=TrustedPaymentScope.Consume("fixture","fixed-payment");
            Assert.Equal("Apply",projected["Purpose"]?.Value<string>());
            Assert.Throws<PaymentGatewayException>(()=>TrustedPaymentScope.Consume("fixture","fixed-payment"));
            return Task.FromResult(true);
        });
        Assert.Throws<PaymentGatewayException>(()=>TrustedPaymentScope.Consume("fixture","fixed-payment"));
        Assert.Contains("not-loggable",ApiEngineLogParameters.Serialize(payload));
        Assert.DoesNotContain("not-loggable",ApiEngineLogParameters.Serialize(new JObject{{"ApiEngineKey","platform-payment-channel-metadata"},{"Secret","not-loggable"}}));
    }
    [Theory]
    [InlineData("172.30.0.1",true)]
    [InlineData("203.0.113.20",false)]
    public async Task PaymentHttpsUsesOnlyTheTrustedProxyProjection(string peer,bool expectedHttps)
    {
        var options=new ForwardedHeadersOptions{ForwardedHeaders=ForwardedHeaders.XForwardedFor|ForwardedHeaders.XForwardedProto,ForwardLimit=1};
        options.KnownIPNetworks.Clear();options.KnownProxies.Clear();options.KnownProxies.Add(IPAddress.Parse("172.30.0.1"));
        var middleware=new ForwardedHeadersMiddleware(_=>Task.CompletedTask,NullLoggerFactory.Instance,Options.Create(options));
        var context=new DefaultHttpContext();context.Request.Scheme="http";context.Connection.RemoteIpAddress=IPAddress.Parse(peer);
        context.Request.Headers["X-Forwarded-Proto"]="https";context.Request.Headers["X-Forwarded-For"]="198.51.100.25";
        await middleware.Invoke(context);
        Assert.Equal(expectedHttps,context.Request.IsHttps);
        if(!expectedHttps)
        {
            context.Request.Body=new MemoryStream(System.Text.Encoding.UTF8.GetBytes("{\"MerchantPrivateKeyPem\":\"not-loggable\"}"));
            var controller=new Microi.net.Api.PaymentChannelAdminController(new TenantPaymentChannelStore()){ControllerContext=new ControllerContext{HttpContext=context}};
            var response=Assert.IsType<ObjectResult>(await controller.Save("wechat",CancellationToken.None));
            Assert.Equal(400,response.StatusCode);
            Assert.DoesNotContain("not-loggable",Newtonsoft.Json.JsonConvert.SerializeObject(response.Value));
            Assert.Equal(0,context.Request.Body.Position);
        }
    }
}
