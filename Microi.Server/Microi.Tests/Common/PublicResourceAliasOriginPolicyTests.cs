using System;
using System.Linq;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

public sealed class PublicResourceAliasOriginPolicyTests
{
    // 原始结构依据 read-default-origin.mjs:24/26 和 mci-cdn-aliyun.js:234–258。
    // 这是脱敏结构的测试构造，不是下载或保存的真实 provider 响应。
    private static JObject Domains() => new JObject {
        ["RequestId"] = "first-read", ["PageNumber"] = 1, ["PageSize"] = 20, ["TotalCount"] = 1,
        ["Domains"] = new JObject { ["PageData"] = new JArray(new JObject {
            ["DomainName"] = "static.example.com", ["DomainStatus"] = "online", ["CdnType"] = "web",
            ["GmtModified"] = "2026-10-27T00:00:00Z", ["Sources"] = new JObject { ["Source"] = new JArray(new JObject {
                ["Content"] = "sample-public.oss-cn-beijing.aliyuncs.com", ["Type"] = "oss", ["Port"] = 80,
                ["Priority"] = 20, ["Weight"] = 10 }) } }) } };

    private static JObject Configs() => new JObject {
        ["RequestId"] = "first-config-read", ["DomainConfigs"] = new JObject { ["DomainConfig"] = new JArray(new JObject {
            ["FunctionName"] = "set_req_host_header", ["ConfigId"] = "486529523406849", ["ParentId"] = "0", ["Status"] = "success",
            ["FunctionArgs"] = new JObject { ["FunctionArg"] = new JArray(new JObject {
                ["ArgName"] = "domain_name", ["ArgValue"] = "sample-public.oss-cn-beijing.aliyuncs.com" }) } }) } };

    private static JObject Parse(JObject domains = null, JObject configs = null, string endpoint = "oss-cn-beijing.aliyuncs.com",
        string bucket = "sample-public", string alias = "static.example.com", string functions = null) =>
        PublicResourceAliasOriginPolicy.Parse(alias, endpoint, bucket, domains ?? Domains(), configs ?? Configs(),
            functions ?? PublicResourceAliasOriginPolicy.FunctionNames);

    [Fact]
    public void RawExactSingletonProducesBoundMappingWithoutReturningOriginContent()
    {
        var result = Parse();
        Assert.Equal("https://static.example.com", result.Value<string>("Origin"));
        Assert.Equal(PublicResourceOffloadProtocol.Digest("Aliyun\noss-cn-beijing.aliyuncs.com\nsample-public"), result.Value<string>("ConfiguredSourceBinding"));
        Assert.Equal(PublicResourceOffloadProtocol.Digest("sample-public.oss-cn-beijing.aliyuncs.com"), result.Value<string>("SourceHostHash"));
        Assert.True(PublicResourceOffloadProtocol.Hash(result.Value<string>("RoutingFingerprint")));
        Assert.Equal(4, result.Properties().Count());
        Assert.DoesNotContain("sample-public", result.ToString());
    }

    [Fact]
    public void RequestIdsAndPropertyOrderingDoNotChangeMappingButSourceIdentityDoes()
    {
        var first = Parse(); var domains = Domains(); var configs = Configs();
        domains["RequestId"] = "later-read"; configs["RequestId"] = "later-config-read";
        var reordered = new JObject(domains.Properties().Reverse().Select(x => new JProperty(x.Name, x.Value.DeepClone())));
        Assert.Equal(first.Value<string>("RoutingFingerprint"), Parse(reordered, configs).Value<string>("RoutingFingerprint"));
        domains["Domains"]["PageData"][0]["GmtModified"] = "2026-10-27T01:00:00Z";
        Assert.NotEqual(first.Value<string>("RoutingFingerprint"), Parse(domains, configs).Value<string>("RoutingFingerprint"));
        var https = Parse(endpoint: "https://oss-cn-beijing.aliyuncs.com");
        Assert.NotEqual(first.Value<string>("ConfiguredSourceBinding"), https.Value<string>("ConfiguredSourceBinding"));
        Assert.Equal(first.Value<string>("SourceHostHash"), https.Value<string>("SourceHostHash"));
    }

