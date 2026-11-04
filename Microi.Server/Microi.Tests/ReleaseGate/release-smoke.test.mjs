import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkRuntime, checkSessionRuntime, loadSmokeIdentity} from '../../tools/release-smoke.mjs';

test('a listening host is insufficient when bootstrap fails with HTTP 200',async()=>{
  const request=async url=>({status:200,json:async()=>url.pathname.endsWith('liveness')
    ?{Code:1,Data:{Status:'Healthy'}}:{Code:0,Msg:'language maintenance timeout'}});
  await assert.rejects(checkRuntime('http://localhost:18080','fixture',request),/platform-sys-config.*Code 0/);
});
test('invalid JSON, missing configuration and HTTP failures stop publication',async()=>{
  for(const response of [
    {status:502,json:async()=>({Code:1,Data:{Status:'Healthy'}})},
    {status:200,json:async()=>({Code:1,Data:null})},
    {status:200,json:async()=>{throw new SyntaxError('bad json')}}
  ]) await assert.rejects(checkRuntime('http://localhost:18080','fixture',async()=>response));
});
test('both host and actual tenant bootstrap must succeed',async()=>{
  const seen=[];
  const result=await checkRuntime('http://localhost:18080','fixture',async url=>{
    seen.push(url.searchParams.get('OsClient'));
    return {status:200,json:async()=>({Code:1,Data:url.pathname.endsWith('liveness')?{Status:'Healthy'}:{SysTitle:'Fixture'}})};
  });
  assert.deepEqual(seen,['fixture','fixture']);
  assert.equal(result.length,2);
});

function sessionFixture(options = {}) {
  const password = 'fixture-password-do-not-record', tokens = new Map(), calls = [];
  let sequence = 0;
  const foreign = {id:'unrelated-existing-session', did:'foreign', active:true};
  function issue(did, id = `session-${++sequence}`) {
    const token = ['e30', Buffer.from(JSON.stringify({Did:did, MicroiSessionId:id, marker:'fixture-token-do-not-record'})).toString('base64url'), 'signature'].join('.');
    const session = {id, did, token, active:true}; tokens.set(token, session); return session;
  }
  tokens.set('foreign-existing-token', foreign);
  const request = async (url, init) => {
    const pathname = url.pathname, body = JSON.parse(init.body), token = String(init.headers.authorization || '').replace(/^Bearer /,''), current = tokens.get(token);
    calls.push({pathname, did:init.headers.did, token});
    assert.equal(body.OsClient, 'fixture');
    assert.equal(init.headers.OsClient, 'fixture');
    assert.equal(init.headers.OsClientType, 'Product');
    assert.equal(init.headers.OsClientNetwork, 'Internal');
    const response = (value, authorization) => ({status:200, headers:new Headers(authorization ? {authorization} : {}), json:async()=>value});
    if (pathname === '/api/SysUser/Login') {
      assert.equal(body.Account, 'admin'); assert.equal(body.Pwd, password); assert.equal(body._AutomationTestLogin, true);
      const login = issue(init.headers.did);
      return response({Code:1, Data:{Id:'fixture-user'}}, login.token);
    }
    if (!current?.active) return response({Code:pathname === '/api/FormEngine/PreviewAutoNumbers' ? options.anonymousPreviewCode ?? 1001 : 1001,
      Msg:password+' '+token, Data:options.anonymousPreviewValues ? {Values:{unexpected:'P0001'}} : null,
      DataAppend:{ReasonCode:options.anonymousPreviewReason ?? 'MissingToken'}});
    if (pathname === '/api/FormEngine/PreviewAutoNumbers') {
      assert.match(body.FormEngineKey,/^mci_smoke_missing_[0-9a-f]{32}$/);
      assert.deepEqual(body.FieldIds,[]);
      return response({Code:options.previewCode ?? 0, Msg:options.previewMessage ?? '表单不存在。'});
    }
    if (pathname === '/api/SysUser/CreateCliSession') {
      const cli = issue('CLI:fixture-export');
      return response({Code:1, Data:{Token:cli.token, ...(options.missingExportDid ? {} : {Did:cli.did})}});
    }
    if (pathname === '/apiengine/platform-current-user') {
      if (options.rejectCli && current.did.startsWith('CLI:')) return response({Code:0, Msg:password+' '+token});
      if (options.throwCli && current.did.startsWith('CLI:')) throw Error(password+' '+token);
      return response({Code:1, Data:{Id:'fixture-user'}});
    }
    if (pathname === '/api/SysUser/RefreshToken') {
      assert.equal(body.authorization, token);
      if (options.migrateDid) {
        const migrated = issue(init.headers.did, current.id); current.active = false;
        return response({Code:1, Data:{Id:'fixture-user'}}, migrated.token);
      }
      return response({Code:1, Data:{Id:'fixture-user'}}, token);
    }
    if (pathname === '/api/SysUser/Logout') {
      for (const session of tokens.values()) if (session.id === current.id) session.active = false;
      if (options.lostLogoutResponse && !options.lost) { options.lost = true; throw Error(password+' '+token); }
      return response({Code:1, Data:{}});
    }
    throw Error('Unexpected route');
  };
  return {request, calls, tokens, foreign, password, identity:{account:'admin', password, osClientType:'Product', osClientNetwork:'Internal'}};
}

