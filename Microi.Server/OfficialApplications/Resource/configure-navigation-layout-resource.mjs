import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const check = process.argv.includes('--check');
if (process.argv.includes('--sync-base')) throw new Error('共同基线只允许同步器在发布回读后推进。');
const source = fs.readFileSync(path.join(directory, 'platform-user-update-preferences.js'), 'utf8');
const engineVersion = source.match(/Version:\s*(v[\d.]+)/)?.[1];
if (!engineVersion) throw new Error('个人偏好接口缺少版本。');
const content = '导航未配置时默认顶部 + 侧边导航，菜单子级默认向右展开；同步系统设置字段默认，保留个人跟随系统及已保存的明确偏好。';
const reports = [];
// Navigation owns the current enum/default/help text. Other generators may
// still consume an older, immutable mother snapshot, so apply this authoritative
// overlay rather than copying its historical Side default back into packages.
export function projectNavigationFieldDefinition(input) {
    const field = structuredClone(input);
    const tableName = String(field.TableName).toLowerCase();
    if (tableName === 'sys_config' && field.Name === 'MenuChildExpandMode') field.DefaultValue = 'Right';
    if (field.Name !== 'NavigationLayout' || !['sys_user', 'sys_config'].includes(tableName)) return field;
    const options = JSON.parse(field.Data || '[]');
    if (!options.some(option => option.Key === 'TopSide')) options.push({ Key:'TopSide', Value:'顶部 + 侧边导航' });
    field.Data = JSON.stringify(options);
    if (tableName === 'sys_config') field.DefaultValue = 'TopSide';
    field.Description = tableName === 'sys_user'
        ? '当前账号跨设备导航布局偏好；空值或 System 跟随租户设置。TopSide 将一级放顶部，二级放侧栏，无子级时不显示侧栏。'
        : '经典桌面导航支持 Side、Top、TopSide；TopSide 将一级放顶部，二级复用侧栏展开和收起方式，无子级时隐藏侧栏。移动端仍为底部导航。';
    return field;
}
export function reconcileNavigationDefaults(input) {
    const model = structuredClone(input);
    for (const field of model.DiyFields || []) {
        if (String(field.TableName).toLowerCase() !== 'sys_config') continue;
        if (field.Name === 'NavigationLayout') field.DefaultValue = 'TopSide';
        if (field.Name === 'MenuChildExpandMode') field.DefaultValue = 'Right';
    }
    // 默认值是设计期元数据，不修改 DataSets/配置行或任何用户已有的显式值。
    return model;
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) for (const name of ['sys_user', 'sys-config', 'saas-engine']) {
    const filename = `app.microi.${name}.json`;
    const file = path.join(directory, filename);
    const before = fs.readFileSync(file, 'utf8');
    const model = reconcileNavigationDefaults(JSON.parse(before));
    const fields = model.DiyFields.filter(field => field.Name === 'NavigationLayout' && ['sys_user', 'sys_config'].includes(String(field.TableName).toLowerCase()));
    if (!fields.length) throw new Error(`${filename} 缺少 NavigationLayout 元数据，禁止凭空猜测表和字段身份。`);
    for (const field of fields) {
        Object.assign(field, projectNavigationFieldDefinition(field));
    }
    if (name === 'sys_user') {
        const engines = model.SysApiEngines.filter(engine => engine.ApiEngineKey === 'platform-user-update-preferences');
        if (engines.length !== 1) throw new Error('系统账号必须唯一拥有个人偏好 Managed 接口。');
        engines[0].ApiV8Code = source;
        engines[0].Version = engineVersion;
    }
    // 只覆盖包拥有的字段定义及接口，不触碰 DataSets 中的租户配置或共同同步基线。
    const changed = JSON.stringify(model) !== JSON.stringify(JSON.parse(before));
    if (changed && check) throw new Error(`${filename} 尚未同步当前导航枚举/个人偏好源码。`);
    if (changed) {
        const parts = String(model.PackageInfo.Version).replace(/^v/, '').split('.').map(Number);
        parts[parts.length - 1] += 1;
        const version = 'v' + parts.join('.');
        model.PackageInfo.Version = version;
        model.PackageInfo.ChangeHistory = `2026-11-05 ${version} ${content}\n${model.PackageInfo.ChangeHistory || ''}`;
        model.PackageInfo.ChangeLog = { Version:version, Title:'导航默认布局与展开方式', ChangeType:'Optimize', Content:content, ReleaseTime:'2026-11-05 16:00:00' };
        fs.writeFileSync(file, JSON.stringify(model, null, 2) + '\n');
    }
    reports.push({ file:filename, changed, version:model.PackageInfo.Version, fields:fields.map(field => ({ Id:field.Id, TableName:field.TableName, Name:field.Name })) });
}
if (reports.length) console.log(JSON.stringify({ check, reports }, null, 2));
