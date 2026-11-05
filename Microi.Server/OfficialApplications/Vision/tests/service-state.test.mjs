import {test} from 'node:test'
import assert from 'node:assert/strict'
import {behaviorServiceState} from '../src/service-state.js'
import {HELMET_PROTOCOL,HELMET_PROFILE,HELMET_MODEL_SHA} from '../src/helmet-candidate.js'
test('missing model is actionable and never described as a temporary review',()=>{
  assert.deepEqual(behaviorServiceState({behaviorModelConfigured:false}),{value:'未配置',detail:'节点尚未配置行为模型',ready:false})
})
test('CPU helmet readiness enables only that candidate and never phone use or photography',()=>{
 const caps={behaviorModelConfigured:false,helmetCandidateReady:true,helmetCandidateProtocol:HELMET_PROTOCOL,helmetCandidateProfile:HELMET_PROFILE,helmetCandidateModelSha256:HELMET_MODEL_SHA,helmetCandidateAccuracyValidated:false,helmetCandidateMode:'candidate',helmetCandidateMaxSourceAgeMs:2000,helmetCandidateMaxResultAgeMs:4000}
 assert.equal(behaviorServiceState(caps).ready,true)
 assert.equal(behaviorServiceState(caps,'','helmet').value,'CPU候选已就绪')
 for(const kind of ['phoneUse','photographing']){assert.equal(behaviorServiceState(caps,'',kind).ready,false);assert.equal(behaviorServiceState(caps,'',kind).value,'未配置')}
 assert.equal(behaviorServiceState({...caps,helmetCandidateAccuracyValidated:true},'','helmet').ready,false)
 assert.equal(behaviorServiceState(caps,'offline','helmet').ready,false)
})
test('direct-only helmet readiness cannot enable an unsupported platform relay route',()=>{
 const c={behaviorModelConfigured:false,helmetCandidateReady:true,helmetCandidateProtocol:HELMET_PROTOCOL,helmetCandidateProfile:HELMET_PROFILE,helmetCandidateModelSha256:HELMET_MODEL_SHA,helmetCandidateAccuracyValidated:false,helmetCandidateMode:'candidate',helmetCandidateMaxSourceAgeMs:2000,helmetCandidateMaxResultAgeMs:4000}
 assert.equal(behaviorServiceState(c,'','helmet','platform').ready,false);assert.equal(behaviorServiceState(c,'','','platform').value,'需直连');assert.equal(behaviorServiceState({...c,behaviorModelConfigured:true},'','','platform').ready,true,'existing platform behavior service stays compatible')
 assert.equal(behaviorServiceState(c,'','helmet','https://node.example.com',false).value,'需同步节点');assert.equal(behaviorServiceState(c,'','','https://node.example.com',false).ready,false)
})

test('connection, unknown capability and configured model remain distinct',()=>{
  assert.equal(behaviorServiceState(null).value,'待连接')
  assert.equal(behaviorServiceState(null,'offline').value,'连接异常')
  assert.equal(behaviorServiceState({behaviorModelConfigured:true}).ready,true)
  assert.equal(behaviorServiceState({behaviorModelConfigured:true}).value,'已配置')
  assert.match(behaviorServiceState({behaviorModelConfigured:true}).detail,/以实际任务为准/)
  assert.equal(behaviorServiceState({behaviorModelConfigured:false},'timeout').value,'连接异常')
  assert.equal(behaviorServiceState({behaviorModelConfigured:true},'timeout').ready,false)
})
