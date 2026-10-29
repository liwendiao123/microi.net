using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>执行真实可信原子入口，验证动态 V8 参数在任何外部发送前正确校验。</summary>
public sealed class WeChatTemplateMessageBoundaryTests
{
    [Fact]
    public void Dynamic_json_reaches_required_field_validation_without_runtime_binder_failure()
    {
        using var scope = V8TenantContext.Enter("test", "wechat_send_tpl_msg");
        dynamic request = new JObject();
        var result = new V8Method().SendWeChatTemplateMessage(request);
        Assert.Equal(0, result.Code);
        Assert.Equal("WxMpId、OpenId、TemplateId不能为空。", result.Msg);
    }

    [Fact]
    public void Dynamic_json_reaches_template_validation_before_reading_credentials_or_sending()
    {
        using var scope = V8TenantContext.Enter("test", "wechat_send_tpl_msg");
        dynamic request = new JObject { ["WxMpId"]="account", ["OpenId"]="receiver", ["TemplateId"]="template", ["TemplateData"]=new JObject() };
        var result = new V8Method().SendWeChatTemplateMessage(request);
        Assert.Equal(0, result.Code);
        Assert.Equal("TemplateData不能为空且最多包含9个模板字段。", result.Msg);
    }

    [Fact]
    public void Typed_template_fields_reach_url_validation_without_reading_credentials()
    {
        using var scope = V8TenantContext.Enter("test", "wechat_send_tpl_msg");
        dynamic request = new JObject { ["WxMpId"]="account", ["OpenId"]="receiver", ["TemplateId"]="template", ["TemplateData"]=new JObject { ["thing14"]="单位", ["character_string2"]="O001", ["time4"]="2026-10-28" }, ["Url"]="javascript:alert(1)" };
        var result = new V8Method().SendWeChatTemplateMessage(request);
        Assert.Equal(0, result.Code);
        Assert.Contains("Url", result.Msg);
        Assert.DoesNotContain("模板字段", result.Msg);
    }

    [Fact]
    public void Invalid_template_field_name_is_rejected_before_credentials_are_read()
    {
        using var scope = V8TenantContext.Enter("test", "wechat_send_tpl_msg");
        dynamic request = new JObject { ["WxMpId"]="account", ["OpenId"]="receiver", ["TemplateId"]="template", ["TemplateData"]=new JObject { ["__proto__"]="unsafe" } };
        var result = new V8Method().SendWeChatTemplateMessage(request);
        Assert.Equal(0, result.Code);
        Assert.Contains("不支持的字段", result.Msg);
    }

    [Fact]
    public void Untrusted_engine_cannot_use_the_wechat_credential_boundary()
    {
        using var scope = V8TenantContext.Enter("test", "another_engine");
        var result = new V8Method().SendWeChatTemplateMessage(new JObject());
        Assert.NotEqual(1, result.Code);
        Assert.DoesNotContain("可信原子执行失败", result.Msg ?? "");
    }

    [Fact]
    public void Template_payload_preserves_typed_and_legacy_field_names()
    {
        var method = typeof(MicroiWeChat).GetMethod("CreateTemplateData", System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic)!;
        var values = new Dictionary<string,string> { ["thing14"]="单位", ["character_string2"]="O202610001", ["time4"]="2026-10-28 10:00", ["keyword1"]="兼容" };
        var result = JObject.FromObject(method.Invoke(null, new object[] { values })!);
        foreach (var pair in values) Assert.Equal(pair.Value, result[pair.Key]?["value"]?.Value<string>());
        Assert.Equal(values.Count, result.Count);
    }
}
