import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const sha=value=>createHash('sha256').update(value).digest('hex');
export const serializeStatusPackage=value=>JSON.stringify(value,null,2)+'\n';
export function readStatusHistoryDelta(name){
 assert(['app.microi.sys-config.json','app.microi.saas-engine.json'].includes(name));
 const raw=fs.readFileSync(new URL('./'+name.replace('.json','.status-history-reverse-delta.json'),import.meta.url),'utf8');
 assert(Buffer.byteLength(raw)<=32*1024,'reviewed reverse delta must remain small');
 assert.doesNotMatch(raw,/[A-Za-z0-9+/]{4096,}={0,2}/,'reverse delta cannot hide a complete encoded package');
 const fixture=JSON.parse(raw);assert.equal(fixture.schemaVersion,1);assert.equal(fixture.name,name);return fixture;
}
const laterSysConfig=()=>{
 const raw=fs.readFileSync(new URL('./app.microi.sys-config.v8.6.22.history-reverse-delta.json',import.meta.url),'utf8');
 assert(Buffer.byteLength(raw)<32*1024);const fixture=JSON.parse(raw);
 assert.equal(fixture.name,'app.microi.sys-config.json');
 assert.equal(fixture.sourceSha256,'bbc815d5b84ac6b7961fe4a70bd2c28822fffa80ea19e893f4bae5ada3afcd6c');
 assert.equal(fixture.targetSha256,'bef8aa73e4f30ae4067bacd41fb86bff32ba85bbda0be8b1d3c20d555078dbf5');
 return fixture;
};
const sysConfig25=()=>{
 const raw=fs.readFileSync(new URL('./app.microi.sys-config.v8.6.25.history-reverse-delta.json',import.meta.url),'utf8');
 assert(Buffer.byteLength(raw)<32*1024);
 const fixture=JSON.parse(raw);
 assert.equal(fixture.sourceVersion,'v8.6.25');
 assert.equal(fixture.sourceSha256,'080df2819d1064e6aa321f07edb3eff06fb1fdd08e62f1a9fe03a67a7b90dfe8');
 assert.equal(fixture.targetSha256,sysConfig24().sourceSha256);
 return fixture;
};
const sysConfig24=()=>{
 const raw=fs.readFileSync(new URL('./app.microi.sys-config.v8.6.24.history-reverse-delta.json',import.meta.url),'utf8');
 assert(Buffer.byteLength(raw)<32*1024);
 const fixture=JSON.parse(raw);
 assert.equal(fixture.sourceSha256,'96fc358488c19d512c51b8f8bb9f6f536b2c88b33f5db9915c5cfd21d903559c');
 assert.equal(fixture.targetSha256,'1e2afc3af3971a4084a1606bdaa9ec90a53f4dd4459aa2d60c96bd03bd9058fd');
 return fixture;
};
const sysConfig23=()=>{
 const raw=fs.readFileSync(new URL('./app.microi.sys-config.v8.6.23.history-reverse-delta.json',import.meta.url),'utf8');
 assert(Buffer.byteLength(raw)<32*1024);
 assert.doesNotMatch(raw,/[A-Za-z0-9+/]{4096,}={0,2}/);
 const fixture=JSON.parse(raw);
 assert.equal(fixture.schemaVersion,1);
 assert.equal(fixture.name,'app.microi.sys-config.json');
 assert.equal(fixture.sourceVersion,'v8.6.23');
 assert.equal(fixture.sourceSha256,'1e2afc3af3971a4084a1606bdaa9ec90a53f4dd4459aa2d60c96bd03bd9058fd');
 assert.equal(fixture.targetSha256,'bbc815d5b84ac6b7961fe4a70bd2c28822fffa80ea19e893f4bae5ada3afcd6c');
 return fixture;
};
const matches=(raw,fixture)=>Buffer.byteLength(raw)===fixture.sourceSize&&sha(raw)===fixture.sourceSha256;
export function reviewedStatusLivePackage(name,raw){
 // 历史 Live 回归逐层核对正式版本的完整字节，再还原 21 版夹具。
 if(name==='app.microi.sys-config.json')return reviewedFrameworkStatus21(raw);
 assert(matches(raw,readStatusHistoryDelta(name)),'unreviewed live fixture source');
 return JSON.parse(raw);
}
export function isReviewedStatusHistorySource(name,raw){
 return matches(raw,readStatusHistoryDelta(name))
  ||name==='app.microi.sys-config.json'&&(matches(raw,laterSysConfig())||matches(raw,sysConfig23())||matches(raw,sysConfig24())||matches(raw,sysConfig25()));
}

