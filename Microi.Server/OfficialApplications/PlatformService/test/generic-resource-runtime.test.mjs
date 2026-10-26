import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createGenericRuntime, genericActions, genericCapabilities, genericRowLabel, genericState, nativeRows, publicObjectKey } from '../src/generic-resource-runtime.mjs'
import { updateRequest } from '../src/file-resource-directory.mjs'
const wrapper = new Function('V8', fs.readFileSync(new URL('../engines/mci-file-resource-runtime.js', import.meta.url), 'utf8'))
const caps = () => ({ GenericPublicObjectsProtocol: 'GenericPublicResourceRoutes/1', WindowHours: 24, PrivateRoutingSupported: false, RuntimeRoutingEnabled: true, Actions: genericActions, ThresholdBytes: 1073741824, GenericObjectMaxBytes: 67108864, GenericDependencyMaxObjects: 128 })
const row = (extra = {}) => ({ ObjectKey: 'images/a b.png', State: 'AwaitingTraffic', Enabled: true, PrivateRoutingSupported: false, CopiedBytes: null, Qualification: null, ...extra })
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
test('persistent native preference is display-only and cannot override pause or emit signed receipt internals',()=>{
  const [value]=nativeRows([row({Enabled:false,OffloadPreference:{Mode:'PersistentAfterVerifiedThreshold',AdmittedAtUtc:100,SourceBinding:'opaque',FirstQualification:{secret:'never-display'}}})]);
  assert.equal(value.PersistentPreference,true);assert.equal(value.FirstQualifiedAtUtc,100);
  assert.equal(genericRowLabel(value),'已暂停分流');assert.equal(value.OffloadPreference,undefined);
  assert.equal(nativeRows([row({OffloadPreference:{Mode:'caller-made'}})])[0].PersistentPreference,false);
});
function harness(extra = {}) {
  const calls = [], state = genericState(), ledger = extra.ledger || new Map()
  let rows = extra.rows || [], mutation = extra.mutation
  const model = createGenericRuntime(async payload => {
    calls.push(structuredClone(payload))
    if (payload.Action === 'Capabilities') return { Code: 1, Data: extra.caps || caps() }
    if (payload.Action === 'ListPublicObjects') return extra.list ? extra.list(rows) : { Code: 1, Data: rows }
    if (mutation) return mutation(payload)
    if (payload.Action === 'RegisterPublicObject') rows = [...rows, row({ ObjectKey: payload.ObjectKey })]
    else rows = rows.map(r => r.ObjectKey === payload.ObjectKey ? { ...r, Enabled: payload.Action === 'EnablePublicObject', RevocationPending: payload.Action === 'DisablePublicObject' } : r)
    return { Code: 1, Data: row() }
  }, state, ledger, extra.timeout || 1000)
  model.reset('tenant-a/session-1')
  return { state, ledger, calls, model, setRows(value) { rows = value }, setMutation(value) { mutation = value } }
}

