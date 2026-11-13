import { createHash } from 'node:crypto';
import { FORM_PRESENTATION_METADATA, tableAlignValue } from './form-presentation.js';
// 原生 Node ESM 与打包器共用标准 JSON 导入，不能只在 tsx 下通过而让编译产物启动失败。
import catalog from './form-component-catalog.generated.json' with { type: 'json' };
const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const val = (value, key) => value[key] ?? value[key[0].toUpperCase() + key.slice(1)];
export const DATE_TIME_TYPES = ['date', 'datetime', 'datetime_HHmm', 'datetime_HH', 'HH:mm', 'HH:mm:ss', 'month', 'week', 'year', 'dates', 'months', 'years', 'MM-dd'];
export const DATE_VALUE_KINDS = { date: 'date', datetime: 'datetime', time: 'HH:mm', monthDay: 'MM-dd', month: 'month', year: 'year' };
export const FORM_COMPONENTS = catalog.components.map(entry => entry.component);
const protectedNames = new Set(['id', 'osclient', 'isdeleted', 'createtime', 'updatetime', 'userid', 'username', '__proto__', 'prototype', 'constructor']);
export function formComponentCatalog(component) {
    const components = component ? catalog.components.filter(entry => entry.component.toLowerCase() === component.toLowerCase()) : catalog.components;
    if (!components.length)
        throw new Error('未知控件，请先查询当前控件目录。');
    return {
        schemaVersion: catalog.schemaVersion,
        sourceHashFormat: catalog.sourceHashFormat,
        sourceHash: createHash('sha256').update(JSON.stringify(catalog.sources)).digest('hex'),
        boundary: catalog.boundary,
        dateTimeTypes: DATE_TIME_TYPES,
        metadataProperties: FORM_PRESENTATION_METADATA,
        components: component ? components : components.map(entry => ({ component: entry.component, label: entry.label, configPathCount: entry.configPaths.length })),
        ...(component ? { sources: Object.fromEntries(components.flatMap(entry => entry.sourceFiles).map(file => [file, catalog.sources[file]])) } : {}),
    };
}
export function parseFieldConfig(value) {
    if (value === undefined || value === null || value === '')
        return {};
    let parsed = value;
    if (typeof value === 'string') {
        try {
            parsed = JSON.parse(value);
        }
        catch {
            throw new Error('Config 必须是合法 JSON 对象');
        }
    }
    if (!record(parsed))
        throw new Error('Config 必须是 JSON 对象，不能是数组或标量');
    function safe(item) {
        if (!item || typeof item !== 'object')
            return;
        for (const [key, value] of Object.entries(item)) {
            if (['__proto__', 'constructor', 'prototype'].includes(key))
                throw new Error('Config 包含禁止的对象属性');
            safe(value);
        }
    }
    safe(parsed);
    return structuredClone(parsed);
}
/** 静态检查只约束可证明错误的配置；基于字段名称的推断只告警，避免擅改存量业务类型。 */
export function validateFieldQuality(field, fields, depth = 0) {
    const errors = [], warnings = [];
    try {
        tableAlignValue(field);
    }
    catch (error) {
        errors.push(error.message);
    }
    const component = String(val(field, 'component') || 'Text');
    const entry = catalog.components.find(item => item.component === component);
    // 历史扩展组件可继续回读和更新；新 Manifest 中未知名字明确告警，不静默换成 Text。
    if (!entry)
        warnings.push('组件不在当前 44 类原生目录中，需核对目标客户端扩展支持');
    let config;
    try {
        config = parseFieldConfig(val(field, 'config'));
    }
    catch (error) {
        return { errors: [error.message], warnings };
    }
    const knownRoots = new Set(catalog.components.flatMap(item => item.configPaths.map(p => p.split('.')[0])));
    for (const key of ['ParamData', 'NumberTextMath', 'TextAutocomplete', 'ReadonlyLimit', 'FieldControls', 'Unique'])
        knownRoots.add(key);
    for (const key of Object.keys(config))
        if (!knownRoots.has(key))
            warnings.push(`未知 Config 根路径 ${key}，请核对控件目录；不能用设计器临时键代替运行配置`);
    const positive = (obj, keys, prefix = '', minimum = 1) => {
        for (const key of keys)
            if (own(obj, key) && (typeof obj[key] !== 'number' || !Number.isFinite(obj[key]) || obj[key] < minimum))
                errors.push(`${prefix}${key} 必须是大于等于 ${minimum} 的数值`);
    };
    // 默认值只用于类型核对，不补写：false/0/空字符串与省略具有不同语义。
    const types = (supplied, defaults, prefix = '') => {
        for (const [key, expected] of Object.entries(defaults)) {
            const actual = supplied[key];
            if (actual === undefined || actual === null || expected === undefined || expected === null)
                continue;
            if (record(expected)) {
                if (!record(actual))
                    errors.push(`${prefix}${key} 必须是对象`);
                else
                    types(actual, expected, `${prefix}${key}.`);
            }
            else if (Array.isArray(expected)) {
                if (!Array.isArray(actual))
                    errors.push(`${prefix}${key} 必须是数组`);
            }
            else if (typeof actual !== typeof expected)
                errors.push(`${prefix}${key} 类型应为 ${typeof expected}`);
        }
    };
    if (entry)
        types(config, entry.defaultConfig);
    const valueKind = val(field, 'valueKind');
    if (valueKind !== undefined) {
        if (!own(DATE_VALUE_KINDS, valueKind))
            errors.push('valueKind 只接受 date/datetime/time/monthDay/month/year');
        else if (component !== 'DateTime')
            errors.push('日期/时间语义必须使用 DateTime 控件及对应 DateTimeType');
        else if (config.DateTimeType && (valueKind === 'time' ? !['HH:mm', 'HH:mm:ss'].includes(config.DateTimeType) : config.DateTimeType !== DATE_VALUE_KINDS[valueKind]))
            errors.push('DateTimeType 与声明的 valueKind 不一致');
    }
    if (config.DateTimeType !== undefined && !DATE_TIME_TYPES.includes(config.DateTimeType))
        errors.push('DateTimeType 不在当前支持的格式中；月日使用 MM-dd，时分使用 HH:mm');
    if (component === 'Text' && /日期|时间|生日|年月|时分|(?:Date|Time)$/.test(String(val(field, 'label') || '') + ' ' + String(val(field, 'name') || '')))
        warnings.push('字段可能具有日期语义，请核对 DateTime/DateTimeType；时长、日期说明及自由表达才使用文本');
    const identifierName = String(val(field, 'name') || '');
    if (identifierName.length > 64)
        errors.push('字段名称不能超过 64 个字符；不能通过静态预检绕过目标数据库标识符限制');
    else if (identifierName.length > 30)
        warnings.push('31–64 字符的字段名称需要后端 9.0.3 及真实目标库核验：仅已解析的 mysql/mysql5.7/mysql8 放宽到 64，外接库和 OceanBase 等其它 provider 仍限 30；预检通过不保证实际建列成功');
    const identifierLabel = String(val(field, 'label') || '');
    const businessNumber = !/^(?:Id|.*Ids?)$/i.test(identifierName)
        && !/external|legacy|upstream|sourcecode|外部|历史|来源编码/i.test(identifierName + ' ' + identifierLabel)
        && /编号|单号|编码/.test(identifierLabel);
    if (businessNumber) {
        const defaultValue = String(val(field, 'defaultValue') || '').trim();
        if (component === 'Guid' || /(?:^|[-_])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(defaultValue)
            || /(?:^|[-_])[0-9A-HJKMNP-TV-Z]{26}$/.test(defaultValue))
            warnings.push('业务编号使用了 Guid/ULID 标识；请区分内部Id、可读业务编号和外部编码，需要流水时使用服务端 AutoNumber，并核对唯一范围及历史映射');
    }
    positive(config, ['NumberTextStep'], '', Number.MIN_VALUE);
    if (own(config, 'NumberTextPrecision') && (!Number.isInteger(config.NumberTextPrecision) || config.NumberTextPrecision < 0 || config.NumberTextPrecision > 20))
        errors.push('NumberTextPrecision 必须是 0–20 的整数');
    const options = ['Select', 'MultipleSelect', 'Radio', 'Checkbox', 'Autocomplete', 'Cascader', 'SelectTree'];
    if (options.includes(component)) {
        if (config.DataSource && !['Data', 'KeyValue', 'Sql', 'ApiEngine', 'DataSource', 'Api'].includes(config.DataSource))
            errors.push('DataSource 类型未知');
        const required = { Sql: 'Sql', ApiEngine: 'DataSourceApiEngineKey', DataSource: 'DataSourceId', Api: 'Api' };
        if (required[config.DataSource] && !config[required[config.DataSource]])
            errors.push(`数据源缺少 ${required[config.DataSource]}`);
        if (!config.DataSource && !val(field, 'data'))
            warnings.push('选项控件缺少明确数据源；动态 InFormV8 供数需单独验收');
        if (['Sql', 'DataSource', 'ApiEngine', 'Api'].includes(config.DataSource) && component !== 'Autocomplete' && !config.SelectLabel)
            warnings.push('动态选择控件应明确 SelectLabel 和 SelectSaveField，核对保存 Key 与显示名');
        if (own(config, 'SelectedValueLookup') && typeof config.SelectedValueLookup !== 'boolean')
            errors.push('SelectedValueLookup 必须是 boolean');
    }
    for (const family of ['Slider', 'Rate', 'TagInput', 'SelectTree', 'CollapseGroup', 'FieldTabs', 'ImgUpload', 'FileUpload']) {
        const cfg = config[family];
        if (cfg === undefined)
            continue;
        if (!record(cfg)) {
            errors.push(`${family} 必须是对象`);
            continue;
        }
        positive(cfg, ['MaxCount', 'MaxSize', 'PageSize', 'Step'], `${family}.`, family === 'TagInput' ? 0 : Number.MIN_VALUE);
        positive(cfg, ['FieldCount', 'TotalFieldCount'], `${family}.`, 0);
        for (const key of ['MaxCount', 'PageSize', 'FieldCount', 'TotalFieldCount'])
            if (own(cfg, key) && !Number.isInteger(cfg[key]))
                errors.push(`${family}.${key} 必须是整数`);
        if (family === 'Slider' && cfg.Min !== undefined && cfg.Max !== undefined && cfg.Min >= cfg.Max)
            errors.push('Slider.Min 必须小于 Max');
        if (family === 'Rate')
            positive(cfg, ['Max'], 'Rate.');
    }
    if (config.Slider?.Range === true && val(field, 'type') && !/^(?:varchar\(|mediumtext|longtext)/i.test(val(field, 'type')))
        errors.push('Slider.Range 保存数组，不能使用单个 int/decimal 物理列');
    if (config.CollapseGroup?.ScopeMode !== undefined && !['UntilNextGroup', 'FieldCount'].includes(config.CollapseGroup.ScopeMode))
        errors.push('CollapseGroup.ScopeMode 必须是 UntilNextGroup/FieldCount');
    if (config.FieldTabs?.ScopeMode !== undefined && !['FieldCount', 'Manual'].includes(config.FieldTabs.ScopeMode))
        errors.push('FieldTabs.ScopeMode 必须是 FieldCount/Manual');
    if (record(config.FileUpload) && config.FileUpload.EnableRolePermission === true && config.FileUpload.Limit === false)
        errors.push('附件角色权限要求 FileUpload.Limit=true');
    if (record(config.FileUpload)) {
        const file = config.FileUpload;
        if (file.MediaType !== undefined && !['file', 'image', 'video'].includes(file.MediaType))
            errors.push('FileUpload.MediaType 必须是 file/image/video');
        for (const flag of ['EnableRolePermission', 'HideUnauthorizedFiles', 'ShowUnauthorizedFileName', 'DisableRoleInheritance'])
            if (file[flag] !== undefined && typeof file[flag] !== 'boolean')
                errors.push(`FileUpload.${flag} 必须是 boolean`);
        if (file.ConfigurableRoleIds !== undefined && (!Array.isArray(file.ConfigurableRoleIds) || file.ConfigurableRoleIds.length > 100 || file.ConfigurableRoleIds.some((id) => typeof id !== 'string' || !id.trim())))
            errors.push('FileUpload.ConfigurableRoleIds 必须为最多 100 个真实角色 Id 的数组');
    }
    if (record(config.JsonTable) && own(config.JsonTable, 'Columns')) {
        const cols = config.JsonTable.Columns;
        if (!Array.isArray(cols) || !cols.length)
            errors.push('JsonTable.Columns 必须是非空列数组');
        else {
            const seen = new Set();
            cols.forEach((col, i) => {
                if (!record(col) || !col.Key || !col.Label)
                    errors.push(`JsonTable.Columns[${i}] 缺少 Key/Label`);
                else if (seen.has(String(col.Key).toLowerCase()))
                    errors.push(`JsonTable.Columns[${i}].Key 重复`);
                else {
                    seen.add(String(col.Key).toLowerCase());
                    if (depth >= 4)
                        errors.push(`JsonTable.Columns[${i}] 嵌套过深`);
                    else {
                        const checked = validateFieldQuality({ ...col, component: col.Component === 'Number' ? 'NumberText' : col.Component || 'Text' }, undefined, depth + 1);
                        errors.push(...checked.errors.map(message => `JsonTable.Columns[${i}]: ${message}`));
                        warnings.push(...checked.warnings.map(message => `JsonTable.Columns[${i}]: ${message}`));
                    }
                }
            });
        }
    }
    else if (component === 'JsonTable')
        warnings.push('JsonTable 需要 Columns，只有控件类型不能产生可用明细表');
    if (['Map', 'MapArea'].includes(component) && Object.keys(config).some(key => /^(?:MapKey|MapSecret|AMapKey|AMapSecret|BaiduAK|TencentMapKey)$/i.test(key)))
        errors.push('地图凭据必须进入租户安全设置，禁止写入字段 Config');
    if (component === 'OpenTable' && (!config.OpenTable?.SubmitV8 || !(config.OpenTable?.TableId || config.OpenTable?.TableName)))
        warnings.push('OpenTable 必须配置真实目标与 SubmitV8，选择动作不会自动回填其它字段');
    if (fields && val(field, 'autoFill')) {
        const mapping = val(field, 'autoFill')?.mappings;
        if (record(mapping))
            for (const target of Object.keys(mapping))
                if (!fields.some(item => val(item, 'name') === target))
                    errors.push('autoFill.mappings 引用了当前表未声明的目标字段');
    }
    return { errors, warnings };
}
/** 复用标准前端 V8，不新增 C# 或伪造运行时配置。固定表和白名单字段只缩小正常 FormEngine 授权。 */
export function buildAutoFill(input) {
    if (!record(input))
        throw new Error('autoFill 必须是对象');
    const { fieldName, targetTable, mappings, multiple = false, valueField = 'Id' } = input;
    const identifier = (value) => typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
    if (!identifier(fieldName) || protectedNames.has(fieldName.toLowerCase()) || !identifier(targetTable) || !identifier(valueField))
        throw new Error('autoFill 需要明确 fieldName、targetTable、valueField，不能使用系统字段作为选择器');
    if (multiple !== false)
        throw new Error('autoFill 单记录回填不支持多选；请显式设计数组/汇总规则');
    if (!record(mappings) || !Object.keys(mappings).length || Object.keys(mappings).length > 50)
        throw new Error('autoFill.mappings 需要 1–50 项目标字段到来源字段映射');
    for (const [target, source] of Object.entries(mappings)) {
        if (!identifier(target) || !identifier(source) || protectedNames.has(target.toLowerCase()) || target === fieldName)
            throw new Error('autoFill 目标不得覆盖主键、审计、租户字段、当前选择字段或对象原型');
    }
    const quoted = (value) => JSON.stringify(value);
    const keys = [...new Set([valueField, ...Object.values(mappings)])];
    // 请求序号放在 WeakMap，既不进入业务 Form 也不进入数据库；A→B→A 仍可丢弃第一次 A 的迟到响应。
    return `// 关联选择回填：只更新显式映射，清空/改选同步清理；查看和设计模式不改历史快照。
if (V8.LoadMode === 'Design' || V8.FormMode === 'View') return;
var fieldName = ${quoted(fieldName)}, valueField = ${quoted(valueField)}, mappings = ${quoted(mappings)};
function keyOf(raw) {
  if (typeof raw === 'string' && raw.trim().charAt(0) === '{') { try { raw = JSON.parse(raw); } catch (_) {} }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw[valueField] !== undefined ? raw[valueField] : raw.Key;
  return raw;
}
var selected = keyOf(V8.ThisValue), form = V8.Form, recordId = form.Id;
var root = globalThis;
if (!root.__microiSelectionRequests) root.__microiSelectionRequests = new WeakMap();
var requests = root.__microiSelectionRequests.get(form);
if (!requests) { requests = Object.create(null); root.__microiSelectionRequests.set(form, requests); }
var requestId = (requests[fieldName] || 0) + 1; requests[fieldName] = requestId;
function current() { return requests[fieldName] === requestId && form.Id === recordId && String(keyOf(form[fieldName]) ?? '') === String(selected ?? ''); }
Object.keys(mappings).forEach(function(target) { V8.FormSet(target, ''); });
if (selected === '' || selected === null || selected === undefined) return;
if (Array.isArray(selected) || typeof selected === 'object') { V8.Tips('请选择一条关联记录', false); return; }
try {
  var result = await V8.FormEngine.GetFormData(${quoted(targetTable)}, { ${valueField === 'Id' ? 'Id: selected' : `_Where: [[${quoted(valueField)}, '=', selected]]`}, _SelectFields: ${quoted(keys)}${input.sysMenuId ? `, _SysMenuId: ${quoted(String(input.sysMenuId))}` : ''} });
  if (!current()) return;
  if (!result || result.Code !== 1 || !result.Data || String(result.Data[valueField]) !== String(selected)) { V8.Tips('关联记录不可读取，请重新选择', false); return; }
  Object.keys(mappings).forEach(function(target) { var value = result.Data[mappings[target]]; V8.FormSet(target, value === undefined || value === null ? '' : value); });
} catch (_) { if (current()) V8.Tips('关联信息读取失败，请重新选择', false); }
`;
}
//# sourceMappingURL=form-generation-quality.js.map