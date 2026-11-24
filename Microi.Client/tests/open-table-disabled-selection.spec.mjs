import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import mixin from '../src/views/form-engine/mixins/diy-table-selection.mixin.js';
import { tableSelectionDisabled, tableSelectionFieldNames } from '../src/utils/table-selection-policy.mjs';
import { appendPresentationSelectFields } from '../src/views/form-engine/utils/table-presentation-query.js';

const available = { Id: 'available', OwnerId: null }, bound = { Id: 'bound', OwnerId: 'parent' };
function context(patch = {}) {
    const ctx = { PropsTableType: 'OpenTable', SelectionDisabledField: 'OwnerId', TableMultipleSelection: [], cardSelection: [],
        DiyTableRowList: [available, bound], $refs: {}, $emit() {}, ...patch };
    for (const [name, fn] of Object.entries(mixin.methods)) ctx[name] = fn.bind(ctx);
    return ctx;
}
test('禁选配置兼容旧列表，已占用和未返回字段的记录失败关闭', () => {
    assert.equal(tableSelectionDisabled(bound, 'OwnerId'), true);
    assert.equal(tableSelectionDisabled(available, 'OwnerId'), false);
    assert.equal(tableSelectionDisabled({}, 'OwnerId'), true);
    assert.equal(context({ PropsTableType: '' }).CanSelectTableRow(bound), true);
    assert.equal(context({ SelectionDisabledField: '' }).CanSelectTableRow(bound), true);
});
test('单选、当前行事件、卡片、多选与全选均排除占用行', () => {
    const ctx = context({ EnableMultipleSelect: false });
    ctx.selectOpenTableSingleRow(bound);
    ctx.DiyTableCurrentChange(bound);
    assert.deepEqual(ctx.TableMultipleSelection, []);
    ctx.selectOpenTableSingleRow(available);
    assert.deepEqual(ctx.TableMultipleSelection, [available]);
    ctx.toggleCardSelection(bound);
    assert.deepEqual(ctx.cardSelection, []);
    ctx.toggleCardSelectAll(true);
    assert.deepEqual(ctx.cardSelection, [available]);
    assert.deepEqual(ctx.GetUniqueSelectedRows([bound, available, bound]), [available]);
});

test('占用字段即使不是展示列也加入显式投影，旧全字段查询保持不缩窄', () => {
    const source = fs.readFileSync(new URL('../src/views/form-engine/mixins/diy-table-presentation.mixin.js', import.meta.url), 'utf8');
    const body = source.match(/PresentationRequiredFieldNames\(\) \{([\s\S]*?)\n        \}/)[1];
    const required = new Function('uniqueFields', 'getModuleViewFieldNames', 'tableSelectionFieldNames', body)
        .call({ PropsTableType: 'OpenTable', SelectionDisabledField: ['OwnerId', 'PositionId'] },
            fields => fields, () => [], tableSelectionFieldNames);
    assert.deepEqual(required, ['OwnerId', 'PositionId']);
    const params = appendPresentationSelectFields({}, { SelectFields: ['Name'] }, required);
    assert.ok(params._SelectFields.includes('Name'));
    assert.ok(params._SelectFields.includes('OwnerId'));
    assert.ok(params._SelectFields.includes('PositionId'));
    assert.deepEqual(appendPresentationSelectFields({}, {}, required), {});
});

test('任一占用字段有值即禁止选择，响应列名大小写不影响判断', () => {
    const fields = ['OwnerId', 'ProductId', 'PositionId'];
    assert.equal(tableSelectionDisabled({ ownerID: null, ProductId: null, PositionId: '' }, fields), false);
    for (const field of fields) {
        assert.equal(tableSelectionDisabled({ OwnerId: null, ProductId: null, PositionId: null, [field]: 'related' }, fields), true);
    }
    assert.equal(tableSelectionDisabled({ OwnerId: null, ProductId: null }, fields), true);
});
