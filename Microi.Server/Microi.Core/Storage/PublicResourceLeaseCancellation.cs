using System;
using System.Threading;

namespace Microi.net
{
    // Native-only IO lifetime; lease loss cancels provider calls rather than only
    // rejecting the final Ready write. Provider outcome may remain unknown and is reconciled.
    internal sealed class PublicResourceLeaseCancellation : IDisposable
    {
        private readonly CancellationTokenSource source;
        private readonly Timer observer;
        internal CancellationToken Token => source.Token;
        internal PublicResourceLeaseCancellation(IMicroiLockLease lease, CancellationToken caller)
        {
            source = CancellationTokenSource.CreateLinkedTokenSource(caller);
            observer = new Timer(_ =>
            {
                if (!lease.IsLost) return;
                try { source.Cancel(); } catch (ObjectDisposedException) { }
            }, null, TimeSpan.Zero, TimeSpan.FromMilliseconds(100));
        }
        public void Dispose() { observer.Dispose(); source.Dispose(); }
    }
}
