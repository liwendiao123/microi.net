import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
import { MicroiClient } from './microi-client.js';
import { buildPlan, manifestGuide, registerAdvancedTools } from './advanced-tools.js';
import { ACTIVITY_V8_EVENT_FIELDS, TABLE_V8_EVENT_TYPES, normalizeTableV8Event, tableV8Snapshot } from './table-v8-events.js';
import { prepareV8VersionedCode, v8CodeBodyForComparison } from './v8-version.js';
import { v8SourceSha256 } from './v8-source-merge.js';
test('catalog contains twelve distinct persisted activity events and snapshots protect every event', () => {
    assert.equal(ACTIVITY_V8_EVENT_FIELDS.length, 12);
    assert.equal(new Set(ACTIVITY_V8_EVENT_FIELDS).size, 12);
    for (const field of ACTIVITY_V8_EVENT_FIELDS) {
        assert.ok(field.length < 30);
        assert.equal(normalizeTableV8Event(field), field);
        assert.equal(tableV8Snapshot({ [field]: 'kept' })[field], 'kept');
    }
    assert.equal(normalizeTableV8Event('DataFilterV8'), 'ServerDataV8');
    for (const invalid of ['DataCommentAfterCommitV8', 'sql', '', null, {}])
        assert.throws(() => normalizeTableV8Event(invalid));
    assert.deepEqual(manifestGuide('test').tableEventCatalog.eventTypes, TABLE_V8_EVENT_TYPES);
});
test('actual client and MCP wire accept all declared events and reject unsupported names before I/O', async () => {
    const requests = [];
    const transport = Object.create(MicroiClient.prototype);
    const baseCode = 'return { Code: 1 };';
    transport.config = { osClient: 'test' };
    transport.post = async (_path, body) => {
        requests.push(body);
        return { Code: 1, Data: { V8Code: baseCode, SourceSha256: v8SourceSha256(baseCode) } };
    };
    for (const event of ACTIVITY_V8_EVENT_FIELDS)
        await transport.getEventCode('Biz_Order', event);
    const before = requests.length;
    await assert.rejects(() => transport.getEventCode('Biz_Order', 'unknown'), /Unsupported/);
    assert.equal(requests.length, before);
    for (const event of ACTIVITY_V8_EVENT_FIELDS) {
        const cleared = await transport.saveEventCode('Biz_Order', event, '  \n ', { baseCode });
        assert.equal(cleared.Code, 1);
        assert.equal(requests.at(-1).ExpectedSourceSha256, v8SourceSha256(baseCode));
        assert.equal(requests.at(-1).V8Code, '', 'clear must not add a version-only header and accidentally enable the atomic hook path');
    }
    const saves = [];
    const server = createMcpServer({ getEventCode: async () => ({ Code: 1, Data: { Code: '' } }),
        saveEventCode: async (...args) => { saves.push(args); return { Code: 1 }; } }, { osClient: 'test', apiBaseUrl: 'https://example.test', label: 'event protocol' });
    const client = new Client({ name: 'events-test', version: '1.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(b), client.connect(a)]);
        const tools = await client.listTools();
        const catalog = manifestGuide('test').tableEventCatalog;
        for (const name of ['microi_get_event_code', 'microi_save_event_code']) {
            const eventType = tools.tools.find(tool => tool.name === name).inputSchema.properties.eventType;
            assert.deepEqual(eventType.enum, TABLE_V8_EVENT_TYPES);
            assert.ok(eventType.description.includes(catalog.activityContract));
            assert.match(eventType.description, /EnableDataLog.*without event scripts/);
            assert.match(eventType.description, /ignores _DataLog.*HTTP and V8/);
            assert.match(eventType.description, /ignores _ActivityData\.DataLog/);
            assert.match(eventType.description, /UptTableData.*UptFormDataByWhere/);
        }
        for (const eventType of ACTIVITY_V8_EVENT_FIELDS) {
            const result = await client.callTool({ name: 'microi_save_event_code', arguments: { formEngineKey: 'Biz_Order', eventType, code: 'return { Code: 1 };', baseCode: '' } });
            assert.notEqual(result.isError, true);
        }
        assert.equal(saves.length, 12);
        const invalid = await client.callTool({ name: 'microi_save_event_code', arguments: { formEngineKey: 'Biz_Order', eventType: 'DataVersionAfterCommitV8', code: 'return 1;' } });
        assert.equal(invalid.isError, true);
        assert.equal(saves.length, 12);
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('Manifest generation carries the twelve events and independent readback rejects missing or different persisted code', async () => {
    const events = ACTIVITY_V8_EVENT_FIELDS.map(eventType => ({ formEngineKey: 'Biz_Order', eventType, code: 'return { Code: 1 };' }));
    const manifest = { events };
    assert.deepEqual(buildPlan(manifest).errors, []);
    assert.ok(buildPlan({ events: [{ ...events[0], eventType: 'unknown' }] }).errors.length);
    assert.ok(buildPlan({ events: [{ ...events[0], eventType: 'DataFilterV8' }, { ...events[0], eventType: 'ServerDataV8' }] }).errors.some(error => /重复/.test(error)));
    const handlers = new Map(), saved = new Map();
    const fake = { writeAuditLog: async () => ({ Code: 1 }), getDbSchema: async () => ({ Code: 1, Data: {} }),
        validateLowCodeSystem: async () => ({ Code: 1, Data: { Passed: true } }),
        saveEventCode: async (table, type, code) => { saved.set(type, prepareV8VersionedCode({ kind: 'V8Event', key: table, eventType: type, currentCode: code }).code); return { Code: 1 }; },
        getEventCode: async (_table, type) => ({ Code: 1, Data: { Code: saved.get(type) } }),
    };
    registerAdvancedTools({ tool(name, ...args) { handlers.set(name, args.at(-1)); } }, fake, { osClient: 'test' });
    const generated = await handlers.get('microi_generate_system')({ manifest, dryRun: false, confirmExecution: 'test' });
    assert.notEqual(generated.isError, true);
    assert.equal(saved.size, 12);
    assert.equal(v8CodeBodyForComparison(saved.get(events[0].eventType)), events[0].code);
    saved.set(events[0].eventType, 'return { Code: 0 };');
    assert.equal((await handlers.get('microi_validate_system')({ manifest })).isError, true);
});
//# sourceMappingURL=table-v8-events.test.js.map