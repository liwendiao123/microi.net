using System;
using System.Data;
using System.Data.Common;
using System.Threading;
using System.Threading.Tasks;

namespace Dos.ORM
{
    /// <summary>限制本进程中通过 ORM 借出的连接，保留驱动原池及其配置上限。</summary>
    internal sealed class DatabaseConnectionAdmission
    {
        private readonly object gate = new object();
        private readonly SemaphoreSlim permits;
        private readonly int configuredMaximum;
        private readonly int maximumWaiters;
        private int limit;
        private int waiting;
        private int admitted;
        private int reductionDebt;
        private long denied;
        private DateTime nextIncreaseUtc;
        private DateTime nextDecreaseUtc;
        private DateTime serverSampleExpiresUtc;
        private int serverCeiling;
        private long? lastObservedServerRefusals;

        internal DatabaseConnectionAdmission(int configuredMaximum)
        {
            this.configuredMaximum = configuredMaximum;
            limit = Math.Min(64, configuredMaximum);
            maximumWaiters = Math.Min(128, configuredMaximum);
            permits = new SemaphoreSlim(limit, configuredMaximum);
        }

        internal int Limit => Volatile.Read(ref limit);
        internal int Waiting => Volatile.Read(ref waiting);
        internal int Admitted => Volatile.Read(ref admitted);
        internal long Denied => Interlocked.Read(ref denied);

        internal Lease Acquire(TimeSpan timeout)
        {
            if (permits.Wait(0)) return TakeLease();
            if (!EnterQueue()) return Reject();
            try { return permits.Wait(timeout) ? TakeLease() : Reject(); }
            finally { Interlocked.Decrement(ref waiting); }
        }

        internal async Task<Lease> AcquireAsync(TimeSpan timeout, CancellationToken cancellationToken)
        {
            if (permits.Wait(0, cancellationToken)) return TakeLease();
            if (!EnterQueue()) return Reject();
            try
            {
                return await permits.WaitAsync(timeout, cancellationToken).ConfigureAwait(false) ? TakeLease() : Reject();
            }
            finally { Interlocked.Decrement(ref waiting); }
        }

        private bool EnterQueue()
        {
            if (Interlocked.Increment(ref waiting) <= maximumWaiters) return true;
            Interlocked.Decrement(ref waiting);
            return false;
        }

        private Lease Reject()
        {
            Interlocked.Increment(ref denied);
            throw new TimeoutException("Database connection admission limit reached. [ErrorCode=DatabasePoolExhausted]");
        }

        private Lease TakeLease()
        {
            Interlocked.Increment(ref admitted);
            return new Lease(this);
        }

        internal void ObserveSuccessfulOpen(DateTime now, TimeSpan duration)
        {
            if (Waiting == 0 || duration > TimeSpan.FromMilliseconds(250)) return;
            lock (gate)
            {
                if (now < nextIncreaseUtc) return;
                var ceiling = now < serverSampleExpiresUtc ? serverCeiling : configuredMaximum;
                if (limit >= ceiling) return;
                Resize((int)Math.Min(ceiling, (long)limit + Math.Max(1, limit / 8)));
                nextIncreaseUtc = now.AddSeconds(5);
            }
        }

        internal void ObserveCapacityFailure(DateTime now)
        {
            lock (gate) ReduceForPressure(now);
        }

        internal void ObserveServerCapacity(long maximum, long connected, long? serverRefusals, DateTime now)
        {
            if (maximum <= 0 || connected < 0) return;
            var reserve = Math.Min(20, Math.Max(1, maximum / 10));
            lock (gate)
            {
                // 实例已用量包含本池可复用的空闲连接。占用率限制扩容，真实拒绝增量才触发缩容。
                // 样本过期后回到本池的反馈控制，避免把旧采样永久当作实例额度。
                var instanceCeiling = Math.Max(1, Math.Min(configuredMaximum, maximum - reserve));
                if (limit > instanceCeiling) Resize(instanceCeiling);
                if (now < serverSampleExpiresUtc && serverRefusals > lastObservedServerRefusals)
                    ReduceForPressure(now);
                lastObservedServerRefusals = serverRefusals;
                var headroom = Math.Max(0, maximum - reserve - connected);
                serverCeiling = (int)Math.Min(instanceCeiling, Math.Min(int.MaxValue - (long)limit, headroom) + limit);
                serverSampleExpiresUtc = now.AddSeconds(45);
            }
        }

        private void ReduceForPressure(DateTime now)
        {
            nextIncreaseUtc = now.AddSeconds(30);
            if (now < nextDecreaseUtc) return;
            Resize(Math.Min(limit, Math.Max(Math.Min(configuredMaximum, 4), limit * 3L / 4)));
            nextDecreaseUtc = now.AddSeconds(5);
        }

        private void Resize(long nextLimit)
        {
            // 缩容先回收未借出的许可。已借出的连接继续完成事务，归还时再偿还缩容差额。
            var difference = (int)nextLimit - limit;
            if (difference < 0)
            {
                var withdrawal = -difference;
                while (withdrawal > 0 && permits.Wait(0)) withdrawal--;
                reductionDebt += withdrawal;
            }
            else if (difference > 0)
            {
                var repaid = Math.Min(reductionDebt, difference);
                reductionDebt -= repaid;
                if (difference > repaid) permits.Release(difference - repaid);
            }
            Volatile.Write(ref limit, (int)nextLimit);
        }

        private void Return()
        {
            Interlocked.Decrement(ref admitted);
            lock (gate)
            {
                if (reductionDebt > 0) reductionDebt--;
                else permits.Release();
            }
        }

        internal sealed class Lease
        {
            private DatabaseConnectionAdmission admission;
            private DbConnection connection;

            internal Lease(DatabaseConnectionAdmission admission) { this.admission = admission; }

            internal void Bind(DbConnection value)
            {
                connection = value;
                connection.StateChange += ReleaseOnClose;
                connection.Disposed += ReleaseOnDispose;
            }

            private void ReleaseOnClose(object sender, StateChangeEventArgs state)
            {
                if (state.CurrentState == ConnectionState.Closed || state.CurrentState == ConnectionState.Broken) Release();
            }

            private void ReleaseOnDispose(object sender, EventArgs args) => Release();

            internal void Release()
            {
                var owner = Interlocked.Exchange(ref admission, null);
                if (owner == null) return;
                if (connection != null)
                {
                    connection.StateChange -= ReleaseOnClose;
                    connection.Disposed -= ReleaseOnDispose;
                    connection = null;
                }
                owner.Return();
            }
        }
    }
}
