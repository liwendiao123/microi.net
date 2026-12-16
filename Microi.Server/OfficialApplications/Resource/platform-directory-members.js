/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 所属官方应用：SaaS引擎
 * ApiEngineKey：platform-directory-members
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 从可信吾码官方应用源安装、更新或重新安装“SaaS引擎”，都会以官方源码恢复此 Managed 接口。
 * 个性化请使用独立租户接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-directory-members
 * Version: v1.0.2
 * Function:
 * - 在角色和部门中分页选择人员，增量维护角色、主部门和兼职部门。
 */

var access = V8.Method.ManageSystemDirectory({ Domain: 'SysRole', Action: 'AuthorizeMcpRoleManagement' });
if (!access || access.Code !== 1) return { Code: 0, Msg: '请使用当前租户的系统管理员账号管理成员。' };
var request = JSON.parse(JSON.stringify(V8.Param || {}));
var role = request.Kind === 'Role', action = request.Action, targetId = request.TargetId;
function validId(id) {
    return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}
function fail(message) { return { Code: 0, Msg: message }; }
if ((!role && request.Kind !== 'Department') || !validId(targetId)) return fail('请选择已经保存的角色或部门。');
if (['List', 'Add', 'Remove', 'SetPrimary'].indexOf(action) < 0 || role && action === 'SetPrimary')
    return fail('不支持的成员操作。');

var userMenu = '33441a33-de79-4e8a-ae65-b96175e1d334';
var targetTable = role ? 'sys_role' : 'sys_dept';
var targetFields = role ? ['Id', 'Name', 'Level', 'TenantId'] : ['Id', 'Name', 'Code', 'ParentId', 'State', 'TenantId'];
var userFields = ['Id', 'Name', 'Account', 'TenantId', 'DeptId', 'DeptName', 'DeptIds', 'RoleIds', 'Level'];
function values(raw) {
    if (raw == null || raw === '') return [];
    var rows = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(rows)) throw new Error('现有成员格式异常，请先在系统账号中核对。');
    return rows;
}
function memberId(item) {
    // 历史角色可为字符串或对象。部门级联路径只以末级作为兼职部门。
    if (Array.isArray(item)) item = item[item.length - 1];
    var id = item && typeof item === 'object' ? item.Id : item;
    if (!validId(id)) throw new Error('已有成员标识异常，请先核对系统账号。');
    return id;
}
function relation(row) {
    if (!role && row.DeptId === targetId) return 'Primary';
    return values(role ? row.RoleIds : row.DeptIds).some(function (v) { return memberId(v) === targetId; })
        ? (role ? 'Role' : 'Secondary') : '';
}
function canChange(row) {
    return String(row.Account || '').toLowerCase() !== 'admin' && Number(row.Level || 0) < 9999 &&
        row.Id !== V8.CurrentUser.Id;
}
function getTarget(id) {
    var response = V8.FormEngine.GetFormData(targetTable, { Id: id, _SelectFields: targetFields }, V8.DbTrans);
    return response && response.Code === 1 ? response.Data : null;
}
var target = getTarget(targetId);
if (!target || target.Id !== targetId) return fail('角色或部门不存在，请刷新。');
if (role && Number(target.Level) >= 9999) return fail('平台管理员角色请通过系统账号单独管理。');
if (!role && Number(target.State) !== 1 && action !== 'Remove' && action !== 'List') return fail('停用的部门不能新增成员。');

