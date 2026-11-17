using System;
using System.Data;
using System.Data.Common;
using System.Diagnostics;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using Dos.ORM;

namespace Microi.net
{
    /// <summary>补充原生 FormEngine 门禁，防止受管子系统通过 V8 原始 SQL 改写共享目录。</summary>
    internal static class EnterpriseDirectorySqlGuard
    {
        internal static bool Register() => CommandExecutionPolicy.Register("microi.enterprise-directory", Validate);

        internal static void Validate(DbCommand command)
        {
            var context = V8TenantContext.Current;
            if (context == null || context.IsMaster || command == null) return;
            if (command.CommandType != CommandType.StoredProcedure && !WouldMutateDirectory(command.CommandText)) return;
            if (NativeDirectoryPipeline()) return;
            var mode = EnterpriseDirectoryRuntime.Policy(context.OsClient)?.Value<string>("Mode");
            if (mode != "Managed" && mode != "Detaching") return;
            throw new InvalidOperationException("受管目录禁止通过原始SQL或未核对的存储过程改写，请使用企业目录受控接口。");
        }

        internal static bool WouldMutateDirectory(string sql)
        {
            if (string.IsNullOrWhiteSpace(sql)) return false;
            var cleaned = StripLiteralsAndComments(sql);
            if (Regex.IsMatch(cleaned, @"\b(call|exec|execute|prepare)\b", RegexOptions.IgnoreCase))
                return true;
            if (!Regex.IsMatch(cleaned, @"\b(sys_user|sys_dept|sys_role|sys_rolelimit|diy_job|mci_enterprise_directory_[A-Za-z0-9_]+)\b",
                RegexOptions.IgnoreCase)) return false;
            if (Regex.IsMatch(cleaned, @"\b(truncate|alter|drop|create|grant|revoke)\b", RegexOptions.IgnoreCase))
                return true;
            var aliases = new System.Collections.Generic.Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            const string qualified = @"(?:[A-Za-z_][A-Za-z0-9_]*\s*\.\s*)*[A-Za-z_][A-Za-z0-9_]*";
            foreach (Match match in Regex.Matches(cleaned,
                @"(?:\b(?:FROM|JOIN|UPDATE|INTO)\s+|,\s*)(?:(?:LOW_PRIORITY|IGNORE)\s+)*(?<table>" + qualified + @")(?:\s+(?:AS\s+)?(?<alias>[A-Za-z_][A-Za-z0-9_]*))?",
                RegexOptions.IgnoreCase))
            {
                var table = match.Groups["table"].Value.Split('.').Last().Trim();
                aliases[table] = table;
                var alias = match.Groups["alias"].Value;
                if (!Regex.IsMatch(alias, @"^(SET|WHERE|ON|JOIN|LEFT|RIGHT|INNER|OUTER|VALUES|SELECT)$", RegexOptions.IgnoreCase)
                    && alias.Length > 0) aliases[alias] = table;
            }
            bool Protected(string name)
            {
                var normalized = name.Split('.').Last().Trim();
                if (Regex.IsMatch(normalized,
                    @"^(sys_user|sys_dept|sys_role|sys_rolelimit|diy_job|mci_enterprise_directory_[A-Za-z0-9_]+)$", RegexOptions.IgnoreCase))
                    return true;
                if (aliases.TryGetValue(normalized, out var table)) normalized = table;
                return Regex.IsMatch(normalized,
                    @"^(sys_user|sys_dept|sys_role|sys_rolelimit|diy_job|mci_enterprise_directory_[A-Za-z0-9_]+)$", RegexOptions.IgnoreCase);
            }
            foreach (Match statement in Regex.Matches(cleaned,
                @"\b(?<verb>INSERT\s+(?:(?:LOW_PRIORITY|HIGH_PRIORITY|DELAYED|IGNORE)\s+)*(?:INTO\s+)?|REPLACE\s+(?:INTO\s+)?|MERGE\s+(?:INTO\s+)?|UPDATE\s+(?:(?:LOW_PRIORITY|IGNORE)\s+)*|DELETE\s+(?:FROM\s+)?|COPY\s+|LOAD\s+DATA\b[^;]*?\bINTO\s+(?:TABLE\s+)?)(?<target>(?!TABLE\b)" + qualified + ")",
                RegexOptions.IgnoreCase))
            {
                var target = statement.Groups["target"].Value;
                if (Protected(target)) return true;
                if (Regex.IsMatch(cleaned, @"\bWITH\s+" + Regex.Escape(target.Trim()) + @"\s+AS\s*\(", RegexOptions.IgnoreCase))
                    return true;
            }
            foreach (Match deletion in Regex.Matches(cleaned, @"\bDELETE\s+(?<targets>.*?)\bFROM\b",
                RegexOptions.IgnoreCase | RegexOptions.Singleline))
                if (deletion.Groups["targets"].Value.Split(',').Select(value => value.Trim().TrimEnd('.', '*')).Any(Protected))
                    return true;
            foreach (Match assignments in Regex.Matches(cleaned, @"\bSET\b(?<body>.*?)(?:\bWHERE\b|\bFROM\b|\bRETURNING\b|;|$)",
                RegexOptions.IgnoreCase | RegexOptions.Singleline))
                foreach (Match column in Regex.Matches(assignments.Groups["body"].Value, @"(?<alias>[A-Za-z_][A-Za-z0-9_]*)\s*\.\s*[A-Za-z_][A-Za-z0-9_]*\s*="))
                    if (Protected(column.Groups["alias"].Value)) return true;
            return false;
        }