test('encrypted-runtime smoke exercises independent CLI lifecycle and cleans only its own sessions',async()=>{
  const f = sessionFixture();
  const receipt = await checkSessionRuntime('http://127.0.0.1:18080', 'fixture', f.identity, f.request);
  assert.ok(receipt.some(check => check.check === 'cli-survives-second-login'));
  assert.ok(receipt.some(check => check.check === 'cli-survives-browser-logout'));
  assert.deepEqual(receipt.filter(check => check.code === 1001).map(check => check.check), ['anonymous-autonumber-preview-denied','revoked-cli-refresh-denied','revoked-cli-tokenlogin-denied']);
  assert.equal(f.calls.filter(call => call.pathname === '/api/FormEngine/PreviewAutoNumbers').length,2);
  assert.equal(f.foreign.active, true);
  assert.equal([...f.tokens.values()].filter(session => session !== f.foreign && session.active).length, 0);
  assert.equal(new Set(f.calls.filter(call => call.pathname.endsWith('/Login')).map(call => call.did)).size, 2);
  assert.ok(f.calls.some(call => call.pathname.endsWith('/RefreshToken') && call.did.startsWith('MCP:')));
  assert.ok(!JSON.stringify(receipt).includes(f.password));
  assert.doesNotMatch(JSON.stringify(receipt), /fixture-token-do-not-record|signature|foreign-existing-token/);
  assert.ok(f.calls.every(call => !/Kick|Clear|Admin|RevokeUser/.test(call.pathname)));
});

for (const scenario of [{previewMessage:'当前后端不支持自动编号预估。'}, {previewCode:1}, {anonymousPreviewCode:1},
  {anonymousPreviewReason:'InvalidParameters'}, {anonymousPreviewValues:true}])
  test('new preview smoke rejects unsupported runtime or changed anonymous contract: '+Object.keys(scenario)[0],async()=>{
    const f=sessionFixture(scenario);
    await assert.rejects(checkSessionRuntime('http://127.0.0.1:18080','fixture',f.identity,f.request));
    assert.equal(f.foreign.active,true);
    assert.equal([...f.tokens.values()].filter(session=>session!==f.foreign&&session.active).length,0);
  });

test('preview smoke accepts the existing NoLogin code zero only with missing-token diagnostics and no data',async()=>{
  const f=sessionFixture({anonymousPreviewCode:0});
  const receipt=await checkSessionRuntime('http://127.0.0.1:18080','fixture',f.identity,f.request);
  assert.equal(receipt.find(check=>check.check==='anonymous-autonumber-preview-denied').code,0);
  assert.equal(f.foreign.active,true);
  assert.equal([...f.tokens.values()].filter(session=>session!==f.foreign&&session.active).length,0);
});

for (const scenario of [{migrateDid:true}, {missingExportDid:true}, {lostLogoutResponse:true}])
  test('session smoke fails closed and precisely cleans known owned sessions: '+Object.keys(scenario)[0],async()=>{
    const f = sessionFixture(scenario);
    await assert.rejects(checkSessionRuntime('http://127.0.0.1:18080','fixture',f.identity,f.request), error => {
      assert.ok(!error.message.includes(f.password)); assert.doesNotMatch(error.message,/signature|fixture-token-do-not-record/); return true;
    });
    assert.equal(f.foreign.active,true);
    assert.equal([...f.tokens.values()].filter(session => session !== f.foreign && session.active).length,0);
  });

for (const scenario of [{rejectCli:true}, {throwCli:true}])
  test('unavailable cleanup is reported without exposing private response or network details: '+Object.keys(scenario)[0],async()=>{
    const f=sessionFixture(scenario);
    await assert.rejects(checkSessionRuntime('http://127.0.0.1:18080','fixture',f.identity,f.request), error=>{
      assert.match(error.message,/cleanup incomplete/); assert.ok(!error.message.includes(f.password)); assert.doesNotMatch(error.message,/signature|fixture-token-do-not-record/);return true;
    });
    assert.equal(f.foreign.active,true);
    assert.ok(f.calls.filter(call=>call.pathname.endsWith('/Logout')).every(call=>!f.tokens.get(call.token).did.startsWith('CLI:')),
      'Unknown cleanup state must be read before any logout retry');
  });

test('smoke identity is tied to the authorized owner, source fingerprints, tenant and final smoke port',async()=>{
  const profile = {sourceHashes:{profile:'same'}, source:{env:{MICROI_TEST_ACCOUNT:'admin',MICROI_TEST_PASSWORD:'fixture-private',MICROI_TEST_ALLOW_WRITES:'YES',MICROI_TEST_OSCLIENT:'fixture'}},
    paths:{apiSettings:'/private/settings'},ports:{smoke:18080}};
  const owner = {workspace:'/workspace',profile:'/private/profile',sourceHashes:profile.sourceHashes};
  const options = {environment:{MICROI_PLATFORM_RUNTIME_CONTROL:'/owned/control'}, profileLoader:()=>profile,
    read:async filename=>JSON.stringify(filename.endsWith('owner.json') ? owner : {AppSettings:{OsClient:'fixture',OsClientType:'Product',OsClientNetwork:'Internal'}})};
  const identity = await loadSmokeIdentity('http://127.0.0.1:18080','fixture',options);
  assert.equal(identity.password,'fixture-private');
  for (const [url, tenant] of [['http://127.0.0.1:18081','fixture'],['https://example.com:18080','fixture'],['http://127.0.0.1:18080','other']])
    await assert.rejects(loadSmokeIdentity(url,tenant,options), error=>{assert.doesNotMatch(error.message,/fixture-private/); return true;});
  owner.sourceHashes={profile:'changed'};
  await assert.rejects(loadSmokeIdentity('http://127.0.0.1:18080','fixture',options), /profile unavailable or inconsistent/);
});
