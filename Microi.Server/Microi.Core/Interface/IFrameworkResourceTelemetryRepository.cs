using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>可信节点采样专属存储；调用方先确定 API 主租户，不能接收浏览器指定的库或节点。</summary>
    public interface IFrameworkResourceTelemetryRepository
    {
        Task SaveResourceSamplesAsync(string tenant, IReadOnlyList<JObject> samples, CancellationToken cancellationToken);
        Task<JObject> ReadLatestResourceSampleAsync(string tenant, string nodeId, CancellationToken cancellationToken);
        Task<JObject> ReadResourceHistoryAsync(string tenant, string nodeId, DateTime fromUtc, DateTime toUtc, int take, CancellationToken cancellationToken);
        Task<JObject> ReadResourceNodesAsync(string tenant, CancellationToken cancellationToken);
    }
}
