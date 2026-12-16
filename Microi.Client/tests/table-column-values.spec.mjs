import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import table from '../src/views/form-engine/mixins/diy-table-ui.mixin.js';

function fixture() {
    const pending = [];
    const query = { ModuleEngineKey: 'orders', _Where: [['Owner', '=', 'staff']], _PageIndex: 6 };
    const state = {
        ...table.data(), ...table.methods,
        _colMenuVisible: true, _colMenuField: { Name: 'Status' }, _colPageFilterKeyword: '',
        _colPageFilterSelectedValues: [], _colPageFilters: {},
        RenderedTableRowList: [{ Status: 0 }, { Status: 0 }, { Status: null }],
        columnValuesQuery: { url: '/api/FormEngine/GetTableData-orders', data: query, requestIsCurrent: () => true },
        GetColValue: ({ row }) => row.Status === 0 ? '未开始' : row.Status,
        DiyCommon: { IsNull: value => value == null || value === '', Post: options => pending.push(options) }
    };
    return { state, pending, query };
}

const result = (values, page = 1, more = false) => ({ Code: 1, DataAppend: {
    ColumnValues: values.map(Value => ({ Value, Count: 12500 })), PageIndex: page, HasMore: more
} });

test('column menu displays local values first, then reads one authorized server page', async () => {
    const { state, pending, query } = fixture();
    state.loadColumnValues();
    assert.equal(state.columnValuesLoading, true);
    assert.deepEqual(state.getColPageFilterOptions().map(row => [row.label, row.count]), [['未开始', 2], ['(空)', 1]]);
    state.colPageFilterToggleAll(true);
    await wait(10);
    assert.equal(pending.length, 1);
    assert.deepEqual(pending[0].data, { ...query, _PageIndex: 1, _PageSize: 50, _ColumnValuesField:'Status', _ColumnValuesKeyword:'' });
    assert.equal(query._PageIndex, 6);
    pending[0].success(result([0, 1], 1, true));
    assert.equal(state.columnValuesLoading, false);
    assert.equal(state.columnValuesMore, true);
    assert.equal(state.getColPageFilterOptions()[0].count, 12500);
    state.loadColumnValues(2);
    await wait(10);
    pending[1].success(result(['', '2'], 2));
    state.colPageFilterToggleAll(true);
    state.syncColPageFilterModel();
    assert.deepEqual(state._colPageFilters.Status.values, [0, null, '', '2']);
    state.colPageFilterToggleAll(false);
    state.syncColPageFilterModel();
    assert.deepEqual(state._colPageFilters.Status.values, [0, null]);
});

test('search cancels older requests and late errors cannot replace the current group page', async () => {
    const { state, pending } = fixture();
    state.loadColumnValues();
    await wait(10);
    state._colPageFilterKeyword = 'a';
    state.loadColumnValues(1, 100);
    state._colPageFilterKeyword = 'ab';
    state.loadColumnValues();
    await wait(10);
    assert.equal(pending.length, 2);
    assert.equal(pending[0].signal.aborted, true);
    assert.equal(pending[1].data._ColumnValuesKeyword, 'ab');
    pending[1].success(result(['abc']));
    pending[0].error();
    assert.equal(state.getColPageFilterOptions()[0].label, 'abc');
    state.cancelColumnValues();
    pending[1].success(result(['late']));
    assert.equal(state.columnValuesRows, null);
});

test('ordinary mediumtext domain columns use server values and distinguish local-only fields from failures', async () => {
    const {state, pending} = fixture();
    state._colMenuField = { Name: 'DomainName', Component: 'Text', Type: 'mediumtext' };
    state.RenderedTableRowList = [{ DomainName: 'current.example' }];
    state.GetColValue = ({row}) => row.DomainName;
    state.loadColumnValues();
    await wait(10);
    assert.equal(pending[0].data._ColumnValuesField, 'DomainName');
    pending[0].success(result(['outside.example']));
    assert.equal(state.getColPageFilterOptions()[0].value, 'outside.example');
    state.loadColumnValues();
    await wait(10);
    pending[1].success({ Code: 0, DataAppend: { ColumnValuesUnsupported: true } });
    assert.equal(state.columnValuesUnsupported, true);
    assert.equal(state.columnValuesFailed, false);
    assert.equal(state.getColPageFilterOptions()[0].value, 'current.example');
    table.watch._colPageFilterKeyword.call(state);
    assert.equal(state.columnValuesLoading, false);
    state.loadColumnValues();
    assert.equal(state.columnValuesUnsupported, false);
    state.cancelColumnValues();
});

test('unsupported, failed and legacy list responses leave the current page usable', async () => {
    const { state, pending } = fixture();
    state.loadColumnValues();
    await wait(10);
    pending[0].success({ Code:1, Data:[{ Status:'legacy' }] });
    assert.equal(state.columnValuesFailed, true);
    assert.equal(state.getColPageFilterOptions()[0].count, 2);
    state.loadColumnValues();
    await wait(10);
    pending[1].error();
    assert.equal(state.columnValuesLoading, false);
    state.columnValuesQuery = null;
    state.loadColumnValues();
    assert.equal(state.columnValuesFailed, false);
    assert.equal(pending.length, 2);
});
