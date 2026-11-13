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
/** Test-only exact raw-byte bridge: canonical 21/31 → independently downloaded 20/30. */
export function reverseStatusHistoryPackage(name,raw){
 assert(typeof raw==='string'||Buffer.isBuffer(raw),'raw source bytes are required');
 const fixture=readStatusHistoryDelta(name),bytes=Buffer.from(raw);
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
