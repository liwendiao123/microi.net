// 纯规划函数，不联网、不写包或租户。执行端仍须fresh正常MCP/全metadata/source CAS。
const fieldName='FrameworkStatusWidgets',hookKey='platform-framework-status-custom-hook';
export function planFrameworkStatusDefaults(snapshot){
 if(!snapshot||typeof snapshot.TableId!=='string'||!Array.isArray(snapshot.Fields)||snapshot.Fields.some(x=>!x||typeof x.Name!=='string')||snapshot.Fields.length!==snapshot.TotalFields)throw Error('CompleteSysConfigMetadataRequired');
 const rows=snapshot.Fields.filter(x=>x.Name.toLowerCase()===fieldName.toLowerCase());if(rows.length>1)throw Error('DuplicateOwnedField');
 const actions=[];
 if(rows.length===0)actions.push({Tool:'microi_add_field',params:{tableId:snapshot.TableId,name:fieldName,label:'框架状态部件布局',type:'longtext',component:'Textarea',readonly:1,visible:0,appVisible:0,notEmpty:0,unique:0,inTableEdit:0,formWidth:24}});
 else{const field=rows[0];if(field.Name!==fieldName||!['longtext','mediumtext'].includes(field.Type)||field.Component!=='Textarea'||field.Readonly!==1||field.Visible!==0||field.AppVisible!==0)throw Error('ExistingOwnedFieldNeedsExplicitCompatibilityReview');}
 if(!snapshot.Hook||typeof snapshot.Hook.Exists!=='boolean'||snapshot.Hook.Exists&&typeof snapshot.Hook.Source!=='string')throw Error('HookPresenceAndFullSourceRequired');
 if(!snapshot.Hook.Exists)actions.push({Tool:'microi_upsert_engine',Key:hookKey,Policy:'Tenant/CreateIfMissing',SourceFile:'engines/platform-framework-status-custom-hook.js'});
 return {Actions:actions,PreservedHook:snapshot.Hook.Exists?snapshot.Hook.Source:null,ExistingConfigValues:structuredClone(snapshot.ConfigValues),RuntimeConfigWrites:0,DataSetWrites:0,OtherFieldUpdates:0,TableEventWrites:0,ManagedOwner:'app.microi.sys-config',SharedSchemaOwner:'app.microi.saas-engine',WholeManifestExecutionAllowed:false};
}
