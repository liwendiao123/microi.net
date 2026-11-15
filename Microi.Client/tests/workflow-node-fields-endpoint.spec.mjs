import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';

const script = parse(readFileSync(new URL('../src/views/workflow/component/node-col-config.vue', import.meta.url), 'utf8')).descriptor.script.content;
const body = script.replace(/^import\s+(?:[\s\S]*?\s+from\s+)?["'][^"']+["'];?\r?\n/gm, '').replace('export default', 'return');
const options = new Function('DiyCommon', 'qs', body)({}, { stringify: value => new URLSearchParams(value).toString() });
const field = { Id: 'field-a', Name: 'Name', Label: '名称', Component: 'Text' };
const fixture = ({ tableId = 'table-a', endpoint = 'https://current.invalid', tenant = 'current', pending } = {}) => {
    const calls = [];
    const current = { ...options.data(), DataAppend: { TableId: tableId }, DiyApi: { GetDiyField: '/api/FormEngine/GetDiyFieldList' }, newGuid: () => 'owned-device',
        $axios: { post: (url, data) => { calls.push({ client: 'legacy', url, data }); return Promise.resolve({ data: { Code: 1, Data: [field] } }); } },
        DiyCommon: { GetApiBase: () => endpoint, GetOsClient: () => tenant, Result: result => result?.Code === 1, Tips() {},
            PostAsync: async (url, data) => { calls.push({ client: 'current-sdk', url: endpoint + url, data }); return pending || { Code: 1, Data: [field] }; } }
    };
    for (const [name, method] of Object.entries(options.methods)) current[name] = method.bind(current);
    return { current, calls };
};

test('a pre-mounted workflow field watcher uses the current tenant SDK instead of the frontend origin', async () => {
    const f = fixture();
    await f.current.getFieldList();
    assert.deepEqual(f.calls, [{ client: 'current-sdk', url: 'https://current.invalid/api/FormEngine/GetDiyFieldList', data: { TableId: 'table-a' } }]);
    assert.equal(f.current.tableData[1].Name, 'Name');
});

test('missing table, runtime API or tenant never emits a speculative field request', async () => {
    for (const config of [{ tableId: '' }, { endpoint: '' }, { tenant: '' }]) {
        const f = fixture(config); await f.current.getFieldList();
        assert.equal(f.calls.length, 0);
    }
});

test('late field metadata cannot replace the newly selected table', async () => {
    let resolve;
    const pending = new Promise(done => { resolve = done; });
    const f = fixture({ pending });
    const run = f.current.getFieldList();
    f.current.DataAppend = { TableId: 'table-b' };
    f.current.tableData = [{ Name: 'New table' }];
    resolve({ Code: 1, Data: [field] }); await run;
    assert.deepEqual(f.current.tableData, [{ Name: 'New table' }]);
});
