using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Dos.ORM;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>
    /// Trusted activity-write boundary. The caller has authorized the parent operation and
    /// supplies server-loaded table metadata and the still-open business transaction.
    /// Event scripts may change business content, never activity ownership or identity.
    /// </summary>
    public static class RecordActivityWriteService
    {
        private static readonly AsyncLocal<HashSet<string>> ActiveWrites = new AsyncLocal<HashSet<string>>();
        private static readonly IReadOnlyDictionary<string, string[]> WritableFields =
            new Dictionary<string, string[]>(StringComparer.Ordinal)
            {
                ["DataLog"] = new[] { "Content", "Title" },
                ["DataComment"] = new[] { "Content" },
                ["DataVersion"] = new[] { "Data", "Remark" }
            };

        public static bool IsActivityTable(string tableName) =>
            string.Equals(tableName, "microi_datalog", StringComparison.OrdinalIgnoreCase)
            || string.Equals(tableName, "diy_comment", StringComparison.OrdinalIgnoreCase)
            || string.Equals(tableName, "mic_data_version", StringComparison.OrdinalIgnoreCase);

        public static bool HasConfiguredEvents(object trustedTable, string kind)
        {
            if (trustedTable == null || !WritableFields.ContainsKey(kind)) return false;
            var table = trustedTable as JObject ?? JObject.FromObject(trustedTable);
            return new[] { "BeforeClientV8", "BeforeServerV8", "AfterServerV8", "AfterClientV8" }
                .Any(suffix => !string.IsNullOrWhiteSpace(table[kind + suffix].Val<string>()));
        }

        public static bool UsesTransactionalEvents(object trustedTable, string kind) =>
            IsEnabled(trustedTable, kind) && HasConfiguredEvents(trustedTable, kind);

        public static bool IsEnabled(object trustedTable, string kind)
        {
            if (!WritableFields.ContainsKey(kind) || trustedTable == null) return false;
            var table = trustedTable as JObject ?? JObject.FromObject(trustedTable);
            if (IsActivityTable(table["Name"].Val<string>())) return false;
            var value = table["Enable" + kind];
            // Older tenants allowed comments before the switch was introduced. Only the
            // authoritative explicit false disables that existing capability.
            if (kind == "DataComment" && (value == null || value.Type == JTokenType.Null)) return true;
            return DynamicHelper.GetDynamicBoolValue(table, "Enable" + kind, false);
        }

        internal static void EnsureReceipts(DosResult destination)
        {
            // 已启用事件但无业务变化时用空数组表示已处理，避免新 PC 将其误判为旧服务器。
            if (destination?.Code != 1) return;
            if (destination.DataAppend != null && destination.DataAppend is not JObject
                && JToken.FromObject(destination.DataAppend) is not JObject) return;
            var append = destination.DataAppend == null ? new JObject() : destination.DataAppend as JObject ?? JObject.FromObject(destination.DataAppend);
            if (append["RecordActivities"] is not JArray) append["RecordActivities"] = new JArray();
            destination.DataAppend = append;
        }

        public static void AppendReceipts(DosResult destination, DosResult source)
        {
            if (destination == null || source?.Code != 1) return;
            var incoming = source.DataAppend == null ? null : (source.DataAppend as JObject ?? JObject.FromObject(source.DataAppend))["RecordActivities"] as JArray;
            if (incoming == null) return;
            // 批量逐行追加时只复制新回执，避免反复序列化已经累计的整批回执。
            var append = destination.DataAppend == null ? new JObject() : destination.DataAppend as JObject ?? JObject.FromObject(destination.DataAppend);
            var items = append["RecordActivities"] as JArray ?? new JArray();
            foreach (var item in incoming) items.Add(item.DeepClone());
            if (items.Parent == null) append["RecordActivities"] = items;
            destination.DataAppend = append;
        }

        internal static DosResult RejectTransaction(DbTrans transaction, DosResult failure)
        {
            // A rejected activity cannot leave partial writes in a borrowed V8/API
            // transaction, even if a caller ignores the returned Code. Only the trusted
            // host unwraps its own lifecycle proxy; scripts still cannot commit/rollback.
            var actual = transaction is SafeTransactionProxy proxy ? proxy.InnerTransaction : transaction;
            try { if (actual != null && !actual.IsCommitOrRollback) actual.Rollback(); }
            catch { return new DosResult(0, null, "数据活动已拒绝，事务回滚结果未确认，请核验后重试。"); }
            return failure ?? new DosResult(0, null, "数据活动提交已拒绝。");
        }

        public static async Task<DosResult> WriteAsync(object trustedTable, DiyTableRowParam parent,
            JObject parentForm, JObject activityRow, string kind, string action, DbTrans transaction,
            string requestId = null)
        {
            try { return await WriteCoreAsync(trustedTable, parent, parentForm, activityRow, kind, action, transaction, requestId); }
            catch { return RejectTransaction(transaction, new DosResult(0, null, "无法核验或执行数据活动，当前提交已拒绝。")); }
        }

        private static async Task<DosResult> WriteCoreAsync(object trustedTable, DiyTableRowParam parent,
            JObject parentForm, JObject activityRow, string kind, string action, DbTrans transaction,
            string requestId)
        {
            if (!IsEnabled(trustedTable, kind)) return new DosResult(0, null, "当前表未启用此数据活动功能。");
            if (transaction == null || transaction.IsCommitOrRollback)
                return new DosResult(0, null, "数据活动必须在尚未提交的业务事务中写入。");
            var table = trustedTable as JObject ?? JObject.FromObject(trustedTable);
            var activityTable = kind == "DataLog" ? "microi_datalog" : kind == "DataComment" ? "diy_comment" : "mic_data_version";
            var target = await MicroiEngine.FormEngine.GetDiyTable(activityTable, parent.OsClient, parent._Lang);
            if (target?.Code != 1 || target.Data == null)
                return RejectTransaction(transaction, new DosResult(0, null, "无法核验数据活动表，请先升级表单引擎应用。"));
            var targetTable = JObject.FromObject((object)target.Data);
            if (kind != "DataComment" && !string.Equals(table["DataBaseId"].Val<string>() ?? "", targetTable["DataBaseId"].Val<string>() ?? "", StringComparison.OrdinalIgnoreCase))
                return RejectTransaction(transaction, new DosResult(0, null, "数据活动表与业务表不在同一数据库，无法保证原子提交；请将活动表绑定到相同数据库。"));

            var rowId = parent.Id.DosIsNullOrWhiteSpace() ? parent._TableRowId : parent.Id;
            var activity = new JObject
            {
                ["Kind"] = kind, ["Action"] = action,
                ["ParentTableId"] = table["Id"]?.DeepClone(), ["ParentTableName"] = table["Name"]?.DeepClone(),
                ["ParentRecordId"] = rowId, ["RequestId"] = requestId
            };
            var key = string.Join("|", parent.OsClient, activity["ParentTableId"], rowId, kind);
            var active = ActiveWrites.Value ??= new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (!active.Add(key)) return RejectTransaction(transaction, new DosResult(0, null, "检测到同一记录的数据活动事件递归写入，已拒绝提交。"));
            try
            {
                var before = table[kind + "BeforeServerV8"].Val<string>();
                var after = table[kind + "AfterServerV8"].Val<string>();
                var row = (JObject)activityRow.DeepClone();
                if (string.IsNullOrWhiteSpace(row["Id"].Val<string>())) row["Id"] = Ulid.NewUlid().ToString();
                var result = await ExecutePipelineAsync(row, activity, before, after,
                    async (eventName, script, form) => await RunEventAsync(table, targetTable["DataBaseId"].Val<string>(), parent, parentForm, activity, form, transaction, eventName, script),
                    async form => await MicroiEngine.FormEngine.AddFormDataAsync(new DiyTableRowParam
                    {
                        Id = form["Id"].Val<string>(), FormEngineKey = activityTable, OsClient = parent.OsClient,
                        _Lang = parent._Lang, _CurrentUser = parent._CurrentUser, _IsAnonymous = false,
                        _TrustedServerInvocation = true, _InvokeType = InvokeType.Server.ToString(), _RowModel = form
                    }, transaction));
                return result?.Code == 1 ? result : RejectTransaction(transaction, result);
            }
            catch (Exception)
            {
                return RejectTransaction(transaction, new DosResult(0, null, "数据活动事件或存储执行失败，当前提交已拒绝。"));
            }
            finally
            {
                active.Remove(key);
                if (active.Count == 0) ActiveWrites.Value = null;
            }
        }

        // The production pipeline is also exercised with real Jint and a transactional
        // storage boundary in component tests; no duplicate test implementation.
        internal static async Task<DosResult> ExecutePipelineAsync(JObject row, JObject activity,
            string before, string after, Func<string, string, JObject, Task<DosResult>> runEvent,
            Func<JObject, Task<DosResult>> persist)
        {
            var kind = activity["Kind"].Val<string>();
            if (!WritableFields.TryGetValue(kind ?? "", out var allowed)) return new DosResult(0, null, "未知数据活动。");
            if (!string.IsNullOrWhiteSpace(before))
            {
                var mutable = (JObject)row.DeepClone();
                var gate = await runEvent(kind + "BeforeServer", before, mutable);
                if (gate == null || gate.Code != 1) return gate ?? new DosResult(0, null, "数据活动前置事件未返回结果。");
                foreach (var name in allowed)
                    if (mutable.TryGetValue(name, StringComparison.Ordinal, out var value)) row[name] = value.DeepClone();
            }
            if (kind == "DataComment" && (string.IsNullOrWhiteSpace(row["Content"].Val<string>()) || row["Content"].Val<string>().Length > 20000))
                return new DosResult(0, null, "评论内容不能为空且不超过 20000 字。");
            if (kind == "DataLog")
            {
                var content = row["Content"].Val<string>();
                if (string.IsNullOrWhiteSpace(content)) return new DosResult(1);
                try
                {
                    var parsed = JToken.Parse(content);
                    if (parsed.Type == JTokenType.Null || parsed is JContainer container && !container.HasValues
                        || parsed.Type == JTokenType.String && string.IsNullOrWhiteSpace(parsed.Value<string>()))
                        return new DosResult(1);
                }
                catch (JsonException) { /* Historical free-text logs remain supported. */ }
            }
            if (kind == "DataVersion")
            {
                try { if (!(JToken.Parse(row["Data"].Val<string>() ?? "") is JObject)) return new DosResult(0, null, "数据版本必须是有效的记录快照。"); }
                catch { return new DosResult(0, null, "数据版本必须是有效的记录快照。"); }
            }
            var saved = await persist(row);
            if (saved == null || saved.Code != 1) return saved ?? new DosResult(0, null, "数据活动写入未返回结果。");
            if (!string.IsNullOrWhiteSpace(after))
            {
                var gate = await runEvent(kind + "AfterServer", after, (JObject)row.DeepClone());
                if (gate == null || gate.Code != 1) return gate ?? new DosResult(0, null, "数据活动后置事件未返回结果。");
            }
            var receipt = (JObject)activity.DeepClone();
            receipt["Id"] = row["Id"]?.DeepClone();
            return new DosResult(1, null, "", 0, new JObject { ["RecordActivities"] = new JArray(receipt) });
        }

        private static async Task<DosResult> RunEventAsync(JObject table, string storageDataBaseId, DiyTableRowParam parent,
            JObject parentForm, JObject activity, JObject form, DbTrans transaction, string eventName, string script)
        {
            var sysConfig = await MicroiEngine.FormEngine.GetSysConfig(parent.OsClient, parent._Lang);
            if (sysConfig?.Code != 1) return new DosResult(0, null, "无法读取数据活动运行配置。");
            var limits = CreateV8EngineParam.FromTrustedDiyTable((object)sysConfig.Data, table);
            limits.Timeout = DynamicHelper.GetDynamicIntValue((object)sysConfig.Data, "FormEventTimeout", limits.Timeout);
            limits.LimitMemory = DynamicHelper.GetDynamicIntValue((object)sysConfig.Data, "FormEventLimitMemoryMB", limits.LimitMemory);
            limits.Normalize();
            var engine = MicroiEngine.V8Engine.CreateEngine(limits);
            try
            {
                var client = OsClientExtend.GetClient(parent.OsClient);
                var db = client.Db;
                var dbRead = client.DbRead;
                if (!string.IsNullOrWhiteSpace(storageDataBaseId))
                {
                    var external = OsClientExtend.GetClientDataBase(client, storageDataBaseId);
                    db = external.Db; dbRead = external.DbRead;
                }
                if (DiyCommon.IsBase64String(script)) script = Encoding.UTF8.GetString(Convert.FromBase64String(script));
                var payload = (JObject)activity.DeepClone(); payload["Form"] = form.DeepClone();
                var context = new V8EngineParam
                {
                    Engine = engine, Db = db, DbRead = dbRead, Dbs = MicroiEngine.GetService<IOsClientRuntime>().GetAllClientDataBase(client),
                    DbTrans = new SafeTransactionProxy(transaction, "RecordActivity." + eventName),
                    Timeout = limits.Timeout, Limits = limits.ToExecutionLimitInfo(), V8Code = script,
                    EventName = eventName, DiagnosticResourceKey = table["Name"].Val<string>() + "." + eventName,
                    OsClient = parent.OsClient, InvokeType = InvokeType.Server.ToString(),
                    FormSubmitAction = activity["Action"].Val<string>(), Form = form, OldForm = new JObject(),
                    ParentForm = parentForm == null ? new JObject() : (JObject)parentForm.DeepClone(),
                    Activity = (JObject)activity.DeepClone(), Param = payload,
                    CurrentUser = parent._CurrentUser == null ? new JObject() : (JObject)parent._CurrentUser.DeepClone(),
                    TableModel = (JObject)table.DeepClone(), SysConfig = sysConfig.Data
                };
                var execution = await MicroiEngine.V8Engine.Run(context);
                if (execution?.Code != 1) return new DosResult(0, null, "数据活动事件执行失败：" + execution?.Msg);
                if (execution.Data?.Form != null && !ReferenceEquals((object)execution.Data.Form, form))
                {
                    var changed = JObject.FromObject((object)execution.Data.Form);
                    form.RemoveAll();
                    foreach (var property in changed.Properties()) form.Add(property.Name, property.Value.DeepClone());
                }
                var value = execution.Data?.Result;
                if (value == null || value is bool) return new DosResult(1);
                try
                {
                    var result = (value as JObject ?? JObject.FromObject((object)value)).ToObject<DosResult>();
                    return result?.Code == 1 ? new DosResult(1) : result ?? new DosResult(0, null, "数据活动事件必须返回Code=1或不返回值。");
                }
                catch { return new DosResult(0, null, "数据活动事件返回格式无效。"); }
            }
            finally { MicroiEngine.V8Engine.ReturnEngine(engine); }
        }
    }

    public partial class V8EngineParam
    {
        /// <summary>Server-owned activity identity, independent of V8.Param.</summary>
        public JObject Activity { get; set; }
        /// <summary>Authorized parent record context; never bound from an HTTP payload.</summary>
        public JObject ParentForm { get; set; }
    }
}
