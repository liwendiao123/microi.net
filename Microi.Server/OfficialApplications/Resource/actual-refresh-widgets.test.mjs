// 与中央原owner-boundary相同接缝：完整真实函数+真实依赖，无网络/主入口/假成功校验器。
import {brotliDecompressSync} from 'node:zlib';
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';import test from 'node:test';import assert from 'node:assert/strict';
import {validateOfficialPackageChangeLog,validateOfficialPackageInstallContracts,validateOfficialResourceEngineCandidate,validateReadableOfficialResource,getMessageNotificationContractKeys} from './resource-sync-core.mjs';
import {validatePaymentMetadataContract} from './configure-payment-channel-metadata-resource.mjs';
import {validateOfficialLeftTreeOptionsPackage} from './configure-official-left-tree-resource.mjs';
import {validateGeneratorAiTrialPackage} from './ai-trial-generator-contract.mjs';
import {getEmbeddedEngineSource} from './application-store-replica-sync.mjs';
import {readReviewedSysConfigHistory,readStatusHistoryDelta,reverseStatusHistoryPackage,isReviewedStatusHistorySource} from './fixtures/framework-status-package-history.mjs';
import {officialPackageChangeLogDefinitions} from './configure-official-package-changelogs.mjs';
import {validateEnterpriseDirectoryContract} from './enterprise-directory-package-contract.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.dirname(here),file=process.env.WIDGETS_REFRESH_SOURCE||path.join(here,'refresh-resources.mjs'),source=fs.readFileSync(file,'utf8'),start=source.indexOf('function validateReleaseCandidate(name, content) {'),end=source.indexOf('\nfunction normalizeDownloadedResource(',start);assert.ok(start>=0&&end>start);
const validate=new vm.Script(source.slice(start,end)+'\nvalidateReleaseCandidate;',{filename:file}).runInNewContext({createHash,validateOfficialPackageChangeLog,validateOfficialPackageInstallContracts,validateOfficialResourceEngineCandidate,validateReadableOfficialResource,getMessageNotificationContractKeys,validatePaymentMetadataContract,validateOfficialLeftTreeOptionsPackage,validateGeneratorAiTrialPackage,getEmbeddedEngineSource});
const historical={
  "app.microi.sys-config.json": {
    "BeforeSha256": "1d79121f5c0cd308f57a4d1dc0b7912fe5c6efde8561ff577842c52b2f35dfba",
    "Info": {
      "Version": "v8.6.17",
      "FieldCount": 167,
      "PhysicalColumnCount": 454,
      "ApiEngineCount": 5,
      "ChangeLog": {
        "Version": "v8.6.17",
        "Title": "补齐首次登录强制改密配置入口",
        "ChangeType": "Fix",
        "Content": "在系统设置的密码强度中新增首次登录强制修改密码开关，默认关闭；开启后只标记新建账号和管理员重置的密码。同步可空物理列与字段说明，保留既有账号、租户策略及个性化Hook。需配套后端、PC及系统账号应用。",
        "ReleaseTime": "2026-11-13 14:20:00"
      },
      "ServerMinVersion": "9.0.5"
    },
    "AddedCapabilities": [
      "ServerField:sys_config.FrameworkStatusWidgets",
      "V8.Method.ManageFrameworkStatus",
      "ApiEngine:platform-framework-status@v1.0.1",
      "ApiEngine:platform-framework-status-live@v1.0.1",
      "ApiEngine:platform-framework-status-custom-hook@v1.0.1"
    ]
  },
  "app.microi.saas-engine.json": {
    "BeforeSha256": "3a98ce104718ba196bf9e52f22dde0b270dd748c302af93f81896caea7f01cfd",
    "Info": {
      "Version": "v8.8.27",
      "ServerMinVersion": "9.0.5",
      "FieldCount": 1125,
      "PhysicalColumnCount": 1390,
      "ChangeLog": {
        "Version": "v8.8.27",
        "Title": "平台头像上传、组织树与首次改密结构",
        "ChangeType": "Fix",
        "Content": "重新嵌入平台内置微服务 v2.0.47 DatabaseOnly 运行时，确保官方在线应用与 SaaS 离线兜底产物一致。修复个人中心头像上传持久路径与预览地址混用；保留已提交的公有资源降级及全部平台功能。 账号和角色组织树选中上级后包含授权下级，补齐开关、完整节点事件及脚本大文本物理列；账号导航规则通过Managed入口与CreateIfMissing租户Hook保存，官方重装不会覆盖客户隐藏节点。成对交付首次改密凭据状态、不可逆密码提交原子与幂等回执结构，不标记或修改存量账号密码。",
        "ReleaseTime": "2026-11-13 14:46:02"
      }
    },
    "AddedCapabilities": [
      "ServerField:sys_config.FrameworkStatusWidgets"
    ]
  }
};
const owner='app.microi.sys-config.json',saas='app.microi.saas-engine.json';
const serialized=value=>JSON.stringify(value,null,2)+'\n',sha=value=>createHash('sha256').update(value).digest('hex');
// SaaS v8.8.32 已替换完整平台运行资产。历史回归使用显式固定压缩原件，
// 不依赖 Git 历史/网络；原始及压缩字节双 SHA，不能从新包删除未知内容伪造旧版。
function decodeHistoricalSaas(raw){
 assert(Buffer.isBuffer(raw),'historical fixture compressed bytes required');
 assert.equal(raw.length,719587,'historical fixture compressed size');
 assert.equal(sha(raw),'c4637f41c67066aebcb1ca5962c78d2fd7319eb283c2e4f0a14cfbed4da568c7','historical fixture compressed SHA-256');
 const bytes=brotliDecompressSync(raw,{maxOutputLength:5*1024*1024}),fixture=readStatusHistoryDelta(saas);
 assert.equal(bytes.length,fixture.sourceSize,'immutable historical input byte size');
 assert.equal(sha(bytes),fixture.sourceSha256,'immutable historical input full SHA-256');
 return bytes;
}
function historicalInput(name){
 if(name===owner)return readReviewedSysConfigHistory();
 return decodeHistoricalSaas(fs.readFileSync(path.join(here,'fixtures','app.microi.saas-engine.v8.8.31.history.json.br')));
}
function historicalPackage(name,current,raw=serialized(current)){
 const fixture=JSON.parse(fs.readFileSync(path.join(here,'fixtures',name.replace('.json','.historical-reverse-delta.json')),'utf8'));
 assert.equal(fixture.schemaVersion,1);assert.equal(fixture.name,name);assert.equal(fixture.targetSha256,historical[name].BeforeSha256);
 const reviewed=readStatusHistoryDelta(name);
 let result=isReviewedStatusHistorySource(name,raw)?reverseStatusHistoryPackage(name,raw):structuredClone(current);
 if(name===saas){
  // 后续影视服务变更有独立已核验反向delta；不再假定“当前包删一个字段”就是旧整包。
  assert.equal(result.PackageInfo.Version,fixture.sourceVersion,'reviewed SaaS reverse-delta source version');
  assert.equal(sha(serialized(result)),fixture.sourceSha256,'reviewed SaaS reverse-delta source bytes');
 }else{
  // 这三代仅归一化状态部件自己的发布头；其它新增日志、字段或正文仍会使最终原SHA校验失败。
  assert.ok(['v8.6.18','v8.6.19','v8.6.20'].includes(result.PackageInfo.Version),'reviewed status owner revision');
  let history=result.PackageInfo.ChangeHistory,removed=[];
  for(;;){const match=/^\d{4}-\d{2}-\d{2} v8\.6\.(18|19|20) [^\n]*\n/.exec(history);if(!match)break;removed.push(Number(match[1]));history=history.slice(match[0].length);}
  assert.ok(removed.length&&removed.at(-1)===18,'status history must include its original v8.6.18 entry');
  assert.equal(new Set(removed).size,removed.length,'status history revisions cannot repeat');
  assert.ok(removed.every((version,index)=>!index||version<removed[index-1]),'status history must remain newest first');
  result.PackageInfo.ChangeHistory=fixture.statusRevisionLine+history;
  result.PackageInfo.Version=fixture.statusRevisionInfo.Version;
  result.PackageInfo.ChangeLog=structuredClone(fixture.statusRevisionInfo.ChangeLog);
 }
 const at=keys=>keys.reduce((value,key)=>{assert.ok(Object.hasOwn(value,key),'reverse-delta path must exist');return value[key];},result);
 const write=(keys,value)=>{assert.ok(keys.length,'fixture never replaces the whole package');at(keys.slice(0,-1))[keys.at(-1)]=value;};
 for(const step of fixture.operations){
  assert.ok(Array.isArray(step.path)&&step.path.every(key=>!['__proto__','constructor','prototype'].includes(key)));
  const value=step.op==='set'?undefined:at(step.path);
  switch(step.op){
   case 'text':assert.equal(typeof value,'string');write(step.path,value.slice(0,step.start)+step.insert+value.slice(step.start+step.remove));break;
   case 'set':write(step.path,structuredClone(step.value));break;
   case 'delete':delete at(step.path.slice(0,-1))[step.path.at(-1)];break;
   case 'insert':assert.ok(Array.isArray(value));value.splice(step.index,0,structuredClone(step.value));break;
   case 'remove':assert.ok(Array.isArray(value));assert.ok(step.index<value.length);value.splice(step.index,1);break;
   case 'move':assert.ok(Array.isArray(value));assert.ok(step.from<value.length&&step.to<value.length);value.splice(step.to,0,value.splice(step.from,1)[0]);break;
   case 'keys':assert.deepEqual(Object.keys(value).sort(),[...step.order].sort(),'key-order restoration cannot discard unknown fields');write(step.path,Object.fromEntries(step.order.map(key=>[key,value[key]])));break;
   default:assert.fail('unknown historical reverse-delta operation');
  }
 }
 assert.equal(sha(serialized(result)),historical[name].BeforeSha256,'exact historical whole-package fixture');return result;
}
const load=(d,n)=>{const old=d==='actual-immutable-bases-20261113-r1',raw=old?historicalInput(n):fs.readFileSync(path.join(here,n),'utf8'),p=JSON.parse(raw);return old?historicalPackage(n,p,raw):p;},run=(name,p)=>validate(name,JSON.stringify(p)),base=()=>load('complete-packages-r2',owner),engine=p=>p.SysApiEngines.find(x=>x.ApiEngineKey==='platform-framework-status'),count=p=>{p.PackageInfo.ApiEngineCount=p.SysApiEngines.length;p.PackageInfo.FieldCount=p.DiyFields.length;p.PackageInfo.PhysicalColumnCount=p.PhysicalColumns.length;};
for(const[dir,name,title]of[['actual-immutable-bases-20261113-r1',owner,'original8617'],['actual-immutable-bases-20261113-r1',saas,'original8827'],['complete-packages-r2',owner,'current owner'],['complete-packages-r2',saas,'current SaaS']])test('actual refresh accepts '+title,()=>assert.doesNotThrow(()=>run(name,load(dir,name))));
test('历史按钮兼容只接受已核对的官方正文',()=>{
 const legacy=load('actual-immutable-bases-20261113-r1',saas);
 legacy.PackageInfo.Description+=' changed';
 assert.throws(()=>validateOfficialPackageInstallContracts(saas,JSON.stringify(legacy)),/BtnDisplayPwd.*按钮元数据/);
});
test('historical reverse deltas stay bounded and preserve exact old hashes across reviewed status revisions',()=>{
 for(const name of [owner,saas]){
  const text=fs.readFileSync(path.join(here,'fixtures',name.replace('.json','.historical-reverse-delta.json')),'utf8');
  assert.ok(Buffer.byteLength(text)<=200*1024,'historical delta stays below 200KiB');
  assert.doesNotMatch(text,/[A-Za-z0-9+/]{4096,}={0,2}/,'historical delta contains no large encoded runtime');
 }
 const fixture=JSON.parse(fs.readFileSync(path.join(here,'fixtures',owner.replace('.json','.historical-reverse-delta.json')),'utf8'));
 const current=reverseStatusHistoryPackage(owner,historicalInput(owner)),history=current.PackageInfo.ChangeHistory.replace(/^(?:\d{4}-\d{2}-\d{2} v8\.6\.(?:18|19|20) [^\n]*\n)+/,'');
 for(const version of [18,19,20]){
  const candidate=structuredClone(current);
  candidate.PackageInfo.Version='v8.6.'+version;candidate.PackageInfo.ChangeLog.Version=candidate.PackageInfo.Version;
  candidate.PackageInfo.ChangeHistory=(version===20?'2026-11-13 v8.6.20 状态原生投影修复。\n':'')+(version>=19?'2026-11-13 v8.6.19 状态实时信封修复。\n':'')+fixture.statusRevisionLine+history;
  assert.equal(sha(serialized(historicalPackage(owner,candidate))),historical[owner].BeforeSha256);
 }
 const unknown=base();unknown.DiyFields.find(field=>field.Name==='SysTitle').Label+=' unreviewed drift';
 assert.throws(()=>historicalPackage(owner,unknown),'unrelated field drift cannot disappear during normalization');
 const unreviewedSaas=load('complete-packages-r2',saas);unreviewedSaas.PackageInfo.Description+=' unreviewed drift';
 assert.throws(()=>historicalPackage(saas,unreviewedSaas),'unreviewed SaaS source cannot be used as immutable history');
});
test('new small reverse layer binds both complete raw byte hashes and cannot normalize unreviewed input',()=>{
 for(const name of [owner,saas]){
  const raw=historicalInput(name),fixture=readStatusHistoryDelta(name),previous=reverseStatusHistoryPackage(name,raw);
  assert.equal(sha(serialized(previous)),fixture.targetSha256);assert.equal(sha(serialized(historicalPackage(name,JSON.parse(raw),raw))),historical[name].BeforeSha256);
  assert.throws(()=>reverseStatusHistoryPackage(name,Buffer.concat([raw,Buffer.from(' ')])),'raw whitespace drift remains a source hash failure');
  const unknown=JSON.parse(raw);unknown.DiyFields[0].Label+=' unreviewed';assert.throws(()=>reverseStatusHistoryPackage(name,serialized(unknown)));
 }
});
test('compressed historical fixture rejects truncation and changed bytes before bounded decompression',()=>{
 const raw=fs.readFileSync(path.join(here,'fixtures','app.microi.saas-engine.v8.8.31.history.json.br'));
 assert.equal(decodeHistoricalSaas(raw).length,4724958);
 assert.throws(()=>decodeHistoricalSaas(raw.subarray(0,-1)),/compressed size/);
 const changed=Buffer.from(raw);changed[100]^=1;
 assert.throws(()=>decodeHistoricalSaas(changed),/compressed SHA-256/);
});
test('new SaaS runtime remains current and cannot be normalized into the fixed historical input',()=>{
 const raw=fs.readFileSync(path.join(here,saas)),current=JSON.parse(raw),old=historicalInput(saas);
  // 当前包随中央受审发布定义推进；固定历史原件及反向桥的整包SHA不能随之放宽。
  assert.equal(current.PackageInfo.Version,officialPackageChangeLogDefinitions[saas].version);
  assert.notEqual(current.PackageInfo.Version,JSON.parse(old).PackageInfo.Version);
 assert.notEqual(sha(raw),sha(old));
 assert.doesNotThrow(()=>run(saas,current));
 assert.throws(()=>reverseStatusHistoryPackage(saas,raw),'new runtime cannot masquerade as reviewed historical bytes');
 assert.equal(sha(old),'c350897e6eb5bef8926fa9f093b43872824661d5d31125c0d318c0d8ff36f21a');
});
test('actual refresh rejects exact source, metadata, ownership and unknown/duplicate/missing keys',()=>{
 for(const change of[x=>x.ApiV8Code+=' ',x=>x.Id='other',x=>x.AllowAnonymous=1,x=>x.EnableLog=1,x=>x.StopHttp=1,x=>x.ApiRole='[]',x=>x.Version='v999.0.0',x=>x.ApiAddress='/other']){const p=base();change(engine(p));assert.throws(()=>run(owner,p));}
 for(const change of[p=>p.SysApiEngines.push({...engine(p),ApiEngineKey:'unknown',Id:'unknown'}),p=>p.SysApiEngines.push(structuredClone(engine(p))),p=>p.SysApiEngines=p.SysApiEngines.filter(x=>x.ApiEngineKey!=='platform-framework-status-custom-hook'),p=>p.ResourcePolicies.ApiEngines['platform-framework-status-custom-hook'].UpgradePolicy='Managed']){const p=base();change(p);count(p);assert.throws(()=>run(owner,p));}
});
test('actual refresh rejects invalid schema/minimum/runtime seed and duplicate SaaS ownership',()=>{
 for(const change of[p=>p.PackageInfo.ServerMinVersion='9.0.5',p=>p.DiyFields.find(x=>x.Name==='FrameworkStatusWidgets').Type='int',p=>p.PhysicalColumns.find(x=>x.COLUMN_NAME==='FrameworkStatusWidgets').COLUMN_DEFAULT='',p=>p.DataSets.push({TableName:'sys_config',Rows:[{FrameworkStatusWidgets:null}]})]){const p=base();change(p);count(p);assert.throws(()=>run(owner,p));}
 const p=load('complete-packages-r2',saas);p.SysApiEngines.push(engine(base()));count(p);assert.throws(()=>run(saas,p));
});
// 9eb28d013 的在线发布回执是独立受审增量。只按以下五段逐字逆转；
// 旧版可全部缺席，新版必须每段唯一命中，不能吞掉未知改动或放宽原历史 SHA。
const publicationReceiptReverse=[
 [
  [
   '  return data;',
   '}',
   '',
   '// 只在十四项在线正文和独立 live 投影均通过后落盘；原子新建避免离线退出复用旧回执。',
   'async function writePublicationReceipt(file, resources, projection) {',
   '  if (!file) return;',
   "  const candidateFile = resolve(process.env.MICROI_RELEASE_CANDIDATE || '');",
   "  if (!process.env.MICROI_RELEASE_CANDIDATE) throw new Error('发布回执缺少原冻结候选');",
   "  const candidateBytes = await readFile(candidateFile), candidate = JSON.parse(candidateBytes.toString('utf8'));",
   "  const hash = value => createHash('sha256').update(value).digest('hex');",
   '  const rows = [];',
   '  for (const name of resourceNames) {',
   '    const sourceSha256 = hash(await readFile(resolve(outputDirectory, name)));',
   '    const remote = resources.get(name), verifiedSha256 = hash(remote.content);',
   "    if (candidate.files?.['Microi.Server/OfficialApplications/Resource/' + name] !== sourceSha256",
   "      || sourceSha256 !== verifiedSha256) throw new Error('发布回执与原冻结资源不一致：' + name);",
   '    rows.push({name, sourceSha256, verifiedSha256, remoteSha256: remote.sha256});',
   '  }',
   "  await writeFile(resolve(file), JSON.stringify({schema:'microi.release.official-resources-published.v1',",
   '    candidate:{file:candidateFile,sha256:hash(candidateBytes)},completedAt:new Date().toISOString(),',
   '    resources:rows,projection:{PackageCount:projection.PackageCount,ManagedCount:projection.ManagedCount,',
   '      CreateIfMissingCount:projection.CreateIfMissingCount,VerifiedApiEngineCount:projection.VerifiedApiEngineCount,',
   '      ApiEngineKeys:projection.ApiEngineKeys,PackageHashes:projection.PackageHashes,',
   "      ProjectionSha256:projection.ProjectionSha256}}, null, 2) + '\\n', {flag:'wx',mode:0o600});",
   '}',
   '',
   'function printResource(name, content, direction) {',
  ].join('\n'),
  '}\n\nfunction printResource(name, content, direction) {',
 ],
 [
  [
   "const publicationReceipt = process.argv.find(arg => arg.startsWith('--publication-receipt='))?.slice('--publication-receipt='.length);",
   "if (publicationReceipt !== undefined && (!publicationReceipt || !process.argv.includes('--publish')",
   "  || !process.argv.includes('--require-unchanged-candidate') || !process.env.MICROI_RELEASE_CANDIDATE",
   "  || process.argv.some(arg => ['--prepare-candidate','--validate-only','--synchronize-local','--initialize-base',",
   "    '--repair-base-from-remote','--restore-published-control-common-base','--bootstrap-missing'].includes(arg))",
   "  || process.argv.some(arg => arg.startsWith('--repair-converged-replica-base=')))) {",
   "  throw new Error('--publication-receipt 仅允许绑定原候选的在线发布及强回读');",
   '}',
  ].join('\n')+'\n',
  '',
 ],
 ['  let publishedProjection;\n',''],
 ['    publishedProjection = await reconcilePublishedApiEngines(verifiedRemote);\n','    await reconcilePublishedApiEngines(verifiedRemote);\n'],
 ['  if (publish) await writePublicationReceipt(publicationReceipt, verifiedRemote, publishedProjection);\n',''],
];
function reverseReviewedPublicationReceipt(value){
 const counts=publicationReceiptReverse.map(([reviewed])=>value.split(reviewed).length-1);
 assert.ok(counts.every(count=>count===0)||counts.every(count=>count===1),'publication receipt is either absent or all five exact reviewed blocks occur once');
 for(const [reviewed,previous] of publicationReceiptReverse)value=value.replace(reviewed,previous);
 return value;
}
test('publication receipt reverse refuses missing, duplicated and unreviewed blocks',()=>{
 assert.equal(publicationReceiptReverse.length,5);
 for(const [reviewed] of publicationReceiptReverse){
  assert.equal(source.split(reviewed).length-1,1,'current receipt block must match the reviewed literal once');
  assert.throws(()=>reverseReviewedPublicationReceipt(source.replace(reviewed,'')));
  assert.throws(()=>reverseReviewedPublicationReceipt(source+'\n'+reviewed));
  const index=reviewed.search(/\S/),drift=reviewed.slice(0,index)+'X'+reviewed.slice(index+1);
  assert.throws(()=>reverseReviewedPublicationReceipt(source.replace(reviewed,drift)));
 }
 const previous=reverseReviewedPublicationReceipt(source);
 assert.equal(reverseReviewedPublicationReceipt(previous),previous,'pre-receipt source remains byte-for-byte unchanged');
});
// 9.1.10媒体上限增加固定第六接口及完整身份校验。只逐字逆转这两段；
// 原有归档逆变和最初源码整包SHA继续证明下载、发布、CAS与历史兼容未被改写。
// 试用扩展只增加这三处固定接线；独立逐字撤销后继续锁定原媒体合同及最初整体 SHA。
const trialExtensionReverse=[
 ["import { validateGeneratorAiTrialPackage } from './ai-trial-generator-contract.mjs';\n",''],
 ["    const trialKeys = name === 'app.microi.ai-engine.json' ? validateGeneratorAiTrialPackage(packageModel) : [];\n",''],
 ["...(semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_008 ? ['platform-local-media-limits'] : []), ...trialKeys],",
  "...(semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_008 ? ['platform-local-media-limits'] : [])],"],
];
function reverseReviewedTrialExtension(value){
 const counts=trialExtensionReverse.map(([reviewed])=>value.split(reviewed).length-1);
 assert.ok(counts.every(count=>count===0)||counts.every(count=>count===1),'trial extension is either absent or all three exact reviewed blocks occur once');
 for(const [reviewed,previous] of trialExtensionReverse)value=value.replace(reviewed,previous);
 return value;
}
test('trial contract reverse refuses missing, duplicated and unreviewed blocks',()=>{
 for(const [reviewed] of trialExtensionReverse){
  assert.equal(source.split(reviewed).length-1,1);
  assert.throws(()=>reverseReviewedTrialExtension(source.replace(reviewed,'')));
  assert.throws(()=>reverseReviewedTrialExtension(source+'\n'+reviewed));
  assert.throws(()=>reverseReviewedTrialExtension(source.replace(reviewed,reviewed.replace(/\S/,'X'))));
 }
 const previous=reverseReviewedTrialExtension(source);
 assert.equal(reverseReviewedTrialExtension(previous),previous);
});
const localMediaLimitsReverse=[
 [
  "          ...(semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_006 ? ['platform-mcp-conversation'] : []),\n"
   +"          ...(semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_008 ? ['platform-local-media-limits'] : [])],",
  "          ...(semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_006 ? ['platform-mcp-conversation'] : [])],",
 ],
 [
  [
   "        if (semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_008) {",
   "          const mediaLimits = packageEngineMap.get('platform-local-media-limits');",
   "          const policy = packageModel?.ResourcePolicies?.ApiEngines?.['platform-local-media-limits'];",
   "          const capabilities = packageModel?.PackageInfo?.RequiredPlatformCapabilities || [];",
   "          const mediaLimitsCompat = semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_009;",
   "          const mediaLimitsMeasurement = semanticNumber(packageModel?.PackageInfo?.Version) >= 9_001_000;",
   "          const mediaLimitsTimeout = semanticNumber(packageModel?.PackageInfo?.Version) >= 9_001_003;",
   "          const mediaLimitsVersion = mediaLimitsTimeout ? 'v1.2.0' : mediaLimitsMeasurement ? 'v1.1.0' : mediaLimitsCompat ? 'v1.0.1' : 'v1.0.0';",
   "          const mediaLimitsSha = mediaLimitsTimeout ? '6cd74c0bc43b9c7de9b153d04401a5908444e9b9ae2e45d070d111aac532dd6a' : mediaLimitsMeasurement",
   "            ? '1c21adc4de3e62220f60c8db6fd583da1a2c4aa209ed757cb0aa00db4dab771c'",
   "            : mediaLimitsCompat",
   "            ? 'd184f26a827232bb3f434a2cafe1742ff9753a4c9ede109673f078199322ef96'",
   "            : '5852feec09175bc7a919e7a9e45b6dd220d2df58712d9e47ce3a8f4b5f010c39';",
   "          if (mediaLimitsTimeout && (semanticNumber(packageModel?.PackageInfo?.ServerMinVersion) < 9_002_002 || !capabilities.includes('AiLocalMediaTimeouts/1'))",
   "            || semanticNumber(packageModel?.PackageInfo?.ServerMinVersion) < (mediaLimitsMeasurement ? 9_001_011 : 9_001_010)",
   "            || mediaLimitsMeasurement && ['ServerFeature:AiLocalMediaMeasurementV1',",
   "              'AiLocalMediaMeasurement/1', 'LocalMediaMeasurementControl/1'].some(capability => !capabilities.includes(capability))",
   "            || mediaLimits?.Version !== mediaLimitsVersion",
   "            || mediaLimits?.Id !== '01M7HV60AZ5W2YG8P3Q2BM5PX0'",
   "            || mediaLimits?.ApiName !== '本地媒体并发上限配置'",
   "            || mediaLimits?.IsEnable !== 1 || mediaLimits?.IsDeleted !== 0",
   "            || mediaLimits?.ApiAddress !== '/apiengine/platform-local-media-limits'",
   "            || mediaLimits?.AllowAnonymous !== 0 || mediaLimits?.StopHttp !== 0",
   "            || mediaLimits?.ApiRole !== '[{\"Id\":\"$authenticated\",\"Name\":\"已登录用户\"}]'",
   "            || policy?.Ownership !== 'Platform' || policy?.UpgradePolicy !== 'Managed'",
   "            || !capabilities.includes('ApiEngine:platform-local-media-limits@' + mediaLimitsVersion)",
   "            || !capabilities.includes('V8.Method.RunPlatformApiRuntime:LocalMediaLimits')",
   "            || createHash('sha256').update(String(mediaLimits?.ApiV8Code || ''), 'utf8').digest('hex')",
   "              !== mediaLimitsSha) {",
   "            throw new Error(`${name} 缺少9.1.10媒体并发窄接口身份、权限或宿主依赖。`);",
   "          }",
   "        }",
  ].join('\n')+'\n',
  '',
 ],
];
function reverseReviewedLocalMediaLimits(value){
 const counts=localMediaLimitsReverse.map(([reviewed])=>value.split(reviewed).length-1);
 assert.ok(counts.every(count=>count===0)||counts.every(count=>count===1),'media limits is either absent or both exact reviewed blocks occur once');
 for(const [reviewed,previous] of localMediaLimitsReverse)value=value.replace(reviewed,previous);
 return value;
}
test('media limits reverse refuses missing, duplicated and unreviewed blocks',()=>{
 const mediaSource=reverseReviewedTrialExtension(source);
 assert.equal(localMediaLimitsReverse.length,2);
 for(const [reviewed] of localMediaLimitsReverse){
  assert.equal(mediaSource.split(reviewed).length-1,1,'current media limits block must match the reviewed literal once');
  assert.throws(()=>reverseReviewedLocalMediaLimits(mediaSource.replace(reviewed,'')));
  assert.throws(()=>reverseReviewedLocalMediaLimits(mediaSource+'\n'+reviewed));
  const index=reviewed.search(/\S/),drift=reviewed.slice(0,index)+'X'+reviewed.slice(index+1);
  assert.throws(()=>reverseReviewedLocalMediaLimits(mediaSource.replace(reviewed,drift)));
 }
 const previous=reverseReviewedLocalMediaLimits(mediaSource);
 assert.equal(reverseReviewedLocalMediaLimits(previous),previous,'pre-media-limits source remains byte-for-byte unchanged');
});
const enterpriseDirectoryReverse=[
 ['  // 本地与官方控制面使用同一受审接口闭包。\n'+validateEnterpriseDirectoryContract.toString().split('\n').map(line=>'  '+line).join('\n')+'\n\n',''],
 ["    const enterpriseKeys = validateEnterpriseDirectoryContract(name, packageModel, value => createHash('sha256').update(value, 'utf8').digest('hex'));\n",''],
 ['...treeOptionKeys, ...enterpriseKeys],','...treeOptionKeys],'],
];
function reverseReviewedEnterpriseDirectory(value){
 const counts=enterpriseDirectoryReverse.map(([reviewed])=>value.split(reviewed).length-1);
 assert.ok(counts.every(count=>count===0)||counts.every(count=>count===1),'enterprise contract is either absent or all exact reviewed blocks occur once');
 for(const [reviewed,previous]of enterpriseDirectoryReverse)value=value.replace(reviewed,previous);
 return value;
}
test('enterprise contract reverse refuses missing, duplicated and unreviewed blocks',()=>{
 for(const [reviewed]of enterpriseDirectoryReverse){
  assert.equal(source.split(reviewed).length-1,1);
  assert.throws(()=>reverseReviewedEnterpriseDirectory(source.replace(reviewed,'')));
  assert.throws(()=>reverseReviewedEnterpriseDirectory(source+'\n'+reviewed));
  assert.throws(()=>reverseReviewedEnterpriseDirectory(source.replace(reviewed,reviewed.replace(/\S/,'X'))));
 }
 const previous=reverseReviewedEnterpriseDirectory(source);
 assert.equal(reverseReviewedEnterpriseDirectory(previous),previous);
});
test('all original download/publish/CAS/legacy bytes reverse exactly',()=>{
 const control=fs.readFileSync(new URL('./official-resource-api.js',import.meta.url),'utf8'),take=(a,b)=>{const i=control.indexOf('function '+a+'('),j=control.indexOf('\nfunction '+b+'(',i);assert.ok(i>=0&&j>i);return control.slice(i,j)+'\n';};
 const pure=take('text','sha256')+take('compareVersions','asArray')+take('asArray','exactPackageSelections')+take('rowName','countRows')+"function sha256(value) { return createHash('sha256').update(text(value),'utf8').digest('hex'); }\n";
 const fragment=take('validateFrameworkStatusPackageContract','validateEnterpriseDirectoryContract').replace('function validateFrameworkStatusPackageContract(name, packageModel) {\n','function validateFrameworkStatusPackageContract(name, packageModel) {\n'+pure);
 let after=reverseReviewedEnterpriseDirectory(reverseReviewedTrialExtension(source));
 for(const[a,b]of[[fragment,''],['    const frameworkStatusKeys = validateFrameworkStatusPackageContract(name, packageModel);\n',''],["...(name === 'app.microi.sys-config.json' && validatePaymentMetadataContract(packageModel) ? ['platform-payment-channel-metadata'] : []), ...frameworkStatusKeys],","...(name === 'app.microi.sys-config.json' && validatePaymentMetadataContract(packageModel) ? ['platform-payment-channel-metadata'] : [])],"],["tenantHooks: ['platform-system-settings-custom-hook', 'platform-hdfs-upload-hook', ...frameworkStatusKeys.filter(key => key === 'platform-framework-status-custom-hook')],","tenantHooks: ['platform-system-settings-custom-hook', 'platform-hdfs-upload-hook'],"]]){assert.equal(after.split(a).length,2);after=after.replace(a,b);}
 // 副本基线修复是已单独审阅的并发功能；只移除以下精确三段，任何段内漂移仍使本测试失败。
 // 校验新增权限契约的整个片段，再按原始字节恢复旧导入、发布与 CAS 夹具。
 const actionStart=after.indexOf("    var expected=['mci-tree-drag-sort'");
 const actionEnd=after.indexOf("      throw new Error('Platform905ManagedPackageContract: module exact owner",actionStart);
 assert.equal(sha(after.slice(actionStart,actionEnd)),'9cfa71b393df1479f81205be6fb693bbdca354635ec7eb078ebf095248b9ca53');
 after=after.slice(0,actionStart)+"    if(JSON.stringify(actual)!==JSON.stringify(['mci-tree-drag-sort',contract.key].sort()))\n"+after.slice(actionEnd);
 const repairImport="import { planConvergedReplicaBaseRepair } from './resource-replica-base-repair.mjs';\n";
 const repairCli=[
  "const repairConvergedReplica = process.argv.find(arg=>arg.startsWith('--repair-converged-replica-base='))?.split('=').slice(1).join('=');",
  "if (repairConvergedReplica && process.argv.some(arg=>['--publish','--prepare-candidate','--validate-only','--synchronize-local','--initialize-base','--repair-base-from-remote','--bootstrap-missing','--require-unchanged-candidate','--allow-verified-offline'].includes(arg))) {",
  "  throw new Error('--repair-converged-replica-base 仅允许显式单资源、在线强回读的独立基线修复');",
  '}',
 ].join('\n')+'\n';
 const repairBody=[
  '  if (repairConvergedReplica) {',
  '    if (!baseResources.has(applicationStorePackageName) || !baseResources.has(repairConvergedReplica)',
  '        || !localResources.has(repairConvergedReplica) || !remoteResources.has(repairConvergedReplica))',
  "      throw new Error('指定副本没有完整的旧基线、本地候选和官网强回读，不能修复');",
  '    const file = resolve(baseDirectory, repairConvergedReplica);',
  "    const before = await readFile(file, 'utf8');",
  '    const planned = planConvergedReplicaBaseRepair({name:repairConvergedReplica,',
  '      basePackage:baseResources.get(applicationStorePackageName),remotePackage:remoteResources.get(applicationStorePackageName).content,',
  '      previousBase:before,local:localResources.get(repairConvergedReplica),remote:remoteResources.get(repairConvergedReplica).content});',
  "    if (await readFile(file, 'utf8') !== before) throw new Error('指定副本基线在强回读后发生并发变化');",
  "    if (planned.changed) await writeFile(file, planned.content, 'utf8');",
  "    if (await readFile(file, 'utf8') !== planned.content) throw new Error('指定副本基线修复后强回读不一致');",
  "    process.stdout.write(JSON.stringify({Mode:'ConvergedSingleReplicaBaseRepair',Changed:planned.changed,...planned.proof})+'\\n');",
  '    process.exit(0);',
  '  }',
 ].join('\n')+'\n\n';
 // 后续固定控制面共同点修复也是独立受审功能；逐字还原这三段后继续校验原源码SHA。
 const commonImport="import { planConvergedReplicaBaseRepair, planPublishedControlCommonBaseRepair } from './resource-replica-base-repair.mjs';\n";
 const commonCli=[
  "const restorePublishedControlBase = process.argv.includes('--restore-published-control-common-base');",
  "if (restorePublishedControlBase && (repairConvergedReplica || process.argv.some(arg=>['--publish','--prepare-candidate','--validate-only','--synchronize-local','--initialize-base','--repair-base-from-remote','--bootstrap-missing','--require-unchanged-candidate','--allow-verified-offline'].includes(arg)))) {",
  "  throw new Error('--restore-published-control-common-base 只允许固定控制面、在线强回读的单项共同点修复');",
  '}',
 ].join('\n')+'\n';
 const commonBody=[
  '  if (restorePublishedControlBase) {',
  "    const name='official-resource-api.js',file=resolve(baseDirectory,name),before=await readFile(file,'utf8');",
  "    if (!baseResources.has(applicationStorePackageName)||!remoteResources.has(applicationStorePackageName))throw new Error('固定控制面共同点缺少完整发布包回执');",
  '    const planned=planPublishedControlCommonBaseRepair({basePackage:baseResources.get(applicationStorePackageName),',
  '      remotePackage:remoteResources.get(applicationStorePackageName).content,previousBase:before,',
  '      local:localResources.get(name),remote:remoteResources.get(name).content});',
  "    if(await readFile(file,'utf8')!==before",
  "      ||canonicalizeResource(name,await readFile(resolve(outputDirectory,name),'utf8'))!==localResources.get(name)",
  "      ||canonicalizeResource(applicationStorePackageName,await readFile(resolve(baseDirectory,applicationStorePackageName),'utf8'))!==baseResources.get(applicationStorePackageName))",
  "      throw new Error('固定控制面共同点在官网回读后发生并发变化');",
  "    if(planned.changed)await writeFile(file,planned.content,'utf8');",
  "    if(await readFile(file,'utf8')!==planned.content)throw new Error('固定控制面共同点归位后强回读不一致');",
  "    process.stdout.write(JSON.stringify({Changed:planned.changed,...planned.proof})+'\\n');process.exit(0);",
  '  }',
 ].join('\n')+'\n\n';
 const commonChunks=[commonImport,commonCli,commonBody],commonCounts=commonChunks.map(reviewed=>after.split(reviewed).length-1);
 assert.ok(commonCounts.every(count=>count===0)||commonCounts.every(count=>count===1),'published control repair is either absent or all three exact reviewed blocks');
 for(const [before,replacement] of [[commonImport,repairImport],[commonCli,''],[commonBody,'']])after=after.replace(before,replacement);
 const repairChunks=[repairImport,repairCli,repairBody],repairCounts=repairChunks.map(reviewed=>after.split(reviewed).length-1);
 assert.ok(repairCounts.every(count=>count===0)||repairCounts.every(count=>count===1),'replica repair is either absent or all three exact reviewed blocks');
 for(const reviewed of repairChunks)after=after.replace(reviewed,'');
  after=reverseReviewedPublicationReceipt(after);
  after=reverseReviewedLocalMediaLimits(after);
 const physicalImportChanges=[
  ['唯一源码与共享运行包一致','唯一源码与两个内置包一致'],
  ['平台内置微服务唯一源码、dist、路由或共享运行包存在漂移。','平台内置微服务唯一源码、dist、路由或两个内置包存在漂移。'],
  ["const changedPlatformServicePackages = [\n      'app.microi.form-engine.json',","const changedPlatformServicePackages = ["],
  ['共享运行包与官网内容一致','两个内置包与官网内容一致'],
 ];
 for(const [current,historical] of physicalImportChanges){
  assert.equal(after.split(current).length,2);
  after=after.replace(current,historical);
 }
 // 只还原本次已审阅的AI9.0.6归档闭包，继续以原始SHA锁定其它下载、CAS及历史行为。
 const archiveContract=[
  '        // 会话归档从9.0.6才归AI包所有；旧包仍保留四接口闭包，不能接受任意额外Key。',
  "        exactKeys: ['mci_ai_data_assistant', 'platform-ai-account', 'platform-ai-runtime', 'platform-ai-custom-hook',",
  "          ...(semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_006 ? ['platform-mcp-conversation'] : [])],",
 ].join('\n');
 assert.equal(after.split(archiveContract).length,2,'reviewed AI archive contract must occur exactly once');
 after=after.replace(archiveContract,
  "        exactKeys: ['mci_ai_data_assistant', 'platform-ai-account', 'platform-ai-runtime', 'platform-ai-custom-hook'],");
 // 按原位置还原系统帐号母版的只读校验；下载、发布、CAS 与旧包逻辑仍由原始 SHA 逐字保护。
 const accountPlacementCheck = [
  '    // 系统帐号包要写入商城时，在正式冻结与实际写回两次核对母版菜单，发现漂移立即保留原包。',
  '    if (name === accountPackageFile && readViaOfficialMcp && (prepareCandidate || publish)',
  '        && remoteResources.get(name).content !== content) {',
  '      await verifyAccountButtonPositions(content, selection =>',
  '        exportOfficialPackageViaConfiguredMcp(selection, { startDirectory: outputDirectory }));',
  '    }',
 ].join('\n') + '\n';
 const reviewedInsertions = [
  ['  reconcilePublishedApiEnginesViaConfiguredMcp,\n', '  exportOfficialPackageViaConfiguredMcp,\n'],
  ["} from './mcp-resource-publisher.mjs';\n", "import { accountPackageFile, verifyAccountButtonPositions } from './official-account-button-positions.mjs';\n"],
  ['let mcpReadAnnouncementPrinted = false;\n', 'let readViaOfficialMcp = false;\n'],
  ['      const readResult = await readResourcesViaConfiguredMcp(resourceNames, {\n        startDirectory: outputDirectory,\n      });\n', '      readViaOfficialMcp = true;\n'],
  ['    let content = normalizeOfficialPackageExecutionLimits(name, mergedResources.get(name));\n', accountPlacementCheck],
 ];
 for (const [anchor, addition] of reviewedInsertions) {
  assert.equal(after.split(anchor + addition).length, 2, `系统帐号母版核对的源码位置已改变：${anchor.trim()}`);
  after = after.replace(anchor + addition, anchor);
 }
 assert.equal(sha(after),'c0f38d28744f906b443dc992550d0066b87dc4feb9bc28877acd6be8d963c5fd');
});
