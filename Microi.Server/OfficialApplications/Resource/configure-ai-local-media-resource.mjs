// 仅从已鉴权官方母版的标准导出增量制作候选；不联网发布、不改同步基线或客户配置。
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {validateOfficialPackageChangeLog} from './resource-sync-core.mjs';
import {localMediaReleaseDefinitions,officialPackageChangeLogDefinitions} from './configure-official-package-changelogs.mjs';
import {compareSemanticVersions} from './application-store-replica-sync.mjs';
import {packageDefinitions} from './configure-v8-first-platform-packages.mjs';
import {validateGeneratorAiTrialPackage} from './ai-trial-generator-contract.mjs';
const aiRelease=localMediaReleaseDefinitions['app.microi.ai-engine.json'];
const saasRelease=localMediaReleaseDefinitions['app.microi.saas-engine.json'];
const legacyNames=['mci_ai_gpu_slot','mci_ai_local_media_receipt'];
const claimName='mci_ai_gpu_claim';
const claimFields=['ResourceId','WorkerId','WorkerInstanceId','TaskKey','BackgroundTaskId','Fence','PromptId',
  'State','Kind','ProfileKey','ReservedVramMiB','ReservedRamBytes','MeasuredImageConcurrency',
  'MeasuredVideoConcurrency','RuntimeFingerprint','ProfileHash','PolicyRevision','ResultJson',
  'Id','CreateTime','UpdateTime','UserId','UserName','IsDeleted'];
