// ATOMIC_PASSWORD_STATE_COLUMNS_V1：鉴权把半配置视为失败，两个状态列必须一次DDL可见。
// 该计划只接受责任包已经声明的可空整数列，不改账号行、不启用策略、不放宽鉴权。
function planAtomicPasswordStateColumns(tableName, columns, targetColumns, quote, definition, isSqlServer, isOracle) {
    if (String(tableName).toLowerCase() !== 'sys_user') return null;
    var names = ['PwdRevision', 'PwdChangeRequired'];
    var selected = [];
    for (var n = 0; n < names.length; n++) {
        var matches = (columns || []).filter(function (c) { return String(c.COLUMN_NAME || c.ColumnName || c.Name).toLowerCase() === names[n].toLowerCase(); });
        selected.push(matches);
    }
    if (!selected[0].length && !selected[1].length) return null;
    if (selected[0].length !== 1 || selected[1].length !== 1) throw new Error('FirstPasswordStatePackagePairRequired');
    var missing = [], definitions = [];
    for (var i = 0; i < names.length; i++) {
        var source = selected[i][0];
        var type = String(source.COLUMN_TYPE || source.ColumnType || source.Type || '').toLowerCase();
        var defaultValue = source.COLUMN_DEFAULT;
        if (!/^int(?:\(11\))?$/.test(type) || String(source.IS_NULLABLE).toUpperCase() !== 'YES'
            || (defaultValue !== null && defaultValue !== undefined && !(i === 1 && String(defaultValue) === '0')))
            throw new Error('FirstPasswordStatePackageColumnInvalid');
        if (!targetColumns[names[i].toLowerCase()]) {
            var text = definition(source, false);
            if (!text) throw new Error('FirstPasswordStatePackageDefinitionInvalid');
            missing.push(names[i]); definitions.push(text);
        }
    }
    if (!missing.length) return null;
    var prefix = 'ALTER TABLE ' + quote(tableName);
    var sql = isOracle ? prefix + ' ADD (' + definitions.join(', ') + ')'
        : isSqlServer ? prefix + ' ADD ' + definitions.join(', ')
        : prefix + ' ADD COLUMN ' + definitions.join(', ADD COLUMN ');
    return { Sql: sql, Names: missing };
}
