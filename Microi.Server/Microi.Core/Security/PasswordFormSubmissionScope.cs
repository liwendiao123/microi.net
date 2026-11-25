using System;
using System.Threading;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>Host-captured form identity. Never exposed as a writable V8 property or an HTTP argument.</summary>
    internal static class PasswordFormSubmissionScope
    {
        private static readonly AsyncLocal<Submission> Slot = new AsyncLocal<Submission>();
        internal static Submission Current => Slot.Value;
        internal static IDisposable Enter(V8EngineParam param)
        {
            var previous = Slot.Value;
            Slot.Value = null; // A nested unrelated engine must not inherit the parent form privilege.
            var table = param?.TableModel == null ? null : JObject.FromObject((object)param.TableModel);
            if (param?.EventName == "FormSubmitBefore" && table?["Name"]?.ToString() == "sys_user"
                && (param.FormSubmitAction == "Insert" || param.FormSubmitAction == "Update")
                && param.DbTrans != null && !param.DbTrans.IsCommitOrRollback && param.Form is JObject form)
            {
                Slot.Value = new Submission(param.OsClient, param.FormSubmitAction, form,
                    param.DbTrans, param.CurrentUser == null ? null : JObject.FromObject((object)param.CurrentUser));
            }
            return new Scope(previous);
        }
        internal sealed class Submission
        {
            private int passwordPrepared;
            internal string OsClient { get; }
            internal string FormSubmitAction { get; }
            internal JObject Form { get; }
            internal DbTrans DbTrans { get; }
            internal JObject CurrentUser { get; }
            internal Submission(string tenant, string action, JObject form, DbTrans tx, JObject actor)
            { OsClient=tenant; FormSubmitAction=action; Form=form; DbTrans=tx; CurrentUser=actor==null?null:(JObject)actor.DeepClone(); }
            // 同一宿主提交只能认领一次密码准备，避免事件重入重复改写凭据和撤销会话。
            internal bool TryPreparePassword() => Interlocked.CompareExchange(ref passwordPrepared, 1, 0) == 0;
        }
        private sealed class Scope : IDisposable
        {
            private readonly Submission previous;
            internal Scope(Submission value) { previous=value; }
            public void Dispose() { Slot.Value=previous; }
        }
    }
}
