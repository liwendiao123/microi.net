using System;
#if NET8_0_OR_GREATER
using System.Buffers;
#endif
using System.Collections.Generic;
using System.Data.Common;
using System.Text;

namespace Dos.ORM
{
    /// <summary>
    /// 单次扫描替换命名参数，不再次扫描替换值；字符串、标识符与注释中的同名文本保持原样。
    /// </summary>
    public static class SqlParameterText
    {
#if NET8_0_OR_GREATER
        private static readonly SearchValues<char> SqlBoundaries = SearchValues.Create("'\"`[-/#@?:");
#endif

        internal static string NormalizeCommandParameters(string sql, DbParameterCollection parameters)
        {
            if (string.IsNullOrEmpty(sql) || parameters.Count == 0) return sql;

            // 普通单条 CRUD 的绑定参数很少。直接按索引匹配，避免为每条 SQL 建字典、
            // 切分参数名称和枚举器。大批参数仍走字典，防止扫描成本随参数数目成平方增长。
            return parameters.Count <= 8
                ? RewriteCore(sql, null, parameters, parameter => parameter.ParameterName, 0)
                : Rewrite(sql, System.Linq.Enumerable.Cast<DbParameter>(parameters),
                    parameter => parameter.ParameterName);
        }

        public static string Rewrite(string sql, IEnumerable<DbParameter> parameters,
            Func<DbParameter, string> replacement, int maxLength = 0) =>
            RewriteCore(sql, parameters, null, replacement, maxLength);

