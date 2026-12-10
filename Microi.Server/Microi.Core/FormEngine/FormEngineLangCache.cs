using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class FormEngineExtend
    {
        internal const string DiyLangTableName = "diy_lang";

        // 历史原生词条的删除标志可能为空。按服务端已解析的词条表使用此条件，
        // 普通读取和更新仍排除回收站，显式回收站操作只读取已删除行。
        internal static string BuildDiyLangDeleteStatePredicate(string quotedColumn, int? isDeleted = null)
        {
            if (isDeleted == 1)
                return $"{quotedColumn} = 1";
            var active = isDeleted.HasValue ? "= 0" : "<> 1";
            return $"({quotedColumn} {active} OR {quotedColumn} IS NULL)";
        }

        // 历史基础包把缓存更新写成表单事件。只识别官方原文（包括历史编码），
        // 让原生提交后逻辑接管。其它租户脚本照常执行并保留原有回滚行为。
        private const string BuiltInDiyLangSubmitAfter = """
            //更新多语言缓存（非redis）
            var form = V8.Form;
            if (typeof form == 'undefined' || form == null) {
              return { Code: 1 };
            }
            var langKey = form.Key;
            if (!langKey) {
              return { Code: 1 };
            }
            V8.TranslateEngine.UptDiyLang(langKey, form, V8.OsClient);
            """;

        internal static bool IsBuiltInDiyLangSubmitAfter(string tableName, string code)
        {
            if (!string.Equals(tableName, DiyLangTableName, StringComparison.OrdinalIgnoreCase)
                || string.IsNullOrWhiteSpace(code) || code.Length > 1024)
                return false;

            code = code.Trim().TrimStart('\uFEFF');
            if (DiyCommon.IsBase64String(code))
                code = Encoding.Default.GetString(Convert.FromBase64String(code));

            return string.Equals(code.Replace("\r\n", "\n").Trim().TrimStart('\uFEFF'),
                BuiltInDiyLangSubmitAfter.Replace("\r\n", "\n"), StringComparison.Ordinal);
        }

        internal static JObject ProjectDiyLangRuntimeRow(JObject source, out long rowCharacters)
        {
            rowCharacters = 0;
            var key = LimitDiyLangRuntimeText(
                TokenString(source?.GetValue("Key", StringComparison.OrdinalIgnoreCase)), DiyLangRuntimeCacheKeyLength);
            if (IsBlank(key) || IsTrueValue(TokenString(source.GetValue("IsDeleted", StringComparison.OrdinalIgnoreCase))))
                return null;

            var id = LimitDiyLangRuntimeText(
                TokenString(source.GetValue("Id", StringComparison.OrdinalIgnoreCase)), 128);
            var code = LimitDiyLangRuntimeText(
                TokenString(source.GetValue("Code", StringComparison.OrdinalIgnoreCase)), DiyLangRuntimeCacheKeyLength);
            var projected = new JObject { ["Id"] = id, ["Key"] = key, ["Code"] = code };
            rowCharacters = id.Length + key.Length + code.Length;
            foreach (var lang in SupportedDiyLangFields)
            {
                // 旧库物理列可能用小写，缓存统一为运行时读取的字段名。
                var value = LimitDiyLangRuntimeText(
                    TokenString(source.GetValue(lang.Field, StringComparison.OrdinalIgnoreCase)), DiyLangTextColumnLength);
                projected[lang.Field] = value;
                rowCharacters += value.Length;
            }
            return projected;
        }

        private static async Task RefreshDiyLangAfterWriteAsync(string osClient, JObject formData)
        {
            var id = TokenString(formData?.GetValue("Id", StringComparison.OrdinalIgnoreCase));
            try
            {
                if (IsBlank(id))
                {
                    // 按条件更新、删除及合并的批量写不携带完整行集合。下次使用时按原有预算重建。
                    DiyMessage.InvalidateTenantMessages(osClient);
                }
                else
                {
                    await RunDiyLangDbOperationAsync(osClient, () =>
                    {
                        var row = ReadCommittedDiyLangRow(osClient, id);
                        DiyMessage.ApplyCommittedTenantMessage(osClient, id, ProjectDiyLangRuntimeRow(row, out _));
                        return Task.FromResult(true);
                    }).ConfigureAwait(false);
                }
            }
            catch (Exception ex)
            {
                // 数据库早已提交。保留最后可用投影并让后续请求重新加载，避免将缓存异常误报为保存失败。
                DiyMessage.InvalidateTenantMessages(osClient);
                WriteDiyLangLog(osClient, "RefreshCommittedRowFailed", "词条已保存，缓存刷新需要重试",
                    ex.GetType().Name, 2, id);
            }
            await DiyLangRuntimeWarmup.Shared.PublishChangeAsync(osClient).ConfigureAwait(false);
        }

        private static JObject ReadCommittedDiyLangRow(string osClient, string id)
        {
            var client = OsClientExtend.GetClient(osClient);
            var db = client?.Db ?? throw new InvalidOperationException("词条主库不可用。");
            var provider = db.Db.DbProvider;
            var columns = GetPhysicalColumnNames(db, osClient, DiyLangTableName);
            if (columns == null || !columns.Contains("Id") || !columns.Contains("Key"))
                throw new InvalidOperationException("词条表缺少运行时缓存所需的 Id 或 Key。");

            var scope = TokenString(client.OsClientModel, "DbOracleTableSpace");
            var table = ResolveDatabaseOrm(db).GetTableName(DiyLangTableName, scope);
            var fields = new[] { "Id", "Key", "Code", "IsDeleted" }.Concat(SupportedDiyLangFields.Select(x => x.Field));
            var sqlFields = QuoteDiyLangColumns(provider, columns, fields);
            var idColumn = QuoteDiyLangColumns(provider, columns, new[] { "Id" }).Single();
            var parameter = provider.BuildParameterName("id");
            var query = db.FromSql($"SELECT {string.Join(", ", sqlFields)} FROM {table} WHERE {idColumn} = {parameter}")
                .AddInParameter(parameter, id);
            query.SetCommandTimeout(5);
            var persisted = query.ToBoundedList<object>(1).FirstOrDefault();
            return persisted == null ? null : ToJObjectSafe(persisted);
        }

        private static IEnumerable<string> QuoteDiyLangColumns(
            DbProvider provider, HashSet<string> columns, IEnumerable<string> requested)
        {
            foreach (var field in requested)
            {
                if (columns.TryGetValue(field, out var physicalName))
                    yield return provider.BuildTableName(physicalName, null);
            }
        }
    }
}
