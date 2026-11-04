import test from 'node:test'
import assert from 'node:assert/strict'
import { collectModuleActions, isActionVisible } from '../src/platform/view-schema-core.mjs'

const ack = { Key: 'ack', Label: '确认接单', ActionType: 'ApiEngine', ApiEngineKey: 'fault-action',
  ParamMap: { Action: 'Acknowledge', Id: '$form.Id' }, VisibleWhen: { Rules: [{ Field: 'CanAcknowledge', Operator: '=', Value: 1 }] } }

test('行按钮同时用于列表更多与详情操作栏，和视图内动作去重', () => {
  const menu = { MoreBtns: JSON.stringify([{ ActionSchema: ack, V8CodeShow: 'PC only' }]), FormBtns: [{ ActionSchema: ack }] }
  assert.deepEqual(collectModuleActions(menu, 'Card').map(a => a.Key), ['ack'])
  const actions = collectModuleActions(menu, 'Detail', [ack])
  assert.equal(actions.length, 1)
  assert.equal(isActionVisible(actions[0], { CanAcknowledge: 1 }), true)
  assert.equal(isActionVisible(actions[0], { CanAcknowledge: 0 }), false)
})

test('不执行 PC V8、未支持的动作或仅 PC 显隐脚本，显式隐藏按钮不暴露', () => {
  const menu = { MoreBtns: [
    { V8Code: 'throw new Error("must not execute")' },
    { ActionSchema: { ...ack, ActionType: 'Eval' } },
    { IsVisible: false, ActionSchema: ack },
    { IsVisible: '0', ActionSchema: ack },
    { V8CodeShow: 'V8.Result=false', ActionSchema: { ...ack, VisibleWhen: undefined } }
  ] }
  assert.deepEqual(collectModuleActions(menu, 'Card'), [])
})

test('已有视图的状态约束优先，表单专有动作不混进列表', () => {
  const strict = { ...ack, Label: '确认并创建任务' }
  const menu = { MoreBtns: [{ ActionSchema: ack }], FormBtns: [{ ActionSchema: { ...ack, Key: 'form-only' } }] }
  assert.deepEqual(collectModuleActions(menu, 'Card', [strict]).map(a => a.Label), ['确认并创建任务'])
  assert.deepEqual(collectModuleActions(menu, 'Detail', [strict]).map(a => a.Key), ['ack', 'form-only'])
})
