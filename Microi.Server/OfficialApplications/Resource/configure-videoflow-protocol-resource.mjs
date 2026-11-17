import {advanceOfficialPackageVersion,validateOfficialPackageChangeLog} from './resource-sync-core.mjs';

const receiptNames=['mci_ai_videoflow_model_receipt','mci_ai_videoflow_file_receipt'];
export function mergeVideoFlowMother(model,exported,{kind,version,releaseTime,serverMinVersion}){
 const output=structuredClone(model),names=kind==='saas'?['sys_osclients']:receiptNames;
 const tables=exported.DiyTables.filter(row=>names.includes(row.Name));
 if(tables.length!==names.length||names.some(name=>tables.filter(row=>row.Name===name).length!==1))throw Error('VideoFlowMotherTableClosureInvalid');
 const ids=new Set(tables.map(row=>row.Id));
 const fields=structuredClone(exported.DiyFields.filter(row=>ids.has(row.TableId)));
 const columns=exported.PhysicalColumns.filter(row=>names.includes(row.TABLE_NAME));
 const ddls=exported.DDLStatements.filter(row=>names.includes(row.TableName)).map(row=>{
  const next=structuredClone(row);
  if(!/CREATE\s+TABLE/i.test(next.DDL||''))return next;
  const physical=new Set(columns.filter(column=>column.TABLE_NAME===row.TableName).map(column=>column.COLUMN_NAME));
  const table=tables.find(table=>table.Name===row.TableName);
  const virtual=new Set(fields.filter(field=>field.TableId===table.Id&&!field.Type&&['CollapseGroup','Divider','Tabs'].includes(field.Component)&&!physical.has(field.Name)).map(field=>field.Name));
  // 母版布局组没有物理列；标准导出的旧DDL可能仍给它虚构varchar，明确排除已证明为纯布局的行。
  next.DDL=next.DDL.split('\n').filter(line=>{const name=line.match(/^\s*`([A-Za-z_][A-Za-z0-9_]*)`\s+[A-Za-z]/)?.[1];return !name||!virtual.has(name);}).join('\n').replace(/,\s*\n\)/g,'\n)');
  for(const [,name] of next.DDL.matchAll(/(?:^|[,\n(])\s*`([A-Za-z_][A-Za-z0-9_]*)`\s+[A-Za-z]/g))if(!physical.has(name))throw Error('VideoFlowMotherDDLPhysicalColumnMissing:'+name);
  return next;
 });
 if((exported.DataSets||[]).some(row=>(row.Rows||row.Data||[]).length))throw Error('VideoFlowMotherContainsBusinessData');
 if(kind==='saas'){
  const expected=['Enabled','ServiceUrl','SharedSecret','TimeoutSeconds','AllowedOrigins','ModelId','Models'].map(name=>'AiVideoFlow'+name);
  // 新CPU并发配置只能消费已从官方母版完整导出的元数据/物理列/DDL；历史七项包保持原合同。
  const cpuName='AiVideoFlowCpuConcurrency';
  const hasCpu=fields.some(row=>row.Name===cpuName)||columns.some(row=>row.COLUMN_NAME===cpuName)
   ||ddls.some(row=>String(row.DDL||'').includes('`'+cpuName+'`'));
  if(hasCpu){
   const cpuFields=fields.filter(row=>row.Name===cpuName),cpuColumns=columns.filter(row=>row.COLUMN_NAME===cpuName);
   if(cpuFields.length!==1||cpuColumns.length!==1)throw Error('VideoFlowCpuConcurrencyMotherClosureInvalid');
   const field=cpuFields[0],column=cpuColumns[0];
   if(field.Type!=='int'||field.Component!=='NumberText'||String(field.DefaultValue)!=='1'
    ||column.DATA_TYPE!=='int'||!/^int(?:\([0-9]+\))?$/.test(column.COLUMN_TYPE||'')
    ||column.IS_NULLABLE!=='YES'||column.COLUMN_DEFAULT!==null&&String(column.COLUMN_DEFAULT)!=='1')
    throw Error('VideoFlowCpuConcurrencyPhysicalContractInvalid');
   // 标准 AddField 的 DefaultValue 是表单默认；官方新列物理可空且默认NULL，运行时NULL按1。
   // 同时兼容已明确声明DEFAULT1的旧母版，拒绝其它默认值，不伪造母版DDL或改真实配置行。
   if(!ddls.some(row=>row.TableName==='sys_osclients'&&/CREATE\s+TABLE/i.test(row.DDL||'')
    &&/^\s*`AiVideoFlowCpuConcurrency`\s+int(?:\([0-9]+\))?\s+NULL(?:\s+DEFAULT\s+(?:NULL|'1'|1))?(?:\s+COMMENT\s+'[^']*')?,?\s*$/mi.test(row.DDL||'')))
    throw Error('VideoFlowCpuConcurrencyDDLClosureInvalid');
   const parts=String(serverMinVersion||'').split('.').map(Number),required=[9,1,13];
   if(!/^[0-9]+\.[0-9]+\.[0-9]+(?:\.[0-9]+)?$/.test(serverMinVersion||'')
    ||!parts.some((part,index)=>part>(required[index]||0)&&parts.slice(0,index).every((value,prior)=>value===(required[prior]||0)))
       &&!parts.every((part,index)=>part===(required[index]||0)))
    throw Error('VideoFlowCpuConcurrencyRuntimeVersionTooLow');
   expected.push(cpuName);
   field.Description='CPU网页导演共享端点并发上限1至4，缺省1；仅正式MCP microi_manage_saas_videoflow以Revision/CAS维护。缩容不取消已受理/未知任务，不占媒体GPU槽；实际Ollama并行和容量需独立运维验收。';
  }

  for(const name of expected)if(fields.filter(row=>row.Name===name).length!==1||columns.filter(row=>row.COLUMN_NAME===name).length!==1)throw Error('VideoFlowSaaSFieldClosureInvalid:'+name);
  const catalog=fields.find(row=>row.Name==='AiVideoFlowModels'),catalogColumn=columns.find(row=>row.COLUMN_NAME==='AiVideoFlowModels');
  if(catalog.Type!=='mediumtext'||catalogColumn.COLUMN_TYPE!=='mediumtext'||catalogColumn.DATA_TYPE!=='mediumtext'||catalogColumn.IS_NULLABLE!=='YES'||catalogColumn.COLUMN_DEFAULT!==null)throw Error('VideoFlowSaaSModelsPhysicalContractInvalid');
  if(!ddls.some(row=>row.TableName==='sys_osclients'&&/CREATE\s+TABLE/i.test(row.DDL||'')&&/^\s*`AiVideoFlowModels`\s+mediumtext\s+NULL(?:\s+COMMENT\s+'[^']*')?,?\s*$/mi.test(row.DDL||'')))throw Error('VideoFlowSaaSModelsDDLClosureInvalid');
  // 新目录须配套可信运行时。发布者显式绑定已核验版本，不能沿用旧桥接的9.0.8门槛。
  if(typeof serverMinVersion!=='string'||!/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(serverMinVersion))throw Error('VideoFlowSaaSModelsRuntimeVersionRequired');
  const minimum=serverMinVersion.split('.').map(Number),legacy=[9,0,8,0];
  if(minimum.some(value=>!Number.isSafeInteger(value))||!minimum.some((value,index)=>value!==legacy[index]&&minimum.slice(0,index).every((part,prior)=>part===legacy[prior])&&value>legacy[index]))throw Error('VideoFlowSaaSModelsRuntimeVersionTooLow');
  if((output.DataSets||[]).some(row=>row.TableName==='sys_osclients'&&(row.Rows||row.Data||[]).length))throw Error('VideoFlowSaaSContainsTenantConfiguration');
  // 母版物理导出也会带入历史解锁状态；保留已发行JWT状态列的锁定合同，不允许普通表单写影视传输配置。
  const signingStatus=fields.find(row=>row.Name==='AuthSecret');
  if(!signingStatus||signingStatus.Readonly!==1||signingStatus.Label!=='JWT密钥状态')throw Error('SigningKeyStatusProjectionContractMissing');
  signingStatus.IsLockField=1;
  for(const field of fields.filter(row=>expected.includes(row.Name))){
   field.Readonly=1;
   field.InTableEdit=0;
   if(field.Name==='AiVideoFlowSharedSecret'){field.Visible=0;field.AppVisible=0;}
  }
  catalog.Description='网页导演可用模型目录，由正式 MCP microi_manage_saas_videoflow Inspect/Save 按 Revision/CAS 维护；仅绑定当前租户受管模型及安全能力元数据，不存地址或密钥。空值兼容原默认模型；普通表单和V8不可编辑，不复制租户目录值。';
  if(!JSON.parse(tables[0].Tabs||'[]').some(tab=>tab.Id==='mci-ai-videoflow-tab'))throw Error('VideoFlowSaaSTabMissing');
 }else for(const table of tables){
  for(const name of ['RequestKey','OwnerId','RequestHash','State','ResultJson'])if(!fields.some(row=>row.TableId===table.Id&&row.Name===name))throw Error('VideoFlowReceiptFieldMissing');
  if(!ddls.some(row=>row.TableName===table.Name&&/CREATE UNIQUE INDEX/i.test(row.DDL||'')&&/\(`RequestKey`\)/.test(row.DDL||'')))throw Error('VideoFlowReceiptPermanentUniqueIndexMissing');
 }
 // 只替换明确拥有的表定义、字段和物理结构；不触碰其它表、引擎、种子数据或租户配置值。
 for(const table of tables){
  const collision=output.DiyTables.find(row=>row.Name===table.Name&&row.Id!==table.Id);
  if(collision)throw Error('VideoFlowMotherStableIdConflict');
 }
 output.DiyTables=[...output.DiyTables.filter(row=>!names.includes(row.Name)),...tables];
 output.DiyFields=[...output.DiyFields.filter(row=>!ids.has(row.TableId)),...fields];
 output.PhysicalColumns=[...output.PhysicalColumns.filter(row=>!names.includes(row.TABLE_NAME)),...columns];
 output.DDLStatements=[...output.DDLStatements.filter(row=>!names.includes(row.TableName)),...ddls];
 const counts={TableCount:'DiyTables',FieldCount:'DiyFields',PhysicalColumnCount:'PhysicalColumns',DDLCount:'DDLStatements'};
 for(const [key,collection] of Object.entries(counts))output.PackageInfo[key]=output[collection].length;
 output.PackageInfo.ServerMinVersion=kind==='saas'?serverMinVersion:'9.0.8';
 output.PackageInfo.ChangeLog.Title=kind==='saas'?'视频创作可信桥SaaS配置入口':'网页导演与管理文件永久回执';
 output.PackageInfo.ChangeLog.Content=kind==='saas'
  ?`SaaS视频创作引擎新增受保护的网页导演模型目录AiVideoFlowModels，mediumtext可空列、只读字段与完整物理DDL一并交付；固定配置通过正式MCP管理员协议Inspect/Save维护：行锁版本CAS、共享密钥只写不读、脱敏回读与提交后刷新。${fields.some(row=>row.Name==='AiVideoFlowCpuConcurrency')?'包含CPU导演1至4有界并发配置，缺省1，未知占用保留且与媒体GPU隔离；Ollama真实并行须独立验收。':''}保留JWT状态列只读锁定和全部最新平台资源；默认关闭，不复制或覆盖租户配置值。最低后端${serverMinVersion}。`
  :'新增网页导演模型与管理员私有文件镜像两张内部永久回执及RequestKey唯一索引；真实会话和主库资格复核，未知结果不自动重投，文件0至100MiB有界流与原名强制下载。保留既有AI/模型/向量/订阅/持久GPU队列，不包含宁展业务引擎、凭据或执行数据。最低后端9.0.8。';
 advanceOfficialPackageVersion(output.PackageInfo,version,releaseTime,'Feature');
 if((output.SysApiEngines||[]).some(row=>String(row.ApiEngineKey).startsWith('nz-')))throw Error('VideoFlowCustomerEngineInGenericPackage');
 validateOfficialPackageChangeLog(kind==='saas'?'app.microi.saas-engine.json':'app.microi.ai-engine.json',JSON.stringify(output));
 return output;
}
