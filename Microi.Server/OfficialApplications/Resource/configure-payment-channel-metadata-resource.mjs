import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

export const paymentMetadataContract=Object.freeze({
 key:'platform-payment-channel-metadata', id:'019e2df0-9012-7a12-9802-000000000001', version:'v1.0.0',
 owner:'app.microi.sys-config', minimumPackage:'v8.6.16', minimumBackend:'9.0.2',
 capabilities:Object.freeze(['ApiEngine:platform-payment-channel-metadata@v1.0.0',
  'V8.Method.RunPlatformApiRuntime:PaymentChannelMetadata','V8.Method.RequirePaymentGatewayContext','ServerFeature:NativePaymentGatewayV1'])
});

const semantic=value=>{const match=/^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(value||''));return match?match.slice(1).map(Number).reduce((a,n)=>a*1000+n,0):-1;};
/** 新能力按完整契约准入；老包没有任何声明时保留既有闭包，半套声明不能降级成旧分支。 */
export function validatePaymentMetadataContract(model){
 const c=paymentMetadataContract,info=model.PackageInfo||{},engines=model.SysApiEngines||[];
 const rows=engines.filter(e=>e.ApiEngineKey===c.key),caps=info.RequiredPlatformCapabilities||[];
 const declared=semantic(info.Version)>=semantic(c.minimumPackage)||rows.length>0||caps.some(x=>String(x).includes('PaymentChannelMetadata')||String(x).includes('NativePaymentGateway'));
 if(!declared)return false;
 const e=rows[0],p=model.ResourcePolicies?.ApiEngines?.[c.key],body=String(e?.ApiV8Code||'');
 if(info.AppId!==c.owner||semantic(info.Version)<semantic(c.minimumPackage)||semantic(info.ServerMinVersion)<semantic(c.minimumBackend)
  ||rows.length!==1||!e||e.Id!==c.id||e.Version!==c.version||e.ApiAddress!=='/apiengine/'+c.key||String(e.ApiRoutes||'')!==''
  ||String(e.RequestType).toUpperCase()!=='POST'||Number(e.IsEnable)!==1||Number(e.IsDeleted)!==0
  ||Number(e.AllowAnonymous)!==0||Number(e.StopHttp)!==0||Number(e.EnableLog)!==0||Number(e.LogParam)!==0||Number(e.LogResult)!==0
  ||String(e.ApiRole)!=='[]'||p?.Ownership!=='Platform'||p?.UpgradePolicy!=='Managed'
  ||c.capabilities.some(x=>!caps.includes(x))||!body.startsWith('/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1')
  ||!body.includes('Version: '+c.version)||!body.includes('MetadataFieldsOnly')||!body.includes("RuntimeKey: 'PaymentChannelMetadata'"))
  throw Error('Incomplete versioned payment metadata contract');
 return true;
}

/** 仅新增版本化元数据桥；不创建商户值、支付订单、密钥、表或第二套接口工程。 */
export function configurePaymentMetadataPackage(input,source){
 const model=JSON.parse(JSON.stringify(input)),c=paymentMetadataContract;
 if(model.PackageInfo?.Name!=='系统设置'||(model.PackageInfo.AppId&&model.PackageInfo.AppId!==c.owner))throw Error('Payment metadata belongs only to the system settings package');
 // 早期官方设置包没有AppId；在固定包名的规范生成入口补唯一归属，新契约校验仍要求显式身份。
 model.PackageInfo.AppId=c.owner;
 if(!source.includes('Version: '+c.version)||!source.includes('OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1')
  ||!source.includes('MetadataFieldsOnly')||!source.includes("RuntimeKey: 'PaymentChannelMetadata'"))throw Error('Incomplete metadata-only source');
 const engines=model.SysApiEngines||[];
 if(engines.some(e=>e.Id===c.id&&e.ApiEngineKey!==c.key)||engines.filter(e=>e.ApiEngineKey===c.key).length>1)
  throw Error('Fixed payment bridge identity is occupied or duplicated');
 const entry={Id:c.id,ApiName:'支付通道安全元数据',ApiEngineKey:c.key,Version:c.version,
  ApiAddress:'/apiengine/'+c.key,ApiRoutes:'',RequestType:'Post',IsEnable:1,IsDeleted:0,
  AllowAnonymous:0,StopHttp:0,EnableLog:0,LogParam:0,LogResult:0,ApiRole:'[]',
  ApiV8Code:source,V8Limit:0,ApiRemark:'仅当前租户平台管理员配置无秘密元数据；秘密由专用HTTPS窗口录入。'};
 const index=engines.findIndex(e=>e.ApiEngineKey===c.key);
 if(index<0)engines.push(entry);else{
  if(engines[index].Id!==c.id)throw Error('Existing payment bridge has a different identity');
  engines[index]={...engines[index],...entry};
 }
 model.SysApiEngines=engines;model.ResourcePolicies||={};model.ResourcePolicies.ApiEngines||={};
 model.ResourcePolicies.ApiEngines[c.key]={Ownership:'Platform',UpgradePolicy:'Managed'};
 model.PackageInfo.ApiEngineCount=engines.length;
 if (semantic(model.PackageInfo.ServerMinVersion)<semantic(c.minimumBackend)) model.PackageInfo.ServerMinVersion=c.minimumBackend;
 model.PackageInfo.RequiredPlatformCapabilities=[...new Set([...(model.PackageInfo.RequiredPlatformCapabilities||[]),...c.capabilities])];
 return model;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const dir=dirname(fileURLToPath(import.meta.url)),file=resolve(dir,'app.microi.sys-config.json');
 const model=configurePaymentMetadataPackage(JSON.parse(readFileSync(file,'utf8')),readFileSync(resolve(dir,'platform-payment-channel-metadata.js'),'utf8'));
 writeFileSync(file,JSON.stringify(model,null,2)+'\n');
 console.log(JSON.stringify({Package:paymentMetadataContract.owner,Version:model.PackageInfo.Version,MinimumBackend:model.PackageInfo.ServerMinVersion,EngineCount:model.SysApiEngines.length,Published:false}));
}
