import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { historicalInstallerUrl } from '../docs/.vitepress/theme/utils/historical-installer-url.mjs';
const root = new URL('../../', import.meta.url);
const evidence = JSON.parse(fs.readFileSync(new URL('Microi.Server/Microi.Tests/Common/Fixtures/HistoricalArchiveAuthority.json', root)));
const files = ['Microi-Agent-1.4.2-windows-x64-setup.exe','Microi-Agent-1.3.6-mac-universal.dmg','Microi-Agent-1.3.4-mac-universal.zip'];
function release(i) {const v=evidence.Versions[i];const a=JSON.parse(v.AssetManifestJson).find(x=>x.Path===files[i]);return {url:'https://file.microi.net/'+v.ReleasePrefix+'/assets/'+a.Path,sha256:a.Sha256};}
for(let i=0;i<3;i++) test(`archive ${files[i]} uses exact committed version identifier`,()=>{
  const old=release(i),url=new URL(historicalInstallerUrl(old));
  assert.equal(url.origin,'https://api.microi.net');assert.equal(url.pathname,'/apiengine/mci-file-resource-archive-download');
  assert.equal(url.searchParams.get('VersionId'),evidence.Versions[i].Id);assert.equal(url.searchParams.get('AssetPath'),files[i]);
  assert.equal(url.searchParams.get('SourceTenant'),'iTdos');assert(!url.toString().includes('latest'));assert.equal(old,old);
});
test('unknown history, signed URL and altered SHA retain original exact link',()=>{
  for(const value of [{...release(0),sha256:'0'.repeat(64)},{...release(1),url:release(1).url+'?Signature=x'},
    {url:release(0).url.replace('/v1.4.3/','/v1.4.2/'),sha256:release(0).sha256},
    {...release(2),url:release(2).url.replace('/itdos/','/privateTenant/')}]) assert.equal(historicalInstallerUrl(value),value.url);
});
const engine=fs.readFileSync(new URL('Microi.Server/OfficialApplications/PlatformService/engines/mci-file-resource-archive-download.js',root),'utf8');
const request={SourceTenant:'iTdos',AppKey:'microi-code-downloads',VersionId:evidence.Versions[0].Id,AssetPath:files[0]};
function run(selected,params=request){let calls=[];let result=vm.runInNewContext('(function(){'+engine+'})()', {V8:{Param:params,Method:{GetHistoricalApplicationAssetUrl(x){calls.push(JSON.parse(JSON.stringify(x)));return selected;}}}});return {result:JSON.parse(JSON.stringify(result)),calls};}
test('actual managed engine redirects authorized Ready NAS and exact cloud fallback with no-store',()=>{
  for(const [UseBackup,Url] of [[true,'https://hub.microi.net:1120/itdos/_microi-hotspot/public/v3/exact/setup.exe'],[false,release(0).url]]){
    const {result,calls}=run({Code:1,Data:{AuthorizedPublic:true,UseBackup,Url}});
    assert.equal(result.DataAppend.HttpResponse.StatusCode,302);assert.equal(result.DataAppend.HttpResponse.Headers.Location,Url);
    assert.equal(result.DataAppend.HttpResponse.Headers['Cache-Control'],'no-store');assert.deepEqual(calls,[request]);
  }
});
test('native private/changed/unavailable response never falls back to the client cloud URL',()=>{
  for(const selected of [null,{Code:0},{Code:1,Data:{AuthorizedPublic:false,Url:release(0).url}}]){
    const {result}=run(selected,{...request,Url:release(0).url});assert.equal(result.DataAppend.HttpResponse.StatusCode,404);assert.equal(result.DataAppend.HttpResponse.Headers.Location,undefined);
  }
});
test('bad input does not call native and CRLF URL never redirects',()=>{
  assert.equal(run(null,{...request,VersionId:{id:'x'}}).calls.length,0);
  assert.equal(run({Code:1,Data:{AuthorizedPublic:true,Url:'https://site.invalid/a\r\nSet-Cookie:x'}}).result.DataAppend.HttpResponse.StatusCode,404);
});
test('website actual archive anchors call the helper rather than direct release.url',()=>{
  const vue=fs.readFileSync(new URL('microi.doc/docs/.vitepress/theme/components/MicroiAgentShowcase.vue',root),'utf8');
  assert.match(vue,/:href="historicalInstallerUrl\(release\)"/);assert.match(vue,/import \{ historicalInstallerUrl \}/);
  assert.match(vue,/windows: historicalInstallerUrl\(releases\.find/);
});
const management=fs.readFileSync(new URL('Microi.Server/OfficialApplications/PlatformService/engines/mci-file-resource-runtime.js',root),'utf8');
function manage(param){let sent;const out=vm.runInNewContext('(function(){'+management+'})()', {V8:{Param:param,Method:{ManagePublicResourceOffload(x){sent=JSON.parse(JSON.stringify(x));return {Code:1};}}}});return {out,sent};}
test('management queues exact history identity only and refuses forged facts',()=>{
  const value={Action:'PinHistoricalAsset',...request};assert.deepEqual(manage(value).sent,value);
  for(const extra of [{Ready:true},{Sha256:'a'.repeat(64)},{ObjectKey:'foreign/setup.exe'},{VersionId:null}])assert.equal(manage({...value,...extra}).out.Code,0);
  assert.equal(manage({Action:'Prepare',...request}).out.Code,0);
  assert.deepEqual(manage({Action:'ListHistoricalAssets'}).sent,{Action:'ListHistoricalAssets'});
});
