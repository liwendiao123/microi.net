async function accountDepartmentTree(V8) {
    var f = V8.Form || {}, page = Math.max(1, parseInt(f._PageIndex || 1, 10) || 1);
    var size = Math.min(100, Math.max(1, parseInt(f._PageSize || 20, 10) || 20));
    var keyword = String(f.inputText || '').trim().slice(0, 100).toLocaleLowerCase();
    var optionReply = await V8.ApiEngine.Run('platform-account-directory-tree-options', {});
    if (!optionReply || optionReply.Code !== 1) { V8.Result = optionReply || { Code: 0, Msg: '组织树个性化规则读取失败。' }; return; }
    var options = optionReply.Data || {}, excluded = new Set(options.ExcludedNodeIds || []);
    var rows = [], expected, request = 1, where = options.IncludeInactive === true ? [] : [['State', '=', 1]];
    // 树接口在部门数超过阈值时会自动懒加载。这里需要完整快照，按同一左菜单权限分页读取平铺节点。
    for (;;) {
        var result = await V8.FormEngine.GetTableData('sys_dept', {
            _SysMenuId: '03ef7890-35a8-4428-86ba-0622a0f1c0a3', _SelectFields: ['Id', 'ParentId', 'Name', 'Code', 'Sort'],
            _Where: where, _OrderBy:'Sort',_OrderByType:'ASC', _OrderBys: { Sort: 'ASC', Id: 'ASC' }, _PageIndex: request, _PageSize: 100
        });
        if (!result || result.Code !== 1) { V8.Result = result || { Code: 0, Msg: '部门目录读取失败。' }; return; }
        var count = Number(result.DataCount);
        if (!Array.isArray(result.Data) || result.DataCount === null || result.DataCount === undefined || !Number.isInteger(count)
            || count < 0 || count > 10000 || (expected !== undefined && expected !== count)) throw new Error('部门目录分页发生变化，请刷新重试。');
        expected = count;
        if (result.Data.length > 100 || rows.length + result.Data.length > expected) throw new Error('部门目录未完整加载。');
        rows.push.apply(rows, result.Data);
        if (rows.length === expected) break;
        if (result.Data.length !== 100 || ++request > 100) throw new Error('部门目录未完整加载。');
    }
    var roots = [], childrenByParent = new Map(), known = new Set();
    rows.forEach(function (row) {
        if (!row || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(String(row.Id || ''))
            || known.has(row.Id) || !Object.prototype.hasOwnProperty.call(row, 'ParentId')) throw new Error('部门目录结构异常。');
        known.add(row.Id);
        var parent = String(row.ParentId == null ? '' : row.ParentId).trim();
        if (!parent || parent === '00000000-0000-0000-0000-000000000000' || parent === '00000000000000000000000000') {
            roots.push(row);
            return;
        }
        if (!childrenByParent.has(parent)) childrenByParent.set(parent, []);
        childrenByParent.get(parent).push(row);
    });
    // 沿用原生树的根节点规则。不可见父节点下的部门不会被提升为根节点。
    function visit(node, depth) {
        if (depth > 128) throw new Error('部门目录结构异常。');
        var children = childrenByParent.get(String(node.Id)) || [];
        var copy = Object.assign({}, node), ids = [String(node.Id)];
        copy._Child = children.map(function (child) { var next = visit(child, depth + 1); ids = ids.concat(next.ids); return next.node; });
        // 兼容存量读取此呈现属性的事件；真正授权范围仍以服务端 TreeScope 为准。
        copy.AccountDeptScopeIdsJson = JSON.stringify(ids.slice().sort());
        return { node: copy, ids: ids };
    }
    function search(node, ancestorMatch) {
        if (excluded.has(String(node.Id))) return null;
        var matches = ancestorMatch || !keyword || String(node.Name || '').toLocaleLowerCase().indexOf(keyword) >= 0;
        var children = node._Child.map(function (child) { return search(child, matches); }).filter(Boolean);
        return matches || children.length ? Object.assign({}, node, { _Child: children }) : null;
    }
    var complete = roots.map(function (node) { return visit(node, 0).node; });
    var filtered = complete.map(function (node) { return search(node, false); }).filter(Boolean);
    V8.Result = { Code: 1, Data: filtered.slice((page - 1) * size, page * size), DataCount: filtered.length };
}
await accountDepartmentTree(V8);
