using System;
using System.Threading;
using System.Threading.Tasks;

namespace Microi.net
{
    internal static class MinioOperationBudget
    {
        internal static Task AwaitAsync(Task work, CancellationToken token) => AwaitAsync(CompleteAsync(work), token);
        private static async Task<bool> CompleteAsync(Task work) { await work.ConfigureAwait(false); return true; }

        // MinIO's presign API has no CancellationToken overload. Stop awaiting at the caller deadline,
        // observe any eventual failure, and never proceed to its signed URL after cancellation.
        internal static async Task<T> AwaitAsync<T>(Task<T> work, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            if (work.IsCompleted) return await work.ConfigureAwait(false);
            var cancelled = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            using (token.Register(() => cancelled.TrySetResult(true)))
            {
                if (await Task.WhenAny(work, cancelled.Task).ConfigureAwait(false) != work)
                {
                    _ = work.ContinueWith(task => { var observed = task.Exception; }, CancellationToken.None,
                        TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
                    throw new OperationCanceledException(token);
                }
                token.ThrowIfCancellationRequested(); return await work.ConfigureAwait(false);
            }
        }
    }
}
