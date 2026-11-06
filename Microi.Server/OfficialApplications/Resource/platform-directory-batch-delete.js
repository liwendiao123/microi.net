/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 所属官方应用：系统账号
 * ApiEngineKey：platform-directory-batch-delete
 * 此 Managed 接口由官方应用恢复；个性化请使用独立租户接口。
 */
/* Version: v1.0.0 */
// 系统目录的有界批量操作。可信宿主重读当前租户管理员身份；不接收 SQL 或任意表名。
var authorization = V8.Method.ManageSystemDirectory({ Domain: 'SysRole', Action: 'AuthorizeMcpRoleManagement' });
if (!authorization || authorization.Code !== 1) return authorization || { Code: 0, Msg: '无权管理系统目录。' };
var input = JSON.parse(JSON.stringify(V8.Param || {}));
var targets = {
  User: { table: 'sys_user', menu: '33441a33-de79-4e8a-ae65-b96175e1d334', engine: 'platform-sys-user-admin', action: 'DelSysUser', select: ['Id', 'Account', 'Level'] },
  Role: { table: 'sys_role', menu: '03e8ad12-e43f-49d0-81f9-6a4ee118b555', engine: 'platform-sys-role', action: 'DelSysRole', select: ['Id', 'Level'] },
  Job: { table: 'diy_job', menu: '01KRS6GSD5VSKHMPYNBN4D8A65', select: ['Id'] }
};
var kind = String(input.Kind || ''), target = Object.prototype.hasOwnProperty.call(targets, kind) ? targets[kind] : null;
if (!target || !Array.isArray(input.Ids) || input.Ids.length < 1 || input.Ids.length > 50)
  return { Code: 0, Msg: '请选择 1 至 50 条系统帐号、角色或岗位记录。' };
var ids = [], seen = {};
for (var i = 0; i < input.Ids.length; i++) {
  var id = input.Ids[i];
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || seen[id.toLowerCase()])
    return { Code: 0, Msg: '记录标识无效或重复。' };
  seen[id.toLowerCase()] = true; ids.push(id);
}
var rows = V8.FormEngine.GetTableData(target.table, {
  Ids: ids, _SelectFields: target.select, _PageSize: 50, _SysMenuId: target.menu
}, V8.DbTrans);
if (!rows || rows.Code !== 1) return rows || { Code: 0, Msg: '无法读取待删除记录。' };
if (!rows.Data || rows.Data.length !== ids.length) return { Code: 0, Msg: '部分记录不存在、已删除或不在权限范围，请刷新后重试。' };
for (var j = 0; j < rows.Data.length; j++) {
  var row = rows.Data[j];
  if ((kind === 'User' && (String(row.Id).toLowerCase() === String(V8.CurrentUser.Id).toLowerCase() || String(row.Account || '').toLowerCase() === 'admin'))
      || (kind !== 'Job' && Number(row.Level) >= 9999)
      || (kind === 'Role' && String(row.Id).toLowerCase() === '5db47859-35a3-411a-a1f7-99482e057d24'))
    return { Code: 0, Msg: '不能批量删除当前帐号、admin 或平台管理员角色/帐号。' };
}
if (input.DryRun === true) return { Code: 1, Data: { ValidatedCount: ids.length, DeletedCount: 0, DryRun: true } };
if (kind === 'Job') {
  var removed = V8.FormEngine.DelFormData(target.table, { Ids: ids, _SysMenuId: target.menu, _InvokeType: 'Client' }, V8.DbTrans);
  if (!removed || removed.Code !== 1) return removed || { Code: 0, Msg: '岗位删除失败。' };
  return { Code: 1, Data: { DeletedCount: ids.length, FailedCount: 0, Results: [] }, Msg: '已删除 ' + ids.length + ' 条岗位。' };
}
// 帐号/角色必须复用已有受信任目录动作：逐项关闭会话、刷新角色权限与运行租户 Hook。
// 这些旧动作独立提交，不谎称整批原子事务；保留明确逐项回执，不自动重试未知结果。
var results = [], deleted = 0;
for (var k = 0; k < ids.length; k++) {
  var result;
  try { result = V8.ApiEngine.Run(target.engine, { Action: target.action, Id: ids[k], _SysMenuId: target.menu }, V8.DbTrans); }
  catch (error) { result = { Code: 0, Msg: '本条操作未完成，请回读核实后再处理。' }; }
  var success = result && result.Code === 1;
  if (success) deleted++;
  results.push({ Id: ids[k], Code: success ? 1 : 0, Msg: success ? '' : String(result && result.Msg || '删除失败') });
}
return { Code: 1, Data: { DeletedCount: deleted, FailedCount: ids.length - deleted, Results: results },
  Msg: '已删除 ' + deleted + ' 条' + (deleted < ids.length ? '；' + (ids.length - deleted) + ' 条失败，请查看逐项结果。' : '。') };
