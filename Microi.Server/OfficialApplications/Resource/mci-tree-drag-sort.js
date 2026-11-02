/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：模块引擎
 * ApiEngineKey：mci-tree-drag-sort
 * 从可信吾码官方应用源安装、更新或重新安装“模块引擎”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: mci-tree-drag-sort
 * Version: v1.0.6
 * Function:
 * - 按模块和完整父记录权限处理树形及普通列表排序；Snapshot 不取写锁，Move 加锁校验快照，只写实际变化并保留表单事件及事务回滚。
 */

var request = JSON.parse(JSON.stringify(V8.Param || {}));
if (request.TestParam1 != null && !((typeof request.TestParam1 === 'string' && request.TestParam1.length <= 200) || (typeof request.TestParam1 === 'number' && isFinite(request.TestParam1)) || typeof request.TestParam1 === 'boolean')) return {Code:0,Msg:'调试参数格式无效。'};
var transport = ['ApiEngineKey','ApiAddress','OsClient','_InvokeType','_DeviceId','_Lang','TestParam1','_ClientIP','_RawBody','_HttpMethod','_ContentType','_RouteValues','_RequestMethod','_RequestPath','_RequestScheme','_RequestHost','_RequestPathBase'];
var allowed = ['Action','MenuId','MovedId','TargetId','Position','ExpectedSnapshot','TableChildAuth'];
for (var key in request) {
    if (transport.indexOf(key) >= 0) { delete request[key]; continue; }
    if (allowed.indexOf(key) < 0) return { Code:0, Msg:'不支持的请求字段：' + key };
}
var action = String(request.Action || 'Snapshot');
if (['Snapshot','Move'].indexOf(action) < 0) return { Code:0, Msg:'不支持的排序动作。' };
/** 普通列表使用已有 FormEngine 授权能力；身份固定取服务器，不另加控制器或客户专用原子。 */
async function resolveContext() {
    if (!V8.CurrentUser || !V8.CurrentUser.Id) return {Code:0,Msg:'请先登录。'};
    var menuId = String(request.MenuId || '');
    var menuResult = V8.FormEngine.GetFormData('sys_menu', {Id:menuId,_SelectFields:['Id','DiyTableId','TreeDragSortEnabled','TreeDragSortField','SqlWhere','SqlJoin','SelectApi']});
    if (menuResult.Code !== 1 || Number(menuResult.Data.TreeDragSortEnabled) !== 1) return {Code:0,Msg:'当前模块未开启拖动排序。'};
    var menu = JSON.parse(JSON.stringify(menuResult.Data));
    var tableResult = V8.FormEngine.GetFormData('diy_table',{Id:menu.DiyTableId,_SelectFields:['Id','Name','IsTree','DataBaseId']});
    if (tableResult.Code !== 1) return {Code:0,Msg:'模块绑定表不存在。'};
    var table = JSON.parse(JSON.stringify(tableResult.Data));
    if (table.IsTree === true || Number(table.IsTree) === 1) {
        var tree = JSON.parse(JSON.stringify(V8.Method.TreeMutationClientOperation({Action:'Context',MenuId:menuId})));
        if (tree.Code === 1) tree.Data.IsTree = true;
        return tree;
    }
    // 自定义查询可能是虚拟统计行，不能把它当物理记录持久化；扩展库不能借用基础库事务。
    if (menu.SelectApi || table.DataBaseId) return {Code:0,Msg:'自定义查询或扩展库暂不支持此排序入口。'};
    var child = request.TableChildAuth || null;
    if (child && (typeof child !== 'object' || Array.isArray(child))) return {Code:0,Msg:'子表上下文格式无效。'};
    if (!child && (menu.SqlWhere || menu.SqlJoin)) return {Code:0,Msg:'带查询范围的普通列表请在明确父记录的子表中排序。'};
    var fieldResult = V8.FormEngine.GetFormData('diy_field', {_Where:[['TableId','=',table.Id],['Name','=',menu.TreeDragSortField]],_SelectFields:['Name','Type','Readonly']});
    if (fieldResult.Code !== 1 || Number(fieldResult.Data.Readonly) === 1 || !/^(int|bigint|decimal\()/i.test(String(fieldResult.Data.Type || '')) || String(menu.TreeDragSortField).toLowerCase() === 'id') return {Code:0,Msg:'请选择有效且可编辑的数值排序字段。'};
    var listAuth = await V8.FormEngine.AuthorizeClientTableOperationAsync({OsClient:V8.OsClient,_CurrentUser:V8.CurrentUser,_InvokeType:'Client',_SysMenuId:menuId,FormEngineKey:table.Name,_TableChildAuth:child},'List');
    if (listAuth.Code !== 1) return listAuth;
    var scopeField = '', scopeValue = '';
    if (child) {
        // List 授权已逐层核验父表、字段、菜单、父行和外键；外键名仍从权威字段配置读取。
        var relationResult = V8.FormEngine.GetFormData('diy_field',{Id:child.ParentFieldId,_SelectFields:['Config','Readonly']});
        if (relationResult.Code !== 1 || Number(relationResult.Data.Readonly) === 1) return {Code:0,Msg:'当前子表为只读或关系配置无效。'};
        var config = typeof relationResult.Data.Config === 'string' ? JSON.parse(relationResult.Data.Config) : relationResult.Data.Config;
        if (!config || String(config.TableChildTableId) !== String(table.Id) || String(config.TableChildSysMenuId) !== menuId) return {Code:0,Msg:'子表关系与当前模块不匹配。'};
        scopeField = String(config.TableChildFkFieldName || ''); scopeValue = String(child.ParentValue || '');
        if (!scopeField || !scopeValue || scopeValue.length > 255) return {Code:0,Msg:'请先保存父记录再排序。'};
        if (scopeField.toLowerCase() === String(menu.TreeDragSortField).toLowerCase()) return {Code:0,Msg:'外键不能用作排序字段。'};
    }
    return {Code:1,Data:{IsTree:false,TableName:table.Name,SortField:menu.TreeDragSortField,ParentField:'',AncestorField:'',HasChildrenField:'',ScopeField:scopeField,ScopeValue:scopeValue,DbType:String(V8.OsClientModel.DbType || '')}};
}
var contextResult = await resolveContext();
if (contextResult.Code !== 1) return contextResult;
var context = JSON.parse(JSON.stringify(contextResult.Data));
var names = ['Id',context.SortField];
if (context.ParentField) names.push(context.ParentField);
if (context.ScopeField) names.push(context.ScopeField);
if (context.AncestorField) names.push(context.AncestorField);
if (context.HasChildrenField) names.push(context.HasChildrenField);
var kind = String(context.DbType || '').toLowerCase();
/** 标识符只接受可信模块原子返回的真实元数据，不接受请求字段。 */
function quote(name) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(name)) throw new Error('字段标识不合法。');
    return kind === 'sqlserver' ? '['+name+']' : kind === 'mysql' ? '`'+name+'`' : '"'+name+'"';
}
var sql = 'SELECT '+(kind === 'sqlserver' ? 'TOP 20001 ' : '')+names.map(quote).join(',')+' FROM '+quote(context.TableName);
// Snapshot 是短暂的乐观版本读取，不能因为其它事务更新某行而等待整表写锁。
// Move 保留锁定读和快照比较，避免并发覆盖；子表只锁当前父记录下的真实行。
if (kind === 'sqlserver' && action === 'Move') sql += ' WITH (UPDLOCK,HOLDLOCK)';
sql += ' WHERE '+((kind === 'oracle' || kind === 'dameng') ? 'ROWNUM <= 20001 AND ' : '')+'('+quote('IsDeleted')+'=0 OR '+quote('IsDeleted')+' IS NULL)';
if (context.ScopeField) sql += ' AND '+quote(context.ScopeField)+'=@scope';
sql += ' ORDER BY '+quote('Id');
if (kind === 'mysql' || kind === 'postgresql' || kind === 'kingbase') sql += ' LIMIT 20001';
else if (['oracle','dameng','sqlserver'].indexOf(kind) < 0) return {Code:0,Msg:'当前数据库类型尚不支持安全排序。'};
if (action === 'Move' && kind !== 'sqlserver') sql += ' FOR UPDATE';
var query = V8.DbTrans.FromSql(sql);
if (context.ScopeField) query = query.AddInParameter('@scope',context.ScopeValue);
var rows = JSON.parse(JSON.stringify(query.ToArray()));
if (rows.length > 20000) return {Code:0,Msg:'当前树超过20000条，请先按独立树模块拆分后排序。'};
/** 生成确定性快照，防止旧页面覆盖其他用户的调整。 */
function fingerprint(list) {
    return V8.EncryptHelper.Sha256Hex(JSON.stringify(list.map(function(row) { return names.map(function(name) {return row[name] === undefined ? null : row[name];}); })));
}
var snapshot = fingerprint(rows);
if (action === 'Snapshot') return {Code:1,Data:{Snapshot:snapshot}};
if (typeof request.ExpectedSnapshot !== 'string' || request.ExpectedSnapshot !== snapshot) return {Code:0,Msg:'树数据已发生变化，请刷新后重新拖动。',DataAppend:{ReasonCode:'TREE_SNAPSHOT_CONFLICT'}};
var movedId = String(request.MovedId || ''), targetId = String(request.TargetId || ''), position = String(request.Position || '');
if ((context.IsTree ? ['Before','After','Inside','Root'] : ['Before','After']).indexOf(position) < 0) return {Code:0,Msg:'请选择有效的放置位置。'};
var byId = {}, children = {};
/** 将旧库中的 null、空字符串统一为根节点键，仅用于排序分组。 */
function parentId(row) { if (!context.IsTree) return ''; var value = String(row[context.ParentField] || ''); return value === '0' || value === '00000000-0000-0000-0000-000000000000' ? '' : value; }
rows.forEach(function(row) {
    byId[String(row.Id)] = row;
    var parent = parentId(row); if (!children[parent]) children[parent] = []; children[parent].push(row);
});
var moved = byId[movedId], target = byId[targetId];
if (!moved || (position !== 'Root' && !target)) return {Code:0,Msg:'待移动记录或目标记录不存在，请刷新列表。'};
if (movedId === targetId) return {Code:0,Msg:'不能把节点拖动到自身。'};
var oldParent = parentId(moved), newParent = position === 'Root' ? '' : position === 'Inside' ? targetId : parentId(target);
var current = newParent, visited = {};
while (current) {
    if (current === movedId) return {Code:0,Msg:'不能移入自身或自己的子级。'};
    if (visited[current]) return {Code:0,Msg:'现有树存在循环，请先修复父级关系。'};
    visited[current] = true; if (!byId[current]) return {Code:0,Msg:'父级关系不完整，请先修复。'}; current = parentId(byId[current]);
}
/** 原顺序以排序字段和Id稳定排序，确保所有兄弟节点按10、20、30统一重排。 */
function ordered(parent) {
    return (children[parent] || []).filter(function(row) {return String(row.Id) !== movedId;}).sort(function(a,b) {
        var gap = Number(a[context.SortField] || 0)-Number(b[context.SortField] || 0);
        return gap || (String(a.Id) < String(b.Id) ? -1 : String(a.Id) > String(b.Id) ? 1 : 0);
    });
}
var destination = ordered(newParent), index = destination.length;
if (position === 'Before' || position === 'After') {
    index = destination.findIndex(function(row) {return String(row.Id) === targetId;});
    if (index < 0) return {Code:0,Msg:'目标记录不属于当前父级。'};
    if (position === 'After') index++;
}
destination.splice(index,0,moved);
var changes = {};
/** 合并每个受影响行的白名单变更，同一行只写一次。 */
function change(id,key,value) { if (String(byId[id][key] == null ? '' : byId[id][key]) === String(value == null ? '' : value)) return; if (!changes[id]) changes[id] = {Id:id}; changes[id][key] = value; }
if (oldParent !== newParent) change(movedId,context.ParentField,newParent);
var affected = oldParent === newParent ? [newParent] : [oldParent,newParent];
affected.forEach(function(parent) {
    var siblings = parent === newParent ? destination : ordered(parent);
    siblings.forEach(function(row,i) {change(String(row.Id),context.SortField,(i+1)*10);});
    if (context.HasChildrenField && parent && byId[parent] && Number(byId[parent][context.HasChildrenField] || 0) !== (siblings.length ? 1 : 0)) change(parent,context.HasChildrenField,siblings.length ? 1 : 0);
});
if (context.AncestorField && oldParent !== newParent) {
    var prefix = [], ancestor = newParent;
    while (ancestor) {prefix.unshift(ancestor);ancestor = parentId(byId[ancestor]);}
    var queue = [{Id:movedId,Ancestors:prefix}], walked = {};
    for (var q=0;q<queue.length;q++) {
        var node = queue[q];if (walked[node.Id]) return {Code:0,Msg:'子级关系存在循环，已停止排序。'};walked[node.Id]=true;
        change(node.Id,context.AncestorField,node.Ancestors.join(','));
        (children[node.Id] || []).forEach(function(child) {queue.push({Id:String(child.Id),Ancestors:node.Ancestors.concat(node.Id)});});
    }
}
var updates = Object.keys(changes).map(function(id) {return changes[id];});
var result = {Code:1};
if (updates.length && context.IsTree) result = V8.Method.TreeMutationClientOperation({Action:'WriteRows',MenuId:request.MenuId,Rows:updates,PlacementIds:[movedId,targetId,newParent].filter(Boolean)});
else if (updates.length) {
    // 先核验每个受影响行的 Edit；全部通过后才进入原生更新及事件，共享外层事务保证失败整批回滚。
    for (var ai=0;ai<updates.length;ai++) {
        var editAuth = await V8.FormEngine.AuthorizeClientTableOperationAsync({OsClient:V8.OsClient,_CurrentUser:V8.CurrentUser,_InvokeType:'Client',_SysMenuId:request.MenuId,FormEngineKey:context.TableName,Id:updates[ai].Id,_TableChildAuth:request.TableChildAuth || null},'Edit');
        if (editAuth.Code !== 1) return editAuth;
    }
    for (var ui=0;ui<updates.length;ui++) {
        var update = updates[ui]; update._InvokeType = 'Client'; update._SysMenuId = request.MenuId;
        update._TableChildAuth = request.TableChildAuth || null;
        result = V8.FormEngine.UptFormData(context.TableName,update,V8.DbTrans);
        delete update._InvokeType; delete update._SysMenuId; delete update._TableChildAuth;
        if (result.Code !== 1) return result;
    }
}
if (result.Code !== 1) return result;
updates.forEach(function(update) {Object.keys(update).forEach(function(name) {byId[update.Id][name]=update[name];});});
return {Code:1,Msg:'排序已保存。',Data:{UpdatedRows:updates.length,Snapshot:fingerprint(rows),ParentId:newParent}};
