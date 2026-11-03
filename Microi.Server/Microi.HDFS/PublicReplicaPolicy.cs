using System;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    // Exact transformation used by the native SDK adapter; independently testable without storage credentials.
    internal static class PublicReplicaPolicy
    {
        internal const string ManagedSid = "MicroiVerifiedHotspotReadV2";
        internal const string ImportedObjectSid = "MicroiExplicitPublicImportReadV1";
        internal static bool IsOwnedPrefix(string prefix) => prefix != null && Regex.IsMatch(prefix,
            @"\A_microi-hotspot/public/(?:v2/[a-z0-9_-]{1,64}/[a-z0-9_-]{1,120}|v3/[a-z0-9_-]{1,64}/[a-f0-9]{64})/[a-f0-9]{64}/[a-f0-9]{32}/\z",
            RegexOptions.CultureInvariant);

        internal sealed class Revocation
        {
            internal string Before { get; set; }
            internal string After { get; set; }
            internal bool Changed { get; set; }
        }

        internal static bool IsImportedFinalKey(string tenant, string key)
        {
            var parts = (key ?? "").Split('/');
            return Regex.IsMatch(tenant ?? "", @"\A[a-z0-9_-]{1,64}\z") && parts.Length == 4
                && parts[0] == tenant && parts[1] == "public-import-objects"
                && Regex.IsMatch(parts[2], @"\Afup1-[a-f0-9]{40}\z")
                && !string.IsNullOrWhiteSpace(parts[3]) && parts[3] == parts[3].Trim()
                && parts[3] != "." && parts[3] != ".." && !parts[3].EndsWith(".", StringComparison.Ordinal)
                && Encoding.UTF8.GetByteCount(parts[3]) <= 240
                && !parts[3].Any(c => c < 32 || "<>:\"/\\|?*%$".Contains(c));
        }

        internal static Revocation PrepareImportedObject(string policyJson, string publicBucket, string tenant, string finalKey, bool allow)
        {
            if (!IsImportedFinalKey(tenant, finalKey)
                || !Regex.IsMatch(publicBucket ?? "", @"\A[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\z") || publicBucket.Contains(".."))
                throw new InvalidOperationException("PrivateUploadPublicPolicyObjectInvalid");
            var policy = Parse(policyJson); var before = policy.ToString(Formatting.None);
            var statements = (JArray)policy["Statement"];
            var owned = statements.OfType<JObject>().Where(row => row.Value<string>("Sid") == ImportedObjectSid).ToArray();
            if (owned.Length > 1) throw new InvalidOperationException("PrivateUploadPublicPolicyConflict");
            var managed = owned.SingleOrDefault();
            var prefix = "arn:aws:s3:::" + publicBucket + "/";
            if (managed != null)
            {
                var fields = new[] { "Sid", "Effect", "Principal", "Action", "Resource" };
                if (managed.Properties().Any(p => !fields.Contains(p.Name)) || managed.Value<string>("Effect") != "Allow"
                    || !JToken.DeepEquals(managed["Principal"], new JObject { ["AWS"] = new JArray("*") })
                    || !JToken.DeepEquals(managed["Action"], new JArray("s3:GetObject"))
                    || !(managed["Resource"] is JArray resources)
                    || resources.Any(r => r.Type != JTokenType.String || !r.Value<string>().StartsWith(prefix, StringComparison.Ordinal)
                        || !IsImportedFinalKey(r.Value<string>().Substring(prefix.Length).Split('/')[0], r.Value<string>().Substring(prefix.Length))))
                    throw new InvalidOperationException("PrivateUploadPublicPolicyConflict");
            }
            var resource = prefix + finalKey; var changed = false;
            if (allow && managed == null)
            {
                managed = new JObject { ["Sid"] = ImportedObjectSid, ["Effect"] = "Allow",
                    ["Principal"] = new JObject { ["AWS"] = new JArray("*") }, ["Action"] = new JArray("s3:GetObject"), ["Resource"] = new JArray() };
                statements.Add(managed);
            }
            if (managed != null)
            {
                var resources = (JArray)managed["Resource"];
                if (allow && !resources.Values<string>().Contains(resource)) { resources.Add(resource); changed = true; }
                if (!allow)
                {
                    foreach (var item in resources.Where(r => r.Value<string>() == resource).ToArray()) { item.Remove(); changed = true; }
                    if (resources.Count == 0) managed.Remove();
                }
            }
            var after = policy.ToString(Formatting.None);
            if (Encoding.UTF8.GetByteCount(after) > 20480) throw new InvalidOperationException("PrivateUploadPublicPolicyCapacityReached");
            return new Revocation { Before = before, After = after, Changed = changed };
        }

        private static JObject Parse(string json)
        {
            if (json == null || Encoding.UTF8.GetByteCount(json) > 1024 * 1024)
                throw new InvalidOperationException("BackupPublicPolicyInvalid");
            try
            {
                var value = JObject.Parse(json, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
                if (!(value["Statement"] is JArray statements) || statements.Any(row => !(row is JObject)))
                    throw new InvalidOperationException();
                return value;
            }
            catch { throw new InvalidOperationException("BackupPublicPolicyInvalid"); }
        }

        internal static Revocation PrepareRevocation(string policyJson, string publicBucket, string prefix)
        {
            if (!IsOwnedPrefix(prefix) || !Regex.IsMatch(publicBucket ?? "", @"\A[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\z")
                || publicBucket.Contains("..")) throw new InvalidOperationException("InvalidPublicReplicaPrefix");
            var policy = Parse(policyJson);
            var before = policy.ToString(Formatting.None);
            var statements = (JArray)policy["Statement"];
            var matches = statements.OfType<JObject>().Where(row => row.Value<string>("Sid") == ManagedSid).ToArray();
            if (matches.Length > 1) throw new InvalidOperationException("ManagedPublicPolicyConflict");
            var changed = false;
            if (matches.Length == 1)
            {
                var managed = matches[0];
                var allowed = new[] { "Sid", "Effect", "Principal", "Action", "Resource" };
                if (managed.Properties().Any(property => !allowed.Contains(property.Name))
                    || managed.Value<string>("Effect") != "Allow"
                    || !JToken.DeepEquals(managed["Action"], new JArray("s3:GetObject"))
                    || !JToken.DeepEquals(managed["Principal"], new JObject { ["AWS"] = new JArray("*") })
                    || !(managed["Resource"] is JArray resources)
                    || resources.Any(value => value.Type != JTokenType.String))
                    throw new InvalidOperationException("ManagedPublicPolicyConflict");
                var resource = "arn:aws:s3:::" + publicBucket + "/" + prefix + "*";
                foreach (var value in resources.Where(value => value.Value<string>() == resource).ToArray())
                { value.Remove(); changed = true; }
                if (changed && resources.Count == 0) managed.Remove();
            }
            return new Revocation { Before = before, After = policy.ToString(Formatting.None), Changed = changed };
        }

        internal static bool Matches(string actual, string expected)
        {
            try { return JToken.DeepEquals(NormalizeResourceOrder(actual), NormalizeResourceOrder(expected)); }
            catch { return false; }
        }

        private static JObject NormalizeResourceOrder(string json)
        {
            var policy = Parse(json);
            // MinIO 从 Go map 序列化资源集合，连续读取也可能返回不同顺序。
            // 仅按无序集合比较 Resource 字符串数组，避免把顺序变化误判为策略漂移。
            // 不改写提交的策略正文，也不归一化条件或未知字段。
            foreach (var statement in ((JArray)policy["Statement"]).OfType<JObject>())
            {
                if (!(statement["Resource"] is JArray resources)) continue;
                if (resources.Any(value => value.Type != JTokenType.String))
                    throw new InvalidOperationException("BackupPublicPolicyInvalid");
                statement["Resource"] = new JArray(resources.Values<string>().OrderBy(value => value, StringComparer.Ordinal));
            }
            return policy;
        }

        // 授权与撤权共用实际顺序；未知 SET 结果只读核对，诊断观察器异常不能改变存储行为。
        internal static Task ApplyAsync(Revocation change, Func<Task<string>> read, Func<string, Task> write,
            Func<Task> ensureLease, CancellationToken token)
            => ApplyWithDiagnosticsAsync(change, read, write, ensureLease, token, null);

        internal static async Task ApplyWithDiagnosticsAsync(Revocation change, Func<Task<string>> read, Func<string, Task> write,
            Func<Task> ensureLease, CancellationToken token, Action<string> observePhase)
        {
            void Phase(string name) { try { observePhase?.Invoke(name); } catch { /* 诊断不能产生新的业务异常。 */ } }
            Phase("LeaseBeforeRead");
            token.ThrowIfCancellationRequested(); await ensureLease().ConfigureAwait(false);
            if (change.Changed)
            {
                Phase("CompareBeforeWrite");
                if (!Matches(await read().ConfigureAwait(false), change.Before))
                    throw new InvalidOperationException("BackupPublicPolicyChanged");
                Phase("LeaseBeforeWrite");
                token.ThrowIfCancellationRequested(); await ensureLease().ConfigureAwait(false);
                Phase("WritePolicy");
                try { await write(change.After).ConfigureAwait(false); }
                catch (OperationCanceledException) { throw; }
                catch { /* SET 可能已成功但响应丢失；此处不能重发或因诊断直接返回失败。 */ }
                Phase("LeaseAfterWrite");
                token.ThrowIfCancellationRequested(); await ensureLease().ConfigureAwait(false);
            }
            Phase("ReadbackPolicy");
            var readback = await read().ConfigureAwait(false);
            Phase("LeaseAfterReadback");
            token.ThrowIfCancellationRequested(); await ensureLease().ConfigureAwait(false);
            Phase("ReadbackPolicy");
            if (!Matches(readback, change.After)) throw new InvalidOperationException("BackupPublicPolicyReadbackMismatch");
        }
    }
}
