using System;
using System.Collections.Concurrent;
using System.Data;
using System.Data.Common;
using System.Globalization;
using MySql.Data.MySqlClient;

namespace Dos.ORM
{
    /// <summary>由提供商统一处理 OceanBase MySQL 会话兼容，不修改全局数据库参数。</summary>
    internal static class MySqlSessionCompatibility
    {
        private sealed class ServerIdentity
        {
            internal bool OceanBase;
            internal DateTime ExpiresAt;
        }
        private static readonly ConcurrentDictionary<string, ServerIdentity> Identities = new ConcurrentDictionary<string, ServerIdentity>();

        internal sealed class SessionOptions
        {
            internal SessionOptions(string connectionString)
            {
                // 平台选择 Connector 的公共选项也是 MySql.Data 合法选项。每个提供商只解析一次。
                var settings = new MySqlConnectionStringBuilder(connectionString);
                IdentityKey = settings.Server + ":" + settings.Port + "/" + settings.Database + "/" + settings.UserID;
                Timeout = checked((int)settings.DefaultCommandTimeout);
                Charset = string.IsNullOrWhiteSpace(settings.CharacterSet) ? "utf8mb4" : settings.CharacterSet;
            }
            internal readonly string IdentityKey;
            internal readonly string Charset;
            internal readonly int Timeout;
        }

        private static bool IsOceanBase(DbConnection connection, string key)
        {
            if (connection.ServerVersion.IndexOf("OceanBase", StringComparison.OrdinalIgnoreCase) >= 0) return true;
            // MySql.Data 会丢弃 OceanBase 版本后缀；实际身份由服务器回读，
            // 按连接端点短期缓存，避免每次请求重复探测。
            if (Identities.TryGetValue(key, out var identity) && identity.ExpiresAt > DateTime.UtcNow)
                return identity.OceanBase;
            using var command = connection.CreateCommand();
            command.CommandTimeout = 10;
            command.CommandText = "SELECT VERSION()";
            var version = Convert.ToString(command.ExecuteScalar(), CultureInfo.InvariantCulture);
            var result = version?.IndexOf("OceanBase", StringComparison.OrdinalIgnoreCase) >= 0;
            Identities[key] = new ServerIdentity { OceanBase = result, ExpiresAt = DateTime.UtcNow.AddMinutes(5) };
            return result;
        }
        internal static long OceanBaseTimeoutMicroseconds(int seconds)
        {
            if (seconds < 0) throw new ArgumentOutOfRangeException(nameof(seconds));
            // ADO.NET 的零表示不限时；流式还原使用有界十分钟会话预算，
            // 避免被 OceanBase 默认十秒查询预算截断。
            return (seconds == 0 ? 600L : seconds) * 1000000L;
        }

        internal static void ConfigureOceanBase(DbConnection connection, int seconds, bool importing = false, SessionOptions options = null)
        {
            if (connection == null || connection.State != ConnectionState.Open)
                throw new InvalidOperationException("OceanBase session setup requires an open connection.");
            options ??= new SessionOptions(connection.ConnectionString);
            if (!IsOceanBase(connection, options.IdentityKey)) return;
            var timeout = OceanBaseTimeoutMicroseconds(seconds).ToString(CultureInfo.InvariantCulture);
            using var command = connection.CreateCommand();
            command.CommandTimeout = 10;
            // OceanBase 的连接池重认证 会把 client/connection 字符集重置为
            // latin1，MySql.Data 池复用后仍以先前 UTF-8 编码发送参数，导致中文源码被
            // 二次编码并令 Managed 强回读失败。每次打开（含池复用）恢复驱动实际字符集，
            // 保留显式配置与原有 results 行为；不能关闭连接重置来隐藏会话污染。
            command.CommandText = "SET SESSION character_set_client=@microiCharset, "
                + "character_set_connection=@microiCharset, ob_query_timeout=" + timeout;
            var parameter = command.CreateParameter();
            parameter.ParameterName = "@microiCharset";
            parameter.Value = options.Charset;
            command.Parameters.Add(parameter);
            command.ExecuteNonQuery();
            if (importing)
            {
                command.Parameters.Clear();
                command.CommandText = "SET SESSION ob_trx_timeout=" + timeout;
                command.ExecuteNonQuery();
            }
        }
    }
}
