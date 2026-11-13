import { test } from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import { verifyRedactedProjectionWithOfficialTask as verify } from './mcp-resource-publisher.mjs';

const names = ['form-engine', 'module-engine', 'saas-engine', 'sso', 'store', 'sys_user', 'sys-config', 'message-notification', 'ai-engine'];
const snapshots = names.map((n,i) => ({name:'app.microi.' + n + '.json', sha256:String(i).repeat(64), apiEngineKeys:[n], managedCount:1,
  apiEngines:[{policy:'Managed',engine:{ApiEngineKey:n,ApiV8Code:'return 1',Version:'1',Id:n}}]}));
const sha=value=>createHash('sha256').update(value).digest('hex');
const output = {PackageCount:9, ManagedCount:9, CreateIfMissingCount:0, VerifiedApiEngineCount:9,
  ProjectionSha256:sha(names.map(n=>[n,'Managed',sha('return 1'),'1','','',n].join('|')).sort().join('\n')),
  ApiEngineKeys:names, PackageHashes:Object.fromEntries(snapshots.map(s=>[s.name,s.sha256]))};
const tool = value => ({content:[{type:'text',text:'```json\n' + JSON.stringify(value) + '\n```'}]});
function fixture({exists=false, mutate=r=>r}={}) {
  let enqueues=0,reads=0;
  const client={async request(_, {arguments:{action,params}}) {
    if(action==='microi_run_engine_background') {
      enqueues++; assert.equal(params.maxAttempts,1);assert.equal(params.retryOnFailure,false);
      assert.equal(params.apiEngineKey,'get-microi-upgrade-resource');
      assert.equal(params.confirmExecution,params.apiEngineKey);assert.equal(params.params.Action,'ReconcilePublishedApiEngines');
      assert.deepEqual(params.params.Resources,snapshots.map(s=>({Name:s.name,ExpectedSha256:s.sha256})));
      return {...tool('HTTP 524'),isError:true}; // server accepted; acknowledgement was lost
    }
    assert.equal(action,'microi_admin_table_data');assert.equal(params.operation,'query');assert.equal(params.tableName,'mci_background_task');
    const [[column,operator,key]]=params.query._Where;assert.equal(column,'IdempotencyKey');assert.equal(operator,'=');
    reads++;
    if(!exists&&reads===1)return tool({Data:[]});
    const row={Id:'task-under-test',ApiEngineKey:'get-microi-upgrade-resource',IdempotencyKey:key,
      Status:!exists&&reads===2?'Running':'Succeeded', ResultJson:JSON.stringify({Code:1,Data:structuredClone(output)})};
    return tool({Data:[mutate(row)]});
  }};
  return {run:()=>verify(client,snapshots,{polls:3,pause:async()=>{}}),count:()=>enqueues};
}
test('lost acknowledgement is recovered using one fixed task, full engine closure and nine source digests',async()=>{
  const f=fixture();const r=await f.run();assert.equal(f.count(),1);assert.equal(r.RecoveredWithTrustedTask,true);assert.equal(r.OfficialProjectionTaskId,'task-under-test');
});
test('an already present matching release job is read without another enqueue',async()=>{
  const f=fixture({exists:true});assert.equal((await f.run()).ProjectionSha256,output.ProjectionSha256);assert.equal(f.count(),0);
});
for(const [name,mutate] of Object.entries({
  'wrong engine': r=>({...r,ApiEngineKey:'some-other-engine'}),
  'wrong request': r=>({...r,IdempotencyKey:'other'}),
  'terminal failure': r=>({...r,Status:'Failed'}),
  'engine business failure': r=>({...r,ResultJson:{Code:0,Data:output}}),
  'wrong package hash': r=>({...r,ResultJson:{Code:1,Data:{...output,PackageHashes:{...output.PackageHashes,[snapshots[0].name]:'c'.repeat(64)}}}}),
  'wrong aggregate digest': r=>({...r,ResultJson:{Code:1,Data:{...output,ProjectionSha256:'f'.repeat(64)}}}),
  'incomplete engine closure': r=>({...r,ResultJson:{Code:1,Data:{...output,ApiEngineKeys:names.slice(1)}}}),
  'never completed': r=>({...r,Status:'Running'}),
}))test(name+' cannot be accepted as a protected-field match',async()=>{const f=fixture({exists:true,mutate});await assert.rejects(f.run);assert.equal(f.count(),0);});
