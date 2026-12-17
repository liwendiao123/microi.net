import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import test from 'node:test';
import { parse, compileTemplate } from '@vue/compiler-sfc';
import { recordActivityV8Mixin, createRecordActivityPlan, runRecordActivityBefore, applyRecordActivityDrafts, runRecordActivityAfter } from '../src/views/form-engine/record-activity-v8.js';
import { createChildSaveBatchPayload, resolveChildSaveBatchResult } from '../src/views/form-engine/form-child-save-batch.js';
import { projectCredentialFormPayload } from '../src/views/form-engine/credential-form-payload.mjs';
import { projectFormUpdatePayload } from '../src/utils/form-update-payload.js';

const base = new URL('../src/views/form-engine/', import.meta.url);
const source = fs.readFileSync(new URL('mixins/diy-form-full-data.mixin.js', base), 'utf8');
const sandbox = {};
vm.runInNewContext(source.replace(/^import[^\n]+\n/gm, '').replace('export default', 'globalThis.subject ='), sandbox);
const methods = sandbox.subject.methods;
const tick = () => new Promise(resolve => setImmediate(resolve));
const ts = createRequire(new URL('../../microi.mcp/package.json', import.meta.url))('typescript');
function actualMethod(file, name, globals = {}) {
    let content = fs.readFileSync(new URL(file, base), 'utf8');
    if (file.endsWith('.vue')) content = parse(content).descriptor.script.content;
    const tree = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    let found;
    function walk(node) { if (ts.isMethodDeclaration(node) && node.name.getText(tree) === name) found = node.getText(tree); ts.forEachChild(node, walk); }
    walk(tree); assert.ok(found, `actual ${file}:${name}`);
    return new Function('_', 'createChildSaveBatchPayload', 'resolveChildSaveBatchResult', 'projectCredentialFormPayload', ...Object.keys(globals), `return ({${found}})[${JSON.stringify(name)}]`)(
        { find: (list, predicate) => list.find(predicate) }, createChildSaveBatchPayload, resolveChildSaveBatchResult, projectCredentialFormPayload, ...Object.values(globals));
}
function host() {
    const requests = [], tips = [], executions = [];
    const c = { ...recordActivityV8Mixin.methods, ...methods, TableId: 'table-1', TableName: 'Orders', TableRowId: 'row-1', SysMenuId: 'menu-1',
        FormMode: 'View', LoadMode: 'View', GetCurrentUser: { Id: 'user-1' }, CommentContent: 'first comment', ReplyComment: null,
        CurrentDiyTableModel: { Id: 'table-1', Name: 'Orders', EnableDataLog: 1, EnableDataVersion: 1, EnableDataComment: 1 },
        FormRelatedCounts: {}, SetV8DefaultValue: V8 => { V8.Trace = value => executions.push(value); }, GetCommentList: () => {},
        DiyCommon: { IsNull: value => value == null || value === '', NewGuid: () => 'request-1', InitV8Code: async () => ({}),
            GetApiBase: () => 'https://example.test', GetOsClient: () => 'tenant-1', Tips: message => tips.push(message),
            Post: (url, param, callback, error) => { requests.push({ url, param, callback, error }); } }, $t: key => key };
    return { c, requests, tips, executions };
}
function receipt(kind, action = kind === 'DataComment' ? 'Comment' : 'Update', extra = {}) {
    return { Kind: kind, Action: action, Id: 'activity-1', ParentTableId: 'table-1', ParentTableName: 'Orders', ParentRecordId: 'row-1', RequestId: kind === 'DataComment' ? 'request-1' : '', ...extra };
}
function plan(c, overrides = {}) {
    return createRecordActivityPlan(c, { action: 'Update', rowId: 'row-1', formData: { Id: 'row-1', Name: 'new' }, ...overrides });
}

test('comment BeforeClient Code=0 rejects before HTTP and before-client awaits keep duplicate clicks locked', async () => {
    const { c, requests, tips } = host();
    c.CurrentDiyTableModel.DataCommentBeforeClientV8 = "await Promise.resolve(); return {Code:0,Msg:'denied'};";
    await c.SubmitComment();
    assert.equal(requests.length, 0); assert.equal(c.CommentContent, 'first comment'); assert.equal(c.BtnLoading, false); assert.match(tips.join(), /denied/);
});

