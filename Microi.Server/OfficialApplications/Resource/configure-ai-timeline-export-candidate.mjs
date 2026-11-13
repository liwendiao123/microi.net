// 仅构造可审阅候选；无网络、无母版写入、不推进.resource-sync-base、不发布商城。
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const clone=x=>JSON.parse(JSON.stringify(x));
const hash=x=>createHash('sha256').update(x).digest('hex');
const id=key=>{const h=hash('app.microi.ai-timeline-v1:'+key);return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20,32)}`;};
export const receiptTable='mci_ai_timeline_receipt';
export function configureTimelineCandidates(aiInput,saasInput,runtimeSource,releaseTime){
 const ai=clone(aiInput),saas=clone(saasInput),tableId=id(receiptTable);
 if(ai.PackageInfo.Version!=='v7.8.2'||saas.PackageInfo.Version!=='v8.8.23')throw Error('Requires reviewed 902 package baseline; merge newer versions explicitly.');
 if(ai.DiyTables.some(x=>x.Name===receiptTable)||saas.DiyFields.some(x=>x.Name==='AiTimelineExportRuntime'))throw Error('Candidate resources already present; review rather than silently overwrite.');
 if(!runtimeSource.includes('Version: v1.1.6')||!runtimeSource.includes('AI_CPU_TIMELINE_MANAGED_V1'))throw Error('Timeline managed candidate not found.');
 const specs=[['Id','varchar(36)','Id'],['CreateTime','datetime','创建时间'],['UpdateTime','datetime','修改时间'],
  ['UserId','varchar(36)','创建人Id'],['UserName','varchar(255)','创建人'],['IsDeleted','int','是否已删除'],
  ['NativeTaskId','varchar(32)','原生任务编号'],['OwnerId','varchar(100)','任务负责人'],['RequestHash','varchar(64)','不可变请求摘要'],
  ['Fence','bigint','原生执行栅栏'],['StateJson','longtext','CPU执行收据']];
 ai.DiyTables.push({Id:tableId,Name:receiptTable,Description:'AI时间线CPU执行收据（系统内部）',ReadPrimary:1,V8Limit:0,IsDeleted:0,FormOpenWidth:'720px',FormOpenType:'Drawer'});
 for(const [i,[name,type,label]] of specs.entries()){
  ai.DiyFields.push({Id:id(receiptTable+':'+name),TableId:tableId,TableName:receiptTable,Name:name,Label:label,Type:type,
   Component:name==='StateJson'?'CodeEditor':type==='datetime'?'DateTime':name==='Id'?'Guid':'Text',Readonly:1,Visible:0,AppVisible:0,
   InTableEdit:0,Unique:name==='NativeTaskId'?1:0,NameConfirm:1,NotEmpty:0,Sort:i+1,TableWidth:160});
  ai.PhysicalColumns.push({TABLE_NAME:receiptTable,COLUMN_NAME:name,COLUMN_TYPE:type,DATA_TYPE:type.split('(')[0],IS_NULLABLE:['CreateTime','UpdateTime','UserId','UserName','IsDeleted'].includes(name)?'YES':'NO',
   COLUMN_DEFAULT:null,COLUMN_COMMENT:label,COLUMN_KEY:name==='Id'?'PRI':name==='NativeTaskId'?'UNI':'',EXTRA:'',ORDINAL_POSITION:i+1});
 }
 ai.DDLStatements.push({TableName:receiptTable,TableId:tableId,DDL:`CREATE TABLE IF NOT EXISTS \`${receiptTable}\` (\n${specs.map(([name,type,label])=>`  \`${name}\` ${type} ${['CreateTime','UpdateTime','UserId','UserName','IsDeleted'].includes(name)?'NULL':'NOT NULL'}${name==='Id'?' PRIMARY KEY':''} COMMENT '${label}'`).join(',\n')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`},
  {TableName:receiptTable,TableId:tableId,IndexName:'ux_mci_ai_timeline_receipt_task',DDL:`CREATE UNIQUE INDEX \`ux_mci_ai_timeline_receipt_task\` ON \`${receiptTable}\` (\`NativeTaskId\`);`});
 const engine=ai.SysApiEngines.find(x=>x.ApiEngineKey==='platform-ai-runtime');
 if(!engine||engine.Version!=='v1.1.6'||ai.ResourcePolicies.ApiEngines['platform-ai-runtime'].UpgradePolicy!=='Managed')throw Error('Managed owner baseline mismatch.');
 engine.ApiV8Code=runtimeSource;engine.Version='v1.1.6';
 const configTemplate=saas.DiyFields.find(x=>x.Name==='AiLocalMediaRuntime'),configColumn=saas.PhysicalColumns.find(x=>x.TABLE_NAME==='sys_osclients'&&x.COLUMN_NAME==='AiLocalMediaRuntime');
 if(!configTemplate||!configColumn)throw Error('Authoritative SaaS runtime template missing.');
 const field={...clone(configTemplate),Id:id('sys_osclients:AiTimelineExportRuntime'),Name:'AiTimelineExportRuntime',Label:'CPU时间线导出配置',Sort:Number(configTemplate.Sort)+1,
  Description:'仅主租户管理员配置CPU导出Enabled、Threads(1-4)、超时和字节/磁盘预算；空值默认关闭。生成媒体默认8GiB/硬32GiB，复用PrivateFileUpload/1签名分片；普通交互上传限制不变。固定24fps/最多1200镜100分钟，需9.0.3正式API内FFmpeg及8TB资料盘bind。不得配置程序、路径、URL、凭据或GPU。支持本人原生FLAC/WAV配音、逐镜mix/replace、保留原声，以及私有FileUpload附件检查收据和最多16条数值位置配乐轨；字幕尚未接通。'};
 delete field.CreateTime;saas.DiyFields.push(field);
 saas.PhysicalColumns.push({...clone(configColumn),COLUMN_NAME:field.Name,COLUMN_COMMENT:field.Label,ORDINAL_POSITION:Math.max(...saas.PhysicalColumns.filter(x=>x.TABLE_NAME==='sys_osclients').map(x=>Number(x.ORDINAL_POSITION)))+1});
 const ddl=saas.DDLStatements.find(x=>x.TableName==='sys_osclients'&&/^CREATE TABLE/i.test(x.DDL));
 if(!ddl||!ddl.DDL.includes('\n)'))throw Error('SaaS authoritative CREATE TABLE missing.');
 ddl.DDL=ddl.DDL.replace('\n)',",\n  `AiTimelineExportRuntime` mediumtext NULL COMMENT 'CPU时间线导出配置'\n)");
 function release(model,version,title,content){const p=model.PackageInfo;p.Version=version;p.ServerMinVersion='9.0.3';p.ChangeLog={Version:version,Title:title,ChangeType:'Feature',Content:content,ReleaseTime:releaseTime};p.ChangeHistory=`${releaseTime.slice(0,10)} ${version} ${content}\n${p.ChangeHistory||''}`;
  for(const [key,array]of Object.entries({TableCount:'DiyTables',FieldCount:'DiyFields',DDLCount:'DDLStatements',PhysicalColumnCount:'PhysicalColumns',ApiEngineCount:'SysApiEngines'}))p[key]=model[array].length;}
 const content='新增身份绑定的私有原生镜头探针和CPU有声时间线导出：稳定RequestId、冻结SHA/探针、每镜最多5秒、固定24fps、最多1200镜100分钟；独立CPU队列、PrivateFileUpload/1受控生成媒体分片、32GiB硬上限、私有HDFS完整回读与fence收据，未知只认领同一已存在且SHA匹配对象。默认关闭，音频引用绑定本人已完成原生结果；正常上传音乐通过标准私有FileUpload字段、当前菜单/角色/owner和首检上传证明读取，CPU检查收据不冒充模型任务，最多16条数值位置配乐与逐镜旁白固定混音。同音乐每fence只下载一次，恢复累计预算去重；撤权、改引用和实测SHA/探针不符拒绝。默认保留原声，PCM中间件后仅最终一次AAC编码；不改普通上传限制、不携带客户开关/模型/GPU/用户/执行数据。需匹配9.0.3宿主、FFmpeg与独立资料盘挂载；声明上限不代表长片性能或一致性验收。';
 release(ai,'v7.8.3','原生CPU有声时间线与私有资产探针',content);
 release(saas,'v8.8.24','CPU时间线安全预算配置',content);
 ai.PackageInfo.RequiredPlatformCapabilities=[...new Set([...(ai.PackageInfo.RequiredPlatformCapabilities||[]),'ApiEngine:platform-ai-runtime@v1.1.6',
  'V8.AI.GetTimelineExportCapabilities','V8.AI.InspectTimelineSource','V8.AI.InspectPrivateAudioAsset','V8.AI.QueueTimelineExport','V8.AI.GetTimelineExportTask','ServerField:sys_osclients.AiTimelineExportRuntime','ServerFeature:AiCpuTimelineV1','Table:mci_background_task'])];
 if(ai.SysMenus.some(x=>x.DiyTableId===tableId)||ai.DataSets.some(x=>x.TableName===receiptTable)||saas.DataSets.some(x=>x.TableName==='sys_osclients'&&x.Rows?.length))throw Error('Runtime/config data must not be published.');
 return {ai,saas,resources:{DiyTables:ai.DiyTables.filter(x=>x.Id===tableId),DiyFields:ai.DiyFields.filter(x=>x.TableId===tableId),PhysicalColumns:ai.PhysicalColumns.filter(x=>x.TABLE_NAME===receiptTable),DDLStatements:ai.DDLStatements.filter(x=>x.TableName===receiptTable),SaaSField:field,SaaSColumn:saas.PhysicalColumns.find(x=>x.COLUMN_NAME===field.Name),SysMenus:[],DataSets:[]}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const output=process.argv[2];if(!output)throw Error('Pass an explicit candidate-only output directory.');mkdirSync(output,{recursive:true});
 const read=name=>readFileSync(resolve(root,name),'utf8');const baselineAi=read('app.microi.ai-engine.json'),baselineSaaS=read('app.microi.saas-engine.json');
 const result=configureTimelineCandidates(JSON.parse(baselineAi),JSON.parse(baselineSaaS),read('platform-ai-runtime.js'),new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium',hour12:false}).format(new Date()));
 const manifest={CandidateOnly:true,Published:false,Deployed:false,GeneratedAtUtc:new Date().toISOString(),ReleaseTimeZone:'Asia/Shanghai',ServerMinVersion:'9.0.3',Baseline:{AI:hash(baselineAi),SaaS:hash(baselineSaaS)},Packages:[]};
 for(const[name,model]of [['ai-engine',result.ai],['saas-engine',result.saas],['timeline-structural-resources',result.resources]]){const text=JSON.stringify(model,null,2)+'\n';writeFileSync(resolve(output,`app.microi.${name}.candidate.json`),text);manifest.Packages.push({Name:name,Version:model.PackageInfo?.Version,Sha256:hash(text),Bytes:Buffer.byteLength(text)});}
 writeFileSync(resolve(output,'package-candidates.manifest.json'),JSON.stringify(manifest,null,2)+'\n');console.log(JSON.stringify(manifest));
}