if (action === 'List') {
    var keyword = String(request.Keyword || '').trim().slice(0, 80);
    var where = target.TenantId ? [['TenantId', '=', target.TenantId]] : [];
    if (keyword) {
        where.push(['AND', '(', 'Name', 'Like', keyword], ['OR', 'Account', 'Like', keyword, ')']);
    }
    var filter = request.FilterDeptId || '';
    if (filter) {
        if (!validId(filter)) return fail('部门标识无效，请重新选择。');
        // 和系统账号使用同一个授权树快照。只信任服务端返回的后代，客户传入的范围和菜单一律忽略。
        var reply = V8.ApiEngine.Run('platform-left-tree-scope', { SysMenuId: userMenu, SelectedId: filter });
        var scope = reply && reply.Code === 1 && JSON.parse(JSON.stringify(reply.Data || {}));
        if (!scope || scope.Protocol !== 'LeftTreeScope/1' || scope.MenuId !== userMenu || scope.SelectedId !== filter ||
            scope.RightField !== 'DeptId' || !scope.IncludeDescendants || !Array.isArray(scope.Values) ||
            scope.Values.indexOf(filter) < 0 || !scope.Values.every(validId)) return fail('部门范围不可用，请刷新系统账号的组织树配置。');
        // 主部门与兼职路径并集必须整体和人员关键词、租户取交集，先筛选再计数及分页。
        where.push(['AND', '(', 'DeptId', 'In', scope.Values]);
        scope.Values.forEach(function (id, index) {
            var clause = ['OR', 'DeptIds', 'Like', JSON.stringify(id)];
            if (index === scope.Values.length - 1) clause.push(')');
            where.push(clause);
        });
    }
    var page = Math.max(1, parseInt(request.Page, 10) || 1);
    var size = Math.min(100, Math.max(1, parseInt(request.Size, 10) || 50));
    var list = V8.FormEngine.GetTableData('sys_user', {
        _SysMenuId: userMenu, _Where: where, _PageIndex: page, _PageSize: size,
        _OrderBy: 'Id', _OrderByType: 'ASC', _SelectFields: userFields
    });
    if (!list || list.Code !== 1) return fail('人员目录读取失败。');
    var people = JSON.parse(JSON.stringify(list.Data || [])).map(function (row) {
        return { Id: row.Id, Name: row.Name, Account: row.Account, DeptId: row.DeptId, DeptName: row.DeptName,
            Relation: relation(row), CanChange: canChange(row) };
    });
    return { Code: 1, Data: people, DataCount: list.DataCount, DataAppend: { TargetName: target.Name, FilterDeptId: filter } };
}

var selected = request.Users;
if (!Array.isArray(selected) || !selected.length || selected.length > 100) return fail('每批请选择 1 至 100 人。');
var byId = Object.create(null), ids = [];
for (var i = 0; i < selected.length; i++) {
    var entry = selected[i];
    if (!entry || !validId(entry.Id) || byId[entry.Id]) return fail('人员标识无效或重复。');
    byId[entry.Id] = entry;
    ids.push(entry.Id);
}
ids.sort();
// 先锁定本批账号，重读最新关联再合并。表列均固定，所有人员标识均为绑定参数。
var db = String((V8.OsClientModel || {}).DbType || (V8.OsClientModel || {}).OsClientDbType || 'MySql').toLowerCase();
if (['mysql','sqlserver','postgresql','kingbase','oracle','dameng'].indexOf(db) < 0) return fail('当前数据库暂不支持成员批量更新。');
function quoted(name) {
    return db === 'mysql' ? String.fromCharCode(96) + name + String.fromCharCode(96)
        : db === 'sqlserver' ? '[' + name + ']' : '"' + name + '"';
}
var sql = 'SELECT ' + userFields.map(quoted).join(',') + ' FROM ' + quoted('sys_user') +
    (db === 'sqlserver' ? ' WITH (UPDLOCK,HOLDLOCK)' : '') + ' WHERE ' + quoted('Id') +
    ' IN (' + ids.map(function (_, index) { return '@user' + index; }).join(',') + ') AND ' +
    quoted('IsDeleted') + '=0 ORDER BY ' + quoted('Id') + (db === 'sqlserver' ? '' : ' FOR UPDATE');
var query = V8.DbTrans.FromSql(sql);
ids.forEach(function (id, index) { query.AddInParameter('@user' + index, id); });
var rows = JSON.parse(JSON.stringify(query.ToArray()));
if (rows.length !== ids.length) return fail('有账号已删除或无法访问，请刷新人员列表。');

