/*************************************************************************
 * 文件名：MySqlProvider.cs
 * 
 * Hxj.Data - MySQL 数据库驱动实现
 * 
 * 原作者：steven hu (http://www.cnblogs.com/huxj)
 * 维护者：ITdos/Microi.net 团队
 * 
 * Change History:
 * 2024 - 代码优化和规范化
 * 
**************************************************************************/

using System;
using System.Data;
using System.Data.Common;
using MySql.Data.MySqlClient;
using Dos.ORM.Common;

namespace Dos.ORM.MySql
{
    /// <summary>
    /// MySQL 数据库提供程序实现
    /// </summary>
    public class MySqlProvider : DbProvider
    {
        private readonly Lazy<MySqlSessionCompatibility.SessionOptions> sessionOptions;
        /// <summary>
        /// 初始化 MySQL 数据库提供程序
        /// </summary>
        /// <param name="connectionString">数据库连接字符串</param>
        public MySqlProvider(string connectionString)
            : this(connectionString, MySqlClientFactory.Instance)
        {
        }

        private MySqlProvider(string connectionString, DbProviderFactory factory)
            : base(
                ConnectionStringCompatibility.NormalizeProviderSyntax(
                    DatabaseType.MySql,
                    connectionString),
                factory,
                '`',
                '`',
                '?')
        {
            sessionOptions = new Lazy<MySqlSessionCompatibility.SessionOptions>(() =>
                new MySqlSessionCompatibility.SessionOptions(ConnectionString));
        }

        /// <summary>平台常用 TCP 连接走无需枚举进程线程的握手和池重置。专用驱动选项继续由原驱动解释。</summary>
        public static bool SupportsLightweightHandshake(string connectionString)
        {
            var options = new DbConnectionStringBuilder { ConnectionString = connectionString };
            foreach (string key in options.Keys)
            {
                switch (key.Replace(" ", "").ToLowerInvariant())
                {
                    case "server": case "host": case "datasource":
                        // 多主机优先级、Unix socket 和命名管道由配置它们的驱动解释。
                        var host = Convert.ToString(options[key]);
                        if (string.IsNullOrWhiteSpace(host) || host.IndexOfAny(new[] { ',', '/', '\\', '(', ')' }) >= 0)
                            return false;
                        break;
                    case "port":
                    case "database": case "initialcatalog": case "userid": case "uid": case "user":
                    case "password": case "pwd": case "sslmode": case "allowpublickeyretrieval":
                    case "pooling": case "minpoolsize": case "minimumpoolsize":
                    case "maxpoolsize": case "maximumpoolsize": case "connectionlifetime":
                    case "connectionreset": case "connectiontimeout": case "connecttimeout":
                    case "defaultcommandtimeout": case "allowuservariables": case "useaffectedrows":
                    case "convertzerodatetime": case "allowzerodatetime": break;
                    case "charset": case "characterset":
                        var charset = Convert.ToString(options[key]);
                        if (!string.Equals(charset, "utf8mb4", StringComparison.OrdinalIgnoreCase)
                            && !string.IsNullOrEmpty(charset)) return false;
                        break;
                    default: return false;
                }
            }
            return true;
        }

        public static DbSession CreatePlatformSession(string connectionString)
        {
            if (!SupportsLightweightHandshake(connectionString))
                return new DbSession(DatabaseType.MySql, connectionString);
            var provider = new MySqlProvider(connectionString, MySqlConnector.MySqlConnectorFactory.Instance)
                { DatabaseType = DatabaseType.MySql };
            return new DbSession(new Database(provider));
        }

        /// <summary>
        /// MySQL 获取自增列最后插入ID的SQL语句
        /// </summary>
        public override string RowAutoID => "select last_insert_id();";

        /// <summary>
        /// MySQL 支持批量操作
        /// </summary>
        public override bool SupportBatch => true;

        internal override void OnConnectionOpened(DbConnection connection)
        {
            var options = sessionOptions.Value;
            MySqlSessionCompatibility.ConfigureOceanBase(connection, options.Timeout, options: options);
        }

        /// <summary>
        /// 预处理命令参数（处理MySQL特定的数据类型转换）
        /// </summary>
        /// <param name="cmd">数据库命令</param>
        public override void PrepareCommand(DbCommand cmd)
        {
            if (cmd == null)
            {
                throw new ArgumentNullException(nameof(cmd));
            }

            base.PrepareCommand(cmd);

            // 处理参数类型转换
            foreach (DbParameter param in cmd.Parameters)
            {
                // 跳过输出参数和返回值
                if (param.Direction == ParameterDirection.Output || param.Direction == ParameterDirection.ReturnValue)
                {
                    continue;
                }

                object value = param.Value;
                if (value == null || value == DBNull.Value)
                {
                    continue;
                }

                Type valueType = value.GetType();
                // 处理 GUID 转换
                if (valueType == typeof(Guid))
                {
                    SetParameterType(param, MySqlDbType.VarChar);
                    param.Size = 36;
                    continue;
                }

                // 处理 TimeSpan 转换为数值
                if ((param.DbType == DbType.Time || param.DbType == DbType.DateTime) && valueType == typeof(TimeSpan))
                {
                    SetParameterType(param, MySqlDbType.Double);
                    param.Value = ((TimeSpan)value).TotalDays;
                    continue;
                }

                // 根据数据类型处理大数据
                switch (param.DbType)
                {
                    case DbType.Binary:
                        // 大于2000字节使用LongBlob类型
                        if (((byte[])value).Length > 2000)
                        {
                            SetParameterType(param, MySqlDbType.LongBlob);
                        }
                        break;

                    case DbType.Time:
                    case DbType.DateTime:
                        // MySQL 时间类型统一使用DateTime
                        SetParameterType(param, MySqlDbType.DateTime);
                        break;

                    case DbType.AnsiString:
                    case DbType.String:
                        // 字符串大小判断，选择合适的MySQL数据类型
                        int strLen = value.ToString().Length;
                        if (strLen > 65535)
                        {
                            SetParameterType(param, MySqlDbType.LongText);
                        }
                        break;

                    case DbType.Object:
                        // 序列化复杂对象
                        SetParameterType(param, MySqlDbType.LongText);
                        param.Value = SerializationManager.Serialize(value);
                        break;

                    default:
                        break;
                }
            }

            // 普通 CRUD 也会使用列清单、VALUES 或 IN 的括号。只有旧函数名紧跟括号时才进入替换流程。
            var commandText = cmd.CommandText;
            var firstParenthesis = commandText.IndexOf('(');
            if (firstParenthesis < 0 || !MayContainLegacyFunction(commandText.AsSpan(), firstParenthesis))
                return;

            // 处理SQL函数替换
            ProcessSqlFunctionReplacement(cmd);

            // 处理 charindex 函数转换为 MySQL instr 函数
            ProcessCharIndexFunction(cmd);
        }

