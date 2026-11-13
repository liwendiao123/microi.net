import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MATERIAL_RELEASE_TITLE, MATERIAL_RELEASE_TIME, MATERIAL_RELEASE_CONTENT } from './configure-theme-material-resource.mjs';

const normalize = value => String(value || '').toLowerCase();
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const treeName = 'diy_leftjoinrightview';
export const ACCOUNT_MENU_ID = '33441a33-de79-4e8a-ae65-b96175e1d334';
export const ACCOUNT_TREE_ID = '01M6Q977R5PJZCCZPN8499P8MN';

function upsert(list, row, key) {
    const index = list.findIndex(item => key(item) === key(row));
    if (index < 0) list.push(structuredClone(row));
    else list[index] = structuredClone(row);
}

export function configureOfficialAccountDirectoryPackage(input, source, name) {
    if (!['sys_user','saas-engine'].includes(name)) throw Error('未知账号目录责任包。');
    if (source.schema !== 1 || source.source?.profile !== 'microi_itdos_api_microi_net') throw Error('账号目录必须使用官方MCP母版。');
    const model = structuredClone(input);
    const menu = source.SysMenus.find(item => item.Id === ACCOUNT_MENU_ID);
    const table = source.DiyTables.find(item => normalize(item.Name) === treeName);
    const dataset = source.DataSets.find(item => normalize(item.TableName) === treeName);
    if (!menu || !table || !dataset || dataset.Rows?.length !== 1 || dataset.Rows[0].Id !== ACCOUNT_TREE_ID) throw Error('官方账号菜单或唯一树配置缺失。');
    if (dataset.Rows[0].GuanlianBD !== 'sys_dept' || dataset.Rows[0].FubiaoGLZD !== 'Id') throw Error('账号组织树必须使用真实部门主键。');
    if (source.DataSets.some(item => normalize(item.TableName) !== treeName)) throw Error('账号目录不得携带用户、部门或其它业务种子。');
    if (name === 'sys_user') {
        const current = model.SysMenus.find(item => item.Id === ACCOUNT_MENU_ID);
        if (!current) throw Error('系统账号责任包缺少原菜单。');
        // 只投影此次审计的展示/入口字段，保留授权按钮、Hook、字段事件及个人偏好。
        Object.assign(current, structuredClone(menu));
    }
    // 配置种子依赖真实树表；系统账号独立安装也必须有完整可创建闭包。
    // SaaS 已有的共享表布局/字段保持原样，只补母版中缺少的定义。
    const existingTable = model.DiyTables.find(item => normalize(item.Name) === treeName);
    if (!existingTable) model.DiyTables.push(structuredClone(table));
    const tableId = existingTable?.Id || table.Id;
    for (const field of source.DiyFields.filter(item => item.TableId === table.Id)) {
        if (!model.DiyFields.some(item => item.TableId === tableId && normalize(item.Name) === normalize(field.Name))) {
            model.DiyFields.push({...structuredClone(field),TableId:tableId});
        }
    }
    for (const column of source.PhysicalColumns.filter(item => normalize(item.TABLE_NAME) === treeName)) {
        if (!model.PhysicalColumns.some(item => normalize(item.TABLE_NAME) === treeName && normalize(item.COLUMN_NAME) === normalize(column.COLUMN_NAME))) model.PhysicalColumns.push(structuredClone(column));
    }
    if (!model.DDLStatements.some(item => normalize(item.TableName) === treeName && /^CREATE TABLE/i.test(item.DDL))) {
        const ddl = source.DDLStatements.find(item => normalize(item.TableName) === treeName && /^CREATE TABLE/i.test(item.DDL));
        if (!ddl) throw Error('官方组织树物理建表DDL缺失。');
        model.DDLStatements.push({...structuredClone(ddl),TableId:tableId});
    }
    let targetSet = model.DataSets.find(item => normalize(item.TableName) === treeName && item.ConflictPolicy === 'UpsertById');
    if (!targetSet) {
        targetSet = {...structuredClone(dataset),TableId:tableId,Rows:[],RowIds:[]};
        model.DataSets.push(targetSet);
    }
    // 只更新包拥有的这一行，绝不清空既有角色树、部门树或租户自定义配置。
    // A newer left-tree projection owns descendant selection and its two V8 handlers.
    // Replaying this older single-node seed must not overwrite that release.
    const existingAccountTree = targetSet.Rows.find(row => row.Id === ACCOUNT_TREE_ID);
    const incomingTree = dataset.Rows[0];
    if (!existingAccountTree || !Object.hasOwn(existingAccountTree,'RightLoadDescendants') ||
        Object.hasOwn(incomingTree,'RightLoadDescendants')) upsert(targetSet.Rows, incomingTree, row => row.Id);
    if (!targetSet.RowIds.includes(ACCOUNT_TREE_ID)) targetSet.RowIds.push(ACCOUNT_TREE_ID);
    for (const [count,key] of Object.entries({MenuCount:'SysMenus',TableCount:'DiyTables',FieldCount:'DiyFields',DDLCount:'DDLStatements',PhysicalColumnCount:'PhysicalColumns',DataSetCount:'DataSets'})) model.PackageInfo[count] = model[key].length;
    model.PackageInfo.DataRowCount = model.DataSets.reduce((sum,item) => sum + (item.Rows || []).length,0);
    const changed = !same(model,input);
    if (changed) {
        const previous = model.PackageInfo.ChangeLog;
        const content = MATERIAL_RELEASE_CONTENT[name];
        const sameBatch = previous?.Title === MATERIAL_RELEASE_TITLE && previous?.Content === content && previous?.ReleaseTime === MATERIAL_RELEASE_TIME;
        const parts = String(model.PackageInfo.Version).replace(/^v/i,'').split('.').map(Number);
        if (parts.length < 3 || parts.some(value => !Number.isSafeInteger(value) || value < 0)) throw Error('账号目录责任包版本无效。');
        if (!sameBatch) parts[parts.length-1]++;
        const version = `v${parts.join('.')}`;
        model.PackageInfo.Version = version;
        if (!sameBatch) model.PackageInfo.ChangeHistory = `${MATERIAL_RELEASE_TIME.slice(0,10)} ${version} ${content}\n${model.PackageInfo.ChangeHistory || ''}`;
        model.PackageInfo.ChangeLog = {Version:version,Title:MATERIAL_RELEASE_TITLE,ChangeType:'Feature',Content:content,ReleaseTime:MATERIAL_RELEASE_TIME};
    }
    return {model,changed};
}

export function configureOfficialAccountDirectoryResources(directory,{check=false}={}) {
    const source = JSON.parse(fs.readFileSync(path.join(directory,'official-account-directory.definition.json'),'utf8'));
    const planned = ['sys_user','saas-engine'].map(name => {
        const filename=`app.microi.${name}.json`,file=path.join(directory,filename);
        return {file,filename,...configureOfficialAccountDirectoryPackage(JSON.parse(fs.readFileSync(file,'utf8')),source,name)};
    });
    if (check && planned.some(item => item.changed)) throw Error('账号目录责任包尚未同步官方母版。');
    if (!check) for (const item of planned) if (item.changed) fs.writeFileSync(item.file,`${JSON.stringify(item.model,null,2)}\n`);
    return planned.map(({filename,model,changed}) => ({file:filename,version:model.PackageInfo.Version,changed}));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    if (process.argv.includes('--sync-base')) throw Error('共同基线只能由原生发布回读推进。');
    console.log(JSON.stringify({reports:configureOfficialAccountDirectoryResources(path.dirname(fileURLToPath(import.meta.url)),{check:process.argv.includes('--check')})},null,2));
}
