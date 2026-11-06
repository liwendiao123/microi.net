import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileNavigationDefaults } from './configure-navigation-layout-resource.mjs';

test('default metadata switches to TopSide/Right without changing users, seeds or explicit saved values', () => {
  const input = { DiyFields: [
    { TableName: 'Sys_Config', Name: 'NavigationLayout', DefaultValue: 'Side', Config: '{"Keep":false}' },
    { TableName: 'sys_config', Name: 'MenuChildExpandMode', DefaultValue: 'Down' },
    { TableName: 'sys_user', Name: 'NavigationLayout', DefaultValue: 'System' },
    { TableName: 'sys_user', Name: 'MenuChildExpandMode', DefaultValue: 'System' },
  ], DataSets: [{ TableName: 'sys_config', Data: [{ NavigationLayout: 'Side', MenuChildExpandMode: 'Down' }] }] };
  const result = reconcileNavigationDefaults(input);
  assert.deepEqual(result.DiyFields.map(x => x.DefaultValue), ['TopSide', 'Right', 'System', 'System']);
  assert.equal(result.DiyFields[0].Config, input.DiyFields[0].Config);
  assert.deepEqual(result.DataSets, input.DataSets); assert.equal(input.DiyFields[0].DefaultValue, 'Side');
  assert.deepEqual(reconcileNavigationDefaults(result), result);
});