        private static bool MayContainLegacyFunction(ReadOnlySpan<char> sql, int open)
        {
            do
            {
                // 保留旧替换的大小写和后缀规则。普通括号前的空格不会触发字符串比较。
                if (open > 0)
                {
                    var prefix = sql.Slice(0, open);
                    var hasLegacyName = prefix[prefix.Length - 1] switch
                    {
                        'n' => prefix.EndsWith("len".AsSpan(), StringComparison.Ordinal),
                        'e' => prefix.EndsWith("getdate".AsSpan(), StringComparison.Ordinal),
                        't' => prefix.EndsWith("datepart".AsSpan(), StringComparison.Ordinal),
                        'x' => prefix.EndsWith("charindex".AsSpan(), StringComparison.OrdinalIgnoreCase),
                        'X' => prefix.EndsWith("charindex".AsSpan(), StringComparison.OrdinalIgnoreCase),
                        _ => false
                    };
                    if (hasLegacyName) return true;
                }
                sql = sql.Slice(open + 1);
                open = sql.IndexOf('(');
            } while (open >= 0);
            return false;
        }

        private static void SetParameterType(DbParameter parameter, MySqlDbType type)
        {
            if (parameter is MySqlConnector.MySqlParameter connector)
                connector.MySqlDbType = (MySqlConnector.MySqlDbType)(int)type;
            else ((MySqlParameter)parameter).MySqlDbType = type;
        }

        /// <summary>
        /// 处理 SQL 标准函数替换为 MySQL 函数
        /// </summary>
        private void ProcessSqlFunctionReplacement(DbCommand cmd)
        {
            // 使用 String.Replace 进行简单替换（大小写敏感）
            var originalSql = cmd.CommandText;
            var sql = originalSql
                .Replace("len(", "length(")
                .Replace("getdate()", "now()")
                .Replace("datepart(year,", "year(")
                .Replace("datepart(month,", "month(")
                .Replace("datepart(day,", "day(");
            // 保留原替换规则，仅在确实找到需转换的函数时更新驱动命令文本。
            if (!ReferenceEquals(originalSql, sql)) cmd.CommandText = sql;
        }

        /// <summary>
        /// 处理 charindex 函数转换为 MySQL instr 函数
        /// </summary>
        private void ProcessCharIndexFunction(DbCommand cmd)
        {
            int charIndexPos = cmd.CommandText.IndexOf("charindex(", StringComparison.OrdinalIgnoreCase);

            while (charIndexPos > 0)
            {
                int endPos = DataUtils.GetEndIndexOfMethod(cmd.CommandText, charIndexPos + "charindex(".Length);

                if (endPos > 0)
                {
                    string[] params_arr = DataUtils.SplitTwoParamsOfMethodBody(
                        cmd.CommandText.Substring(
                            charIndexPos + "charindex(".Length,
                            endPos - charIndexPos - "charindex(".Length));

                    // charindex(searchStr, targetStr) -> instr(targetStr, searchStr)
                    cmd.CommandText = cmd.CommandText.Substring(0, charIndexPos)
                        + $"instr({params_arr[1]},{params_arr[0]})"
                        + (cmd.CommandText.Length - 1 > endPos ? cmd.CommandText.Substring(endPos + 1) : string.Empty);

                    charIndexPos = cmd.CommandText.IndexOf("charindex(", endPos, StringComparison.OrdinalIgnoreCase);
                }
                else
                {
                    break;
                }
            }
        }


        /// <summary>
        /// 创建分页查询（MySQL LIMIT offset,count 语法）
        /// </summary>
        /// <param name="fromSection">查询段</param>
        /// <param name="startIndex">起始行号（从1开始）</param>
        /// <param name="endIndex">结束行号</param>
        /// <returns>分页后的查询段</returns>
        public override FromSection CreatePageFromSection(FromSection fromSection, int startIndex, int endIndex)
        {
            // 参数验证
            if (fromSection == null)
            {
                throw new ArgumentNullException(nameof(fromSection));
            }

            if (startIndex < 1 || endIndex < 1)
            {
                throw new ArgumentException("startIndex 和 endIndex 必须大于等于1");
            }

            if (startIndex > endIndex)
            {
                throw new ArgumentException("startIndex 必须小于等于 endIndex");
            }

            // MySQL LIMIT offset,count 语法
            // offset = startIndex - 1（转换为0基索引）
            // count = endIndex - startIndex + 1（行数）
            int offset = startIndex - 1;
            int pageSize = endIndex - startIndex + 1;
            fromSection.LimitString = $" limit {offset},{pageSize}";

            return fromSection;
        }
    }
}
