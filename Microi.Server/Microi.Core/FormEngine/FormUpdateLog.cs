using System;
using System.Collections.Generic;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>只用服务器认可的实际更新列和同一事务中的数据库值构造历史差异。</summary>
    internal sealed class FormUpdateLog
    {
        private readonly List<(string Name, string Label, string Component)> fields = new();
        private readonly string tableName;
        private static readonly HashSet<string> Selection = new(StringComparer.OrdinalIgnoreCase)
        {
            "Select", "SelectTree", "MultipleSelect", "SelectMultiple", "Cascader", "Radio", "Checkbox", "AutoComplete"
        };

        internal FormUpdateLog(string tableName) => this.tableName = tableName;

        // 在 SetDbParameter 成功后登记，拒绝把传入的标签、排除字段及虚拟字段当作实际写入。
        internal void Include(JObject field)
        {
            if (!FormHistoryReadProjection.CanStoreField(tableName, field)) return;
            var name = (string)field["Name"];
            if (DiyCommon.FixedDiyField.Exists(x => string.Equals(x.Name, name, StringComparison.OrdinalIgnoreCase))) return;
            fields.Add((name, (string)field["Label"] ?? name, (string)field["Component"] ?? ""));
        }

        internal IEnumerable<string> Columns
        {
            get { foreach (var column in fields) yield return column.Name; }
        }

        private static JToken Normalize(JToken value, bool selection)
        {
            if (value == null || value.Type == JTokenType.Null || value.Type == JTokenType.Undefined) return null;
            if (!selection) return value;
            // 空选择框的历史存储形式不同。普通文本中的 "{}"、数字 0、布尔 false 均有业务意义。
            if (value.Type == JTokenType.String)
            {
                var text = value.Value<string>()?.Trim();
                if (string.IsNullOrEmpty(text) || text == "null") return null;
                if (text[0] == '{' || text[0] == '[')
                {
                    try { value = JToken.Parse(text); }
                    catch (JsonException) { return value; }
                }
            }
            return value is JContainer container && !container.HasValues ? null : value;
        }

        internal string Compare(JObject previous, JObject current)
        {
            JArray changes = null;
            foreach (var field in fields)
            {
                if (!previous.TryGetValue(field.Name, StringComparison.OrdinalIgnoreCase, out var oldValue)
                    || !current.TryGetValue(field.Name, StringComparison.OrdinalIgnoreCase, out var newValue))
                    throw new InvalidOperationException("缺少修改日志的字段快照，已拒绝提交。");
                if (JToken.DeepEquals(oldValue, newValue)) continue;
                var selection = Selection.Contains(field.Component);
                var before = Normalize(oldValue, selection);
                var after = Normalize(newValue, selection);
                if (JToken.DeepEquals(before, after)) continue;
                var left = FormHistoryReadProjection.Redact(before);
                var right = FormHistoryReadProjection.Redact(after);
                if (JToken.DeepEquals(left, right)) continue;
                (changes ??= new JArray()).Add(new JObject
                {
                    ["Name"] = field.Name, ["Label"] = field.Label, ["Component"] = field.Component,
                    ["OVal"] = left, ["NVal"] = right
                });
            }
            return changes?.ToString(Formatting.None);
        }
    }
}
