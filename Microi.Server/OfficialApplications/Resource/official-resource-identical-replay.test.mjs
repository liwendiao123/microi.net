import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('./official-resource-api.js',import.meta.url),'utf8');
const start=source.indexOf('if (action === "publish" || action === "publishbatch") {');
const end=source.indexOf('\nif (!resourceName)',start);
const digest=s=>createHash('sha256').update(s).digest('hex');
function run({content='same',expected=digest('old'),authorized=true}={}){let writes=0,locks=0,validation=0;const context={action:'publishbatch',V8:{Method:{AuthorizeOfficialResourcePublish:()=>({Code:authorized?1:0})}},result:(Code,Data,Msg)=>({Code,Data,Msg}),parsePublishItems:()=>[{Name:'app.microi.sys-config.json',Content:content,ExpectedRemoteSha256:expected}],lockPublishRows:()=>locks++,validatePublishResource:()=>{validation++;return{Version:'v8.6.20'};},readRawResource:()=>({Code:1,Data:{Content:'same',Sha256:digest('same'),AppVersion:'v8.6.20'}}),text:x=>String(x??''),sha256:digest,getEngineKey:()=>'',compareVersions:()=>1,applyPublishResource:()=>{writes++;return{Written:true};}};const value=new vm.Script('(function(){'+source.slice(start,end)+'})()').runInNewContext(context);return{value,writes,locks,validation};}
test('identical frozen publication accepts original CAS without duplicate writes',()=>{const r=run();assert.equal(r.value.Code,1);assert.equal(r.value.Data[0].Unchanged,true);assert.equal(r.writes,0);assert.equal(r.locks,1);assert(r.validation>0);});
test('different bytes with stale or missing CAS remain rejected',()=>{for(const patch of [{content:'different'},{expected:''},{expected:'invalid'}]){const r=run(patch);assert.equal(r.value.Code,0);assert.equal(r.writes,0);}});
test('authorized new candidate still requires matching current hash',()=>{const r=run({content:'different',expected:digest('same')});assert.equal(r.value.Code,1);assert.equal(r.writes,1);});
test('replay never bypasses current official administrator authorization',()=>{const r=run({authorized:false});assert.equal(r.value.Code,0);assert.equal(r.writes,0);assert.equal(r.locks,0);});
