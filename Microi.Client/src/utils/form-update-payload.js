// 只过滤表单引擎保留的日志参数，保留业务对象、权限上下文和版本备注。
export function projectFormUpdatePayload(data) {
    if (Array.isArray(data)) return data.map(projectFormUpdatePayload);
    if (!data || typeof data !== 'object') return data;
    let result = data;
    for (const key of Object.keys(data)) {
        const name = key.toLowerCase();
        if (name === '_datalog') {
            if (result === data) result = { ...data };
            delete result[key];
        } else if (name === '_activitydata' && data[key] && typeof data[key] === 'object') {
            const activity = data[key];
            if (!Object.keys(activity).some(kind => kind.toLowerCase() === 'datalog')) continue;
            if (result === data) result = { ...data };
            result[key] = Object.fromEntries(Object.entries(activity).filter(([kind]) => kind.toLowerCase() !== 'datalog'));
            if (!Object.keys(result[key]).length) delete result[key];
        } else if (name === '_formdata' || name === '_rowmodel') {
            const row = projectFormUpdatePayload(data[key]);
            if (row === data[key]) continue;
            if (result === data) result = { ...data };
            result[key] = row;
        }
    }
    return result;
}