var path = [targetId], parent = target;
if (!role && action === 'Add') {
    while (parent.ParentId && !/^[0-]+$/.test(parent.ParentId)) {
        if (path.indexOf(parent.ParentId) >= 0) return fail('组织机构存在循环，请先检查部门层级。');
        parent = getTarget(parent.ParentId);
        if (!parent) return fail('上级部门不可用，请先检查部门层级。');
        path.unshift(parent.Id);
    }
}
var edits = [], roleIds = Object.create(null);
for (var j = 0; j < rows.length; j++) {
    var row = rows[j], original = byId[row.Id];
    if (!original || !canChange(row) || (target.TenantId && target.TenantId !== row.TenantId))
        return fail('所选人员包含受保护账号或超出组织范围的账号。');
    var existing = relation(row);
    if ((action === 'Add' && existing) || (action === 'Remove' && !existing) ||
        (action === 'SetPrimary' && existing === 'Primary')) continue;
    if (action === 'Remove' && existing === 'Primary') return fail('请先为该人员指定新的主部门。');
    var edit = { Id: row.Id, _SysMenuId: userMenu, _InvokeType: 'Client' };
    if (role) {
        var assigned = values(row.RoleIds).map(memberId).filter(function (id) { return id !== targetId; });
        if (action === 'Add') assigned.push(targetId);
        assigned.forEach(function (id) { roleIds[id] = true; });
        edit.RoleIds = assigned;
    } else {
        var secondary = values(row.DeptIds).filter(function (dept) { return memberId(dept) !== targetId; });
        if (action === 'SetPrimary' || (action === 'Add' && !row.DeptId)) {
            if (String(original.DeptId || '') !== String(row.DeptId || '')) return fail('人员主部门已变化，请刷新后重新选择。');
            edit.DeptId = targetId;
            edit.DeptName = target.Name;
            edit.DeptCode = target.Code || '';
        } else if (action === 'Add') secondary.push(path);
        edit.DeptIds = JSON.stringify(secondary);
    }
    edits.push(edit);
}

// 角色名称和级别始终来自当前库。批量回查，避免按每个账号查询整个角色目录。
if (role && edits.length) {
    var catalog = Object.create(null), roleKeys = Object.keys(roleIds);
    for (var offset = 0; offset < roleKeys.length; offset += 100) {
        var part = roleKeys.slice(offset, offset + 100);
        var roles = V8.FormEngine.GetTableData('sys_role', {
            Ids: part, _SelectFields: ['Id', 'Name', 'Level'], _PageSize: 100
        }, V8.DbTrans);
        if (!roles || roles.Code !== 1 || roles.Data.length !== part.length) return fail('部分角色已失效，请刷新后重试。');
        JSON.parse(JSON.stringify(roles.Data)).forEach(function (item) {
            catalog[item.Id] = { Id: item.Id, Name: item.Name, Level: Number(item.Level || 0) };
        });
    }
    for (var k = 0; k < edits.length; k++) {
        var rolesForUser = edits[k].RoleIds.map(function (id) { return catalog[id]; });
        if (rolesForUser.some(function (item) { return !item || item.Level >= 9999; })) return fail('包含无效或受保护的角色。');
        edits[k].Level = rolesForUser.reduce(function (level, item) { return Math.max(level, item.Level); }, 0);
        edits[k].RoleIds = JSON.stringify(rolesForUser);
    }
}
if (request.DryRun === true) return { Code: 1, Data: { Changed: edits.length, DryRun: true } };
// 普通账号表单事件负责提交后的会话刷新，任何一项失败均由接口事务回滚本批。
for (var n = 0; n < edits.length; n++) {
    var result = V8.FormEngine.UptFormData('sys_user', edits[n], V8.DbTrans);
    if (!result || result.Code !== 1) return fail('人员更新失败，本批已停止。' + String(result && result.Msg || ''));
}
return { Code: 1, Data: { Changed: edits.length, Unchanged: ids.length - edits.length } };
