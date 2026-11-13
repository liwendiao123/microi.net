// 仅从已鉴权官方母版的标准导出增量制作候选；不联网发布、不改同步基线或客户配置。
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {validateOfficialPackageChangeLog} from './resource-sync-core.mjs';
import {localMediaReleaseDefinitions} from './configure-official-package-changelogs.mjs';
import {compareSemanticVersions} from './application-store-replica-sync.mjs';
const aiRelease=localMediaReleaseDefinitions['app.microi.ai-engine.json'];
const saasRelease=localMediaReleaseDefinitions['app.microi.saas-engine.json'];
const names=['mci_ai_gpu_slot','mci_ai_local_media_receipt'];
export const sha256=x=>createHash('sha256').update(x).digest('hex');
const clone=x=>JSON.parse(JSON.stringify(x));
function appendUnique(target,source,key){for(const row of source){const id=key(row);const old=target.find(x=>key(x)===id);if(old){if(JSON.stringify(old)!==JSON.stringify(row))throw new Error('Existing metadata conflict: '+id);}else target.push(clone(row));}}
function setVersion(model,version,title,content,time,changeType='Fix',serverMinVersion='9.0.2'){
  const info=model.PackageInfo;
  // 只为当前/旧包登记已审核发行；更高包的版本、整条日志和历史保持，不能伪装回退。
  const preserveNewerRelease=compareSemanticVersions(info.Version,version)>0;
  if(compareSemanticVersions(info.ServerMinVersion,serverMinVersion)<0)info.ServerMinVersion=serverMinVersion;
  if(!preserveNewerRelease){
    const line=`${time.slice(0,10)} ${version} ${content}`;
    info.Version=version;
    if(!String(info.ChangeHistory||'').split(/\r?\n/).includes(line))info.ChangeHistory=`${line}\n${info.ChangeHistory||''}`.trimEnd();
    info.ChangeLog={Version:version,Title:title,ChangeType:changeType,Content:content,ReleaseTime:time};
  }
  for(const [count,key] of Object.entries({TableCount:'DiyTables',FieldCount:'DiyFields',DDLCount:'DDLStatements',PhysicalColumnCount:'PhysicalColumns',MenuCount:'SysMenus',ApiEngineCount:'SysApiEngines'}))info[count]=(model[key]||[]).length;
}
export function configureLocalMediaPackages(aiInput,saasInput,nativeExport,configExport,{releaseTime}={}){
  const ai=clone(aiInput),saas=clone(saasInput);
  const nativeTables=nativeExport.DiyTables||[];
  if(nativeTables.length!==2||nativeTables.some(x=>!names.includes(x.Name))||(nativeExport.SysMenus||[]).length||(nativeExport.DataSets||[]).length)throw new Error('Native export must contain exactly two structure-only tables.');
  const ids=new Set(nativeTables.map(x=>x.Id));
  if((nativeExport.DiyFields||[]).length!==20||nativeExport.DiyFields.some(x=>!ids.has(x.TableId)||Number(x.Readonly)!==1))throw new Error('Native field closure/readonly mismatch.');
  for(const [table,index,column] of [['mci_ai_gpu_slot','ux_mci_ai_gpu_slot_resource','ResourceId'],['mci_ai_local_media_receipt','ux_mci_ai_local_media_receipt_task','TaskKey']]){
    if(!nativeExport.DDLStatements.some(x=>x.TableName===table&&x.DDL===`CREATE UNIQUE INDEX \`${index}\` ON \`${table}\` (\`${column}\`);`))throw new Error('Missing physical unique index: '+index);
  }
  appendUnique(ai.DiyTables,nativeTables,x=>x.Id);
  appendUnique(ai.DiyFields,nativeExport.DiyFields,x=>x.Id);
  appendUnique(ai.PhysicalColumns,nativeExport.PhysicalColumns.filter(x=>names.includes(x.TABLE_NAME)),x=>x.TABLE_NAME+':'+x.COLUMN_NAME);
  appendUnique(ai.DDLStatements,nativeExport.DDLStatements.filter(x=>names.includes(x.TableName)),x=>x.TableName+':'+(x.DDL.match(/^CREATE UNIQUE INDEX `([^`]+)`/)?.[1]||'table'));
  const runtime=configExport.SysApiEngines?.find(x=>x.ApiEngineKey==='platform-ai-runtime');
  if(runtime?.Version!=='v1.1.6'||!runtime.ApiV8Code?.includes('AI_LOCAL_MEDIA_MANAGED_V1')||!runtime.ApiV8Code.includes('OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1'))throw new Error('Managed engine is not verified in mother export.');
  const pos=ai.SysApiEngines.findIndex(x=>x.ApiEngineKey==='platform-ai-runtime');
  if(pos<0)throw new Error('AI runtime owner missing.');
  // 官方导出只证明当前Managed版本；现包运行时更高时拒绝降正文，输入仍保持原样。
  if(compareSemanticVersions(ai.SysApiEngines[pos].Version,runtime.Version)>0)throw new Error('Managed engine version is newer than reviewed export; refusing downgrade.');
  ai.SysApiEngines[pos]=clone(runtime);
  if(ai.SysApiEngines.length!==4||ai.ResourcePolicies?.ApiEngines?.['platform-ai-runtime']?.UpgradePolicy!=='Managed')throw new Error('AI owner closure changed.');
  const table=saas.DiyTables.find(x=>x.Name==='sys_osclients');
  const fields=configExport.DiyFields.filter(x=>x.TableId===table?.Id&&x.Name==='AiLocalMediaRuntime');
  const columns=configExport.PhysicalColumns.filter(x=>x.TABLE_NAME==='sys_osclients'&&x.COLUMN_NAME==='AiLocalMediaRuntime');
  if(fields.length!==1||fields[0].Type!=='mediumtext'||fields[0].Component!=='CodeEditor'||columns.length!==1)throw new Error('SaaS field physical closure mismatch.');
  if(!JSON.stringify(table.Tabs||'').includes(fields[0].Tab))throw new Error('SaaS runtime tab missing.');
  appendUnique(saas.DiyFields,fields,x=>x.Id);
  appendUnique(saas.PhysicalColumns,columns,x=>x.TABLE_NAME+':'+x.COLUMN_NAME);
  const ddl=saas.DDLStatements.find(x=>x.TableName==='sys_osclients'&&/^CREATE TABLE/i.test(x.DDL));
  const authoritative=configExport.DDLStatements.find(x=>x.TableName==='sys_osclients'&&/^CREATE TABLE/i.test(x.DDL));
  const line=authoritative?.DDL.split('\n').find(x=>/^\s*`AiLocalMediaRuntime`\s/.test(x));
  if(!ddl||!line||!/mediumtext/i.test(line)||!ddl.DDL.includes('\n)'))throw new Error('SaaS creation DDL missing authoritative field.');
  // 保留其它表列，只从母版标准DDL取该物理字段，避免覆盖并行维护的SaaS资源。
  if(!ddl.DDL.includes('`AiLocalMediaRuntime`'))ddl.DDL=ddl.DDL.replace('\n)',',\n'+line.replace(/,\s*$/,'')+'\n)');
  ai.PackageInfo.RequiredPlatformCapabilities=[...new Set([...(ai.PackageInfo.RequiredPlatformCapabilities||[]),
    'ApiEngine:platform-ai-runtime@v1.1.5','ApiEngine:platform-ai-runtime@v1.1.6',
    'V8.AI.GetTimelineExportCapabilities','V8.AI.InspectTimelineSource','V8.AI.InspectPrivateAudioAsset','V8.AI.QueueTimelineExport','V8.AI.GetTimelineExportTask',
    'V8.AI.GetLocalMediaModels','V8.AI.QueueLocalMedia','V8.AI.GetLocalMediaTask',
    'V8.Method.RequireLocalMediaDispatchContext','ServerFeature:AiLocalMediaDurableGpuSlotV1','ServerFeature:AiLocalMediaAdmissionManagedProtocolV1',
    'Table:mci_background_task','ServerField:sys_osclients.AiLocalMediaRuntime'])];
  setVersion(ai,aiRelease.version,aiRelease.title,aiRelease.content,releaseTime===undefined?aiRelease.releaseTime:releaseTime,aiRelease.changeType,aiRelease.serverMinVersion);
  setVersion(saas,saasRelease.version,saasRelease.title,saasRelease.content,releaseTime===undefined?saasRelease.releaseTime:releaseTime,saasRelease.changeType,saasRelease.serverMinVersion);
  for(const [name,model] of [['ai-engine',ai],['saas-engine',saas]])validateOfficialPackageChangeLog(`app.microi.${name}.json`,JSON.stringify(model));
  return {ai,saas};
}
async function main(){
  const directory=dirname(fileURLToPath(import.meta.url));
  const inputs=process.argv.slice(2).filter(x=>x!=='--write');
  if(inputs.length!==2)throw new Error('Pass native-tables-export.json and runtime-and-saas-export.json from the official standard exporter; --write updates candidates only.');
  const read=x=>readFileSync(x,'utf8');
  const nativeText=read(inputs[0]),configText=read(inputs[1]);
  const result=configureLocalMediaPackages(JSON.parse(read(resolve(directory,'app.microi.ai-engine.json'))),JSON.parse(read(resolve(directory,'app.microi.saas-engine.json'))),JSON.parse(nativeText),JSON.parse(configText));
  const report={published:false,serverMinVersions:{ai:result.ai.PackageInfo.ServerMinVersion,saas:result.saas.PackageInfo.ServerMinVersion},inputSha256:{native:sha256(nativeText),runtimeAndSaas:sha256(configText)},packages:[]};
  for(const [name,model] of [['ai-engine',result.ai],['saas-engine',result.saas]]){
    const content=JSON.stringify(model,null,2)+'\n';
    if(process.argv.includes('--write'))writeFileSync(resolve(directory,`app.microi.${name}.json`),content);
    report.packages.push({name,version:model.PackageInfo.Version,sha256:sha256(content),bytes:Buffer.byteLength(content),tables:model.DiyTables.length,fields:model.DiyFields.length,ddl:model.DDLStatements.length});
  }
  console.log(JSON.stringify(report,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
