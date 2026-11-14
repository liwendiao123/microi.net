using System;

namespace Microi.net
{
    /// <summary>
    /// Native media task identities are durable material references, not disposable notifications.
    /// Server-owned creation and publication receipts participate; client options cannot opt in or out.
    /// </summary>
    internal static class BackgroundTaskArtifactRetention
    {
        internal const string CanArchiveSql = "(ApiEngineKey IS NULL OR LOWER(ApiEngineKey) NOT IN (@retainedLocalMediaWorker,@retainedTimelineWorker,@retainedPublicationWorker))";

        internal static bool IsRetainedWorker(string apiEngineKey) =>
            string.Equals(apiEngineKey, AiLocalMediaBackgroundTaskService.WorkerApiEngineKey, StringComparison.OrdinalIgnoreCase)
            || string.Equals(apiEngineKey, AiTimelineExportBackgroundTaskService.WorkerApiEngineKey, StringComparison.OrdinalIgnoreCase)
            || OwnedWorkPublicationBackgroundTaskService.IsWorker(apiEngineKey);
    }
}