test('comment stages share actual context; server success clears input before after failure without a retry', async () => {
    const { c, requests, tips, executions } = host();
    c.CurrentDiyTableModel.DataCommentBeforeClientV8 = "V8.Trace(V8.EventName); V8.Form.Content='normalized'; V8.Form.ParentCommentId='parent-comment'; return {Code:1};";
    c.CurrentDiyTableModel.DataCommentAfterClientV8 = "V8.Trace([V8.EventName,V8.Form.Id,V8.Activity.ParentRecordId,V8.Form.Content]); return {Code:0,Msg:'post-processing failed'};";
    await c.SubmitComment();
    assert.equal(requests.length, 1); assert.equal(requests[0].param.Content, 'normalized'); assert.equal(requests[0].param.ParentCommentId, 'parent-comment');
    await requests[0].callback({ Code: 1, Data: { Id: 'activity-1' }, DataAppend: { RecordActivities: [receipt('DataComment')] } });
    assert.equal(c.CommentContent, ''); assert.equal(c.BtnLoading, false); assert.equal(c._CommentSubmission, null);
    assert.equal(executions[0], 'DataCommentBeforeClient'); assert.deepEqual(executions[1], ['DataCommentAfterClient', 'activity-1', 'row-1', 'normalized']);
    assert.match(tips.join(), /数据已提交.*post-processing failed/); assert.equal(requests.length, 1);
});

test('late before-client event cannot post into a changed tenant, user or reopened record', async () => {
    for (const change of [c => { c.GetCurrentUser = { Id: 'user-2' }; }, c => { c.TableRowId = 'row-2'; }, c => { c.FormRelatedGeneration = 2; }]) {
        const { c, requests } = host(); let release;
        c.SetV8DefaultValue = V8 => { V8.Wait = () => new Promise(resolve => { release = resolve; }); };
        c.CurrentDiyTableModel.DataCommentBeforeClientV8 = 'await V8.Wait(); return {Code:1};';
        const pending = c.SubmitComment(); await tick(); change(c); release(); await pending;
        assert.equal(requests.length, 0);
    }
});

test('desktop V8 update overloads discard legacy audit payloads and preserve business data and version remarks', async () => {
    const requests = [];
    const DiyCommon = { PostAsync: async (url, data) => { requests.push({ url, data }); return { Code: 1 }; } };
    const DiyApi = { FormEngine: { UptFormData: '/update', UptFormDataByWhere: '/where', UptFormDataBatch: '/batch' } };
    const methods = {};
    for (const name of ['CommonFormEngineFunc', 'UptFormDataBatch']) {
        methods[name] = actualMethod('../../utils/diy.common.js', name, { DiyCommon, DiyApi, projectFormUpdatePayload });
    }
    const original = { Id: 'row-1', _DataLog: 'forged', _ActivityData: { DataLog: { Title: 'forged' }, DataVersion: { Remark: 'memo' } },
        _FormData: { Count: 0, _dataLOG: 'forged', Business: { DataLog: 'allowed' } }, _SysMenuId: 'menu-1' };
    const snapshot = structuredClone(original);
    await methods.CommonFormEngineFunc('/update', 'Orders', original);
    await methods.CommonFormEngineFunc('/where', original);
    await methods.UptFormDataBatch([original]);
    assert.deepEqual(original, snapshot);
    assert.equal(requests[0].data.FormEngineKey, 'Orders');
    for (const row of [requests[0].data, requests[1].data, requests[2].data[0]]) {
        assert.equal(row._SysMenuId, 'menu-1');
        assert.deepEqual(row._ActivityData, { DataVersion: { Remark: 'memo' } });
        assert.deepEqual(row._FormData, { Count: 0, Business: { DataLog: 'allowed' } });
        assert.equal(Object.hasOwn(row, '_DataLog'), false);
    }
});

test('client events can veto but cannot send or replay a forged audit title or diff', async () => {
    const { c, executions } = host();
    c.CurrentDiyTableModel.DataLogBeforeClientV8 = "V8.Form.Title='changed title'; V8.Form.Content=[{Name:'Name',NVal:'shown'}]; V8.Activity.ParentRecordId='foreign'; return {Code:1};";
    c.CurrentDiyTableModel.DataLogAfterClientV8 = "V8.Trace([V8.Form.Id,V8.Form.Title,V8.Form.Content]);";
    c.CurrentDiyTableModel.DataVersionBeforeClientV8 = "V8.Form.Data='forged'; V8.Form.Remark='review note'; return {Code:1};";
    const pending = plan(c, { dataLog: [{ Name: 'Name', NVal: 'forged' }] }); assert.equal((await runRecordActivityBefore(c, pending)).Code, 1);
    const param = applyRecordActivityDrafts(pending, { _FormData: { Name: 'new' } });
    assert.equal(Object.hasOwn(param, '_DataLog'), false);
    assert.deepEqual(param._ActivityData, { DataVersion: { Remark: 'review note' } });
    assert.equal(param._FormData.Name, 'new'); assert.equal(JSON.stringify(param).includes('forged'), false); assert.equal(JSON.stringify(param).includes('foreign'), false);
    await runRecordActivityAfter(c, pending, { Code: 1, DataAppend: { RecordActivities: [] } });
    assert.deepEqual(executions, []);
    await runRecordActivityAfter(c, pending, { Code: 1, DataAppend: { RecordActivities: [receipt('DataLog')] } });
    assert.deepEqual(executions, [['activity-1', undefined, undefined]]);
});

