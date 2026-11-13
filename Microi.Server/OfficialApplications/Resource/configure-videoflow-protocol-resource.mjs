import {advanceOfficialPackageVersion,validateOfficialPackageChangeLog} from './resource-sync-core.mjs';

const receiptNames=['mci_ai_videoflow_model_receipt','mci_ai_videoflow_file_receipt'];
export function mergeVideoFlowMother(model,exported,{kind,version,releaseTime}){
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
  const expected=['Enabled','ServiceUrl','SharedSecret','TimeoutSeconds','AllowedOrigins','ModelId'].map(name=>'AiVideoFlow'+name);
  for(const name of expected)if(fields.filter(row=>row.Name===name).length!==1||columns.filter(row=>row.COLUMN_NAME===name).length!==1)throw Error('VideoFlowSaaSFieldClosureInvalid:'+name);
  // 母版物理导出也会带入历史解锁状态；保留已发行JWT状态列的锁定合同，不允许普通表单写影视传输配置。
  const signingStatus=fields.find(row=>row.Name==='AuthSecret');
  if(!signingStatus||signingStatus.Readonly!==1||signingStatus.Label!=='JWT密钥状态')throw Error('SigningKeyStatusProjectionContractMissing');
  signingStatus.IsLockField=1;
  for(const field of fields.filter(row=>expected.includes(row.Name))){
   field.Readonly=1;
   if(field.Name==='AiVideoFlowSharedSecret'){field.Visible=0;field.AppVisible=0;}
  }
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
 output.PackageInfo.ServerMinVersion='9.0.8';
 output.PackageInfo.ChangeLog.Title=kind==='saas'?'视频创作可信桥SaaS配置入口':'网页导演与管理文件永久回执';
 output.PackageInfo.ChangeLog.Content=kind==='saas'
  ?'SaaS视频创作引擎六项固定配置通过正式MCP管理员协议Inspect/Save维护：行锁版本CAS、共享密钥只写不读、脱敏回读与提交后刷新；普通表单保护服务地址和秘密。保留JWT状态列只读锁定和全部最新平台资源；默认关闭，不复制或覆盖租户配置值。最低后端9.0.8。'
  :'新增网页导演模型与管理员私有文件镜像两张内部永久回执及RequestKey唯一索引；真实会话和主库资格复核，未知结果不自动重投，文件0至100MiB有界流与原名强制下载。保留既有AI/模型/向量/订阅/持久GPU队列，不包含宁展业务引擎、凭据或执行数据。最低后端9.0.8。';
 advanceOfficialPackageVersion(output.PackageInfo,version,releaseTime,'Feature');
 if((output.SysApiEngines||[]).some(row=>String(row.ApiEngineKey).startsWith('nz-')))throw Error('VideoFlowCustomerEngineInGenericPackage');
 validateOfficialPackageChangeLog(kind==='saas'?'app.microi.saas-engine.json':'app.microi.ai-engine.json',JSON.stringify(output));
 return output;
}