        private static string RewriteCore(string sql, IEnumerable<DbParameter> parameters,
            DbParameterCollection smallCommand, Func<DbParameter, string> replacement, int maxLength)
        {
            if (string.IsNullOrEmpty(sql)) return sql;
            DbParameter firstParameter = null;
            string firstName = null;
            var firstNameOffset = 0;
            Dictionary<string, DbParameter> byName = null;
            var mysqlSyntax = false;
            if (smallCommand != null)
            {
                for (var index = 0; index < smallCommand.Count && !mysqlSyntax; index++)
                    mysqlSyntax = smallCommand[index]?.GetType().Name == "MySqlParameter";
            }
            if (parameters != null)
                foreach (var parameter in parameters)
                {
                    // MySql.Data 与 MySqlConnector 都使用 MySqlParameter；按真实提供程序
                    // 识别反斜杠和 # 注释，避免把 SQL Server 临时表或 Oracle 路径字面量吞掉。
                    mysqlSyntax |= parameter?.GetType().Name == "MySqlParameter";
                    var parameterName = parameter?.ParameterName;
                    if (string.IsNullOrEmpty(parameterName)) continue;
                    var first = ParameterNameOffset(parameterName);
                    if (first == parameterName.Length) continue;
                    if (firstParameter == null)
                    {
                        firstParameter = parameter;
                        firstName = parameterName;
                        firstNameOffset = first;
                        continue;
                    }

                    // 单参数主键查询和删除直接按原名称比较。多个参数仍用字典保留首个同名绑定。
                    byName ??= new Dictionary<string, DbParameter>(StringComparer.Ordinal)
                    {
                        [firstNameOffset == 0 ? firstName : firstName.Substring(firstNameOffset)] = firstParameter
                    };
                    byName.TryAdd(first == 0 ? parameterName : parameterName.Substring(first), parameter);
                }
            if (smallCommand == null && firstParameter == null)
                return maxLength > 0 && sql.Length > maxLength ? sql.Substring(0, maxLength) + "..." : sql;

            // 大部分命令只校验已规范的参数名。等到首个实际替换时再复制原文。
            StringBuilder output = null;
            var copiedThrough = 0;
#if NET9_0_OR_GREATER
            var names = byName == null ? default : byName.GetAlternateLookup<ReadOnlySpan<char>>();
#endif

            for (var i = 0; i < sql.Length;)
            {
#if NET8_0_OR_GREATER
                // 普通 SQL 词段无需逐字符判断；在原规则处理引号、注释和参数前跳过这部分正文。
                // 截断预览仍逐字符推进，避免越过原预算边界后才处理一个参数。
                if (maxLength == 0)
                {
                    var next = sql.AsSpan(i).IndexOfAny(SqlBoundaries);
                    if (next < 0) break;
                    i += next;
                }
#endif
                var start = i;
                // 保留脱敏预览的截断契约。已经写满时，后续参数不需要求值。
                if (maxLength > 0 && (output?.Length ?? 0) + (start - copiedThrough) > maxLength)
                    break;

                var ch = sql[i++];
                if (ch == '\'' || ch == '"' || ch == '`' || ch == '[')
                {
                    var end = ch == '[' ? ']' : ch;
                    while (i < sql.Length)
                    {
                        var current = sql[i++];
                        if (mysqlSyntax && current == '\\' && ch != '[' && i < sql.Length) { i++; continue; }
                        if (current != end) continue;
                        if (i < sql.Length && sql[i] == end) { i++; continue; }
                        break;
                    }
                }
                else if ((ch == '-' && i < sql.Length && sql[i] == '-'
                    && (!mysqlSyntax || i + 1 == sql.Length || char.IsWhiteSpace(sql[i + 1])))
                    || (mysqlSyntax && ch == '#'))
                {
                    while (i < sql.Length && sql[i] != '\n') i++;
                }
                else if (ch == '/' && i < sql.Length && sql[i] == '*')
                {
                    i++;
                    var depth = 1;
                    while (i < sql.Length && depth > 0)
                    {
                        if (i + 1 < sql.Length && sql[i] == '/' && sql[i + 1] == '*') { depth++; i += 2; }
                        else if (i + 1 < sql.Length && sql[i] == '*' && sql[i + 1] == '/') { depth--; i += 2; }
                        else i++;
                    }
                }
                else if (ch == '@' || ch == '?' || ch == ':')
                {
                    // SQL Server 的 @@ 全局变量与 PostgreSQL 的 :: 类型转换不是绑定参数。
                    if (i < sql.Length && sql[i] == ch && ch != '?')
                    {
                        i++;
                        while (i < sql.Length && IsNameCharacter(sql[i])) i++;
                    }
                    else
                    {
                        while (i < sql.Length && IsNameCharacter(sql[i])) i++;
                        if (i == start + 1) continue;
                        var name = sql.AsSpan(start + 1, i - start - 1);
                        DbParameter parameter;
                        if (smallCommand != null)
                        {
                            parameter = FindParameter(smallCommand, name);
                            if (parameter == null) continue;
                        }
                        else if (byName == null)
                        {
                            if (!name.SequenceEqual(firstName.AsSpan(firstNameOffset))) continue;
                            parameter = firstParameter;
                        }
#if NET9_0_OR_GREATER
                        else if (!names.TryGetValue(name, out parameter))
#else
                        else if (!byName.TryGetValue(name.ToString(), out parameter))
#endif
                        {
                            continue;
                        }

                        var value = replacement(parameter) ?? string.Empty;
                        if (sql.AsSpan(start, i - start).SequenceEqual(value.AsSpan())) continue;
                        output ??= new StringBuilder(Math.Min(sql.Length, maxLength > 0 ? maxLength : 4096));
                        output.Append(sql, copiedThrough, start - copiedThrough);
                        copiedThrough = i;
                        if (maxLength > 0 && value.Length > maxLength - output.Length)
                            return output.Append(value, 0, maxLength - output.Length).Append("...").ToString();
                        output.Append(value);
                    }
                }
            }
            if (output == null)
                return maxLength > 0 && sql.Length > maxLength ? sql.Substring(0, maxLength) + "..." : sql;
            var remaining = sql.Length - copiedThrough;
            if (maxLength > 0 && remaining > maxLength - output.Length)
                return output.Append(sql, copiedThrough, maxLength - output.Length).Append("...").ToString();
            output.Append(sql, copiedThrough, remaining);
            return output.ToString();
        }

        private static DbParameter FindParameter(DbParameterCollection parameters, ReadOnlySpan<char> name)
        {
            for (var index = 0; index < parameters.Count; index++)
            {
                var parameter = parameters[index];
                var candidate = parameter?.ParameterName;
                if (!string.IsNullOrEmpty(candidate) && name.SequenceEqual(candidate.AsSpan(ParameterNameOffset(candidate))))
                    return parameter;
            }
            return null;
        }

        private static int ParameterNameOffset(string name)
        {
            var offset = 0;
            while (offset < name.Length && (name[offset] == '@' || name[offset] == ':' || name[offset] == '?'))
                offset++;
            return offset;
        }

        private static bool IsNameCharacter(char ch) => char.IsLetterOrDigit(ch) || ch == '_' || ch == '$';
    }
}
