import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import mixin from '../src/views/form-engine/mixins/tree-drag-sort.mixin.js';

function state(overrides = {}) {
  const value = { ...mixin.data(), SysMenuModel: { Id: 'menu', TreeDragSortEnabled: 1, TreeDragSortField: 'Sort' },
    CurrentDiyTableModel: { IsTree: false }, LimitEdit: () => true, ...overrides };
  for (const [key, method] of Object.entries(mixin.methods)) value[key] = method.bind(value);
  return value;
}

test('普通列表开启排序后也显示拖动把手', () => assert.equal(state().CanTreeDragSort(), true));
test('只读子表和查看模式不显示可写的拖动把手', () => {
  assert.equal(state({ CurrentDiyTableModel: { IsTree: 1 }, TableChildField: { Readonly: 1 } }).CanTreeDragSort(), false);
  assert.equal(state({ CurrentDiyTableModel: { IsTree: 1 }, TableChildFormMode: 'View' }).CanTreeDragSort(), false);
});
test('嵌套子表的排序请求保留完整父授权链', async () => {
  const child = { ParentRowId: 'product', Parent: { ParentRowId: 'order' } };
  let sent;
  const value = state({ TableChildAuth: child, DiyCommon: { PostAsync: async (url, body) => { sent = {url,body}; return {Code:1}; } } });
  await value.TreeSortRequest({ Action: 'Snapshot', TableChildAuth: { ParentRowId: 'foreign' } });
  assert.deepEqual(sent.body.TableChildAuth, child);
  assert.equal(sent.body.MenuId, 'menu');
});
test('拖动列使用默认列及内置 SVG，不依赖缺失的字体图标', () => {
  const source = fs.readFileSync(new URL('../src/views/form-engine/diy-table.vue', import.meta.url), 'utf8');
  const column = source.match(/<el-table-column[^>]*v-if="CanTreeDragSort\(\)"[\s\S]*?<\/el-table-column>/)?.[0] || '';
  assert.doesNotMatch(column, /type="index"/);
  assert.match(column, /<svg[\s\S]*?<circle/);
  assert.doesNotMatch(column, /fa-grip-vertical/);
});
