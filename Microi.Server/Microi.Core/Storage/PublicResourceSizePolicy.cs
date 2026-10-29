using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    internal static class PublicResourceSizePolicy
    {
        internal const string Field = "FileServerBakSizeMiB";
        internal const string Contract = "PublicResourceSizeQualification/1";
        internal const long MiB = 1048576;

        // Missing/empty/zero preserves old installations. Malformed/negative and
        // unsafe values fail closed; a tiny positive decimal never rounds to zero.
        internal static long? ThresholdBytes(JObject config)
        {
            var raw = config?[Field];
            if (raw == null || raw.Type == JTokenType.Null || raw.Type == JTokenType.String && string.IsNullOrWhiteSpace(raw.Value<string>())) return null;
            if (raw.Type != JTokenType.Integer && raw.Type != JTokenType.Float && raw.Type != JTokenType.String
                || !decimal.TryParse(raw.ToString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var value)
                || value < 0 || value > 9007199254740991m / MiB)
                throw new InvalidOperationException("InvalidBackupSizeThreshold");
            return value == 0 ? (long?)null : (long)decimal.Ceiling(value * MiB);
        }

        internal static bool Exceeds(long bytes, long? threshold) => threshold.HasValue && threshold > 0 && bytes > threshold.Value;

        // Called only after the native current application authority/descriptor.
        // Never accept a caller's Content-Length, URL, JSON proof or listing ACL.
        internal static JObject Qualify(JObject config, string sourceBinding, string objectKey, long size, string revision)
        {
            var threshold = ThresholdBytes(config);
            if (!Exceeds(size, threshold)) return null;
            if (!PublicResourceOffloadProtocol.Hash(sourceBinding) || !PublicResourceOffloadProtocol.Hash(revision))
                throw new InvalidOperationException("PublicSizeSourceRequired");
            GenericPublicResourcePlanner.ObjectKey(objectKey);
            return new JObject { ["Contract"] = Contract, ["ConfiguredSourceBinding"] = sourceBinding,
                ["ObjectKey"] = objectKey, ["Size"] = size, ["SourceRevision"] = revision,
                ["ThresholdBytesAtAdmission"] = threshold.Value, ["QualifiedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds() };
        }

        internal static JObject QualifyApplication(JObject config, string sourceBinding, JObject snapshot)
        {
            if (snapshot?.Value<string>("ConfiguredSourceBinding") != sourceBinding) return null;
            var threshold = ThresholdBytes(config);
            var member = (snapshot["Assets"] as JArray)?.OfType<JObject>().FirstOrDefault(a => Exceeds(a.Value<long>("Size"), threshold));
            return member == null ? null : Qualify(config, sourceBinding, member.Value<string>("ObjectKey"),
                member.Value<long>("Size"), snapshot.Value<string>("SourceRevision"));
        }

        internal static bool ValidAdmission(JObject proof, string sourceBinding) => proof?.Value<string>("Contract") == Contract
            && proof.Value<string>("ConfiguredSourceBinding") == sourceBinding
            && PublicResourceOffloadProtocol.Hash(proof.Value<string>("SourceRevision"))
            && PublicResourceOffloadProtocol.AssetPath(proof.Value<string>("ObjectKey"))
            && Exceeds(proof.Value<long>("Size"), proof.Value<long?>("ThresholdBytesAtAdmission"));
    }
}
