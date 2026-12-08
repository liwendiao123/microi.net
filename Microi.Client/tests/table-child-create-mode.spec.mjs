import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';
import state from '../src/views/form-engine/mixins/diy-table-state.mixin.js';
import formPermission from '../src/views/form-engine/mixins/diy-form-full-permission.mixin.js';
import { getTableChildFieldRelations } from '../src/utils/table-child-relations.js';

const source = fs.readFileSync(new URL('../src/views/form-engine/diy-table.vue', import.meta.url), 'utf8');
const ts = createRequire(new URL('../../microi.mcp/package.json', import.meta.url))('typescript');
const script = parse(source).descriptor.script.content, ast = ts.createSourceFile('table.js', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const viewedParent = { ParentSysMenuId: 'parent-menu', ParentTableId: 'parent-table', ParentFieldId: 'child-field',
    ParentRowId: 'parent-record', ParentValue: 'parent-record', ParentFormMode: 'View' };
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

test('child creation works from a saved parent View and requires a valid relation', () => {
    const computed = state.computed.CanAddInCurrentTableContext;
    const c = { _IsTableChild: true, TableChildField: {}, TableChildAuth: viewedParent, TableChildFormMode: 'View',
        IsWorkFlowMenu: () => false };
    assert.equal(computed.call(c), true);
    for (const field of ['ParentSysMenuId', 'ParentTableId', 'ParentFieldId', 'ParentRowId', 'ParentValue']) {
        c.TableChildAuth = { ...viewedParent, [field]: '' };
        assert.equal(computed.call(c), false, field);
    }
    c.TableChildAuth = viewedParent;
    c.IsWorkFlowMenu = () => true;
    assert.equal(computed.call(c), false);
    for (const mode of ['Edit', 'Add', 'Insert']) {
        c.TableChildFormMode = mode;
        assert.equal(computed.call(c), true);
    }
    c.TableChildField.Readonly = true; assert.equal(computed.call(c), false);
    Object.assign(c, { _IsTableChild: false, TableChildField: {}, TableChildAuth: null, TableChildFormMode: 'View' });
    assert.equal(computed.call(c), true, 'a normal menu without child delegation keeps its own permission model');
});

test('actual child OpenDetail and delayed handler cannot open an Add form for a read-only child', async () => {
    for (const name of ['OpenDetail', 'OpenDetailHandler']) {
        const requests = [], tips = [], c = { CanAddInCurrentTableContext: false, TableChildField: { Readonly: true }, IsTrashMode: false,
            DiyCommon: { Tips: message => tips.push(message), IsNull: value => value == null || value === '', Post: (...args) => requests.push(args) },
            SysMenuModel: {}, BtnLoading: false, $nextTick() {} };
        await method(name).call(c, null, 'Add');
        assert.equal(requests.length, 0); assert.match(tips.join(), /只读/); assert.equal(c.BtnLoading, false);
    }
});

test('child edit remains available from parent View only with the configured child permission', () => {
    const c = {
        TableChildAuth: viewedParent, TableChildFormMode: 'View', TableChildField: {}, SysMenuId: 'child-menu',
        GetCurrentUser: { _RoleLimits: [{ FkId: 'child-menu', Permission: ['Edit', 'Del'] }] },
        CanAddInCurrentTableContext: true
    };
    assert.equal(state.computed.CanEditInCurrentTableContext.call(c), true);
    assert.equal(formPermission.methods.LimitEdit.call(c), true);
    assert.equal(formPermission.methods.LimitDel.call(c), false);
    c.GetCurrentUser._RoleLimits[0].Permission = ['Add'];
    assert.equal(formPermission.methods.LimitEdit.call(c), false);
    c.GetCurrentUser._IsAdmin = true;
    c.TableChildField.Readonly = true;
    assert.equal(state.computed.CanEditInCurrentTableContext.call(c), false);
    assert.equal(formPermission.methods.LimitEdit.call(c), false);
    assert.equal(formPermission.methods.LimitDel.call(c), false);
});

test('child creation and edit from View open with the full relation and a separate save target', async () => {
    for (const [formMode, openType, webosPlatform, dialogType] of [
        ['Add', 'Page', null, 'Dialog'],
        ['Edit', 'Page', null, 'Dialog'],
        ['Edit', 'Drawer', null, 'Drawer'],
        ['Edit', 'Drawer', 'windows', 'Dialog'],
        ['Edit', 'Drawer', 'macos', 'Dialog']
    ]) {
        const opened = [];
        const context = {
            CanAddInCurrentTableContext: true, CanEditInCurrentTableContext: true, FormMode: formMode,
            TableChildFormMode: 'View', TableChildAuth: viewedParent, TableRowId: 'child-record',
            SysMenuModel: { AddBtnType: 'InTable', SaveType: 'Submit' },
            CurrentDiyTableModel: { FormOpenType: openType, Name: 'child' },
            $webosWindow: webosPlatform ? { active: true, platform: webosPlatform } : null,
            DiyCommon: { IsNull: value => value == null || value === '' },
            GetListFormMetadataContext: () => null, $route: { path: '/parent' },
            $refs: { refDiyTable_DiyFormDialog: { Init: value => opened.push(value) } }
        };
        await method('OpenDetailHandler').call(context, null, formMode);
        assert.equal(opened.length, 1);
        assert.equal(opened[0].FormMode, formMode);
        assert.equal(opened[0].DialogType, dialogType);
        assert.strictEqual(opened[0].TableChildAuth, viewedParent);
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

test('View-parent child create preserves its configured foreign-key default, delegation and save-driven list refresh', async () => {
    const delegation = viewedParent;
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
    assert.equal(c.TableChildAuth.ParentFormMode, 'View'); assert.equal(c.ShowFieldForm, false);
    assert.equal(emitted[0][0], 'CallbackGetDiyTableRow', 'same child list is refreshed after a successful insert');
});
