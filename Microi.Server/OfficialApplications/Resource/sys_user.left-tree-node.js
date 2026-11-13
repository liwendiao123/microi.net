var scope = V8.TreeScope;
var ids = scope ? scope.Values : [String(V8.Form.Id || '')];
if (!Array.isArray(ids) || !ids.length || ids.some(function (id) { return typeof id !== 'string' || !id; }))
    throw new Error('组织树范围不完整，请刷新后重试。');
V8.Result = { TreeScopeApplied: !!scope, PropsWhere: [
    { Name: 'DeptId', Type: 'In', Value: JSON.stringify(ids), GroupStart: true }
].concat(ids.map(function (id, index) { return {
    AndOr: 'OR', Name: 'DeptIds', Type: 'Like', Value: JSON.stringify(id), GroupEnd: index === ids.length - 1
}; })) };