// 当前完整包版本只有一份审核定义，防止标准刷新链路把已发布的 V2 责任包降回旧版。
const poolRelease={
  // 该旧结构生成器只交付已审 V2 媒体池，后续超时控制面由版本化发行母版单独生成。
  ai:Object.freeze({"version":"v9.1.2","serverMinVersion":"9.1.11","title":"授权数据库聚合","changeType":"Improvement","content":"安全业务问数在支持的 API 上由数据库完成授权后的计数、定点数值合计与状态分布，明细继续分页。旧版 API 在滚动升级期间沿用原汇总限制。只变更日期的追问保留原统计方式。","releaseTime":"2026-11-21 17:40:00"}),
  saas:officialPackageChangeLogDefinitions['app.microi.saas-engine.json']
};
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
  // 媒体结构投影不能丢弃已发布的独立试用扩展，也不能接受只有匿名接口而没有配套结构的半套包。
  const trialKeys=validateGeneratorAiTrialPackage(ai);
  const nativeTables=nativeExport.DiyTables||[];
  const includesClaim=nativeTables.some(x=>x.Name===claimName);
  const names=includesClaim?[...legacyNames,claimName]:legacyNames;
  if(nativeTables.length!==names.length||new Set(nativeTables.map(x=>x.Name)).size!==names.length||nativeTables.some(x=>!names.includes(x.Name))||(nativeExport.SysMenus||[]).length||(nativeExport.DataSets||[]).length)throw new Error('Native export must contain exactly two or three structure-only tables.');
  const ids=new Set(nativeTables.map(x=>x.Id));
  if((nativeExport.DiyFields||[]).length!==(includesClaim?44:20)||nativeExport.DiyFields.some(x=>!ids.has(x.TableId)||Number(x.Readonly)!==1))throw new Error('Native field closure/readonly mismatch.');
  if(includesClaim){
    const claim=nativeTables.find(x=>x.Name===claimName);
    const fields=nativeExport.DiyFields.filter(x=>x.TableId===claim.Id).map(x=>x.Name).sort();
    if(JSON.stringify(fields)!==JSON.stringify([...claimFields].sort()))throw new Error('Claim field closure mismatch.');
  }
  const indexes=[
    ['mci_ai_gpu_slot','ux_mci_ai_gpu_slot_resource',['ResourceId'],true],
    ['mci_ai_local_media_receipt','ux_mci_ai_local_media_receipt_task',['TaskKey'],true],
    ...(includesClaim?[[claimName,'ux_mci_ai_gpu_claim_task',['TaskKey'],true],
      [claimName,'idx_mci_ai_gpu_claim_resource_state',['ResourceId','State'],false],
      [claimName,'idx_mci_ai_gpu_claim_worker_state',['ResourceId','WorkerId','State'],false]]:[])
  ];
  for(const [table,index,columns,unique] of indexes){
    const sql=`CREATE ${unique?'UNIQUE ':''}INDEX \`${index}\` ON \`${table}\` (${columns.map(x=>`\`${x}\``).join(',')});`;
    if(!nativeExport.DDLStatements.some(x=>x.TableName===table&&x.DDL===sql))throw new Error('Missing physical '+(unique?'unique ':'')+'index: '+index);
  }
  appendUnique(ai.DiyTables,nativeTables,x=>x.Id);
  appendUnique(ai.DiyFields,nativeExport.DiyFields,x=>x.Id);
  appendUnique(ai.PhysicalColumns,nativeExport.PhysicalColumns.filter(x=>names.includes(x.TABLE_NAME)),x=>x.TABLE_NAME+':'+x.COLUMN_NAME);
  appendUnique(ai.DDLStatements,nativeExport.DDLStatements.filter(x=>names.includes(x.TableName)),x=>x.TableName+':'+(x.DDL.match(/^CREATE (?:UNIQUE )?INDEX `([^`]+)`/)?.[1]||'table'));
  const runtime=configExport.SysApiEngines?.find(x=>x.ApiEngineKey==='platform-ai-runtime');
  // 本生成器负责历史CPU结构，不得因为其它已审核AI能力增量而拒绝当前完整母版；
  // 可接受版本仍受受审定义约束，未知更高版本以及正文标记缺失继续失败关闭。
  const definition=packageDefinitions.find(x=>x.file==='app.microi.ai-engine.json');
  const reviewedRuntime=definition.engines.find(x=>x.key==='platform-ai-runtime').version;
  if(!['v1.1.6',reviewedRuntime].includes(runtime?.Version)||!runtime.ApiV8Code?.includes('AI_LOCAL_MEDIA_MANAGED_V1')||!runtime.ApiV8Code.includes('OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1'))throw new Error('Managed engine is not verified in mother export.');
  const pos=ai.SysApiEngines.findIndex(x=>x.ApiEngineKey==='platform-ai-runtime');
  if(pos<0)throw new Error('AI runtime owner missing.');
  // 官方导出只证明当前Managed版本；现包运行时更高时拒绝降正文，输入仍保持原样。
  if(compareSemanticVersions(ai.SysApiEngines[pos].Version,runtime.Version)>0)throw new Error('Managed engine version is newer than reviewed export; refusing downgrade.');
  ai.SysApiEngines[pos]=clone(runtime);
  const expectedKeys=[...(ai.SysApiEngines.some(x=>x.ApiEngineKey==='platform-mcp-conversation')
    ?definition.exactEngineKeys:definition.exactEngineKeys.filter(x=>x!=='platform-mcp-conversation')),...trialKeys];
  if(JSON.stringify(ai.SysApiEngines.map(x=>x.ApiEngineKey).sort())!==JSON.stringify([...expectedKeys].sort())||ai.ResourcePolicies?.ApiEngines?.['platform-ai-runtime']?.UpgradePolicy!=='Managed')throw new Error('AI owner closure changed.');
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
  if(includesClaim){
    ai.PackageInfo.RequiredPlatformCapabilities=[...new Set([...ai.PackageInfo.RequiredPlatformCapabilities,
      'Table:mci_ai_gpu_claim','ServerFeature:AiLocalMediaDurablePoolV2'])];
    if(!releaseTime)throw new Error('V2 candidate requires explicit release time.');
  }
  const selectedAi=includesClaim?poolRelease.ai:aiRelease,selectedSaas=includesClaim?poolRelease.saas:saasRelease;
  setVersion(ai,selectedAi.version,selectedAi.title,selectedAi.content,releaseTime===undefined?selectedAi.releaseTime:releaseTime,selectedAi.changeType,selectedAi.serverMinVersion);
  setVersion(saas,selectedSaas.version,selectedSaas.title,selectedSaas.content,releaseTime===undefined?selectedSaas.releaseTime:releaseTime,selectedSaas.changeType,selectedSaas.serverMinVersion);
  for(const [name,model] of [['ai-engine',ai],['saas-engine',saas]])validateOfficialPackageChangeLog(`app.microi.${name}.json`,JSON.stringify(model));
  return {ai,saas};
}
async function main(){
  const directory=dirname(fileURLToPath(import.meta.url));
  const args=process.argv.slice(2),releaseIndex=args.indexOf('--release-time');
  if(releaseIndex>=0&&(releaseIndex===args.length-1||args.indexOf('--release-time',releaseIndex+1)>=0))throw new Error('Pass one --release-time value.');
  const releaseTime=releaseIndex<0?undefined:args[releaseIndex+1];
  if(releaseTime!==undefined&&!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(releaseTime))throw new Error('Release time must be YYYY-MM-DD HH:mm:ss.');
  const inputs=args.filter((x,index)=>x!=='--write'&&(releaseIndex<0||(index!==releaseIndex&&index!==releaseIndex+1)));
  if(inputs.length!==2)throw new Error('Pass native-tables-export.json and runtime-and-saas-export.json from the official standard exporter; V2 requires --release-time; --write updates candidates only.');
  const read=x=>readFileSync(x,'utf8');
  const nativeText=read(inputs[0]),configText=read(inputs[1]);
  const result=configureLocalMediaPackages(JSON.parse(read(resolve(directory,'app.microi.ai-engine.json'))),JSON.parse(read(resolve(directory,'app.microi.saas-engine.json'))),JSON.parse(nativeText),JSON.parse(configText),{releaseTime});
  const report={published:false,serverMinVersions:{ai:result.ai.PackageInfo.ServerMinVersion,saas:result.saas.PackageInfo.ServerMinVersion},inputSha256:{native:sha256(nativeText),runtimeAndSaas:sha256(configText)},packages:[]};
  for(const [name,model] of [['ai-engine',result.ai],['saas-engine',result.saas]]){
    const content=JSON.stringify(model,null,2)+'\n';
    if(process.argv.includes('--write'))writeFileSync(resolve(directory,`app.microi.${name}.json`),content);
    report.packages.push({name,version:model.PackageInfo.Version,sha256:sha256(content),bytes:Buffer.byteLength(content),tables:model.DiyTables.length,fields:model.DiyFields.length,ddl:model.DDLStatements.length});
  }
  console.log(JSON.stringify(report,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
