import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildDefaultFormBanner, buildPlan, registerAdvancedTools } from './advanced-tools.js';
import { MicroiClient } from './microi-client.js';
import { createMcpServer } from './server.js';
const table = (alignment, mode) => ({ name: 'Biz_Task', fieldDescriptionMode: mode,
    fields: [{ name: 'Amount', label: '金额', component: 'NumberText', tableAlign: alignment }] });
test('presentation planning rejects invalid values and conflicting aliases before writes', () => {
    for (const align of [undefined, null, '', 'auto', 'left', 'center', 'right'])
        assert.deepEqual(buildPlan({ tables: [table(align)] }).errors, []);
    for (const mode of [undefined, null, '', 'inline', 'tooltip'])
        assert.deepEqual(buildPlan({ tables: [table(undefined, mode)] }).errors, []);
    for (const align of ['justify', 'RIGHT', 0, false, {}, []])
        assert.ok(buildPlan({ tables: [table(align)] }).errors.some(x => /tableAlign|TableAlign/.test(x)));
    for (const mode of ['icon', 0, true, {}, []])
        assert.ok(buildPlan({ tables: [table(undefined, mode)] }).errors.some(x => /fieldDescriptionMode|FieldDescriptionMode/.test(x)));
    const conflicting = table('left', 'inline');
    conflicting.FieldDescriptionMode = 'tooltip';
    conflicting.fields[0].TableAlign = 'right';
    assert.ok(buildPlan({ tables: [conflicting] }).errors.filter(x => /不一致/.test(x)).length >= 2);
});
test('actual client rejects invalid presentation properties across single and batch updates without requests', async () => {
    const requests = [];
    const client = Object.create(MicroiClient.prototype);
    client.config = { osClient: 'test' };
    client.post = async (endpoint, data) => { requests.push({ endpoint, data }); return { Code: 1, Data: { TableId: 't1' } }; };
    await assert.rejects(() => client.addField({ TableId: 't1', Name: 'X', Label: 'X', TableAlign: 'justify' }), /TableAlign/);
    await assert.rejects(() => client.updateField({ Id: 'f1', TableAlign: false }), /TableAlign/);
    await assert.rejects(() => client.updateFieldList({ TableId: 't1', FieldList: [{ Id: 'f1', TableAlign: 'end' }] }), /TableAlign/);
    await assert.rejects(() => client.updateTable({ Id: 't1', FieldDescriptionMode: 'icon' }), /FieldDescriptionMode/);
    assert.equal(requests.length, 0);
    await client.createTable('Biz_Task', '', { FieldDescriptionMode: 'tooltip' });
    assert.equal(requests.length, 2);
    assert.equal(Object.hasOwn(requests[0].data, 'FieldDescriptionMode'), false);
    assert.equal(requests[1].data.FieldDescriptionMode, 'tooltip');
    await client.updateField({ Id: 'f1', TableAlign: '' });
    assert.deepEqual(requests[2].data, { OsClient: 'test', Id: 'f1', TableAlign: '' });
});
test('MCP wire schemas carry presentation patches and reject unsupported modes', async () => {
    const writes = [];
    const server = createMcpServer({
        addField: async (patch) => { writes.push(patch); return { Code: 1 }; },
        updateField: async (patch) => { writes.push(patch); return { Code: 1 }; },
        updateFieldList: async (patch) => { writes.push(patch); return { Code: 1 }; },
        updateTable: async (patch) => { writes.push(patch); return { Code: 1 }; },
    }, { osClient: 'test', apiBaseUrl: 'https://example.test', label: 'presentation protocol' });
    const client = new Client({ name: 'presentation-test', version: '1.0.0' });
    const [left, right] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(right), client.connect(left)]);
        const call = async (name, args) => client.callTool({ name, arguments: args });
        for (const [name, args, value] of [
            ['microi_add_field', { tableId: 't1', name: 'Amount', label: '金额', tableAlign: 'right' }, 'right'],
            ['microi_update_field', { id: 'f1', tableAlign: 'center' }, 'center'],
            ['microi_update_field', { id: 'f1', tableAlign: null }, null],
            ['microi_update_field_list', { tableId: 't1', fieldList: [{ id: 'f1', tableAlign: '' }] }, ''],
        ]) {
            assert.notEqual((await call(name, args)).isError, true);
            const patch = writes.at(-1);
            assert.equal(patch.FieldList?.[0]?.TableAlign ?? patch.TableAlign, value);
        }
        assert.notEqual((await call('microi_update_table', { id: 't1', fieldDescriptionMode: 'tooltip' })).isError, true);
        assert.equal(writes.at(-1).FieldDescriptionMode, 'tooltip');
        for (const [count, badge] of [[true, false], [false, true], [true, true], [false, false], [null, null]]) {
            assert.notEqual((await call('microi_update_table', { id: 't1', formHideNavigationCount: count, formHideNavigationBadge: badge })).isError, true);
            assert.equal(writes.at(-1).FormNavigationVisibility.HideCount, count);
            assert.equal(writes.at(-1).FormNavigationVisibility.HideBadge, badge);
        }
        await call('microi_update_table', { id: 't1', description: '保持导航配置' });
        assert.equal(Object.hasOwn(writes.at(-1), 'FormNavigationVisibility'), false);
        for (const value of ['75%', 600, null, '']) {
            assert.notEqual((await call('microi_update_table', { id: 't1', formOpenHeight: value })).isError, true);
            assert.equal(writes.at(-1).FormOpenHeight, value === null ? null : String(value));
        }
        const count = writes.length;
        assert.equal((await call('microi_update_field', { id: 'f1', tableAlign: 'justify' })).isError, true);
        assert.equal((await call('microi_update_table', { id: 't1', fieldDescriptionMode: 'icon' })).isError, true);
        assert.equal((await call('microi_update_table', { id: 't1', formOpenHeight: {} })).isError, true);
        assert.equal((await call('microi_update_table', { id: 't1', formHideNavigationCount: 'false' })).isError, true);
        assert.equal((await call('microi_update_table', { id: 't1', formHideNavigationBadge: 2 })).isError, true);
        assert.equal(writes.length, count);
        const catalog = await call('microi_get_form_component_catalog', { component: 'NumberText' });
        assert.equal(JSON.parse(catalog.content[0].text).metadataProperties.field.TableAlign.default, 'auto');
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('generator persists explicit alignment, description mode and validates remote metadata rather than trusting Passed', async () => {
    const input = table('right', 'tooltip');
    const fields = [];
    const created = [];
    const handlers = new Map();
    const fake = {
        writeAuditLog: async () => ({ Code: 1 }),
        createTable: async (...args) => { created.push(args); return { Code: 1, Data: { Id: 't1' } }; },
        addField: async (patch) => { fields.push(patch); return { Code: 1, Data: { Id: 'f1' } }; },
        updateTable: async () => ({ Code: 1 }), getDbSchema: async () => ({ Code: 1, Data: {} }),
        validateLowCodeSystem: async () => ({ Code: 1, Data: { Passed: true } }),
        getTableData: async () => ({ Code: 1, Data: [{ Id: 't1', Name: input.name, ...buildDefaultFormBanner(input), FieldDescriptionMode: 'tooltip' }] }),
        getFieldList: async () => ({ Code: 1, Data: [{ Name: 'Amount', TableAlign: 'right' }] }),
    };
    registerAdvancedTools({ tool(name, ...args) { handlers.set(name, args.at(-1)); } }, fake, { osClient: 'test' });
    await handlers.get('microi_generate_system')({ manifest: { tables: [input] }, dryRun: false, confirmExecution: 'test' });
    assert.equal(created[0][2].FieldDescriptionMode, 'tooltip');
    assert.equal(fields[0].TableAlign, 'right');
    assert.notEqual((await handlers.get('microi_validate_system')({ manifest: { tables: [input] }, detail: 'summary' })).isError, true);
    fake.getFieldList = async () => ({ Code: 1, Data: [{ Name: 'Amount', TableAlign: 'left' }] });
    assert.equal((await handlers.get('microi_validate_system')({ manifest: { tables: [input] }, detail: 'summary' })).isError, true);
});
//# sourceMappingURL=form-presentation.test.js.map