    [Fact]
    public void DomainCaseAndRootParentRepresentationsNormalizeWithoutRelaxingPaths()
    {
        var domains = Domains(); var configs = Configs();
        domains["Domains"]["PageData"][0]["DomainName"] = "STATIC.EXAMPLE.COM";
        domains["Domains"]["PageData"][0]["Sources"]["Source"][0]["Content"] = "SAMPLE-PUBLIC.OSS-CN-BEIJING.ALIYUNCS.COM";
        configs["DomainConfigs"]["DomainConfig"][0]["ParentId"] = -1;
        Assert.Equal(Parse().Value<string>("RoutingFingerprint"), Parse(domains, configs, alias: "STATIC.EXAMPLE.COM").Value<string>("RoutingFingerprint"));
    }

    [Fact]
    public void NativeJsonDateMarkerIsStableWithoutUsingItAsAWindowTimestamp()
    {
        var domains = JObject.Parse(Domains().ToString());
        Assert.Equal(JTokenType.Date, domains["Domains"]["PageData"][0]["GmtModified"].Type);
        var first = Parse(domains).Value<string>("RoutingFingerprint");
        domains["RequestId"] = "second-native-read";
        Assert.Equal(first, Parse(domains).Value<string>("RoutingFingerprint"));
        domains["Domains"]["PageData"][0]["GmtModified"] = new DateTime(2026, 10, 27, 1, 0, 0, DateTimeKind.Utc);
        Assert.NotEqual(first, Parse(domains).Value<string>("RoutingFingerprint"));
    }

    [Theory]
    [InlineData("oss-cn-beijing-internal.aliyuncs.com")]
    [InlineData("https://oss-cn-beijing.aliyuncs.com/path")]
    [InlineData("https://oss-cn-beijing.aliyuncs.com/")]
    [InlineData("https://oss-cn-beijing.aliyuncs.com?token=hidden")]
    [InlineData("https://user@oss-cn-beijing.aliyuncs.com")]
    [InlineData("https://oss-cn-beijing.aliyuncs.com:443")]
    [InlineData("oss-cn-beijing.aliyuncs.com.attacker.example")]
    public void EndpointMustRemainExactPublicRegionalHost(string endpoint) =>
        Assert.Throws<InvalidOperationException>(() => Parse(endpoint: endpoint));

    [Theory]
    [InlineData("offline")]
    [InlineData("configuring")]
    [InlineData("testing")]
    public void DomainMustBeOnline(string status)
    {
        var domains = Domains(); domains["Domains"]["PageData"][0]["DomainStatus"] = status;
        Assert.Throws<InvalidOperationException>(() => Parse(domains));
    }

    [Theory]
    [InlineData("other.example.com")]
    [InlineData("https://static.example.com")]
    [InlineData("static.example.com/path")]
    [InlineData("127.0.0.1")]
    [InlineData("static.example.com.")]
    public void DomainMustBeExactPlainDnsHost(string alias) => Assert.Throws<InvalidOperationException>(() => Parse(alias: alias));

    [Fact]
    public void DomainsMustBeCompleteSinglePageAndExactSingleton()
    {
        foreach (var field in new[] { "HasMore", "IsTruncated", "NextToken", "NextMarker", "Marker", "TotalCount", "PageNumber" })
        {
            var domains = Domains();
            domains[field] = field == "HasMore" || field == "IsTruncated" ? new JValue(true)
                : field == "TotalCount" || field == "PageNumber" ? new JValue(2) : new JValue("next");
            Assert.Throws<InvalidOperationException>(() => Parse(domains));
        }
        var duplicate = Domains(); ((JArray)duplicate["Domains"]["PageData"]).Add(duplicate["Domains"]["PageData"][0].DeepClone());
        Assert.Throws<InvalidOperationException>(() => Parse(duplicate));
        var missing = Domains(); missing.Remove("PageSize");
        Assert.Throws<InvalidOperationException>(() => Parse(missing));
    }

    [Fact]
    public void SourceMustBeExactSingletonOssHostAndCurrentBucket()
    {
        foreach (var host in new[] { "other.oss-cn-beijing.aliyuncs.com", "sample-public.oss-cn-hangzhou.aliyuncs.com",
            "https://sample-public.oss-cn-beijing.aliyuncs.com", "sample-public.oss-cn-beijing.aliyuncs.com/key" })
        {
            var domains = Domains(); domains["Domains"]["PageData"][0]["Sources"]["Source"][0]["Content"] = host;
            Assert.Throws<InvalidOperationException>(() => Parse(domains));
        }
        var type = Domains(); type["Domains"]["PageData"][0]["Sources"]["Source"][0]["Type"] = "domain";
        Assert.Throws<InvalidOperationException>(() => Parse(type));
        var duplicate = Domains(); var sources = (JArray)duplicate["Domains"]["PageData"][0]["Sources"]["Source"];
        sources.Add(sources[0].DeepClone()); Assert.Throws<InvalidOperationException>(() => Parse(duplicate));
        Assert.Throws<InvalidOperationException>(() => Parse(bucket: "private-bucket"));
    }

