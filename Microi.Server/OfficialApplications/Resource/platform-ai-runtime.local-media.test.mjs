import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('./platform-ai-runtime.js',import.meta.url),'utf8');
const execute=new (Object.getPrototypeOf(async function(){}).constructor)('V8',source);
function context(action,extra={},ai={}) {
  const hooks=[];
  return {hooks,V8:{Param:{Action:action,...extra},CurrentUser:{Id:'owner'},AI:ai,
    ApiEngine:{Run:(key,param)=>{hooks.push({key,param});return {Code:1};}}}};
}
test('local media managed routes pass only safe identifiers and retain redacted hook context',async()=>{
  const calls=[];
  const ai={GetLocalMediaModels:async()=>{calls.push([]);return {Code:1};},
    QueueLocalMedia:async(...args)=>{calls.push(args);return {Code:2};},
    GetLocalMediaTask:async(...args)=>{calls.push(args);return {Code:1};}};
  for(const action of ['GetLocalMediaModels','QueueLocalMedia','GetLocalMediaTask']){
    const c=context(action,{BusinessId:'business-1',TaskId:'task-1',Endpoint:'evil',Graph:{},UserId:'other'},ai);
    assert.ok([1,2].includes((await execute(c.V8)).Code));
    assert.deepEqual(c.hooks,[{key:'platform-ai-custom-hook',param:{SourceApiEngineKey:'platform-ai-runtime',Stage:'Before',Action:action}}]);
  }
  assert.deepEqual(calls,[[],['business-1'],['task-1']]);
});
test('local media unknown runtime, anonymous callers and malformed ids fail without inference',async()=>{
  const old=context('GetLocalMediaModels');
  assert.equal((await execute(old.V8)).Data.ReasonCode,'LOCAL_MEDIA_RUNTIME_UPGRADE_REQUIRED');
  const anon=context('QueueLocalMedia',{BusinessId:'business-1'},{QueueLocalMedia:async()=>assert.fail('anonymous inference')});
  anon.V8.CurrentUser={};assert.equal((await execute(anon.V8)).Code,1001);assert.equal(anon.hooks.length,0);
  const invalid=context('QueueLocalMedia',{BusinessId:'../graph'},{QueueLocalMedia:async()=>assert.fail('invalid inference')});
  assert.equal((await execute(invalid.V8)).Code,0);
});
