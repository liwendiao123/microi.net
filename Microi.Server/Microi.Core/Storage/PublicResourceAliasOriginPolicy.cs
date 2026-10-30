using System;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    // 只解析可信原生只读请求的原始响应。诊断投影、V8/MCP 自报映射不能作为输入事实。
    // 无网络、凭据、时间或存储依赖；调用方仍须绑定租约、观察窗口及当前公开对象 ACL。
    internal static class PublicResourceAliasOriginPolicy
    {
        internal const string FunctionNames = "set_req_host_header,origin_host,back_to_origin_url_rewrite,host_redirect,advanced_origin,origin_dns_host,condition,source_group,edge_function,edgeroutine,set_req_header,origin_request_header,back_to_origin_argument_rewrite,forward_scheme,ali_origin_port_scheme";

        internal static JObject Parse(string aliasDomain, string rawPublicEndpoint, string rawPublicBucket,
            JObject domainsRaw, JObject configsRaw, string requestedFunctionNames)
        {
            if (!string.Equals(requestedFunctionNames, FunctionNames, StringComparison.Ordinal))
                throw Invalid("AliasConfigurationSelectionIncomplete");
            var domain = Host(aliasDomain);
            var endpoint = Endpoint(rawPublicEndpoint);
            if (rawPublicBucket == null || !Regex.IsMatch(rawPublicBucket, @"\A[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\z"))
                throw Invalid("AliasPublicBucketInvalid");
            var sourceHost = rawPublicBucket + "." + endpoint;
            var sourceBinding = PublicResourceOffloadProtocol.Digest("Aliyun\n" + rawPublicEndpoint + "\n" + rawPublicBucket);

            RequireKeys(domainsRaw, "Domains", "PageNumber", "PageSize", "TotalCount", "RequestId",
                "HasMore", "IsTruncated", "NextToken", "NextMarker", "Marker");
            var domainContainer = domainsRaw["Domains"] as JObject;
            RequireKeys(domainContainer, "PageData");
            var domains = domainContainer["PageData"] as JArray;
            if (domains == null || domains.Count != 1 || Number(domainsRaw["PageNumber"], 1, 1) != 1
                || Number(domainsRaw["TotalCount"], 1, 1) != 1
                || Number(domainsRaw["PageSize"], 1, 50) < 1)
                throw Invalid("AliasDomainListNotExact");
            RequireComplete(domainsRaw, domains.Count, true);
            var row = domains[0] as JObject;
            RequireKeys(row, "CdnType", "Cname", "Coverage", "Description", "DomainId", "DomainName", "DomainStatus",
                "GlobalResourcePlan", "GmtCreated", "GmtModified", "ResourceGroupId", "Sandbox", "Sources", "SslProtocol");
            if (Host(Text(row["DomainName"])) != domain || Text(row["DomainStatus"]) != "online")
                throw Invalid("AliasDomainNotOnlineOrExact");
            var sources = row["Sources"] as JObject;
            RequireKeys(sources, "Source");
            var sourceRows = sources["Source"] as JArray;
            if (sourceRows == null || sourceRows.Count != 1) throw Invalid("AliasSourceNotSingleton");
            var source = sourceRows[0] as JObject;
            RequireKeys(source, "Content", "Type", "Port", "Priority", "Weight");
            if (Text(source["Type"]) != "oss" || Host(Text(source["Content"])) != sourceHost)
                throw Invalid("AliasSourceBindingMismatch");
            var port = Number(source["Port"], 1, 65535);
            if (port != 80 && port != 443) throw Invalid("AliasSourcePortUnsupported");
            var priority = Number(source["Priority"], 0, int.MaxValue);
            var weight = Number(source["Weight"], 0, int.MaxValue);

            RequireKeys(configsRaw, "DomainConfigs", "RequestId", "HasMore", "IsTruncated", "NextToken",
                "NextMarker", "Marker", "TotalCount", "PageNumber", "PageSize");
            var configContainer = configsRaw["DomainConfigs"] as JObject;
            RequireKeys(configContainer, "DomainConfig");
            var configs = configContainer["DomainConfig"] as JArray;
            // 当前最窄支持显式 Host 规则；零规则不推断 OSS 的隐式默认 Host 行为。
            if (configs == null || configs.Count != 1) throw Invalid("AliasConfigurationNotSingleton");
            RequireComplete(configsRaw, configs.Count, false);
            var config = configs[0] as JObject;
            RequireKeys(config, "FunctionName", "ConfigId", "ParentId", "Status", "FunctionArgs");
            if (Text(config["FunctionName"]) != "set_req_host_header" || Text(config["Status"]) != "success")
                throw Invalid("AliasConfigurationUnsupportedOrUnstable");
            var configId = ScalarText(config["ConfigId"]);
            if (!Regex.IsMatch(configId, @"\A[0-9]{1,32}\z")) throw Invalid("AliasConfigurationIdentityInvalid");
            var parent = ScalarText(config["ParentId"]);
            if (parent != "0" && parent != "-1") throw Invalid("AliasConditionalConfigurationDenied");
            var argsContainer = config["FunctionArgs"] as JObject;
            RequireKeys(argsContainer, "FunctionArg");
            var args = argsContainer["FunctionArg"] as JArray;
            if (args == null || args.Count != 1) throw Invalid("AliasConfigurationArgumentsInvalid");
            var arg = args[0] as JObject;
            RequireKeys(arg, "ArgName", "ArgValue");
            if (Text(arg["ArgName"]) != "domain_name" || Host(Text(arg["ArgValue"])) != sourceHost)
                throw Invalid("AliasHostHeaderMismatch");

            string modified = null;
            if (row["GmtModified"] != null && row["GmtModified"].Type != JTokenType.Null)
            {
                // CloudRead 的 JObject.Parse 可把 ISO 日期读成 Date；它这里只是变更标记，
                // 不用于推断完整日或时区。保留原 String，Date 使用确定的 JSON 序列化。
                var marker = row["GmtModified"];
                if (marker.Type != JTokenType.String && marker.Type != JTokenType.Date)
                    throw Invalid("AliasModificationMarkerInvalid");
                modified = marker.Type == JTokenType.Date ? marker.ToString(Formatting.None) : marker.Value<string>();
                if (modified.Length > 128 || modified.Any(char.IsControl)) throw Invalid("AliasModificationMarkerInvalid");
            }
            // 固定顺序的规范语义：忽略 RequestId、观察时间及不影响映射的 ConfigId。
            // 原始 SaaS endpoint/bucket 仍按原公式签名；不会把 internal endpoint 偷换为公网。
            var canonical = new JObject {
                ["Protocol"] = "PublicResourceAliasOrigin/1", ["Domain"] = domain,
                ["ConfiguredSourceBinding"] = sourceBinding, ["OriginHost"] = sourceHost,
                ["OriginType"] = "oss", ["OriginPort"] = port, ["OriginPriority"] = priority,
                ["OriginWeight"] = weight, ["DomainModified"] = modified,
                ["PathMapping"] = "Identity", ["FunctionNames"] = FunctionNames,
                ["HostHeader"] = sourceHost, ["HostHeaderScope"] = "Unconditional", ["ConfigurationStatus"] = "success" };
            return new JObject {
                ["Origin"] = "https://" + domain,
                ["ConfiguredSourceBinding"] = sourceBinding,
                ["SourceHostHash"] = PublicResourceOffloadProtocol.Digest(sourceHost),
                ["RoutingFingerprint"] = PublicResourceOffloadProtocol.Digest(canonical.ToString(Formatting.None)) };
        }

        private static void RequireKeys(JObject value, params string[] allowed)
        {
            if (value == null || value.Properties().Any(x => !allowed.Contains(x.Name, StringComparer.Ordinal)))
                throw Invalid("AliasProviderShapeInvalid");
        }

        private static void RequireComplete(JObject value, int count, bool requiredPagination)
        {
            foreach (var flag in new[] { "HasMore", "IsTruncated" })
                if (value[flag] != null && (value[flag].Type != JTokenType.Boolean || value[flag].Value<bool>()))
                    throw Invalid("AliasProviderResponseIncomplete");
            foreach (var cursor in new[] { "NextToken", "NextMarker", "Marker" })
                if (value[cursor] != null && value[cursor].Type != JTokenType.Null
                    && (value[cursor].Type != JTokenType.String || value[cursor].Value<string>().Length != 0))
                    throw Invalid("AliasProviderResponseIncomplete");
            if (requiredPagination || value["TotalCount"] != null)
                if (Number(value["TotalCount"], 0, int.MaxValue) != count) throw Invalid("AliasProviderResponseIncomplete");
            if (requiredPagination || value["PageNumber"] != null)
                if (Number(value["PageNumber"], 1, 1) != 1) throw Invalid("AliasProviderResponseIncomplete");
            if (requiredPagination || value["PageSize"] != null)
                if (Number(value["PageSize"], 1, int.MaxValue) < count) throw Invalid("AliasProviderResponseIncomplete");
        }

        private static string Endpoint(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > 300 || value.Any(char.IsWhiteSpace))
                throw Invalid("AliasPublicEndpointInvalid");
            var match = Regex.Match(value, @"\A(?:https?://)?([a-zA-Z0-9.-]+)\z", RegexOptions.CultureInvariant);
            if (!match.Success) throw Invalid("AliasPublicEndpointInvalid");
            var host = Host(match.Groups[1].Value);
            if (!Regex.IsMatch(host, @"\Aoss-[a-z]{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.aliyuncs\.com\z")
                || host.EndsWith("-internal.aliyuncs.com", StringComparison.Ordinal))
                throw Invalid("AliasPublicEndpointUnsupported");
            return host;
        }

        private static string Host(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > 253 || !value.Contains('.')
                || !Regex.IsMatch(value, @"\A[a-zA-Z0-9.-]+\z")
                || Uri.CheckHostName(value) != UriHostNameType.Dns
                || value.Split('.').Any(x => x.Length == 0 || x.Length > 63
                    || !Regex.IsMatch(x, @"\A[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\z")))
                throw Invalid("AliasHostInvalid");
            return value.ToLowerInvariant();
        }

        private static string Text(JToken value)
        {
            if (value?.Type != JTokenType.String) throw Invalid("AliasProviderValueInvalid");
            return value.Value<string>();
        }

        private static string ScalarText(JToken value)
        {
            if (value == null || value.Type != JTokenType.String && value.Type != JTokenType.Integer)
                throw Invalid("AliasProviderValueInvalid");
            return value.Type == JTokenType.String ? value.Value<string>() : value.ToString(Formatting.None);
        }

        private static long Number(JToken value, long minimum, long maximum)
        {
            var text = ScalarText(value);
            if (!Regex.IsMatch(text, @"\A[0-9]{1,19}\z") || !long.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var number)
                || number < minimum || number > maximum) throw Invalid("AliasProviderNumberInvalid");
            return number;
        }

        private static InvalidOperationException Invalid(string code) => new InvalidOperationException(code);
    }
}