    [Fact]
    public void FixedCompleteSelectionAndExplicitSingleHostRuleAreRequired()
    {
        Assert.Equal(15, PublicResourceAliasOriginPolicy.FunctionNames.Split(',').Length);
        Assert.Throws<InvalidOperationException>(() => Parse(functions: "set_req_host_header"));
        Assert.Throws<InvalidOperationException>(() => Parse(functions: PublicResourceAliasOriginPolicy.FunctionNames + ",unknown"));
        var empty = Configs(); empty["DomainConfigs"]["DomainConfig"] = new JArray();
        Assert.Throws<InvalidOperationException>(() => Parse(configs: empty));
        foreach (var function in PublicResourceAliasOriginPolicy.FunctionNames.Split(',').Skip(1).Concat(new[] { "future_unknown" }))
        {
            var configs = Configs(); var rows = (JArray)configs["DomainConfigs"]["DomainConfig"];
            var extra = (JObject)rows[0].DeepClone(); extra["FunctionName"] = function; extra["ConfigId"] = "2"; rows.Add(extra);
            Assert.Throws<InvalidOperationException>(() => Parse(configs: configs));
        }
    }

    [Fact]
    public void HostRuleMustBeStableUnconditionalAndHaveOneExactArgument()
    {
        foreach (var field in new[] { "Status", "ParentId", "UnknownRoutingField" })
        {
            var configs = Configs(); configs["DomainConfigs"]["DomainConfig"][0][field] = field == "Status" ? "configuring" : "999";
            Assert.Throws<InvalidOperationException>(() => Parse(configs: configs));
        }
        var duplicate = Configs(); var args = (JArray)duplicate["DomainConfigs"]["DomainConfig"][0]["FunctionArgs"]["FunctionArg"];
        args.Add(args[0].DeepClone()); Assert.Throws<InvalidOperationException>(() => Parse(configs: duplicate));
        var wrong = Configs(); wrong["DomainConfigs"]["DomainConfig"][0]["FunctionArgs"]["FunctionArg"][0]["ArgValue"] = "other.oss-cn-beijing.aliyuncs.com";
        Assert.Throws<InvalidOperationException>(() => Parse(configs: wrong));
        var unknown = Configs(); unknown["DomainConfigs"]["DomainConfig"][0]["FunctionArgs"]["FunctionArg"][0]["ArgName"] = "future_rule";
        Assert.Throws<InvalidOperationException>(() => Parse(configs: unknown));
    }

    [Fact]
    public void MissingTruncatedOrDiagnosticConfigProjectionCannotGrantMapping()
    {
        foreach (var field in new[] { "HasMore", "IsTruncated", "NextToken", "NextMarker", "TotalCount", "PageNumber" })
        {
            var configs = Configs();
            configs[field] = field == "HasMore" || field == "IsTruncated" ? new JValue(true)
                : field == "TotalCount" || field == "PageNumber" ? new JValue(2) : new JValue("next");
            Assert.Throws<InvalidOperationException>(() => Parse(configs: configs));
        }
        var missing = Configs(); missing.Remove("DomainConfigs");
        Assert.Throws<InvalidOperationException>(() => Parse(configs: missing));
        Assert.Throws<InvalidOperationException>(() => Parse(configs: new JObject {
            ["Protocol"] = "CdnOriginRouting/1", ["ConfigurationReadComplete"] = true,
            ["AutomaticAliasRoutingAuthorized"] = false, ["Features"] = new JArray(), ["Rules"] = new JArray() }));
    }

    [Fact]
    public void ErrorDoesNotEchoUntrustedHostOrSecretLookingInput()
    {
        var error = Assert.Throws<InvalidOperationException>(() => Parse(endpoint: "https://secret-user:secret-value@invalid.example"));
        Assert.StartsWith("Alias", error.Message);
        Assert.DoesNotContain("secret", error.Message);
        Assert.DoesNotContain("invalid.example", error.Message);
    }
}
