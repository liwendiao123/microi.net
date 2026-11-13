var scope = V8.TreeScope;
var ids = scope ? scope.Values : [String(V8.Form.Id || '')];
if (!Array.isArray(ids) || !ids.length || ids.some(function (id) { return typeof id !== 'string' || !id; }))
    throw new Error('组织树范围不完整，请刷新后重试。');
V8.Result = { TreeScopeApplied: !!scope, PropsWhere: ids.map(function (id, index) { return {
    Name: 'DeptIds', Type: 'Like', Value: JSON.stringify(id), AndOr: index === 0 ? 'AND' : 'OR',
    GroupStart: index === 0, GroupEnd: index === ids.length - 1
}; }) };
