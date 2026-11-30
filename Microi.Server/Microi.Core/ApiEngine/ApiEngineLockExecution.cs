using System;
using System.Threading.Tasks;

namespace Microi.net
{
    internal static class ApiEngineLockExecution
    {
        /// <summary>只有租约成功后才能创建执行环境，锁内完成事务、脚本与回收。</summary>
        internal static async Task<dynamic> RunAsync(IMicroiLock lockService, MicroiLockParam lockParam, Func<Task<dynamic>> execute)
        {
            object result = null;
            var admission = await lockService.ActionLockAsync(lockParam, async () =>
            {
                result = await execute();
            });
            return admission.Code == 1 ? result : admission;
        }
    }
}
