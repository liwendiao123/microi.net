using System;
using System.Collections.Generic;
using System.Data.Common;
using System.Threading;

namespace Dos.ORM
{
    /// <summary>可信宿主注册的执行前安全策略；默认无策略，拒绝必须发生在日志和数据库副作用之前。</summary>
    public static class CommandExecutionPolicy
    {
        private static readonly HashSet<string> PolicyNames = new HashSet<string>(StringComparer.Ordinal);
        private static Action<DbCommand>[] _policies = Array.Empty<Action<DbCommand>>();

        public static bool Register(string key, Action<DbCommand> policy)
        {
            if (string.IsNullOrWhiteSpace(key) || policy == null) throw new ArgumentException("数据库执行策略无效。");
            // 注册在宿主初始化阶段发生。命令只读取已完整发布的快照，避免每次执行为 Values 复制集合并获取全部分段锁。
            lock (PolicyNames)
            {
                if (PolicyNames.Contains(key)) return false;
                var snapshot = new Action<DbCommand>[_policies.Length + 1];
                Array.Copy(_policies, snapshot, _policies.Length);
                snapshot[snapshot.Length - 1] = policy;
                PolicyNames.Add(key);
                Volatile.Write(ref _policies, snapshot);
                return true;
            }
        }

        internal static void Validate(DbCommand command)
        {
            foreach (var policy in Volatile.Read(ref _policies)) policy(command);
        }
    }
}