        internal static string StripLiteralsAndComments(string sql)
        {
            var result = new StringBuilder(sql.Length);
            for (var position = 0; position < sql.Length; position++)
            {
                var character = sql[position];
                if (character == '\'' || character == '$' && position + 1 < sql.Length && sql[position + 1] == '$')
                {
                    var dollar = character == '$';
                    if (dollar) position++;
                    for (position++; position < sql.Length; position++)
                    {
                        if (!dollar && sql[position] == '\\') { position++; continue; }
                        if (!dollar && sql[position] == '\'')
                        {
                            if (position + 1 < sql.Length && sql[position + 1] == '\'') { position++; continue; }
                            break;
                        }
                        if (dollar && sql[position] == '$' && position + 1 < sql.Length && sql[position + 1] == '$') { position++; break; }
                    }
                    result.Append(' ');
                }
                else if (character == '-' && position + 1 < sql.Length && sql[position + 1] == '-')
                {
                    while (position < sql.Length && sql[position] != '\n') position++;
                    result.Append(' ');
                }
                else if (character == '/' && position + 1 < sql.Length && sql[position + 1] == '*')
                {
                    var end = sql.IndexOf("*/", position + 2, StringComparison.Ordinal);
                    if (end < 0) throw new InvalidOperationException("SQL注释未闭合。");
                    if (position + 2 < sql.Length && sql[position + 2] == '!')
                        result.Append(sql.Substring(position + 3, end - position - 3));
                    position = end + 1;
                    result.Append(' ');
                }
                else result.Append(character == '`' || character == '[' || character == ']' || character == '"' ? ' ' : character);
            }
            return result.ToString();
        }

        private static bool NativeDirectoryPipeline()
        {
            foreach (var frame in new StackTrace().GetFrames() ?? Array.Empty<StackFrame>())
            {
                var method = frame.GetMethod();
                var type = method?.DeclaringType;
                if (type?.Namespace?.StartsWith("Jint", StringComparison.Ordinal) == true) return false;
                var methodName = method?.Name ?? "";
                while (type?.IsNested == true) { methodName += type.Name; type = type.DeclaringType; }
                if (type?.FullName == "Microi.net.FormEngine"
                    && new[] { "AddFormData", "UptFormData", "DelFormData", "AddDiyField", "UptDiyField" }
                        .Any(name => methodName.Contains(name))) return true;
                if (type?.FullName == "Microi.net.SysUserLogic" && methodName.Contains("SysUser")) return true;
                if (type?.FullName == "Microi.net.SysRoleLogic" && methodName.Contains("SysRole")) return true;
                if (type?.FullName == "Microi.net.SysDeptLogic" && methodName.Contains("SysDept")) return true;
                if (type?.FullName == "Microi.net.EnterpriseDirectoryRuntime"
                    && methodName.Contains("ChangeOwnPassword")) return true;
                if (type?.FullName == "Microi.net.FirstPasswordChangeService"
                    && methodName.Contains("CompleteAsync")) return true;
            }
            return false;
        }
    }
}