test('native exact key keeps spaces and non-BMP characters; rejects private, traversal and malformed Unicode', () => {
  for (const key of ['images/a b.png', 'images/ name .png', 'models/城市 🌳.glb']) assert.equal(publicObjectKey(key), key)
  for (const key of ['', ' ', 'x'.repeat(1001), 'https://host/x', 'a/../b', '/a', 'a//b', 'a%20b.png', 'private/a.png', 'a/.git/x', 'x/source/a.js', 'a.js.map', 'a\u0085b.png', 'a\ud800.png', {}]) assert.throws(() => publicObjectKey(key), String(key))
})
test('strict capability refuses old backend, missing action, private routing and malformed flags', () => {
  assert.equal(genericCapabilities(caps()), true)
  for (const bad of [{}, { WindowHours: 0 }, { PrivateRoutingSupported: true }, { RuntimeRoutingEnabled: 'true' }, { Actions: ['ListPublicObjects'] }, { GenericPublicObjectsProtocol: 'other' }]) assert.equal(genericCapabilities(bad.Actions === undefined && Object.keys(bad).length ? { ...caps(), ...bad } : bad), false)
})
test('native list accepts valid space DTO, rejects duplicate/unsigned shape, strips untrusted surplus', () => {
  const safe = nativeRows([row({ Url:'https://bad/?secret', Secret:'hidden', Qualification:{ ConfirmedBytesLowerBound:1073741824, WindowStartUtc:1792857600, WindowEndUtc:1792944000, Url:'do not retain' } })])[0]
  assert.equal(safe.ObjectKey,'images/a b.png'); assert(!('Secret' in safe)); assert(!('Url' in safe)); assert(!('Url' in safe.Qualification))
  for (const rows of [[row(),row()], [row({ Enabled:1 })], [row({ PrivateRoutingSupported:true })], {}, [null]]) assert.throws(() => nativeRows(rows))
})
test('status cannot advertise Ready after expiration, while disabled, or during revocation', () => {
  const ready=row({ State:'Ready', HealthValidUntilUtc:200 })
  assert.match(genericRowLabel(ready, 100000),/允许分流/)
  assert.doesNotMatch(genericRowLabel(ready, 200001),/允许分流/)
  assert.match(genericRowLabel({...ready,RevocationPending:true},100000),/撤权待确认/)
  assert.match(genericRowLabel({...ready,Enabled:false},100000),/暂停/)
})
test('registration forwards only action and exact key; independent list is required for success', async () => {
  const h=harness(); await h.model.refresh()
  assert(await h.model.mutate('RegisterPublicObject','images/a b.png'))
  assert.deepEqual(h.calls.slice(-2),[{Action:'RegisterPublicObject',ObjectKey:'images/a b.png'},{Action:'ListPublicObjects'}])
  assert.equal(h.state.rows[0].State,'AwaitingTraffic'); assert.equal(h.ledger.size,0); assert.match(h.state.notice,/达到阈值/)
})
test('response success alone never unlocks repeated mutation without matching readback', async () => {
  const h=harness({ mutation:async()=>({ Code:1,Data:row({ State:'Ready' }) }) }); await h.model.refresh()
  assert.equal(await h.model.mutate('RegisterPublicObject','images/a b.png'),false)
  assert.equal(h.state.uncertain,true); const count=h.calls.length
  assert.equal(await h.model.mutate('RegisterPublicObject','images/a b.png'),false); assert.equal(h.calls.length,count)
  h.setRows([row()]); await h.model.refresh(); assert.equal(h.state.uncertain,false)
})
test('transport failure after persistence is confirmed by list without replay', async () => {
  const h=harness(); await h.model.refresh()
  h.setMutation(async()=>{h.setRows([row()]);throw Error('lost response')})
  assert(await h.model.mutate('RegisterPublicObject','images/a b.png'))
  assert.equal(h.calls.filter(c=>c.Action==='RegisterPublicObject').length,1); assert.equal(h.ledger.size,0)
})
test('hanging mutation is bounded, remains uncertain and is not replayed after remount', async () => {
  const ledger=new Map(), h=harness({ ledger, timeout:15, mutation:()=>new Promise(()=>{}) }); await h.model.refresh()
  assert.equal(await h.model.mutate('RegisterPublicObject','images/a b.png'),false)
  h.model.dispose(); const resumed=harness({ ledger }); await resumed.model.refresh()
  assert(resumed.state.uncertain); assert.equal(await resumed.model.mutate('RegisterPublicObject','images/a b.png'),false)
  assert.equal(resumed.calls.filter(c=>c.Action==='RegisterPublicObject').length,0)
})
test('disable requires enabled=false readback and reports pending revocation honestly', async () => {
  const h=harness({ rows:[row({ State:'Ready' })] }); await h.model.refresh()
  assert(await h.model.mutate('DisablePublicObject','images/a b.png'))
  assert.match(h.state.notice,/撤权待确认/); assert.equal(h.state.rows[0].Enabled,false)
})
test('enable response cannot pass against an unchanged disabled row', async () => {
  const h=harness({ rows:[row({ Enabled:false })],mutation:async()=>({ Code:1 }) }); await h.model.refresh()
  assert.equal(await h.model.mutate('EnablePublicObject','images/a b.png'),false); assert(h.state.uncertain)
})
test('session switch isolates delayed mutation and keeps old pending intent without exposing old rows', async () => {
  const wait=deferred(), h=harness({mutation:()=>wait.promise}); await h.model.refresh()
  const old=h.model.mutate('RegisterPublicObject','images/a b.png')
  h.model.reset('tenant-b/session-2'); wait.resolve({Code:1}); await old
  assert.deepEqual(h.state.rows,[]); assert.equal(h.state.busy,false); assert.equal(h.state.uncertain,false)
  assert(h.ledger.has('tenant-a/session-1')); assert.equal(h.calls.filter(c=>c.Action==='ListPublicObjects').length,1)
})
test('late read result cannot repopulate disposed view', async () => {
  const wait=deferred(), h=harness({list:()=>wait.promise})
  const reading=h.model.refresh(); await Promise.resolve(); await Promise.resolve()
  h.model.dispose(); wait.resolve({Code:1,Data:[row()]}); await reading
  assert.deepEqual(h.state.rows,[]); assert.equal(h.state.loaded,false)
})
test('late rejection from an unmounted instance cannot delete a newer same-session write', async () => {
  const ledger=new Map(), wait=deferred(), old=harness({ledger,mutation:()=>wait.promise});await old.model.refresh()
  const first=old.model.mutate('RegisterPublicObject','images/a b.png');old.model.dispose()
  const next=harness({ledger,rows:[row()],mutation:async()=>({Code:1})});await next.model.refresh()
  assert.equal(ledger.size,0)
  await next.model.mutate('RegisterPublicObject','images/second.png')
  const second=ledger.get('tenant-a/session-1');assert.equal(second.ObjectKey,'images/second.png')
  wait.resolve({Code:0,Msg:'UnsupportedOffloadArgument'});await first
  assert.equal(ledger.get('tenant-a/session-1'),second);assert(next.state.uncertain)
})
test('legacy capabilities suppress generic list and all writes', async () => {
  const h=harness({caps:{Protocol:'PublicResourceOffload/2'}}); await h.model.refresh()
  assert.equal(h.state.supported,false); assert.equal(h.calls.length,1)
  assert.equal(await h.model.mutate('RegisterPublicObject','images/a b.png'),false)
})
test('known pre-write rejection clears pending; unknown rejection remains guarded', async () => {
  for (const [Msg,pending] of [['UnsupportedOffloadArgument',false],['GenericQueueBusy',true]]) {
    const h=harness({mutation:async()=>({Code:0,Msg})});await h.model.refresh()
    await h.model.mutate('RegisterPublicObject','images/a b.png');assert.equal(h.state.uncertain,pending)
  }
})
test('metadata editor cannot pretend to stop native object routes', () => {
  assert.throws(()=>updateRequest({Kind:'PublicObject',Id:'a',RowVersion:1},{Name:'x',Enabled:false}),/可信后台/)
})
test('actual managed wrapper exposes all four actions and forwards no evidence or caller tenant', () => {
  for (const Action of genericActions) {
    let passed
    const Param={Action,OsClient:'untrusted',...(Action==='ListPublicObjects'?{}:{ObjectKey:'images/a b.png'})}
    const result=wrapper({Param,Method:{ManagePublicResourceOffload(r){passed=r;return {Code:1}}}})
    assert.equal(result.Code,1);assert.deepEqual(passed,{Action,...(Action==='ListPublicObjects'?{}:{ObjectKey:'images/a b.png'})})
  }
})
test('actual wrapper rejects spoofed proof, target, credential, scope and malformed key before native call', () => {
  const forbidden=[{Ready:true},{Provider:'MinIO'},{Url:'https://x'},{Bytes:1073741824},{SecretKey:'unused'},{SourceTenant:'other'},{AppKey:'app'},{ObjectKey:{key:'x'}},{ObjectKey:'x'.repeat(1001)}]
  for(const extra of forbidden){let count=0;const out=wrapper({Param:{Action:'RegisterPublicObject',ObjectKey:'a.png',...extra},Method:{ManagePublicResourceOffload(){count++;return{Code:1}}}});assert.equal(out.Code,0);assert.equal(count,0)}
  assert.equal(wrapper({Param:{Action:'ListPublicObjects',ObjectKey:'a.png'}}).Code,0)
  assert.equal(wrapper({Param:{Action:'Status',ObjectKey:'a.png'}}).Code,0)
})
