import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {projectNavigationFieldDefinition, reconcileNavigationDefaults} from './configure-navigation-layout-resource.mjs';

const directory=path.dirname(fileURLToPath(import.meta.url));
const check=process.argv.includes('--check');
if(process.argv.includes('--sync-base'))throw Error('共同基线仅由正式发布后回读推进。');
const source=JSON.parse(fs.readFileSync(path.join(directory,'framework-appearance-fields.json'),'utf8'));
const preferenceSource=fs.readFileSync(path.join(directory,'platform-user-update-preferences.js'),'utf8').replaceAll('\r\n','\n');
const preferenceVersion=preferenceSource.match(/Version:\s*(v[\d.]+)/)?.[1];
if(source.schema!==1||!preferenceVersion)throw Error('框架外观母版或接口版本无效。');
const releases={
  'module-engine':'数据表格更多功能改为简约入口，并支持模块级隐藏更多功能。',
  'sys-config':'补齐全局显示模式、界面密度、渐变/阴影/按钮图标开关、隐藏框架功能及四种登录界面风格；个人恢复默认继承系统。',
  'sys_user':'账号偏好新增登录壁纸目录Id，沿当前用户白名单保存、清空恢复默认；支持登录前纯外观恢复及主题与密度统一适配。',
  'saas-engine':'新租户初始化补齐个人登录壁纸字段，与系统账号增量包保持一致；不携带发布者的个人壁纸或租户配置值。',
};
// 本批次只在实际资源变化时升版，第二次生成保持同版本与同字节。
const releaseTitle='登录主题、壁纸与界面密度完善';
const releaseTime='2026-11-04 14:23:31';
const reports=[];
for(const [name,content] of Object.entries(releases)) {
  const filename=`app.microi.${name}.json`,file=path.join(directory,filename);
  const before=fs.readFileSync(file,'utf8'),model=reconcileNavigationDefaults(JSON.parse(before));
  const tables=new Map(model.DiyTables.map(t=>[String(t.Name).toLowerCase(),t]));
  for(const original of source.fields) {
    const table=tables.get(original.TableName);
    if(!table)continue;
    // 元数据与物理定义来自已回读的官方母版；仅更新精确字段，保持其它资源和租户种子。
    const field=projectNavigationFieldDefinition({...original,TableId:table.Id,TableName:table.Name});
    const fieldIndex=model.DiyFields.findIndex(f=>f.TableId===table.Id&&f.Name===field.Name);
    if(fieldIndex<0)model.DiyFields.push(field);
    else {
      const current=model.DiyFields[fieldIndex];
      if(current.Id!==field.Id||current.Component!==field.Component||current.Type!==field.Type)throw Error(`现有字段身份或类型与责任母版冲突 ${original.TableName}.${field.Name}`);
      // 历史快照只负责缺项初始化；现有布局、Config、权限及身份来自已审当前母版。
      model.DiyFields[fieldIndex]=projectNavigationFieldDefinition(current);
    }
    const physical=source.columns.find(c=>c.TABLE_NAME.toLowerCase()===original.TableName&&c.COLUMN_NAME===field.Name);
    if(!physical)throw Error(`母版缺少物理列 ${original.TableName}.${field.Name}`);
    const column={...physical,TABLE_NAME:table.Name};
    const columnIndex=model.PhysicalColumns.findIndex(c=>c.TABLE_NAME.toLowerCase()===original.TableName&&c.COLUMN_NAME===field.Name);
    if(columnIndex<0)model.PhysicalColumns.push(column);
    else {
      const current=model.PhysicalColumns[columnIndex];
      if(current.COLUMN_TYPE!==column.COLUMN_TYPE||current.IS_NULLABLE!==column.IS_NULLABLE)throw Error(`现有物理列与责任母版冲突 ${original.TableName}.${field.Name}`);
    }
    const ddl=model.DDLStatements.find(d=>d.TableName.toLowerCase()===original.TableName&&/^CREATE TABLE/i.test(d.DDL));
    if(!ddl)throw Error(`责任包缺少建表DDL ${original.TableName}`);
    const definition=source.columnDdl[original.TableName+'.'+field.Name];
    if(!definition)throw Error('官方母版未导出列定义。');
    if(!ddl.DDL.includes('`'+field.Name+'` ')) {
      const closing=ddl.DDL.lastIndexOf('\n)');
      if(closing<0)throw Error('不识别的官方建表DDL形状。');
      ddl.DDL=ddl.DDL.slice(0,closing)+',\n  '+definition+ddl.DDL.slice(closing);
    }
  }
  if(name==='sys_user') {
    const engines=model.SysApiEngines.filter(e=>e.ApiEngineKey==='platform-user-update-preferences');
    if(engines.length!==1)throw Error('系统账号必须唯一拥有个人偏好接口。');
    engines[0].ApiV8Code=preferenceSource;engines[0].Version=preferenceVersion;
    const capabilities=model.PackageInfo.RequiredPlatformCapabilities||[];
    model.PackageInfo.RequiredPlatformCapabilities=capabilities.map(c=>String(c).startsWith('ApiEngine:platform-user-update-preferences@')?'ApiEngine:platform-user-update-preferences@'+preferenceVersion:c);
  }
  const counts={MenuCount:'SysMenus',TableCount:'DiyTables',FieldCount:'DiyFields',DDLCount:'DDLStatements',PhysicalColumnCount:'PhysicalColumns',ApiEngineCount:'SysApiEngines'};
  for(const [count,key] of Object.entries(counts))model.PackageInfo[count]=(model[key]||[]).length;
  const changed=JSON.stringify(model)!==JSON.stringify(JSON.parse(before));
  if(changed&&check)throw Error(filename+' 尚未同步框架外观母版。');
  if(changed) {
    // 同一尚未发布的配置生成批次只升版一次；修订母版回读不制造连续空版本。
    const currentLog=model.PackageInfo.ChangeLog;
    const sameBatch=currentLog?.Title===releaseTitle&&currentLog?.Content===content&&currentLog?.ReleaseTime===releaseTime;
    const parts=String(model.PackageInfo.Version).replace(/^v/,'').split('.').map(Number);
    if(!sameBatch)parts[parts.length-1]++;
    const version='v'+parts.join('.');model.PackageInfo.Version=version;
    if(!sameBatch)model.PackageInfo.ChangeHistory=`${releaseTime.slice(0,10)} ${version} ${content}\n${model.PackageInfo.ChangeHistory||''}`;
    model.PackageInfo.ChangeLog={Version:version,Title:releaseTitle,ChangeType:'Feature',Content:content,ReleaseTime:releaseTime};
    fs.writeFileSync(file,JSON.stringify(model,null,2)+'\n');
  }
  reports.push({file:filename,changed,version:model.PackageInfo.Version});
}
console.log(JSON.stringify({check,reports},null,2));
