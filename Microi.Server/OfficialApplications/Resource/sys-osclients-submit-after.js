/*
 * V8 Event
 * TableKey: sys_osclients
 * EventType: SubmitAfterServerV8
 * Version: v1.0.1
 * Function:
 * - 按当前已授权记录Id在同一事务回读真实OsClient；部分更新不从调用租户推测刷新目标。
 * - 仅登记现有ReloadOsClient提交后刷新；缺少记录/事务或身份矛盾时拒绝，不提前发布配置。
 */

var form = V8.Form || {};
var previous = V8.OldForm || {};
var rowId = String(form.Id || previous.Id || '').trim();
// 拒绝不完整或相互矛盾的身份，既不猜测目标租户，也不输出数据库异常正文。
function reloadRejected() {
    V8.Result = { Code: 0, Msg: 'SaaS运行配置刷新未登记：记录身份或事务不完整，请重新读取后保存。' };
}
if (!rowId || !/^[A-Za-z0-9_-]{1,64}$/.test(rowId)
    || (form.Id && previous.Id && String(form.Id) != String(previous.Id)) || !V8.DbTrans) {
    reloadRejected();
} else {
    try {
        // DbTrans由宿主提供，延续本次已授权FormEngine写入的真实事务；不读取请求中的OsClient/目标Id。
        var stored = V8.DbTrans.FromSql('SELECT Id, OsClient FROM sys_osclients WHERE Id=@rowId')
            .AddInParameter('@rowId', rowId).First();
        var target = stored ? String(stored.OsClient || '').trim() : '';
        if (!stored || String(stored.Id || '') != rowId || !target
            || (form.OsClient && String(form.OsClient).trim() != target)) {
            reloadRejected();
        } else {
            // 原生能力将刷新登记到实际提交后；后续回滚不刷新，读取的是提交后的权威配置。
            var result = V8.Method.ReloadOsClient(target, V8.DbTrans);
            if (!result || result.Code != 1) {
                V8.Result = { Code: 0, Msg: 'SaaS运行配置刷新登记失败，请按系统日志排查。' };
            }
        }
    } catch (error) {
        // 不把SQL、配置值和异常消息写入控制台或业务响应。
        reloadRejected();
    }
}
