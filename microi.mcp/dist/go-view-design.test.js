import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
import { normalizeGoViewDesign, goViewSchema, createGoViewComponent, goViewHash } from './go-view-design.js';
const design = () => ({ ...goViewSchema().root, componentList: [createGoViewComponent('TextCommon', 'title', { x: 0, y: 0, w: 300, h: 50 }, { dataset: '示例' })] });
test('native GoView schema is separate from PageEngine and validates both complete editable reference designs', () => {
    assert.equal(goViewSchema().requiresSeparateContainer, false);
    assert.equal(normalizeGoViewDesign({ formConfig: {}, widgetList: [] }).ok, false);
    for (const file of ['go-view-operations.json', 'go-view-procurement.json']) {
        const input = JSON.parse(readFileSync(new URL(`../../microi.skills/page-engine/examples/${file}`, import.meta.url), 'utf8'));
        const result = normalizeGoViewDesign(input);
        assert.equal(result.ok, true, result.errors.join('\n'));
        assert.ok(result.componentCount > 20);
        assert.ok(result.json.includes('非真实经营指标'));
    }
});
test('GoView validation rejects unknown component identities, duplicate grouped ids and invalid geometry', () => {
    const a = design();
    a.componentList[0].chartConfig.chartKey = 'VInvented';
    assert.equal(normalizeGoViewDesign(a).ok, false);
    const b = design();
    b.componentList.push({ id: 'group', isGroup: true, attr: { x: 0, y: 0, w: 100, h: 100 }, groupList: [b.componentList[0]] });
    assert.equal(normalizeGoViewDesign(b).ok, false);
    const c = design();
    c.componentList[0].attr.w = 0;
    assert.equal(normalizeGoViewDesign(c).ok, false);
});
test('GoView JSON cannot persist frontend SQL, event code, secret headers or executable URLs', () => {
    for (const mutate of [
        (x) => x.componentList[0].request.requestSQLContent = { sql: 'select 1' },
        (x) => x.componentList[0].events.baseEvent.click = 'alert(1)',
        (x) => x.componentList[0].request.requestParams.Header = { DiyToken: 'secret' },
        (x) => x.componentList[0].option.url = 'javascript:alert(1)',
        (x) => x.componentList[0].option.dataset = 'data:image/png;base64,abcd',
    ]) {
        const x = design();
        mutate(x);
        assert.equal(normalizeGoViewDesign(x).ok, false);
    }
});
test('GoView tools are discoverable, ordinary by default, confirmation scoped and independently read back', async (t) => {
    const records = new Map([['unrelated', { Id: 'unrelated', ProjectName: '原有大屏', ContentData: '{}' }]]);
    const calls = [];
    let ambiguous = false, rejectRemarks = false;
    const query = async (_table, q) => { const id = q._Where?.find((x) => x[0] === 'Id')?.[2]; return { Code: 1, Data: id ? [records.get(id)].filter(Boolean) : [...records.values()] }; };
    const fake = { getTableData: query, writeAuditLog: async () => ({ Code: 1 }), addFormData: async (table, row) => { calls.push({ table, row }); records.set(row.Id, { ...row }); if (ambiguous)
            throw new Error('transport lost after write'); return { Code: 1 }; }, updateFormData: async (table, row) => { calls.push({ table, row }); if (rejectRemarks)
            return { Code: 0, Msg: 'fixture rejected remarks' }; records.set(row.Id, { ...records.get(row.Id), ...row }); return { Code: 1 }; }, administerTableData: async () => { throw new Error('not authorized to use admin in this ordinary-session test'); } };
    const server = createMcpServer(fake, { osClient: 'tenant-a', apiBaseUrl: 'https://example.com', label: 'GoView test', codexMode: true });
    const client = new Client({ name: 'goview-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const call = async (action, params = {}) => {
        const r = await client.callTool({ name: 'microi_codex', arguments: { action, params } });
        return { r, v: JSON.parse(r.content[0].text) };
    };
    try {
        const catalog = await call('list_tools', { keyword: 'go_view', pageSize: 100 });
        assert.match(JSON.stringify(catalog.v), /microi_save_go_view_design/);
        const params = { projectId: 'stable-demo-id', title: '示例', json: design(), remarks: '保留说明' };
        const preview = await call('microi_save_go_view_design', params);
        assert.equal(preview.v.dryRun, true);
        assert.equal(calls.length, 0);
        ambiguous = true;
        const saved = await call('microi_save_go_view_design', { ...params, confirmExecution: '示例' });
        assert.equal(saved.v.Code, 1);
        assert.equal(saved.v.Data.Verified, true);
        assert.equal(calls.length, 1);
        const stale = await call('microi_save_go_view_design', { ...params, confirmExecution: '示例', expectedContentHash: 'a'.repeat(64) });
        assert.equal(stale.v.Code, 0);
        assert.equal(calls.length, 1);
        const hash = goViewHash(records.get(params.projectId).ContentData);
        const updated = await call('microi_save_go_view_design', { projectId: params.projectId, title: '示例更新', json: design(), confirmExecution: '示例更新', expectedContentHash: hash });
        assert.equal(updated.v.Code, 1);
        assert.equal(calls.length, 2);
        assert.equal(records.get(params.projectId).Remarks, '保留说明');
        assert.equal(records.get(params.projectId).State, '1');
        await t.test('rejected remarks with unchanged design readback cannot count as saved or be retransmitted', async () => {
            rejectRemarks = true;
            const rejected = await call('microi_save_go_view_design', { projectId: params.projectId, title: '示例更新', json: design(), remarks: '拒绝写入的新备注', confirmExecution: '示例更新', expectedContentHash: hash });
            assert.equal(rejected.v.Code, 0);
            assert.equal(rejected.v.Data.Verified, false);
            assert.equal(calls.length, 3, 'a rejected remarks update must not be retransmitted');
            assert.equal(records.get(params.projectId).Remarks, '保留说明');
        });
        assert.equal(records.get('unrelated').ProjectName, '原有大屏');
    }
    finally {
        await client.close();
        await server.close();
    }
});
//# sourceMappingURL=go-view-design.test.js.map