/**
 * 异步字段事件只能回写启动它的表单。FormSet 原方法依赖当前组件数据，若用户已切换
 * 记录，它会把旧查询结果写进新表单；绑定对象、记录和加载代次后保持正常事件链不变。
 */
export function createFormBoundSetter(host) {
    const form = host.FormDiyTableModel;
    const recordId = form?.Id;
    const generation = host._v8FormGeneration;
    return (fieldName, value, field) => {
        if (host._isDestroyed || host.FormDiyTableModel !== form || form?.Id !== recordId
            || host._v8FormGeneration !== generation) return false;
        return host.FormSet(fieldName, value, field);
    };
}