export function readReviewedSysConfigHistory(){
 const name='app.microi.sys-config.json';
 const live=fs.readFileSync(new URL('../'+name,import.meta.url));
 if(isReviewedStatusHistorySource(name,live))return live;
 // 现行包继续演进时，历史回归只从已核验的完整共同基线复原。
 const baseline=fs.readFileSync(new URL('../.resource-sync-base/'+name,import.meta.url));
 assert(isReviewedStatusHistorySource(name,baseline),'No exact reviewed SysConfig history input');
 return baseline;
}

/** 按已核对的整包字节恢复历史状态部件测试输入。 */

export function reverseStatusHistoryPackage(name,raw){
 const input=name==='app.microi.sys-config.json'
  ? serializeStatusPackage(reviewedFrameworkStatus21(raw))
  : raw;
 return reverseExactStatusDelta(input,readStatusHistoryDelta(name));
}
function reverseExactStatusDelta(raw,fixture){
 assert(typeof raw==='string'||Buffer.isBuffer(raw),'raw source bytes are required');
 const bytes=Buffer.from(raw);
 assert.equal(bytes.length,fixture.sourceSize,'reviewed source raw byte size');assert.equal(sha(bytes),fixture.sourceSha256,'reviewed source full raw byte SHA-256');
 const result=JSON.parse(bytes);assert.equal(result.PackageInfo.Version,fixture.sourceVersion);
 const at=keys=>keys.reduce((value,key)=>{assert(value&&typeof value==='object'&&Object.hasOwn(value,key),'reviewed path must already exist');return value[key];},result);
 for(const step of fixture.operations){
  assert(Array.isArray(step.path)&&step.path.length&&step.path.every(key=>!['__proto__','prototype','constructor'].includes(key)),'no root or unsafe replacement');
  const parent=at(step.path.slice(0,-1)),key=step.path.at(-1);
  if(step.op==='text'){
   const current=at(step.path);assert.equal(typeof current,'string');assert(Number.isSafeInteger(step.start)&&step.start>=0&&Number.isSafeInteger(step.remove)&&step.remove>=0&&step.start+step.remove<=current.length);assert.equal(typeof step.insert,'string');
   parent[key]=current.slice(0,step.start)+step.insert+current.slice(step.start+step.remove);
  }else if(step.op==='remove'){
   const current=at(step.path);assert(Array.isArray(current));assert(Number.isSafeInteger(step.index)&&step.index>=0&&step.index<current.length);current.splice(step.index,1);
  }else if(step.op==='delete'){assert(Object.hasOwn(parent,key));delete parent[key];}
  else if(step.op==='set')parent[key]=structuredClone(step.value);
  else if(step.op==='insert'){const current=at(step.path);assert(Array.isArray(current)&&Number.isSafeInteger(step.index)&&step.index>=0&&step.index<=current.length);current.splice(step.index,0,structuredClone(step.value));}
  else assert.fail('unreviewed reverse delta operation');
 }
 const restored=Buffer.from(serializeStatusPackage(result));assert.equal(result.PackageInfo.Version,fixture.targetVersion);assert.equal(restored.length,fixture.targetSize,'exact prior raw byte size');assert.equal(sha(restored),fixture.targetSha256,'exact independently downloaded prior package SHA-256');return result;
}

/** 当前及历史正式包依次通过已审的完整字节校验，供旧版本行为夹具使用。 */
export function reviewedFrameworkStatus21(raw){
 const prior=readStatusHistoryDelta('app.microi.sys-config.json');
 if(matches(raw,prior))return JSON.parse(raw);
 const webSearch=sysConfig25();
 if(matches(raw,webSearch))raw=serializeStatusPackage(reverseExactStatusDelta(raw,webSearch));
 const latest=sysConfig24();
 if(matches(raw,latest))raw=serializeStatusPackage(reverseExactStatusDelta(raw,latest));
 const current=sysConfig23();
 if(matches(raw,current))raw=serializeStatusPackage(reverseExactStatusDelta(raw,current));
 return reverseExactStatusDelta(raw,laterSysConfig());
}
