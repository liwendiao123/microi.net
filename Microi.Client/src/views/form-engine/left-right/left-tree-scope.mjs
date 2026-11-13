// 后代范围来自已登录的固定 Managed 动作；返回值只作筛选，右表权限仍由服务端原 Client 管线校验。
export function loadsDescendants(config) { return config?.RightLoadDescendants === true || config?.RightLoadDescendants === 1; }

export async function loadLeftTreeScope(config, node, menuId, post) {
    if (!loadsDescendants(config)) return null; // 未安装/空值/false 都保持旧单节点，不产生新请求。
    const reply = await post('/apiengine/platform-left-tree-scope', { SysMenuId: menuId, SelectedId: node.Id });
    const scope = reply?.Data;
    if (reply?.Code !== 1 || scope?.Protocol !== 'LeftTreeScope/1' || scope.MenuId !== menuId
        || scope.SelectedId !== node.Id || scope.ConfigId !== config.Id || scope.IncludeDescendants !== true
        || scope.RightField !== config.ZibiaoGLZD || scope.Comparison !== config.GuanlianPPLJ
        || !Array.isArray(scope.Values) || scope.Values.length < 1 || scope.Values.length > 10000
        || scope.Values.some(value => typeof value !== 'string' || !value.trim() || value.length > 200)
        || new Set(scope.Values).size !== scope.Values.length)
        throw new Error(reply?.Msg || '树范围返回不完整或与当前菜单不符，请刷新后重试。');
    const values = Object.freeze([...scope.Values]);
    let where;
    if (scope.Comparison === '=') where = [{ Name: scope.RightField, Type: 'In', Value: JSON.stringify(values) }];
    else if (scope.Comparison.toLowerCase() === 'like') where = values.map((value, index) => ({
        Name: scope.RightField, Type: 'Like', Value: value, AndOr: index === 0 ? 'AND' : 'OR',
        GroupStart: index === 0, GroupEnd: index === values.length - 1
    }));
    else throw new Error('后代筛选不支持此关联操作符。');
    return Object.freeze({ ...scope, Values: values, where });
}

export function nodeScopeWhere(scope, nodeResult) {
    if (!scope) return nodeResult?.PropsWhere;
    if (!nodeResult) return scope.where;
    // 自定义复合关系必须显式消费 TreeScope，不能静默沿用只包含单节点的旧事件。
    if (nodeResult.TreeScopeApplied !== true || !Array.isArray(nodeResult.PropsWhere))
        throw new Error('节点事件尚未适配后代范围，请管理员更新页面配置。');
    return JSON.parse(JSON.stringify(nodeResult.PropsWhere));
}
