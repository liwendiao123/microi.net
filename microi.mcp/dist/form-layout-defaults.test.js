import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer, defaultLayoutFieldFormWidth, isLegacyJValueValFailure, normalizeLayoutFieldConfig, } from './server.js';
test('CollapseGroup defaults to full width and visible field count', () => {
    assert.equal(defaultLayoutFieldFormWidth('CollapseGroup'), 24);
    assert.deepEqual(JSON.parse(normalizeLayoutFieldConfig('CollapseGroup') || '{}'), {
        CollapseGroup: { ShowFieldCount: true },
    });
});
test('CollapseGroup keeps explicit width and ShowFieldCount override', () => {
    assert.equal(defaultLayoutFieldFormWidth('CollapseGroup', 12), 12);
    const normalized = normalizeLayoutFieldConfig('CollapseGroup', {
        CollapseGroup: { DefaultCollapsed: false, ShowFieldCount: false },
    });
    assert.deepEqual(JSON.parse(normalized || '{}'), {
        CollapseGroup: { DefaultCollapsed: false, ShowFieldCount: false },
    });
});
test('non-CollapseGroup layout defaults remain unchanged', () => {
    assert.equal(defaultLayoutFieldFormWidth('Divider'), undefined);
    assert.equal(normalizeLayoutFieldConfig('Divider'), undefined);
    assert.equal(normalizeLayoutFieldConfig('Divider', '[{"color":"blue"}]'), '[{"color":"blue"}]');
});
test('legacy JValue.Val detector is narrow', () => {
    assert.equal(isLegacyJValueValFailure({
        Code: 0,
        Msg: "'Newtonsoft.Json.Linq.JValue' does not contain a definition for 'Val'",
    }), true);
    assert.equal(isLegacyJValueValFailure({ Code: 0, Msg: '普通校验失败' }), false);
    assert.equal(isLegacyJValueValFailure({ Code: 1, Msg: '' }), false);
});
async function fixture() {
    const table = { Id: 'table-1', Name: 'Biz_Metadata', Tabs: '[]' };
    let field = { Id: 'field-1', TableId: table.Id, Name: 'Title', Label: '标题', Component: 'Text', Sort: 1,
        Visible: 1, AppVisible: 1, FormWidth: null, TableWidth: 160, Tab: '基础', Data: '[]',
        Config: JSON.stringify({ TextShowPassword: false, Text: { Align: 'left' } }),
        V8Code: 'return V8.ThisValue;', KeyupV8Code: '', IsDeleted: 0 };
    let fieldListFailure = false;
    let mutateSavedConfig;
    const calls = { ordinaryFieldReads: 0, authoritativeFieldReads: 0, writes: 0 };
    const backend = {
        getTableData: async (name) => {
            if (name === 'diy_table')
                return { Code: 1, Data: [structuredClone(table)] };
            assert.equal(name, 'diy_field');
            calls.ordinaryFieldReads++;
            // 重现通用管理员数据工具的安全脱敏：含Password的配置键连false也被替换。
            const masked = structuredClone(field);
            const config = JSON.parse(masked.Config);
            config.TextShowPassword = '***REDACTED***';
            masked.Config = JSON.stringify(config);
            return { Code: 1, Data: [masked] };
        },
        getFieldList: async (tableName, tableId) => {
            assert.equal(tableName, undefined);
            assert.equal(tableId, table.Id);
            calls.authoritativeFieldReads++;
            return fieldListFailure ? { Code: 0, Msg: '权威字段读取失败' } : { Code: 1, Data: [structuredClone(field)] };
        },
        updateFieldList: async (input) => {
            assert.equal(input.TableId, table.Id);
            calls.writes++;
            const patch = input.FieldList[0];
            field = { ...field, ...patch };
            if (mutateSavedConfig)
                field.Config = mutateSavedConfig(field.Config);
            return { Code: 1 };
        },
    };
    const server = createMcpServer(backend, { osClient: 'fixture', apiBaseUrl: 'https://metadata.test', label: '布局回读', codexMode: true });
    const client = new Client({ name: 'layout-readback-test', version: '1' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    const call = async (params) => {
        const result = await client.callTool({ name: 'microi_codex', arguments: { action: 'microi_bulk_apply_form_layout', params } });
        const content = result.content.find(item => item.type === 'text');
        assert.ok(content?.type === 'text');
        return JSON.parse(content.text);
    };
    const plan = () => ({ tableId: table.Id, tableName: table.Name, fieldPatches: [{ id: field.Id, tab: '详细', config: field.Config }] });
    const dryRun = async () => {
        const value = plan();
        const receipt = await call({ plans: [value], dryRun: true });
        assert.equal(receipt.ok, true);
        return { ...value, expectedFingerprint: receipt.states[0].fingerprint };
    };
    return { calls, plan, call, dryRun, field: () => field, failReads: () => { fieldListFailure = true; },
        changeConfig: (value) => { field.Config = value; },
        mutateWrite: (fn) => { mutateSavedConfig = fn; },
        close: async () => { await client.close(); await server.close(); } };
}
test('真实MCP批量布局用权威字段列表验证Config中的false，不接受通用脱敏正文', async () => {
    const current = await fixture();
    try {
        const plan = await current.dryRun();
        const result = await current.call({ plans: [plan], dryRun: false, confirmExecution: 'EXECUTE' });
        assert.equal(result.ok, true, JSON.stringify(result.failures));
        assert.equal(result.updated, 1);
        assert.equal(result.verified, 1);
        assert.equal(JSON.parse(current.field().Config).TextShowPassword, false);
        assert.equal(current.calls.ordinaryFieldReads, 0);
        assert.equal(current.calls.authoritativeFieldReads, 3);
        assert.equal(current.field().V8Code, 'return V8.ThisValue;');
    }
    finally {
        await current.close();
    }
});
test('实际Config写后改变或脱敏标记仍必须失败关闭，不能当通配符', async () => {
    for (const actual of [true, '***REDACTED***']) {
        const current = await fixture();
        try {
            const plan = await current.dryRun();
            current.mutateWrite(value => JSON.stringify({ ...JSON.parse(value), TextShowPassword: actual }));
            const result = await current.call({ plans: [plan], dryRun: false, confirmExecution: 'EXECUTE' });
            assert.equal(result.ok, false);
            assert.equal(result.verified, 0);
            assert.match(result.failures[0].error, /Config 回读不一致/);
        }
        finally {
            await current.close();
        }
    }
});
test('权威Config在dry-run后发生变化仍触发CAS，写入次数为0', async () => {
    const current = await fixture();
    try {
        const plan = await current.dryRun();
        current.changeConfig(JSON.stringify({ TextShowPassword: true, Text: { Align: 'left' } }));
        const result = await current.call({ plans: [plan], dryRun: false, confirmExecution: 'EXECUTE' });
        assert.equal(result.ok, false);
        assert.equal(result.stale, 1);
        assert.equal(current.calls.writes, 0);
        assert.match(result.failures[0].error, /STALE_LAYOUT_FINGERPRINT/);
    }
    finally {
        await current.close();
    }
});
test('权威字段列表失败不降级为脱敏读取、不写入', async () => {
    const current = await fixture();
    try {
        current.failReads();
        const result = await current.call({ plans: [current.plan()], dryRun: true });
        assert.equal(result.ok, false);
        assert.equal(current.calls.writes, 0);
        assert.equal(current.calls.ordinaryFieldReads, 0);
        assert.match(result.failures[0].error, /权威字段读取失败/);
    }
    finally {
        await current.close();
    }
});
//# sourceMappingURL=form-layout-defaults.test.js.map