using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>由主租户控制面的显式分类配置派生等待与执行期限。</summary>
    internal sealed class AiLocalMediaTimeoutPolicy
    {
        private static readonly string[] Fields =
            { "ImageBaselineSeconds", "VideoBaselineSeconds", "ImageQueueTimeoutSeconds", "VideoQueueTimeoutSeconds" };
        private const int DefaultImageBaselineSeconds = 330;
        internal int ImageBaselineSeconds { get; private set; } = DefaultImageBaselineSeconds;
        internal int VideoBaselineSeconds { get; private set; } = 600;
        internal int ImageQueueTimeoutSeconds { get; private set; } = 3600;
        internal int VideoQueueTimeoutSeconds { get; private set; } = 3600;
        internal static AiLocalMediaTimeoutPolicy Parse(JToken value)
        {
            if (value == null) return new AiLocalMediaTimeoutPolicy();
            if (!(value is JObject policy) || !policy.HasValues || policy.Properties().Any(x => !Fields.Contains(x.Name)))
                throw new ArgumentException("LocalMediaTimeoutPolicyInvalid");
            return new AiLocalMediaTimeoutPolicy
            {
                ImageBaselineSeconds = Seconds(policy, "ImageBaselineSeconds", DefaultImageBaselineSeconds, 10, 600),
                VideoBaselineSeconds = Seconds(policy, "VideoBaselineSeconds", 600, 30, 600),
                ImageQueueTimeoutSeconds = Seconds(policy, "ImageQueueTimeoutSeconds", 3600, 60, 86400),
                VideoQueueTimeoutSeconds = Seconds(policy, "VideoQueueTimeoutSeconds", 3600, 60, 86400)
            };
        }
        private static int Seconds(JObject policy, string name, int fallback, int min, int max)
        {
            var value = policy[name];
            if (value == null) return fallback;
            if (value.Type != JTokenType.Integer || !int.TryParse(value.ToString(), out var number) || number < min || number > max)
                throw new ArgumentException("LocalMediaTimeoutPolicyInvalid");
            return number;
        }
        internal int QueueSeconds(string kind) => kind == "video" ? VideoQueueTimeoutSeconds : ImageQueueTimeoutSeconds;
        internal int ExecutionSeconds(string kind) => 2 * (kind == "video" ? VideoBaselineSeconds : ImageBaselineSeconds);
        internal JObject Configuration() => new JObject
        {
            ["ImageBaselineSeconds"] = ImageBaselineSeconds,
            ["VideoBaselineSeconds"] = VideoBaselineSeconds,
            ["ImageQueueTimeoutSeconds"] = ImageQueueTimeoutSeconds,
            ["VideoQueueTimeoutSeconds"] = VideoQueueTimeoutSeconds
        };
        internal JObject Projection()
        {
            var projection = Configuration();
            projection["ImageExecutionTimeoutSeconds"] = ExecutionSeconds("image");
            projection["VideoExecutionTimeoutSeconds"] = ExecutionSeconds("video");
            return projection;
        }
    }
}
