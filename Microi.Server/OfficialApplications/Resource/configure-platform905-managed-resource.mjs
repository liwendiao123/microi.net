import {createHash} from 'node:crypto';
import {readOfficialApiSource} from './official-api-source.mjs';
import {compareSemanticVersions} from './application-store-replica-sync.mjs';
import {advanceOfficialPackageVersion} from './resource-sync-core.mjs';

// 两项固定Managed资源进入既有官方源码SHA/版本与标准更新日志通道；不执行HTTP、DDL或发布。
// 发行者须先fresh最高版本并标准导出母版，再显式提供previous/version/releaseTime。
export const platform905ManagedDefinitions = Object.freeze({
  'app.microi.sys_user.json': Object.freeze({
    name:'系统账号', key:'platform-first-password-change', apiName:'首次登录可信改密', anonymous:1,
    capability:'V8.Method.ManageFirstPasswordChange',
  }),
  'app.microi.module-engine.json': Object.freeze({
    name:'模块引擎', key:'platform-left-tree-scope', apiName:'当前菜单授权树范围', anonymous:0,
    capability:'V8.Method.ResolveLeftTreeScope',
  }),
});

function idFor(key) {
  const bytes=createHash('sha256').update('microi:official-managed:905:'+key).digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|80; bytes[8]=(bytes[8]&63)|128;
  const s=bytes.toString('hex'); return `${s.slice(0,8)}-${s.slice(8,12)}-${s.slice(12,16)}-${s.slice(16,20)}-${s.slice(20)}`;
}

export function configurePlatform905ManagedPackage(model, release) {
  const def=platform905ManagedDefinitions[release?.file];
  if(!def || model?.PackageInfo?.Name!==def.name)throw Error('Platform905OwnerMismatch');
  if(!/^v\d+\.\d+\.\d+$/.test(release.previous||'') || !/^v\d+\.\d+\.\d+$/.test(release.version||'')
    || compareSemanticVersions(release.version,release.previous)<=0
    || ![release.previous,release.version].includes(model.PackageInfo.Version))throw Error('Platform905FreshReleaseVersionRequired');
  if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(release.releaseTime||'')
    || typeof release.title!=='string'||!release.title.trim()||typeof release.content!=='string'||!release.content.trim())throw Error('Platform905ReleaseLogRequired');
  const matches=(model.SysApiEngines||[]).filter(e=>e.ApiEngineKey===def.key);
  if(matches.length>1)throw Error('Platform905DuplicateManagedKey');
  const policy=model.ResourcePolicies?.ApiEngines?.[def.key];
  if(matches.length && (policy?.Ownership!=='Platform'||policy?.UpgradePolicy!=='Managed'))throw Error('Platform905ExistingOwnershipMismatch');
  if(matches.length && compareSemanticVersions(matches[0].Version,'v1.0.0')>0)throw Error('Platform905NewerEngineRequiresReview');
  const source=readOfficialApiSource(def.key);
  const output=structuredClone(model);output.SysApiEngines||=[];
  let engine=output.SysApiEngines.find(e=>e.ApiEngineKey===def.key);
  if(!engine) {
    engine={Id:idFor(def.key),ApiEngineKey:def.key,CreateTime:release.releaseTime,Category:'平台内置',Files:'[]',
      LimitRecursion:5000,LimitMemory:128,MaxStatements:100000,Timeout:30,V8Unlimited:0,Lock:0,ResponseFile:0};
    if(output.SysApiEngines.some(e=>e.Id===engine.Id))throw Error('Platform905EngineIdentityCollision');
    output.SysApiEngines.push(engine);
  }
  Object.assign(engine,{ApiName:def.apiName,Version:'v1.0.0',ApiV8Code:source,ApiAddress:'/apiengine/'+def.key,
    ApiRole:'[]',ApiRoutes:null,IsDeleted:0,IsEnable:1,AllowAnonymous:def.anonymous,StopHttp:0,EnableLog:0,
    UpdateTime:release.releaseTime});
  output.ResourcePolicies||={SchemaVersion:1,ApiEngines:{}};output.ResourcePolicies.ApiEngines||={};
  output.ResourcePolicies.ApiEngines[def.key]={Ownership:'Platform',UpgradePolicy:'Managed'};
  const info=output.PackageInfo;
  info.ChangeLog={Version:info.Version,Title:release.title,ChangeType:'Feature',Content:release.content,ReleaseTime:release.releaseTime};
  advanceOfficialPackageVersion(info,release.version,release.releaseTime);
  if(compareSemanticVersions(info.ServerMinVersion||'0.0.0','9.0.5')<0)info.ServerMinVersion='9.0.5';
  info.ApiEngineCount=output.SysApiEngines.length;
  info.RequiredPlatformCapabilities=[...new Set([...(info.RequiredPlatformCapabilities||[]),
    'ApiEngine:'+def.key+'@v1.0.0',def.capability])];
  return output;
}
