export function tableSelectionFieldNames(fields) {
    return (Array.isArray(fields) ? fields : [fields])
        .filter(field => typeof field === 'string' && field.trim())
        .map(field => field.trim());
}

// 字段缺失时无法确认空闲，提交时仍由服务端复核占用和权限。
export function tableSelectionDisabled(row, fields = '') {
    const keys = Object.keys(row || {});
    return tableSelectionFieldNames(fields).some(field => {
        const key = keys.includes(field) ? field : keys.find(name => name.toLowerCase() === field.toLowerCase());
        if (!key) return true;
        const value = row[key];
        const text = String(value ?? '').trim();
        return value !== false && text !== '' && text !== '0';
    });
}