test('after events require a successful matching actual-write receipt; no-op, replay and stale replies do not execute', async () => {
    const { c, executions } = host(); c.CurrentDiyTableModel.DataVersionAfterClientV8 = 'V8.Trace(V8.Form.Id);';
    const pending = plan(c);
    for (const result of [ { Code: 0, DataAppend: { RecordActivities: [receipt('DataVersion')] } }, { Code: 1, DataAppend: { RecordActivities: [] } },
        { Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion', 'Update', { ParentRecordId: 'other' })] } } ]) await runRecordActivityAfter(c, pending, result);
    assert.equal(executions.length, 0);
    await runRecordActivityAfter(c, pending, { Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion'), receipt('DataVersion')] } });
    assert.deepEqual(executions, ['activity-1']); c.GetCurrentUser = { Id: 'other' };
    await runRecordActivityAfter(c, pending, { Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion', 'Update', { Id: 'late' })] } });
    assert.equal(executions.length, 1);
});

test('an older backend without receipts is diagnosed without falsifying committed result or reposting', async () => {
    const { c, tips, executions } = host(); c.CurrentDiyTableModel.DataVersionAfterClientV8 = 'V8.Trace(1);';
    const result = { Code: 1, Data: { Id: 'row-1' } };
    await runRecordActivityAfter(c, plan(c), result);
    assert.equal(result.Code, 1); assert.equal(executions.length, 0); assert.match(tips.join(), /数据已提交.*未返回活动事件回执/);
});

test('main save, alternate workflow, delete and inline batch are wired to the shared activity pipeline', () => {
    for (const name of ['diy-form.vue', 'mixins/diy-form-full-data.mixin.js', 'mixins/diy-table-operations.mixin.js', 'mixins/diy-table-ui.mixin.js']) {
        const content = fs.readFileSync(new URL(name, base), 'utf8');
        assert.match(content, /CreateRecordActivityPlan/); assert.match(content, /RunRecordActivityBefore/); assert.match(content, /RunRecordActivityAfter/);
    }
});

function savingHost() {
    const f = host(), c = f.c;
    Object.assign(c, { DiyTableModel: c.CurrentDiyTableModel, CurrentDiyTableModel: undefined,
        FormMode: 'Edit', _v8FormGeneration: 1, FormDiyTableModel: { Id: 'row-1', Name: 'new' }, OldFormData: { Id: 'row-1', Name: 'old' },
        DiyFieldList: [{ Name: 'Name', Label: '名称', Component: 'Text' }], ApiReplace: {}, EventReplace: {},
        DiyApi: { AddDiyTableRow: '/add', UptDiyTableRow: '/update', SaveBatch: '/batch' },
        FlushPendingFieldValues: async () => true, RestoreBusinessDataTranslations: () => {}, GetModuleFieldAccess: () => ({ editable: true }),
        FormSubmitAction: async () => ({ Code: 1 }), CheckChildTable: async () => true, SubmitChildTable: async () => {},
        // 实际DiyForm同时组合数据和子表mixin；抽取主方法时也必须带入真实协作者，
        // 不能把缺失方法触发的catch当成业务before事件成功拦截。
        GetNeedSaveRowList: actualMethod('mixins/diy-form-data.mixin.js', 'GetNeedSaveRowList'),
        BuildChildTableSaveOperations: actualMethod('mixins/diy-form-child-table.mixin.js', 'BuildChildTableSaveOperations'),
        FormOutAction: async () => { c.outCalled = (c.outCalled || 0) + 1; return {}; }, $nextTick: () => {},
        GetFormDataAndCheck: callback => callback({ ...c.FormDiyTableModel }),
        FormSubmitFuncton: actualMethod('diy-form.vue', 'FormSubmitFuncton') });
    Object.assign(c.DiyCommon, { ForRowModelHandler: () => {}, ConvertRowModel: value => value, PrepareCodeEditorTransport: () => null, Result: result => result?.Code === 1 });
    c.DiyTableModel.ApiReplace = {};
    return f;
}

test('dispatch form saves null-to-text changes without guessing the diff from a serialized empty selector', async () => {
    const { c, requests, executions } = savingHost();
    c.DiyFieldList = [{ Name: 'FinalUnit', Label: '最终生产单元', Component: 'Text' }, { Name: 'Source', Label: '派工来源', Component: 'Select' }];
    c.OldFormData = { FinalUnit: null, Source: '' };
    c.FormDiyTableModel = { Id: 'row-1', FinalUnit: 'test', Source: '{}' };
    c.DiyTableModel.DataLogBeforeClientV8 = "V8.Trace(V8.EventName); V8.Form.Content = 'invalid'; V8.Form.Title = 'forged';";
    c.DiyTableModel.DataLogAfterClientV8 = "V8.Trace(V8.Form.Id);";
    await c.FormSubmitFuncton({ FormMode: 'Edit', TableRowId: 'row-1', SavedType: 'Close' }, () => {});
    await tick();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].param._FormData.FinalUnit, 'test');
    assert.equal(Object.hasOwn(requests[0].param, '_DataLog'), false);
    assert.equal(requests[0].param._ActivityData, undefined);
    await requests[0].callback({ Code: 1, Data: { Id: 'row-1' }, DataAppend: { RecordActivities: [receipt('DataLog')] } });
    assert.deepEqual(executions, ['DataLogBeforeClient', 'activity-1']);
});

test('actual main save rejects activity precheck without HTTP; normal and alternate-workflow success run actual after receipts', async () => {
    const rejected = savingHost();
    rejected.c.DiyTableModel.DataVersionBeforeClientV8 = "return {Code:0,Msg:'version denied'};";
    let rejectedSave;
    await rejected.c.FormSubmitFuncton({ FormMode: 'Edit', TableRowId: 'row-1', SavedType: 'Close' }, value => { rejectedSave = value; }); await tick();
    assert.equal(rejected.requests.length, 0); assert.equal(rejectedSave, false);
    for (const alternate of [false, true]) {
        const { c, requests, executions, tips } = savingHost();
        c.DiyTableModel.DataVersionBeforeClientV8 = "V8.Trace('before'); V8.Form.Remark='reviewed';";
        c.DiyTableModel.DataVersionAfterClientV8 = "V8.Trace(V8.EventName); throw Error('after failed');";
        const options = { FormMode: 'Edit', TableRowId: 'row-1', SavedType: 'Close' };
        if (alternate) options._AlternateSubmit = (url, param, callback) => requests.push({ url, param, callback });
        let saved;
        await c.FormSubmitFuncton(options, success => { saved = success; }); await tick();
        assert.equal(requests.length, 1); assert.equal(requests[0].param._ActivityData.DataVersion.Remark, 'reviewed');
        await requests[0].callback({ Code: 1, Data: { Id: 'row-1' }, DataAppend: { RecordActivities: [receipt('DataVersion')] } });
        assert.equal(saved, true); assert.equal(c.outCalled, 1); assert.deepEqual(executions, ['before', 'DataVersionAfterClient']);
        assert.match(tips.join(), /数据已提交.*after failed/); assert.equal(requests.length, 1);
    }
});

test('an in-flight main after event cannot reenter the same save and failed server responses never run after', async () => {
    const { c, requests, executions } = savingHost(); let release;
    c.SetV8DefaultValue = V8 => { V8.Trace = value => executions.push(value); V8.Wait = () => new Promise(resolve => { release = resolve; }); };
    c.DiyTableModel.DataVersionAfterClientV8 = "await V8.Wait(); V8.Trace('after');";
    const options = { FormMode: 'Edit', TableRowId: 'row-1', SavedType: 'Close' };
    await c.FormSubmitFuncton(options, () => {}); await tick();
    await requests[0].callback({ Code: 0 }); assert.deepEqual(executions, []);
    await c.FormSubmitFuncton(options, () => {}); await tick();
    const after = requests[1].callback({ Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion')] } }); await tick();
    await c.FormSubmitFuncton(options, () => {}); await tick(); assert.equal(requests.length, 2);
    release(); await after; assert.deepEqual(executions, ['after']);
});

test('actual main save with pending children keeps the activity receipt pipeline and clears drafts only after atomic success', async () => {
    const { c, requests, executions, tips } = savingHost();
    const row = { Id: 'child-1', ParentId: 'untrusted-old-value', Value: 'draft', _IsInTableAdd: true };
    let cleared = 0, saved;
    const child = { DiyFieldList: [{ Name: 'Value' }, { Name: 'ParentId' }], DiyTableRowList: [row],
        GetNeedSaveRowList: () => [row], GetModuleFieldAccess: () => ({ editable: true }),
        ClearNeedSaveRowList: () => { row._IsInTableAdd = false; cleared++; } };
    c.DiyFieldList.push({ Id: 'child-field', Name: 'Lines', Component: 'TableChild', Config: {
        TableChildTableId: 'child-table', TableChildSysMenuId: 'child-menu', TableChildFkFieldName: 'ParentId', TableChild: {}
    } });
    c.getRefComponent = () => child;
    c.$refs = { ref_Lines: [child] };
    c.ClearNeedSaveRowList = actualMethod('mixins/diy-form-data.mixin.js', 'ClearNeedSaveRowList');
    c.GetNeedSaveJoinFormList = actualMethod('mixins/diy-form-data.mixin.js', 'GetNeedSaveJoinFormList');
    c.SubmitChildTable = actualMethod('mixins/diy-form-child-table.mixin.js', 'SubmitChildTable');
    c.DiyTableModel.DataVersionBeforeClientV8 = "V8.Trace('before');";
    c.DiyTableModel.DataVersionAfterClientV8 = 'V8.Trace(V8.EventName);';
    const options = { FormMode: 'Edit', TableRowId: 'row-1', SavedType: 'Close' };
    await c.FormSubmitFuncton(options, value => { saved = value; }); await tick();
    assert.equal(requests.length, 1, tips.join('\n')); assert.equal(requests[0].url, '/batch');
    assert.deepEqual(requests[0].param.OperationList.map(item => item.Operation), ['Update', 'Add']);
    assert.equal(requests[0].param.OperationList[1].Param._FormData.ParentId, 'row-1');
    assert.equal(Object.hasOwn(requests[0].param, 'AddList'), false, 'legacy execution order is not equivalent here');
    assert.equal(cleared, 0); assert.equal(row._IsInTableAdd, true);
    await requests[0].callback({ Code: 0, Msg: 'child denied' });
    assert.equal(saved, false); assert.equal(cleared, 0); assert.deepEqual(executions, ['before']);
    await c.FormSubmitFuncton(options, value => { saved = value; }); await tick();
    assert.equal(requests.length, 2);
    await requests[1].callback({ Code: 1, Data: { Id: 'row-1' }, DataAppend: { RecordActivities: [receipt('DataVersion')] } });
    assert.equal(saved, true); assert.equal(cleared, 1); assert.equal(row._IsInTableAdd, false);
    assert.deepEqual(executions, ['before', 'before', 'DataVersionAfterClient']);
    assert.equal(c.outCalled, 1);
});

function inlineHost() {
    const f = host(), c = f.c;
    for (const name of ['_SaveRowAuto', '_BuildFullRowFormData', '_RecordPendingChange', 'SubmitBatchSave', 'HasPendingBatchChanges']) c[name] = actualMethod('mixins/diy-table-ui.mixin.js', name);
    Object.assign(c, { DiyFieldList: [], DiyApi: { UptDiyTableRow: '/update', SaveBatch: '/batch' },
        _ApplySavedRowToTable: () => { c.applied = true; }, RestoreInTableEditFieldValue: () => { c.restored = true; }, GetDiyTableRow: () => {} });
    Object.assign(c.DiyCommon, { ForRowModelHandler: () => {}, ConvertRowModel: value => value, Result: result => result?.Code === 1 });
    return f;
}

test('single-field inline fallback sends the changed business value and no audit payload', async () => {
    const { c, requests } = inlineHost();
    const field = { Name: 'Count' };
    Object.assign(c, { TableInEdit: true, FormDiyTableModel: { Id: 'row-1' }, field,
        ModelValue: 0, LastModelValue: 12, $emit: () => {} });
    await actualMethod('diy-field-component/diy-input.vue', 'InputOnBlur').call(c, {}, field);
    assert.deepEqual(requests[0].param, { TableId: 'table-1', Id: 'row-1', _FormData: { Count: 0 } });
});

test('actual inline save applies prechecks, sends allowed drafts and treats after errors as already committed', async () => {
    const { c, requests, tips } = inlineHost();
    c.CurrentDiyTableModel.DataVersionBeforeClientV8 = "return {Code:0,Msg:'no inline'};";
    const payload = { row: { Id: 'row-1', Name: 'new' }, field: { Name: 'Name', Label: '名称' }, oldValue: 'old', newValue: 'new' };
    assert.equal(await c._SaveRowAuto(payload), false); assert.equal(requests.length, 0); assert.equal(c.restored, true);
    c.CurrentDiyTableModel.DataVersionBeforeClientV8 = "V8.Form.Remark='inline note';";
    c.CurrentDiyTableModel.DataVersionAfterClientV8 = "throw Error('inline after failed');";
    const save = c._SaveRowAuto(payload); await tick();
    assert.equal(await c._SaveRowAuto(payload), false, 'identical pending save is not posted twice');
    assert.equal(requests[0].param._ActivityData.DataVersion.Remark, 'inline note');
    assert.equal(Object.hasOwn(requests[0].param, '_DataLog'), false);
    await requests[0].callback({ Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion')] } });
    assert.equal(await save, true); assert.equal(c.applied, true); assert.equal(requests.length, 1); assert.match(tips.join(), /数据已提交.*inline after failed/);
});

test('inline batch keeps one final edit per row and routes actual log receipts to matching rows only', async () => {
    const { c, requests, executions } = inlineHost();
    c._PendingSaveChanges = { adds: [], updates: {} };
    c.CurrentDiyTableModel.DataLogAfterClientV8 = "V8.Trace([V8.Activity.ParentRecordId,V8.Form.Id]);";
    for (const [Id, Name] of [['row-1', 'temp'], ['row-1', 'final'], ['row-2', 'unchanged']]) {
        c._RecordPendingChange({ row: { Id, Name }, field: { Name: 'Name' }, newValue: Name });
    }
    assert.deepEqual(Object.keys(c._PendingSaveChanges.updates['row-1']), ['__row']);
    await c.SubmitBatchSave();
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].param.UptList.map(item => item._FormData.Name), ['final', 'unchanged']);
    assert.ok(requests[0].param.UptList.every(item => !Object.hasOwn(item, '_DataLog')));
    await requests[0].callback({ Code: 1, DataAppend: { RecordActivities: [receipt('DataLog'), receipt('DataLog')] } });
    assert.deepEqual(executions, [['row-1', 'activity-1']]);
});

test('actual inline batch checks every row before one request and clears committed pending rows before after execution', async () => {
    const { c, requests, executions } = inlineHost();
    c._PendingSaveChanges = { adds: [], updates: { 'row-1': { __row: { Id: 'row-1', Name: 'new' }, __dataLog: [{ Name: 'Name', OVal: 'old', NVal: 'new' }] } } };
    c.CurrentDiyTableModel.DataVersionBeforeClientV8 = "return {Code:0,Msg:'batch denied'};";
    await c.SubmitBatchSave(); assert.equal(requests.length, 0); assert.equal(c._BatchSaveLoading, false);
    c.CurrentDiyTableModel.DataVersionBeforeClientV8 = "V8.Form.Remark='batch note';";
    c.CurrentDiyTableModel.DataVersionAfterClientV8 = "V8.Trace('batch after'); throw Error('failed');";
    await c.SubmitBatchSave(); assert.equal(requests.length, 1); assert.equal(requests[0].param.UptList[0]._ActivityData.DataVersion.Remark, 'batch note');
    assert.equal(Object.hasOwn(requests[0].param.UptList[0], '_DataLog'), false);
    await requests[0].callback({ Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion')] } });
    assert.deepEqual(executions, ['batch after']); assert.equal(Object.keys(c._PendingSaveChanges.updates).length, 0); assert.equal(c._BatchSaveLoading, false);
});

test('system account inline update sends business data to UptFormData without echoing account state', async () => {
    const { c, requests } = inlineHost();
    const url = '/api/FormEngine/UptFormData';
    c.DiyApi.UptDiyTableRow = url;
    c.CurrentDiyTableModel.Name = 'Sys_User';
    const row = { Id: 'row-1', Name: 'new', EnterpriseDirectoryOnly: 0, PwdEncode: 'DES', PwdRevision: 4, PwdChangeRequired: 1 };
    const original = { ...row };
    const save = c._SaveRowAuto({ row, field: { Name: 'Name' }, oldValue: 'old', newValue: 'new' });
    await tick();
    assert.equal(requests[0].url, url);
    assert.deepEqual(requests[0].param._FormData, { Id: 'row-1', Name: 'new' });
    assert.deepEqual(row, original);
    await requests[0].callback({ Code: 1, Data: { Id: 'row-1' } });
    assert.equal(await save, true);
});

test('system account inline batch omits account state and preserves each row edit', async () => {
    const { c, requests } = inlineHost();
    c.CurrentDiyTableModel.Name = 'sys_user';
    c._PendingSaveChanges = {
        adds: [{ Id: 'new-user', Name: 'new', eNtErPrIsEdIrEcToRyOnLy: '0' }],
        updates: { 'row-1': { __row: { Id: 'row-1', Name: 'changed', PWDREVISION: 4, EnterpriseDirectoryOnly: 1 } } }
    };
    await c.SubmitBatchSave();
    assert.deepEqual(requests[0].param.AddList[0]._FormData, { Id: 'new-user', Name: 'new' });
    assert.deepEqual(requests[0].param.UptList[0]._FormData, { Id: 'row-1', Name: 'changed' });
    await requests[0].callback({ Code: 1 });
});

test('Token rotation within one MicroiSessionId preserves context; a different login session cannot run late events', async () => {
    const { c, executions } = host(); let session = 'session-1', token = 'first';
    c.DiyCommon.getToken = () => token;
    c.DiyCommon.DecodeJwtPayload = () => ({ UserId: 'user-1', OsClient: 'tenant-1', MicroiSessionId: session });
    c.CurrentDiyTableModel.DataVersionAfterClientV8 = 'V8.Trace(1);';
    const pending = plan(c); token = 'refreshed';
    await runRecordActivityAfter(c, pending, { Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion')] } }); assert.deepEqual(executions, [1]);
    session = 'session-2'; await runRecordActivityAfter(c, pending, { Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion', 'Update', { Id: 'late-session' })] } }); assert.equal(executions.length, 1);
});

test('actual table and full-form delete routes reject before HTTP, guard duplicates and preserve committed deletion after event failure', async () => {
    for (const file of ['mixins/diy-form-full-data.mixin.js', 'mixins/diy-table-operations.mixin.js']) {
        const { c, requests, tips, executions } = host(); let confirm;
        Object.assign(c, { DelDiyTableRow: actualMethod(file, 'DelDiyTableRow'), ShowDiyFieldList: [],
            FormSubmitAction: async () => ({ Code: 1 }), FormOutAction: async () => { c.outCalled = true; },
            DiyApi: { DelDiyTableRow: '/delete' }, DiyTableRowList: [{ Id: 'row-1' }], DiyTableRowPageIndex: 1,
            ApplyTableChildAuthContext: () => {}, GetDiyTableRow: () => {}, $emit: () => {} });
        c.CurrentDiyTableModel.ApiReplace = {};
        Object.assign(c.DiyCommon, { OsConfirm: (_, callback) => { confirm = callback; }, Result: result => result?.Code === 1 });
        c.CurrentDiyTableModel.DataVersionBeforeClientV8 = "return {Code:0,Msg:'delete denied'};";
        c.DelDiyTableRow({ Id: 'row-1' }); await confirm(); assert.equal(requests.length, 0);
        c.CurrentDiyTableModel.DataVersionBeforeClientV8 = "await Promise.resolve(); V8.Form.Remark='delete note';";
        c.CurrentDiyTableModel.DataVersionAfterClientV8 = "V8.Trace(V8.EventName); return {Code:0,Msg:'delete after failed'};";
        c.DelDiyTableRow({ Id: 'row-1' }); await Promise.all([confirm(), confirm()]); assert.equal(requests.length, 1);
        assert.equal(requests[0].param._ActivityData.DataVersion.Remark, 'delete note');
        await requests[0].callback({ Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion', 'Delete')] } });
        assert.deepEqual(executions, ['DataVersionAfterClient']); assert.equal(c.outCalled, true); assert.equal(c._RecordActivityDeletes.size, 0);
        assert.match(tips.join(), /数据已提交.*delete after failed/);
    }
});

test('all three activity client pairs use exact event names, V8.Result veto and receipt-only after; repeated callback is deduplicated', async () => {
    for (const kind of ['DataLog', 'DataComment', 'DataVersion']) {
        const { c, executions } = host();
        c.CurrentDiyTableModel[kind + 'BeforeClientV8'] = 'V8.Trace(V8.EventName); V8.Result={Code:0,Msg:"veto"};';
        c.CurrentDiyTableModel[kind + 'AfterClientV8'] = 'V8.Trace([V8.EventName,V8.Activity.Kind,V8.Form.Id]);';
        const pending = plan(c, kind === 'DataComment' ? { action: 'Comment', comment: { Content: 'text' }, requestId: 'request-1' } : {});
        assert.equal((await runRecordActivityBefore(c, pending)).Code, 0);
        assert.equal(executions[0], kind + 'BeforeClient');
        const response = { Code: 1, DataAppend: { RecordActivities: [receipt(kind)] } };
        await runRecordActivityAfter(c, pending, response); await runRecordActivityAfter(c, pending, response);
        assert.deepEqual(executions[1], [kind + 'AfterClient', kind, 'activity-1']); assert.equal(executions.length, 2);
    }
});

test('modified Vue hosts retain compilable script/template and share one activity mixin; design mode runs no hook', async () => {
    for (const file of ['diy-form.vue', 'diy-form-full.vue', 'diy-table.vue']) {
        const content = fs.readFileSync(new URL(file, base), 'utf8'), sfc = parse(content, { filename: file });
        assert.deepEqual(sfc.errors, []);
        const tree = ts.createSourceFile(file + '.js', sfc.descriptor.script.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
        assert.deepEqual(tree.parseDiagnostics, []);
        assert.match(sfc.descriptor.script.content, /mixins:\s*\[\s*recordActivityV8Mixin/);
        const template = compileTemplate({ filename: file, id: 'activity-regression', source: sfc.descriptor.template.content });
        assert.deepEqual(template.errors, [], file);
    }
    const { c, executions } = host(); c.LoadMode = 'Design'; c.CurrentDiyTableModel.DataVersionBeforeClientV8 = 'V8.Trace(1);'; c.CurrentDiyTableModel.DataVersionAfterClientV8 = 'V8.Trace(2);';
    const pending = plan(c); assert.equal((await runRecordActivityBefore(c, pending)).Code, 1);
    await runRecordActivityAfter(c, pending, { Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion')] } }); assert.equal(executions.length, 0);
});

test('actual recycle-bin restore uses Restore activity action without changing its authorized original transport', async () => {
    const { c, requests, executions } = host(); let confirm;
    Object.assign(c, { RestoreTrashRow: actualMethod('mixins/diy-table-operations.mixin.js', 'RestoreTrashRow'),
        ApplyTableChildAuthContext: param => ({ ...param, _SysMenuId: 'menu-1' }), DiyApi: { UptDiyTableRow: '/update' },
        GetDiyTableRow: () => {}, $emit: () => {} });
    Object.assign(c.DiyCommon, { OsConfirm: (_, callback) => { confirm = callback; }, Result: result => result?.Code === 1 });
    c.CurrentDiyTableModel.DataVersionBeforeClientV8 = "return {Code:0,Msg:'restore denied'};";
    c.RestoreTrashRow({ Id: 'row-1' }); await confirm(); assert.equal(requests.length, 0); assert.equal(c.BtnLoading, false);
    c.CurrentDiyTableModel.DataVersionBeforeClientV8 = "V8.Form.Remark='restore note';";
    c.CurrentDiyTableModel.DataVersionAfterClientV8 = "V8.Trace(V8.Activity.Action);";
    c.RestoreTrashRow({ Id: 'row-1' }); await confirm(); assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].param._FormData, { IsDeleted: 0 }); assert.equal(requests[0].param._IsTrashRestore, true); assert.equal(requests[0].param._SysMenuId, 'menu-1');
    await requests[0].callback({ Code: 1, DataAppend: { RecordActivities: [receipt('DataVersion', 'Restore')] } });
    assert.deepEqual(executions, ['Restore']); assert.equal(c.BtnLoading, false);
});

test('activity event OldForm and Param replace inherited main-record state with isolated activity context', async () => {
    const { c, executions } = host();
    c.SetV8DefaultValue = V8 => { V8.OldForm = { BusinessField: 'old main row' }; V8.Param = { BusinessRequest: 'old' }; V8.Trace = value => executions.push(value); };
    c.CurrentDiyTableModel.DataLogBeforeClientV8 = "V8.Form.Title='changed'; V8.Activity.ParentRecordId='ignored'; V8.Trace([Object.keys(V8.OldForm),Object.keys(V8.Param).sort(),V8.Param.Activity.ParentRecordId,V8.Param.Form.Title]);";
    assert.equal((await runRecordActivityBefore(c, plan(c))).Code, 1);
    assert.deepEqual(executions, [[[], ['Activity', 'Form'], 'row-1', '']]);
});

test('真实主表保存使用真实凭据投影协作者，通用账号表单不回传服务器密码状态',async()=>{
    const {c,requests}=savingHost();c.TableName='sys_user';c.DiyTableModel.Name='sys_user';
    Object.assign(c.FormDiyTableModel,{PwdEncode:'readonly',PwdRevision:99,PwdChangeRequired:true});
    for(const Name of ['PwdEncode','PwdRevision','PwdChangeRequired'])c.DiyFieldList.push({Name,Label:Name,Component:'Text'});
    await c.FormSubmitFuncton({FormMode:'Edit',TableRowId:'row-1',SavedType:'Close'},()=>{});await tick();
    assert.equal(requests.length,1);assert.equal(requests[0].param._FormData.Name,'new');
    for(const key of ['PwdEncode','PwdRevision','PwdChangeRequired'])assert.equal(Object.hasOwn(requests[0].param._FormData,key),false);
    assert.equal(c.FormDiyTableModel.PwdRevision,99,'仅投影最终网络副本，原表单和活动上下文仍保留原值');
});
