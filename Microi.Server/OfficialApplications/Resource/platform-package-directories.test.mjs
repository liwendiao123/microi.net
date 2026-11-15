import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {platformPackageDirectories} from './platform-package-directories.mjs';
import {bootstrapOutputs} from './build-bootstrap-package.mjs';

const resources=import.meta.dirname;
const temporary=path.resolve(resources,'../../../.tmp');
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function fixture(){
  fs.mkdirSync(temporary,{recursive:true});
  const root=fs.mkdtempSync(path.join(temporary,'platform-package-isolation-'));
  return {root,input:path.join(root,'input'),output:path.join(root,'output'),cleanup(){
    assert.equal(path.dirname(path.resolve(root)),temporary);
    assert.ok(path.basename(root).startsWith('platform-package-isolation-'));
    fs.rmSync(root,{recursive:true});
  }};
}

test('default package and bootstrap locations retain the original release contract',()=>{
  const result=platformPackageDirectories(resources);
  assert.equal(result.inputDirectory,resources);
  assert.equal(result.outputDirectory,resources);
  assert.equal(result.readDirectory,resources);
  assert.equal(result.bootstrapOutputDirectory,path.resolve(resources,'../../Microi.Upgrade/Resource'));
  assert.equal(result.isolated,false);
});

test('isolated package verification reads generated output and keeps bootstrap inside the candidate',()=>{
  const result=platformPackageDirectories(resources,['--input-dir=source candidate','--output-dir=generated candidate','--verify-only']);
  assert.equal(result.readDirectory,path.resolve('generated candidate'));
  assert.equal(result.inputDirectory,path.resolve('source candidate'));
  assert.equal(result.bootstrapOutputDirectory,path.resolve('generated candidate/bootstrap'));
  assert.equal(result.isolated,true);
  for(const args of [['--input-dir'],['--output-dir='],['--input-dir=a','--input-dir=b']]){
    assert.throws(()=>platformPackageDirectories(resources,args),/唯一非空目录/);
  }
});

test('observability generator writes and verifies only the explicit candidate while preserving canonical packages',()=>{
  const f=fixture();try{
    fs.mkdirSync(f.input);fs.mkdirSync(f.output);
    const canonical=path.join(resources,'app.microi.sys-log.json'),before=hash(canonical);
    const apiKeys=['mci-system-observability-query','mci-system-observability-action'];
    const model={PackageInfo:{Version:'v99.0.1'},SysMenus:[],DiyTables:[],DiyFields:[],DDLStatements:[],PhysicalColumns:[],SysApiEngines:apiKeys.map(ApiEngineKey=>({ApiEngineKey})),DataSets:[]};
    const saas={ApplicationBundles:[{Application:{AppKey:'microi-platform-service'},IncludeSource:false,AssetStoragePolicy:{Build:'DatabaseOnly'},VersionNo:'v99.0.1',MicroService:{DistHash:'candidate-runtime'}}],SysApiEngines:apiKeys.map(ApiEngineKey=>({ApiEngineKey,ApiV8Code:'candidate-only'}))};
    fs.writeFileSync(path.join(f.input,'system-observability-package-source.json'),JSON.stringify(model));
    fs.writeFileSync(path.join(f.input,'app.microi.saas-engine.json'),JSON.stringify(saas));
    const run=args=>spawnSync(process.execPath,[path.join(resources,'configure-system-observability-package.mjs'),`--input-dir=${f.input}`,`--output-dir=${f.output}`,...args],{encoding:'utf8',windowsHide:true});
    const generated=run([]);assert.equal(generated.status,0,generated.stderr);
    const destination=path.join(f.output,'app.microi.sys-log.json');
    const body=JSON.parse(fs.readFileSync(destination,'utf8'));
    assert.equal(body.ApplicationBundles[0].MicroService.DistHash,'candidate-runtime');
    assert.equal(body.SysApiEngines[0].ApiV8Code,'candidate-only');
    const outputHash=hash(destination);
    const checked=run(['--verify-only']);assert.equal(checked.status,0,checked.stderr);
    assert.equal(hash(destination),outputHash);
    assert.equal(hash(canonical),before);
  }finally{f.cleanup();}
});

test('bootstrap projection consumes the explicit SaaS and store candidate, leaving canonical inputs untouched',()=>{
  const f=fixture();try{
    fs.mkdirSync(f.input);
    const names=['app.microi.saas-engine.json','app.microi.store.json'];
    const before=names.map(name=>hash(path.join(resources,name)));
    for(const name of names){
      const model=JSON.parse(fs.readFileSync(path.join(resources,name),'utf8'));
      if(name==='app.microi.store.json')model.ApplicationBundles[0].MicroService.DistHash='isolated-store-runtime';
      fs.writeFileSync(path.join(f.input,name),JSON.stringify(model));
    }
    const output=bootstrapOutputs(f.input);
    const model=JSON.parse(output.get('app.microi.bootstrap.json'));
    assert.equal(model.ApplicationBundles[0].MicroService.DistHash,'isolated-store-runtime');
    assert.deepEqual(model.ApplicationBundles[0].Routes.map(route=>route.RoutePath),['/marketplace']);
    assert.deepEqual(names.map(name=>hash(path.join(resources,name))),before);
  }finally{f.cleanup();}
});
