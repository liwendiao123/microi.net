import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {configurePaymentMetadataPackage,validatePaymentMetadataContract,paymentMetadataContract as c} from './configure-payment-channel-metadata-resource.mjs';
import {configurePackageModel,packageDefinitions} from './configure-v8-first-platform-packages.mjs';
const source=fs.readFileSync(new URL('./platform-payment-channel-metadata.js',import.meta.url),'utf8');
const read=()=>JSON.parse(fs.readFileSync(new URL('./app.microi.sys-config.json',import.meta.url),'utf8'));
const control=fs.readFileSync(new URL('./official-resource-api.js',import.meta.url),'utf8');
const publish=new Function('V8',control.slice(0,control.indexOf('var action = text(PARAM.Action)'))+'\nreturn validatePublishResource;')({Param:{},EncryptHelper:{Sha256Hex:v=>createHash('sha256').update(v).digest('hex')}});
function oldPackage(){
 const m=read(),laterStatus=k=>k.startsWith('platform-framework-status');
 m.SysApiEngines=m.SysApiEngines.filter(e=>e.ApiEngineKey!==c.key&&!laterStatus(e.ApiEngineKey));
 for(const key of Object.keys(m.ResourcePolicies.ApiEngines))if(key===c.key||laterStatus(key))delete m.ResourcePolicies.ApiEngines[key];
 m.DiyFields=m.DiyFields.filter(f=>f.Name!=='FrameworkStatusWidgets');
 m.PhysicalColumns=m.PhysicalColumns.filter(f=>f.COLUMN_NAME!=='FrameworkStatusWidgets');
 const i=m.PackageInfo;i.Version='v8.6.15';i.ServerMinVersion='8.7.12';i.ApiEngineCount=m.SysApiEngines.length;
 i.FieldCount=m.DiyFields.length;i.PhysicalColumnCount=m.PhysicalColumns.length;
 i.RequiredPlatformCapabilities=i.RequiredPlatformCapabilities.filter(x=>!c.capabilities.includes(x)&&!/(?:framework-status|FrameworkStatus)/.test(x));
 i.ChangeLog.Version=i.Version;return m;
}
function candidate(){const m=configurePaymentMetadataPackage(oldPackage(),source);m.PackageInfo.Version=c.minimumPackage;m.PackageInfo.ChangeLog.Version=c.minimumPackage;return m;}
function check(model){assert.equal(validatePaymentMetadataContract(model),true);publish('app.microi.sys-config.json',JSON.stringify(model));}
test('old system settings remains accepted and new metadata bridge has one fixed owner and identity',()=>{
 const old=oldPackage();assert.equal(validatePaymentMetadataContract(old),false);assert.doesNotThrow(()=>publish('app.microi.sys-config.json',JSON.stringify(old)));
 const m=candidate();check(m);assert.deepEqual(configurePaymentMetadataPackage(m,source),m);
 assert.equal(m.SysApiEngines.length,old.SysApiEngines.length+1);
 for(const key of ['DiyTables','DiyFields','PhysicalColumns','DDLStatements','DataSets','SysMenus'])assert.deepEqual(m[key],old[key]);
});
test('normal settings regeneration retains exact candidate bytes, existing seeds and the fixed metadata bridge',()=>{
 const definition=packageDefinitions.find(d=>d.file==='app.microi.sys-config.json');
 const original=read();let model=original;
 for(let i=0;i<3;i++){model=configurePackageModel(structuredClone(model),definition);assert.deepEqual(model,original);check(model);}
});
test('both offline and real official publisher reject incomplete, unsafe or unowned payment contracts',()=>{
 const cases=[m=>m.PackageInfo.AppId='app.other',m=>m.PackageInfo.Version='v8.6.15',m=>delete m.PackageInfo.ServerMinVersion,m=>m.PackageInfo.ServerMinVersion='9.0.1',
  m=>m.SysApiEngines.push(structuredClone(m.SysApiEngines.find(e=>e.ApiEngineKey===c.key))),
  m=>m.SysApiEngines.push({...m.SysApiEngines.find(e=>e.ApiEngineKey===c.key),Id:'other',ApiEngineKey:'unexpected-payment-bridge'}),
  m=>delete m.ResourcePolicies.ApiEngines[c.key],m=>m.ResourcePolicies.ApiEngines[c.key].Ownership='Tenant',m=>m.ResourcePolicies.ApiEngines[c.key].UpgradePolicy='CreateIfMissing'];
 for(const [key,value]of Object.entries({Id:'other',Version:'v1.0.1',ApiAddress:'/other',ApiRoutes:'/extra',RequestType:'Get',IsEnable:0,IsDeleted:1,AllowAnonymous:1,StopHttp:1,EnableLog:1,LogParam:1,LogResult:1,ApiRole:'["role"]',ApiV8Code:'return {Code:1};'}))cases.push(m=>m.SysApiEngines.find(e=>e.ApiEngineKey===c.key)[key]=value);
 for(const cap of c.capabilities)cases.push(m=>m.PackageInfo.RequiredPlatformCapabilities=m.PackageInfo.RequiredPlatformCapabilities.filter(x=>x!==cap));
 for(const mutate of cases){const m=candidate();mutate(m);m.PackageInfo.ApiEngineCount=m.SysApiEngines.length;
  // 精确引擎闭包由完整发布门禁验证；元数据子契约负责自身身份及依赖。
  if(!m.SysApiEngines.some(e=>e.ApiEngineKey==='unexpected-payment-bridge'))assert.throws(()=>validatePaymentMetadataContract(m));
  assert.throws(()=>publish('app.microi.sys-config.json',JSON.stringify(m)));
 }
});
test('metadata V8 forwards only allowed actions and metadata, and refuses secret or identity injection before native runtime',()=>{
 const execute=new Function('V8',source);
 for(const [Action,Metadata]of [['Inspect',{ChannelKey:'main'}],['SaveMetadata',{ChannelKey:'main',ExpectedVersion:0,Provider:'Wechat',MerchantId:'merchant',AppId:'app',BusinessEngineKey:'business',Products:['Native'],NotifyBase:'https://example.test',PublicSiteBase:'https://example.test',NewOrdersEnabled:false}]]){
  let calls=0;const result=execute({Param:{Action,Metadata,OsClient:'forged',UserId:'forged'},Method:{RunPlatformApiRuntime:p=>{calls++;assert.deepEqual(p,{RuntimeKey:'PaymentChannelMetadata',Action,Param:Metadata});return {Code:1};}}});assert.equal(result.Code,1);assert.equal(calls,1);
 }
 for(const Param of [{Action:'Pay',Metadata:{}},{Action:'Inspect',Metadata:{ChannelKey:'x',ApiV3Key:'secret'}},{Action:'SaveMetadata',Metadata:{ChannelKey:'x',PrivateKey:'secret'}},{Action:'SaveMetadata',Metadata:{OsClient:'other'}},{Action:'Inspect',Metadata:[]}]){
  let calls=0;assert.equal(execute({Param,Method:{RunPlatformApiRuntime:()=>{calls++;}}}).Code,0);assert.equal(calls,0);
 }
});
