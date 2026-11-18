using System;

namespace Microi.net
{
    /// <summary>
    /// Native media task identities are durable material references, not disposable notifications.
    /// Server-owned creation and publication receipts participate; client options cannot opt in or out.
    /// </summary>
    internal static class BackgroundTaskArtifactRetention
    {
        // 新图片通道同样保存原任务幂等身份；通知清理不能把其永久素材入口一起归档。
        internal static readonly string CanArchiveSql = "(ApiEngineKey IS NULL OR LOWER(ApiEngineKey) NOT IN "
            + "(@retainedLocalMediaWorker,@retainedTimelineWorker,@retainedPublicationWorker,"
            + AiLocalMediaBackgroundTaskService.PoolWorkerSqlParameterList + "))";

        internal static bool IsRetainedWorker(string apiEngineKey) =>
            AiLocalMediaBackgroundTaskService.IsWorker(apiEngineKey)
            || string.Equals(apiEngineKey, AiTimelineExportBackgroundTaskService.WorkerApiEngineKey, StringComparison.OrdinalIgnoreCase)
            || OwnedWorkPublicationBackgroundTaskService.IsWorker(apiEngineKey);
    }
}
