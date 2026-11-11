// 仅从已鉴权官方母版的标准导出增量制作候选；不联网发布、不改同步基线或客户配置。
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {validateOfficialPackageChangeLog} from './resource-sync-core.mjs';
const names=['mci_ai_gpu_slot','mci_ai_local_media_receipt'];
export const sha256=x=>createHash('sha256').update(x).digest('hex');
const clone=x=>JSON.parse(JSON.stringify(x));
function appendUnique(target,source,key){for(const row of source){const id=key(row);const old=target.find(x=>key(x)===id);if(old){if(JSON.stringify(old)!==JSON.stringify(row))throw new Error('Existing metadata conflict: '+id);}else target.push(clone(row));}}
function setVersion(model,version,title,content,time){
  const info=model.PackageInfo;
  const line=`${time.slice(0,10)} ${version} ${content}`;
  info.Version=version;info.ServerMinVersion='9.0.0';
  if(!String(info.ChangeHistory||'').split(/\r?\n/).includes(line))info.ChangeHistory=`${line}\n${info.ChangeHistory||''}`.trimEnd();
  info.ChangeLog={Version:version,Title:title,ChangeType:'Feature',Content:content,ReleaseTime:time};
  for(const [count,key] of Object.entries({TableCount:'DiyTables',FieldCount:'DiyFields',DDLCount:'DDLStatements',PhysicalColumnCount:'PhysicalColumns',MenuCount:'SysMenus',ApiEngineCount:'SysApiEngines'}))info[count]=(model[key]||[]).length;
}
export function configureLocalMediaPackages(aiInput,saasInput,nativeExport,configExport,{releaseTime='2026-11-11 16:40:00'}={}){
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
  if(runtime?.Version!=='v1.1.5'||!runtime.ApiV8Code?.includes('AI_LOCAL_MEDIA_MANAGED_V1')||!runtime.ApiV8Code.includes('OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1'))throw new Error('Managed engine is not verified in mother export.');
  const pos=ai.SysApiEngines.findIndex(x=>x.ApiEngineKey==='platform-ai-runtime');
  if(pos<0)throw new Error('AI runtime owner missing.');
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
    'ApiEngine:platform-ai-runtime@v1.1.5','V8.AI.GetLocalMediaModels','V8.AI.QueueLocalMedia','V8.AI.GetLocalMediaTask',
    'V8.Method.RequireLocalMediaDispatchContext','ServerFeature:AiLocalMediaDurableGpuSlotV1',
    'Table:mci_background_task','ServerField:sys_osclients.AiLocalMediaRuntime'])];
  const aiContent='新增本机图像与视频统一持久队列及三项身份绑定原子入口，补齐物理GPU槽和永久执行收据结构、只读元数据与唯一索引。所有用户和模型重推理串行；未知提交不重发，结果保存在本人私有HDFS。需要匹配的Core、AI、API 9.0.0及后台任务、SaaS运行配置和已实测批准工作流；默认不启用，不携带客户配置、模型、业务准入或运行数据。';
  const saasContent='新增主租户本机媒体调度实体配置AiLocalMediaRuntime，归入既有后端运行配置Tab，保持默认空与关闭。只交付字段和物理列，不复制Endpoint、GPU、批准图、凭据或客户业务配置。需要匹配的Core、AI、API 9.0.0和AI助手本机队列资源；不增加环境变量或appsettings第二配置源。';
  setVersion(ai,'v7.8.0','本机媒体统一队列与私有执行结果',aiContent,releaseTime);
  setVersion(saas,'v8.8.21','主租户本机媒体运行配置',saasContent,releaseTime);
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
  const report={published:false,serverMinVersion:'9.0.0',inputSha256:{native:sha256(nativeText),runtimeAndSaas:sha256(configText)},packages:[]};
  for(const [name,model] of [['ai-engine',result.ai],['saas-engine',result.saas]]){
    const content=JSON.stringify(model,null,2)+'\n';
    if(process.argv.includes('--write'))writeFileSync(resolve(directory,`app.microi.${name}.json`),content);
    report.packages.push({name,version:model.PackageInfo.Version,sha256:sha256(content),bytes:Buffer.byteLength(content),tables:model.DiyTables.length,fields:model.DiyFields.length,ddl:model.DDLStatements.length});
  }
  console.log(JSON.stringify(report,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
