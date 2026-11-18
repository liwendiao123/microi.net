import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { validateOfficialPackageChangeLog } from './resource-sync-core.mjs';

const resourceRoot = dirname(fileURLToPath(import.meta.url));
export const enterpriseEngineIds = Object.freeze({
    'platform-enterprise-directory': '01M7JZVY16T2TBWWNB27VVR1XB',
    'platform-enterprise-directory-worker': '01M7JZWPQ5Y53TWECTA3DAQZKS',
    'platform-enterprise-session': '01M7JZWAEKBZAA4EPMQKKDHC12'
});
const featureTable = name => String(name || '').startsWith('mci_enterprise_directory_');
const merge = (existing = [], incoming = [], identity) => {
    const rows = new Map(existing.map(row => [identity(row).toLowerCase(), structuredClone(row)]));
    for (const row of incoming) {
        const key = identity(row).toLowerCase();
        rows.set(key, { ...rows.get(key), ...structuredClone(row) });
    }
    return [...rows.values()];
};

/** 历史索引没有 IndexName；必须从真实 CREATE INDEX 取身份，不能与建表行共用 table 键。 */
function ddlIdentity(row) {
    const table = String(row?.TableName || '').trim().toLowerCase();
    const ddl = String(row?.DDL || '');
    if (!table || !ddl.trim()) throw new Error('企业目录DDL缺少表名或正文，拒绝不完整合并。');
    // 主要导出使用反引号；兼容既有任务日志的严格 ASCII 未引用索引，
    // 不接受分号后的第二条语句，也不按 TableName 猜测未知 SQL 的身份。
    const index = /^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+`([^`]+)`\s+ON\s+`([^`]+)`\s*\([^;]+\)\s*;?\s*$/i.exec(ddl)
        || /^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+([A-Za-z_][A-Za-z0-9_]*)\s+ON\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^;]+\)\s*;?\s*$/i.exec(ddl);
    const named = String(row.IndexName || '').trim().toLowerCase();
    if (named) {
        if (/^\s*CREATE\s+TABLE\b/i.test(ddl)
            || (index && (index[1].toLowerCase() !== named || index[2].toLowerCase() !== table)))
            throw new Error('企业目录DDL索引元数据与实际语句不一致。');
        return `table:${table}:index:${named}`;
    }
    if (index) {
        if (index[2].toLowerCase() !== table) throw new Error('企业目录DDL索引表名与实际语句不一致。');
        return `table:${table}:index:${index[1].toLowerCase()}`;
    }
    const create = /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`([^`]+)`\s*\(/i.exec(ddl);
    if (create && create[1].toLowerCase() === table) return `table:${table}`;
    // 未知语句不能猜身份再用 Map 折叠。停止生成且保留原输入，交由明确协议另行处理。
    throw new Error('企业目录DDL缺少可验证身份，拒绝合并未知语句。');
}

function mergeDdl(existing = [], incoming = []) {
    // 同一侧重复身份可能携带不同约束，不能在 new Map 时静默丢弃任何原始行。
    for (const rows of [existing, incoming]) {
        const seen = new Set();
        for (const row of rows) {
            const key = ddlIdentity(row);
            if (seen.has(key)) throw new Error('企业目录DDL身份重复，拒绝折叠原有语句。');
            seen.add(key);
        }
    }
    return merge(existing, incoming, ddlIdentity);
}

/** 母版由MCP原生导出；只携带结构，不携带纳管关系、人员、凭据、任务或运行记录。 */
export function configureEnterpriseDirectoryPackage(baseline, mother, sources, releaseTime, version) {
    const model = structuredClone(baseline);
    if (mother.DiyTables.filter(table => featureTable(table.Name)).length !== 7
        || (mother.DataSets || []).some(set => (set.Rows || set.Data || []).length)
        || (mother.SysMenus || []).length)
        throw new Error('企业目录母版必须包含七张协议表，且不包含菜单或运行数据。');
    const info = model.PackageInfo;
    const before = JSON.stringify(model);
    model.DiyTables = merge(model.DiyTables, mother.DiyTables, row => row.Name);
    model.DiyFields = merge(model.DiyFields, mother.DiyFields, row => `${row.TableId}:${row.Name}`);
    model.DDLStatements = mergeDdl(model.DDLStatements, mother.DDLStatements);
    model.PhysicalColumns = merge(model.PhysicalColumns, mother.PhysicalColumns,
        row => `${row.TABLE_NAME}:${row.COLUMN_NAME}`);
    model.ResourcePolicies ||= {};
    model.ResourcePolicies.ApiEngines ||= {};
    for (const [key, id] of Object.entries(enterpriseEngineIds)) {
        const source = sources[key];
        const engineVersion = source?.match(/\bVersion:\s*(v\d+\.\d+\.\d+)\b/)?.[1];
        if (!engineVersion || !source.includes(key)) throw new Error(`企业目录源码版本不完整：${key}`);
        const engine = {
            Id: id, ApiEngineKey: key,
            ApiName: key.endsWith('-worker') ? '企业目录持久同步工作器' : key.endsWith('-session') ? '企业系统会话切换' : '企业统一目录管理',
            ApiAddress: `/apiengine/${key}`, ApiRoutes: '', ApiV8Code: source, Version: engineVersion,
            IsEnable: 1, IsDeleted: 0, AllowAnonymous: 0, StopHttp: key.endsWith('-worker') ? 1 : 0,
            EnableLog: 0, ApiRole: '[{"Id":"$authenticated","Name":"已登录用户"}]',
            Category: '平台系统账号', V8Limit: 0, V8Unlimited: 1,
            ResponseType: 'JSON', ResponseFile: 0, Lock: 0,
            LimitRecursion: 5000, LimitMemory: 2048, MaxStatements: 100000000, Timeout: 600
        };
        model.SysApiEngines = merge(model.SysApiEngines, [engine], row => row.ApiEngineKey);
        model.ResourcePolicies.ApiEngines[key] = { Ownership: 'Platform', UpgradePolicy: 'Managed' };
    }
    info.ServerMinVersion = '9.1.10';
    info.ClientMinVersion = '9.1.10';
    info.RequiredPlatformCapabilities = [...new Set([...(info.RequiredPlatformCapabilities || []),
        'EnterpriseDirectory/1', 'V8.Method.EnterpriseDirectoryAtom', 'V8.Method.EnterpriseDirectorySessionAtom'])];
    if (JSON.stringify(model) === before) return model;
    if (!/^v\d+\.\d+\.\d+$/.test(version || '')) throw new Error('必须明确本次单调递增的应用版本。');
    info.Version = version;
    info.TableCount = model.DiyTables.length;
    info.FieldCount = model.DiyFields.length;
    info.DDLCount = model.DDLStatements.length;
    info.PhysicalColumnCount = model.PhysicalColumns.length;
    info.ApiEngineCount = model.SysApiEngines.length;
    info.ChangeLog = {
        Version: version, Title: '企业统一目录与存量系统选择性纳管', ChangeType: 'Feature',
        Content: '复用账号、组织、岗位、角色和SaaS入口，提供存量身份核对、原Id映射、成员与岗位授权、可靠同步、角色退役、统一密码和已授权系统切换、离职撤权及安全退出。七张协议表仅交付空结构，不携带人员、纳管实例、密码、连接或任务；独立系统保持独立。需配套9.1.10及以上后端和前端。',
        ReleaseTime: releaseTime
    };
    if (!String(info.ChangeHistory || '').includes(`${version} ${info.ChangeLog.Content}`))
        info.ChangeHistory = `${releaseTime.slice(0, 10)} ${version} ${info.ChangeLog.Content}\n${info.ChangeHistory || ''}`;
    validateOfficialPackageChangeLog('app.microi.sys_user.json', JSON.stringify(model));
    return model;
}

/** SaaS基础快照补齐空结构；三个Managed接口仍只由系统账号应用交付。 */
export function configureEnterpriseDirectoryFoundation(baseline, owner, releaseTime, version) {
    const model = structuredClone(baseline);
    const tables = (owner.DiyTables || []).filter(table => featureTable(table.Name));
    if (tables.length !== 7) throw new Error('系统账号责任包的企业目录结构不完整。');
    const names = new Set(tables.map(table => table.Name));
    const tableIds = new Set(tables.map(table => table.Id));
    for (const source of [model, owner]) {
        if ((source.DataSets || []).some(set => names.has(set.TableName) && (set.Rows || set.Data || []).length))
            throw new Error('基础快照不得包含企业目录运行记录。');
    }
    if ((model.SysApiEngines || []).some(engine => Object.hasOwn(enterpriseEngineIds, engine.ApiEngineKey)))
        throw new Error('基础快照不得重复拥有企业目录接口。');
    const flag = (owner.DiyFields || []).filter(field => field.Name === 'EnterpriseDirectoryOnly'
        && String(field.TableName || '').toLowerCase() === 'sys_user');
    const column = (owner.PhysicalColumns || []).filter(item => item.COLUMN_NAME === 'EnterpriseDirectoryOnly'
        && String(item.TABLE_NAME || '').toLowerCase() === 'sys_user');
    const userDdl = (owner.DDLStatements || []).find(item => String(item.TableName).toLowerCase() === 'sys_user' && ddlIdentity(item) === 'table:sys_user');
    const declaration = userDdl?.DDL.match(/^\s*`EnterpriseDirectoryOnly`[^\r\n]*$/m)?.[0]?.trim().replace(/,$/, '');
    if (flag.length !== 1 || column.length !== 1 || !declaration)
        throw new Error('系统账号责任包缺少完整的目录身份字段。');
    const before = JSON.stringify(model);
    model.DiyTables = merge(model.DiyTables, tables, row => row.Name);
    model.DiyFields = merge(model.DiyFields,
        [...owner.DiyFields.filter(field => tableIds.has(field.TableId)), ...flag], row => `${row.TableId}:${row.Name}`);
    model.PhysicalColumns = merge(model.PhysicalColumns,
        [...owner.PhysicalColumns.filter(item => names.has(item.TABLE_NAME)), ...column],
        row => `${row.TABLE_NAME}:${row.COLUMN_NAME}`);
    model.DDLStatements = mergeDdl(model.DDLStatements, owner.DDLStatements.filter(item => names.has(item.TableName)));
    const foundationUserDdl = model.DDLStatements.find(item => String(item.TableName).toLowerCase() === 'sys_user' && ddlIdentity(item) === 'table:sys_user');
    if (!foundationUserDdl) throw new Error('SaaS基础快照缺少sys_user建表结构。');
    if (!/`EnterpriseDirectoryOnly`/.test(foundationUserDdl.DDL)) {
        const patched = foundationUserDdl.DDL.replace(/\n\)(?=\s*(?:ENGINE|;|$))/i, `,\n  ${declaration}\n)`);
        if (patched === foundationUserDdl.DDL) throw new Error('SaaS用户建表结构无法安全补齐目录字段。');
        foundationUserDdl.DDL = patched;
    }
    if (JSON.stringify(model) === before) return model;
    const numeric = value => String(value || '').replace(/^v/, '').split('.').reduce((result, part) => result * 1000 + Number(part), 0);
    if (!/^v\d+\.\d+\.\d+$/.test(version || '') || numeric(version) <= numeric(model.PackageInfo.Version))
        throw new Error('基础快照版本必须单调递增。');
    Object.assign(model.PackageInfo, {
        Version: version, TableCount: model.DiyTables.length, FieldCount: model.DiyFields.length,
        DDLCount: model.DDLStatements.length, PhysicalColumnCount: model.PhysicalColumns.length,
        ChangeLog: { Version: version, Title: '企业统一目录基础结构', ChangeType: 'Feature', ReleaseTime: releaseTime,
            Content: '基础SaaS快照补齐企业目录七张空协议表、索引及目录专用身份字段。保留已有目录和配置；不携带纳管关系、人员、凭据或任务，目录接口仍由系统账号应用唯一交付。' }
    });
    model.PackageInfo.ChangeHistory = `${releaseTime.slice(0, 10)} ${version} ${model.PackageInfo.ChangeLog.Content}\n${model.PackageInfo.ChangeHistory || ''}`;
    validateOfficialPackageChangeLog('app.microi.saas-engine.json', JSON.stringify(model));
    return model;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const [motherFile, version] = process.argv.slice(2);
    if (!motherFile || !version) throw new Error('用法：node configure-enterprise-directory-resource.mjs <MCP母版导出JSON> <版本>');
    const file = resolve(resourceRoot, 'app.microi.sys_user.json');
    const original = readFileSync(file, 'utf8');
    const mother = JSON.parse(readFileSync(resolve(motherFile), 'utf8'));
    const sources = Object.fromEntries(Object.keys(enterpriseEngineIds).map(key =>
        [key, readFileSync(resolve(resourceRoot, `${key}.js`), 'utf8')]));
    const releaseTime = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short',
        timeStyle: 'medium', hour12: false }).format(new Date());
    const model = configureEnterpriseDirectoryPackage(JSON.parse(original), mother, sources, releaseTime, version);
    const content = JSON.stringify(model, null, 2) + '\n';
    if (content !== original) writeFileSync(file, content);
    console.log(JSON.stringify({ resource: 'app.microi.sys_user.json', version: model.PackageInfo.Version,
        tables: model.DiyTables.length, fields: model.DiyFields.length, engines: model.SysApiEngines.length,
        sha256: createHash('sha256').update(content).digest('hex'), published: false }));
}
