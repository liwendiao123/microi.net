using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    // 仅供固定原生采集器调用；不接受外部 URL、凭据、租户覆盖或调用方流量。
    // 来源映射、公开 ACL 和绑定窗口仍由原受信调用链核验。
    internal static class PublicResourceCloudCollectionPolicy
    {
        internal static DateTimeOffset[] WindowStarts(DateTimeOffset now, long? preferredStart = null)
        {
            var end = new DateTimeOffset(now.ToOffset(TimeSpan.FromHours(8)).Date,
                TimeSpan.FromHours(8)).ToUniversalTime();
            var newest = end.AddDays(-1);
            var older = end.AddDays(-2);
            return preferredStart == older.ToUnixTimeSeconds()
                ? new[] { older, newest } : new[] { newest, older };
        }

        // 迟到的旧日不得覆盖较新合格证据；同日重读较小快照也不得丢失已确认下界。
        internal static bool ShouldReplaceQualification(JObject previous, JObject incoming, DateTimeOffset now)
        {
            if (!ValidWindow(incoming, now)) throw new InvalidOperationException("CompleteFreshBeijingDayRequired");
            if (!ValidWindow(previous, now)
                || previous.Value<string>("ConfiguredSourceBinding") != incoming.Value<string>("ConfiguredSourceBinding")) return true;
            var oldEnd = previous.Value<long>("WindowEndUtc");
            var nextEnd = incoming.Value<long>("WindowEndUtc");
            if (nextEnd != oldEnd) return nextEnd > oldEnd;
            return incoming.Value<long>("ConfirmedBytesLowerBound") > previous.Value<long>("ConfirmedBytesLowerBound");
        }

        private static bool ValidWindow(JObject value, DateTimeOffset now)
        {
            try
            {
                return value != null && PublicResourceOffloadProtocol.Hash(value.Value<string>("ConfiguredSourceBinding"))
                    && value.Value<long>("ConfirmedBytesLowerBound") >= 0
                    && GenericPublicResourcePlanner.CompleteDay(
                        DateTimeOffset.FromUnixTimeSeconds(value.Value<long>("WindowStartUtc")),
                        DateTimeOffset.FromUnixTimeSeconds(value.Value<long>("WindowEndUtc")), now);
            }
            catch { return false; }
        }
    }

    internal sealed class PublicResourceCloudSnapshots
    {
        private readonly long day;
        private readonly Dictionary<string, long> maxima = new Dictionary<string, long>(StringComparer.Ordinal);
        internal PublicResourceCloudSnapshots(DateTimeOffset start) { day = start.ToUnixTimeSeconds(); }

        // 同日、同域、同精确对象只返回快照增长；域名不区分大小写，对象键保留大小写。
        // 不合并不同受信域名的真实分发流量，也不把不同自然日相加凑阈值。
        internal long Add(string domain, string objectKey, long bytes, out bool first)
        {
            if (Uri.CheckHostName(domain ?? "") != UriHostNameType.Dns || !domain.Contains('.'))
                throw new InvalidOperationException("InvalidCloudReportDomain");
            GenericPublicResourcePlanner.ObjectKey(objectKey);
            if (bytes < 0) throw new InvalidOperationException("InvalidCloudReportBytes");
            var identity = day.ToString(System.Globalization.CultureInfo.InvariantCulture) + "\n"
                + domain.ToLowerInvariant() + "\n" + objectKey;
            first = !maxima.TryGetValue(identity, out var previous);
            var maximum = Math.Max(previous, bytes);
            maxima[identity] = maximum;
            return maximum - previous;
        }
    }
}
