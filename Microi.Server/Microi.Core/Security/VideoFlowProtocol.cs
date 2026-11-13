using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>固定协议的纯校验与签名；实际身份解析、配置及网络权限不由请求提供。</summary>
    internal static class VideoFlowProtocol
    {
        internal const int MaximumRequestBytes = 1024 * 1024;
        internal const int MaximumResponseBytes = 4 * 1024 * 1024;
        internal const int MaximumStreamBytes = 8 * 1024 * 1024;
        private static readonly Regex SafePath = new Regex(@"^/(?:api|microi)/[A-Za-z0-9_./-]{1,240}$", RegexOptions.CultureInvariant);
        private static readonly Regex SafeRequestId = new Regex(@"^[A-Za-z0-9][A-Za-z0-9_.:-]{15,119}$", RegexOptions.CultureInvariant);
        private static readonly HashSet<string> IdentityKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        { "Tenant", "OsClient", "OwnerId", "UserId", "Scope", "SessionToken", "Token", "Authorization", "Headers", "Endpoint", "ApiKey", "_CurrentUser" };

        /// <summary>按当前真实接口Key决定能力，普通V8不能通过参数选择管理身份。</summary>
        internal static string ResolveScope(string engineKey, bool stream)
        {
            if (stream) return engineKey == "nz-videoflow-events" ? "creator" : null;
            if (engineKey == "nz-videoflow") return "creator";
            if (engineKey == "nz-videoflow-admin") return "admin";
            return null;
        }

        /// <summary>只接受固定相对路由和小型JSON，拒绝路径混淆、身份覆盖与Base64文件搬运。</summary>
        internal static AiVideoFlowDispatchParam Normalize(AiVideoFlowDispatchParam request, bool administrator = false)
        {
            if (request == null) throw new InvalidOperationException("VideoFlowRequestRequired");
            var method = (request.Method ?? "").Trim().ToUpperInvariant();
            if (!new[] { "GET", "POST", "PUT", "PATCH", "DELETE" }.Contains(method))
                throw new InvalidOperationException("VideoFlowMethodRejected");
            var route = request.Path ?? "";
            if (!SafePath.IsMatch(route) || route.Contains("..") || route.Contains("//")
                || route.EndsWith("/", StringComparison.Ordinal))
                throw new InvalidOperationException("VideoFlowPathRejected");
            var requestId = string.IsNullOrEmpty(request.RequestId) ? Guid.NewGuid().ToString("N") : request.RequestId;
            if (!SafeRequestId.IsMatch(requestId)) throw new InvalidOperationException("VideoFlowRequestIdRejected");
            var query = request.Query == null ? new JObject() : (JObject)request.Query.DeepClone();
            var body = request.Body?.DeepClone() ?? JValue.CreateNull();
            RejectIdentityKeys(query, administrator);
            if (body is JObject bodyObject) RejectIdentityKeys(bodyObject);
            var root = new JObject { ["Query"] = query, ["Body"] = body };
            var pending = new Stack<Tuple<JToken, int>>();
            pending.Push(Tuple.Create((JToken)root, 0));
            var nodes = 0;
            while (pending.Count > 0)
            {
                var current = pending.Pop();
                if (++nodes > 20000 || current.Item2 > 24) throw new InvalidOperationException("VideoFlowJsonBudgetExceeded");
                if (current.Item1 is JProperty property && property.Name.IndexOf("base64", StringComparison.OrdinalIgnoreCase) >= 0)
                    throw new InvalidOperationException("VideoFlowFileChannelRequired");
                if (current.Item1.Type == JTokenType.String)
                {
                    var value = current.Item1.Value<string>() ?? "";
                    if (value.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("VideoFlowFileChannelRequired");
                }
                if (current.Item1 is JContainer container)
                    foreach (var child in container.Children()) pending.Push(Tuple.Create(child, current.Item2 + 1));
            }
            if (Encoding.UTF8.GetByteCount(root.ToString(Formatting.None)) > MaximumRequestBytes)
                throw new InvalidOperationException("VideoFlowRequestTooLarge");
            return new AiVideoFlowDispatchParam { Method = method, Path = route, Query = query, Body = body, RequestId = requestId };
        }

        private static void RejectIdentityKeys(JObject value, bool allowOwnerFilter = false)
        {
            // 独立管理只读投影允许OwnerId查询；它不能替换被签名的真实UserId。
            if (value.Properties().Any(property => IdentityKeys.Contains(property.Name)
                && !(allowOwnerFilter && property.Name == "OwnerId")))
                throw new InvalidOperationException("VideoFlowIdentityOverrideRejected");
        }

        /// <summary>地址仅来自SaaS配置；不接受内嵌凭据、前缀、重定向或浏览器选择的目标。</summary>
        internal static Uri DispatchUri(string serviceUrl)
        {
            if (!Uri.TryCreate(serviceUrl, UriKind.Absolute, out var value)
                || (value.Scheme != "http" && value.Scheme != "https")
                || value.UserInfo.Length != 0 || value.Query.Length != 0 || value.Fragment.Length != 0
                || value.AbsolutePath != "/") throw new InvalidOperationException("VideoFlowEndpointInvalid");
            return new Uri(value, "/microi/dispatch");
        }

        /// <summary>签名覆盖身份、动作、期限和真实会话；密钥与会话仅停留在内存和固定内网请求。</summary>
        internal static JObject Envelope(string tenant, string userId, string sessionToken, string scope,
            AiVideoFlowDispatchParam request, string secret, bool stream, DateTimeOffset now,
            string sessionDid = null, string sessionOrigin = null)
        {
            if (string.IsNullOrWhiteSpace(tenant) || string.IsNullOrWhiteSpace(userId)
                || string.IsNullOrWhiteSpace(sessionToken) || (scope != "creator" && scope != "admin")
                || (secret ?? "").Length < 32 || (secret ?? "").Length > 256)
                throw new InvalidOperationException("VideoFlowTrustedEnvelopeInvalid");
            var payload = new JObject
            {
                ["Tenant"] = tenant, ["UserId"] = userId, ["Scope"] = scope,
                ["Method"] = request.Method, ["Path"] = request.Path, ["Query"] = request.Query,
                ["Body"] = request.Body, ["RequestId"] = request.RequestId,
                ["ExpiresAt"] = now.ToUnixTimeSeconds() + 60, ["ResponseMode"] = stream ? "stream" : "json",
                ["SessionToken"] = sessionToken, ["SessionDid"] = sessionDid, ["SessionOrigin"] = sessionOrigin
            }.ToString(Formatting.None);
            byte[] digest;
            using (var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret))) digest = hmac.ComputeHash(Encoding.UTF8.GetBytes(payload));
            return new JObject { ["Payload"] = payload, ["Signature"] = BitConverter.ToString(digest).Replace("-", "").ToLowerInvariant() };
        }
    }
}
