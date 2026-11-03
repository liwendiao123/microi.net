import {test} from 'node:test'
import assert from 'node:assert/strict'
import {behaviorServiceState} from '../src/service-state.js'
test('missing model is actionable and never described as a temporary review',()=>{
  assert.deepEqual(behaviorServiceState({behaviorModelConfigured:false}),{value:'未配置',detail:'节点尚未配置行为模型',ready:false})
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
