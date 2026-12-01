using System;
using System.Data;
using System.Data.Common;
using System.Threading;

namespace Dos.ORM
{
    /// <summary>前台连接由驱动按连接串容量借还。仅自动升级在共享池内预留业务余量。</summary>
    internal sealed class DatabaseConnectionAdmission
    {
        private readonly SemaphoreSlim maintenanceSlots;
        private long denied;

        internal DatabaseConnectionAdmission(int configuredMaximum)
        {
            Limit = configuredMaximum;
            var maintenanceMaximum = Math.Max(1, Limit - Math.Max(1, Limit / 4));
            maintenanceSlots = new SemaphoreSlim(maintenanceMaximum, maintenanceMaximum);
        }

        internal int Limit { get; }
        internal long Denied => Interlocked.Read(ref denied);

        internal Lease ReserveMaintenance(int opened, int opening)
        {
            // 普通查询和 MQTT 不进入第二个连接队列。驱动已拥有唯一的业务池上限，
            // 同步/异步路径都不能因为进程内计数滞后拒绝一个仍可从驱动借到的连接。
            if (!Database.BackgroundMaintenance.Value) return null;
            if ((long)opened + opening >= Limit || !maintenanceSlots.Wait(0))
            {
                Interlocked.Increment(ref denied);
                throw new TimeoutException("Database maintenance deferred to preserve request capacity. [ErrorCode=DatabaseMaintenanceDeferred]");
            }
            return new Lease(this);
        }

        internal sealed class Lease
        {
            private DatabaseConnectionAdmission admission;
            private DbConnection connection;

            internal Lease(DatabaseConnectionAdmission admission)
            {
                this.admission = admission;
            }

            ~Lease()
            {
                // 驱动断连、调用方遗弃 reader/事务时，可能没有 Closed/Disposed 事件。
                // 只有连接及其事件订阅已不可达时才回收本地许可；这里绝不操作驱动或清空池。
                Interlocked.Exchange(ref admission, null)?.maintenanceSlots.Release();
            }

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
                GC.SuppressFinalize(this);
                if (connection != null)
                {
                    connection.StateChange -= ReleaseOnClose;
                    connection.Disposed -= ReleaseOnDispose;
                    connection = null;
                }
                owner.maintenanceSlots.Release();
            }
        }
    }
}
