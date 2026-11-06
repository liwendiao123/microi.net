import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
const sample = fs.readFileSync(new URL('../../microi.skills/v8-sql-query/examples/business-query.js', import.meta.url), 'utf8');
const execute = new Function('V8', sample);
function run(input, userId = 'u1') {
    const calls = [];
    const result = execute({ Param: { Input: input }, CurrentUser: userId ? { Id: userId } : null, Db: {
            FromSql(sql) {
                const call = { sql, parameters: {} };
                calls.push(call);
                const query = {
                    AddInParameter(name, value) { call.parameters[name] = value; return query; }, ToArray() { return [{ Id: 'own-order' }]; },
                };
                return query;
            },
        } });
    return { result, calls };
}
test('published business query example keeps structure server-owned and binds values with own-user scope', () => {
    const response = run({ queryKey: 'my-orders', status: 'Pending', sort: 'amount-desc' });
    assert.equal(response.result.Code, 1);
    assert.equal(response.calls.length, 1);
    assert.match(response.calls[0].sql, /UserId = @userId AND Status = @status ORDER BY Amount DESC, Id DESC LIMIT 20$/);
    assert.deepEqual(response.calls[0].parameters, { '@userId': 'u1', '@status': 'Pending' });
    assert.equal(run({ queryKey: 'my-orders', status: 'Completed' }).result.Code, 1);
});
test('published example rejects SQL aliases, nested fragments, query/sort injection and forged scope before execution', () => {
    const valid = { queryKey: 'my-orders', status: 'Pending' };
    for (const input of [
        ...['sql', 'query', 'rawSql', 'SqlWhere', 'SqlJoin', 'orderBy', 'userId', '_RawBody', 'filters'].map(key => ({ ...valid, [key]: { value: 'SELECT * FROM Secret' } })),
        { ...valid, queryKey: 'SELECT * FROM Secret' }, { ...valid, sort: 'CreateTime; DELETE FROM Biz_Order' },
        { ...valid, sort: '__proto__' }, { ...valid, sort: { sql: 'Name' } },
        { ...valid, status: "Pending' OR 1=1 --" }, [],
    ]) {
        const response = run(input);
        assert.equal(response.result.Code, 0);
        assert.equal(response.calls.length, 0);
    }
    const noUser = run(valid, '');
    assert.equal(noUser.result.Code, 1001);
    assert.equal(noUser.calls.length, 0);
});
test('actual MCP discovery and manifest guidance deliver SQL source constraints at generation/save entrypoints', async () => {
    const server = createMcpServer({}, { osClient: 'test', apiBaseUrl: 'https://example.test', label: 'SQL policy test' });
    const client = new Client({ name: 'sql-policy', version: '1.0.0' });
    const [left, right] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(right), client.connect(left)]);
        const tools = (await client.listTools()).tools;
        for (const name of ['microi_create_engine', 'microi_save_engine_code']) {
            const code = tools.find(tool => tool.name === name).inputSchema.properties.code.description;
            assert.match(code, /never execute SQL text or SQL structure received from clients/);
            assert.match(code, /Parameter binding/);
        }
        const result = await client.callTool({ name: 'microi_get_manifest_schema', arguments: {} });
        const guide = JSON.parse(result.content[0].text);
        assert.match(guide.naturalFieldKeys.engines.sqlSecurity, /allowlisted queryKey/);
        assert.ok(guide.rules.some((rule) => rule.includes('_RawBody')));
    }
    finally {
        await client.close();
        await server.close();
    }
});
//# sourceMappingURL=business-sql-policy.test.js.map