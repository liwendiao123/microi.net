import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';
import state from '../src/views/form-engine/mixins/diy-table-state.mixin.js';
import { getTableChildFieldRelations } from '../src/utils/table-child-relations.js';

const source = fs.readFileSync(new URL('../src/views/form-engine/diy-table.vue', import.meta.url), 'utf8');
const ts = createRequire(new URL('../../microi.mcp/package.json', import.meta.url))('typescript');
const script = parse(source).descriptor.script.content, ast = ts.createSourceFile('table.js', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
function method(name) {
    let text;
    function walk(node) { if (ts.isMethodDeclaration(node) && node.name.getText(ast) === name) text = node.getText(ast); ts.forEachChild(node, walk); }
    walk(ast); assert.ok(text); return new Function(`return ({${text}})[${JSON.stringify(name)}]`)();
}
function mixinMethod(file, name) {
    const content = fs.readFileSync(new URL('../src/views/form-engine/mixins/' + file, import.meta.url), 'utf8');
    const tree = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS); let text;
    function walk(node) { if (ts.isMethodDeclaration(node) && node.name.getText(tree) === name) text = node.getText(tree); ts.forEachChild(node, walk); }
    walk(tree); assert.ok(text); return new Function('getTableChildFieldRelations', `return ({${text}})[${JSON.stringify(name)}]`)(getTableChildFieldRelations);
}

test('child creation follows the true parent View/Edit/Add and field readonly state, independent menus retain their original rights', () => {
    const computed = state.computed.CanAddInCurrentTableContext;
    assert.equal(typeof computed, 'function');
    const c = { _IsTableChild: true, TableChildField: {}, TableChildAuth: { ParentFormMode: 'View' }, TableChildFormMode: 'View' };
    assert.equal(computed.call(c), false);
    for (const mode of ['Edit', 'Add', 'Insert']) { c.TableChildFormMode = mode; assert.equal(computed.call(c), true); }
    c.TableChildField.Readonly = true; assert.equal(computed.call(c), false);
    Object.assign(c, { _IsTableChild: false, TableChildField: {}, TableChildAuth: null, TableChildFormMode: 'View' });
    assert.equal(computed.call(c), true, 'a normal menu without child delegation keeps its own permission model');
});

test('actual child OpenDetail and delayed handler cannot open an Add form under a read-only parent', async () => {
    for (const name of ['OpenDetail', 'OpenDetailHandler']) {
        const requests = [], tips = [], c = { CanAddInCurrentTableContext: false, TableChildField: {}, IsTrashMode: false,
            DiyCommon: { Tips: message => tips.push(message), IsNull: value => value == null || value === '', Post: (...args) => requests.push(args) },
            SysMenuModel: {}, BtnLoading: false, $nextTick() {} };
        await method(name).call(c, null, 'Add');
        assert.equal(requests.length, 0); assert.match(tips.join(), /先编辑父表/); assert.equal(c.BtnLoading, false);
    }
});

test('actual Edit-parent child create still allocates a real Id and opens the existing detail handler', async () => {
    const requests = [], opened = [], c = { CanAddInCurrentTableContext: true, IsTrashMode: false, SysMenuModel: {},
        DiyCommon: { IsNull: value => value == null || value === '', Post: (url, param, callback) => requests.push({ url, param, callback }), Result: result => result.Code === 1 },
        $nextTick: callback => callback(), OpenDetailHandler: (...args) => opened.push(args) };
    await method('OpenDetail').call(c, null, 'Add'); assert.equal(requests.length, 1);
    requests[0].callback({ Code: 1, Data: 'child-new-id' }); assert.equal(c.TableRowId, 'child-new-id'); assert.equal(opened[0][1], 'Add');
});

test('module banner, desktop add/workflow and mobile add/workflow all consume the same child creation boundary', () => {
    assert.match(source, /:can-add="Boolean\([^\n]*CanAddInCurrentTableContext/);
    assert.ok((source.match(/CanAddInCurrentTableContext/g) || []).length >= 7);
});

test('Edit-parent child create preserves its configured foreign-key default, delegation and save-driven list refresh', async () => {
    const delegation = { ParentTableId: 'parent-table', ParentFieldId: 'members-field', ParentRowId: 'parent-record', ParentValue: 'parent-record', ParentFormMode: 'Edit' };
    const parent = { Id: 'parent-record', Name: 'parent organization' };
    const defaults = { TableChildFkFieldName: 'OrgId', FatherFormModel: parent, FatherFormModel_Data: null,
        TableChildConfig: { FieldRelations: [['Name', 'OrgName']] }, FormDefaultValues: {},
        DiyCommon: { IsNull: value => value == null || value === '' } };
    mixinMethod('diy-table-operations.mixin.js', 'SetFieldFormDefaultValues').call(defaults, parent.Id);
    assert.deepEqual(defaults.FieldFormDefaultValues, { OrgId: 'parent-record', OrgName: 'parent organization' });
    assert.match(source, /DefaultValues:\s*self\.FieldFormDefaultValues/); assert.match(source, /TableChildAuth:\s*self\.TableChildAuth/);
    const emitted = []; let submitted;
    const c = { BtnLoading: false, FormMode: 'Add', TableRowId: 'new-child-id', TableChildAuth: delegation,
        DiyCommon: defaults.DiyCommon, $refs: { fieldForm: { FormSubmit: (param, callback) => { submitted = { param, callback }; } } },
        DeleteCurrentDraftAfterSave: async () => {}, ShowFieldForm: true, $emit: (...args) => emitted.push(args), $nextTick: callback => callback() };
    await mixinMethod('diy-form-full-data.mixin.js', 'SaveDiyTableCommon').call(c, true, 'Close');
    Object.assign(submitted.param, { FormMode: 'Edit', TableRowId: 'new-child-id', SaveLoading: false });
    await submitted.callback(true, { Id: 'new-child-id', OrgId: 'parent-record' });
    assert.equal(c.TableChildAuth, delegation); assert.equal(c.TableChildAuth.ParentRowId, 'parent-record');
    assert.equal(c.TableChildAuth.ParentFormMode, 'Edit'); assert.equal(c.ShowFieldForm, false);
    assert.equal(emitted[0][0], 'CallbackGetDiyTableRow', 'same child list is refreshed after a successful insert');
});
