/*
 * V8 Event
 * TableKey: sys_user
 * EventType: SubmitBeforeServerV8
 * Version: v1.0.2
 * Function:
 * - 系统账号新增与重置密码统一执行租户动态策略、可信哈希及首次改密状态，在原表单写事务中保存；不接受客户端预编码密码或状态字段。
 */

if (V8.FormSubmitAction === 'Delete') {
    return { Code: 1 };
}
// 密码策略、不可伪造的凭据状态和哈希由可信宿主在原表单事务中统一维护。
if (typeof V8.Method.PrepareSysUserFormPassword !== 'function') {
    return { Code: 0, Msg: '系统账号密码策略需先升级正式后端至9.0.5。' };
}
return V8.Method.PrepareSysUserFormPassword();
