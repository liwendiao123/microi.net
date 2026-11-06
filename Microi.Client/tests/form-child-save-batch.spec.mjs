import assert from 'node:assert/strict';
import test from 'node:test';
import childMixin from '../src/views/form-engine/mixins/diy-form-child-table.mixin.js';
import { createChildSaveBatchPayload, resolveChildSaveBatchResult } from '../src/views/form-engine/form-child-save-batch.js';

const operation = (Operation, Id) => ({ Operation, Param: { Id } });
test('legacy compatibility is emitted only when server execution order is identical', () => {
    const operations = [operation('Update', 'parent'), operation('Add', 'child')];
    assert.deepEqual(createChildSaveBatchPayload(operations), { OperationList: operations });
    const allowed = [operation('Add', 'parent'), operation('Add', 'child'), operation('Update', 'existing')];
    assert.deepEqual(createChildSaveBatchPayload(allowed).AddList.map(row => row.Id), ['parent', 'child']);
    assert.deepEqual(createChildSaveBatchPayload(allowed).UptList.map(row => row.Id), ['existing']);
});
test('missing or incomplete legacy acknowledgements cannot count as a saved parent', () => {
    const operations = [operation('Add', 'p'), operation('Add', 'c')];
    assert.equal(resolveChildSaveBatchResult({ Code: 1, Data: { AddResults: [{ Id: 'p' }, { Id: 'c' }], UptResults: [] } }, operations).Data.Id, 'p');
    for (const Data of [null, {}, { AddResults: [], UptResults: [] }, { AddResults: [{ Id: 'p' }], UptResults: [] }, { AddResults: [{ Id: 'wrong' }, { Id: 'c' }], UptResults: [] }]) {
        const result = resolveChildSaveBatchResult({ Code: 1, Data }, operations);
        assert.equal(result.Code, 0); assert.equal(result._AmbiguousSaveResult, true);
    }
    assert.equal(resolveChildSaveBatchResult({ Code: 1, Data: { Id: 'p' } }, operations).Code, 1);
});
test('pending child builder preserves the original draft and nested authorization while forcing the configured relation', () => {
    const row = { Id: 'child', ParentId: 'forged', Amount: 0, IsActive: false, Secret: 'hidden', _IsInTableAdd: true };
    const field = { Id: 'relation-field', Name: 'Children', Component: 'TableChild', Config: { TableChildTableId: 'child-table', TableChildSysMenuId: 'child-menu', TableChildFkFieldName: 'ParentId', TableChild: {} } };
    const child = { DiyFieldList: [{ Name: 'ParentId' }, { Name: 'Amount' }], GetModuleFieldAccess: name => ({ editable: name !== 'Secret' }) };
    const context = { DiyFieldList: [field], SysMenuId: 'root-menu', TableId: 'parent-table', FormMode: 'Edit', TableChildAuth: { ParentFieldId: 'ancestor' },
        GetNeedSaveRowList: () => [{ FieldName: 'Children', Rows: [row, row] }], getRefComponent: () => child,
        DiyCommon: { ForRowModelHandler: () => {}, ConvertRowModel: data => ({ ...data }) } };
    const ops = childMixin.methods.BuildChildTableSaveOperations.call(context, { Id: 'parent', _FormData: {} }, 'Update');
    assert.equal(ops.length, 2); assert.equal(ops[0].Operation, 'Update');
    const data = ops[1].Param._FormData; assert.equal(data.ParentId, 'parent'); assert.equal(data.Amount, 0); assert.equal(data.IsActive, false); assert.equal(data.Secret, undefined);
    assert.equal(row.ParentId, 'forged'); assert.equal(row._IsInTableAdd, true);
    assert.deepEqual(ops[1].Param._TableChildAuth.Parent, { ParentFieldId: 'ancestor' });
});
