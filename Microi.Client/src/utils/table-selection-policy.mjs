// 禁选只影响交互，提交时仍由服务端复核占用和权限；缺少占用字段时不能误当作空闲。
export function tableSelectionDisabled(row, field = '') {
    if (!field) return false;
    if (!row || !Object.hasOwn(row, field)) return true;
    const value = row[field];
    return value !== null && value !== undefined && value !== false && value !== 0
        && String(value).trim() !== '' && String(value).trim() !== '0';
}
