using System;
using System.Collections.Concurrent;
using System.Data.Common;

namespace Dos.ORM
{
    /// <summary>可信宿主注册的执行前安全策略；默认无策略，拒绝必须发生在日志和数据库副作用之前。</summary>
    public static class CommandExecutionPolicy
    {
        private static readonly ConcurrentDictionary<string, Action<DbCommand>> Policies =
            new ConcurrentDictionary<string, Action<DbCommand>>(StringComparer.Ordinal);

        public static bool Register(string key, Action<DbCommand> policy)
        {
            if (string.IsNullOrWhiteSpace(key) || policy == null) throw new ArgumentException("数据库执行策略无效。");
            return Policies.TryAdd(key, policy);
        }

        internal static void Validate(DbCommand command)
        {
            foreach (var policy in Policies.Values) policy(command);
        }
    }
}
