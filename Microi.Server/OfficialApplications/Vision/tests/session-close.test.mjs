import test from 'node:test';
import assert from 'node:assert/strict';
import {createSessionCloser} from '../src/session-close.js';
test('source switch closes captured old session once; late retry never takes the new session',async()=>{
  const calls=[];let release;
  const closer=createSessionCloser(async id=>{calls.push(id);if(calls.length===1){await new Promise(r=>release=r);throw Error('lost response');}},{delay:async()=>{}});
  const old=closer.request('old');const duplicate=closer.request('old');assert.equal(old,duplicate);
  const next='new';release();assert.equal(await old,true);assert.deepEqual(calls,['old','old']);assert.equal(next,'new');
  await closer.request('old');assert.equal(calls.length,2);assert.equal(closer.pending(),0);
});
test('bounded close failure reports uncertainty, can be retried later without silent success',async()=>{
  let calls=0,errors=0;const closer=createSessionCloser(async()=>{calls++;throw Error('network');},{delay:async()=>{},onError:()=>errors++});
  assert.equal(await closer.request('old'),false);assert.equal(calls,3);assert.equal(errors,1);assert.equal(closer.pending(),0);
});
