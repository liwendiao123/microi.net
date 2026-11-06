// 旧SaveBatch只保证AddList全部执行后才执行UptList。只有顺序完全等价时才附带兼容数组。
export function createChildSaveBatchPayload(operations) {
    let sawUpdate = false, equivalent = true;
    for (const item of operations) {
        if (item.Operation === 'Update') sawUpdate = true;
        else if (sawUpdate) equivalent = false;
    }
    return { OperationList: operations, ...(equivalent ? {
        AddList: operations.filter(item => item.Operation === 'Add').map(item => item.Param),
        UptList: operations.filter(item => item.Operation === 'Update').map(item => item.Param)
    } : {}) };
}

export function resolveChildSaveBatchResult(result, operations) {
    if (Number(result?.Code) !== 1) {
        if (/AddList.*UptList.*为空/.test(result?.Msg || '')) return { ...result, Msg: '当前后端尚不支持主表更新后新增子表的顺序事务，请升级后端；已保留全部输入。' };
        return result;
    }
    const first = operations[0];
    if (result.Data?.Id === first.Param.Id) return result;
    const adds = result.Data?.AddResults, updates = result.Data?.UptResults;
    const expectedAdds = operations.filter(item => item.Operation === 'Add').length;
    const expectedUpdates = operations.length - expectedAdds;
    const primary = first.Operation === 'Add' ? adds?.[0] : updates?.[0];
    if (!Array.isArray(adds) || !Array.isArray(updates) || adds.length !== expectedAdds || updates.length !== expectedUpdates || primary?.Id !== first.Param.Id)
        return { Code: 0, _AmbiguousSaveResult: true, Msg: '保存结果缺少完整主子回执，请核对当前记录后继续；未自动重放，已保留输入。' };
    return { ...result, Data: primary };
}
