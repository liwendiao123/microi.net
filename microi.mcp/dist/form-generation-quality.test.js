import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlan, buildDefaultFormBanner, registerAdvancedTools } from './advanced-tools.js';
import { MicroiClient } from './microi-client.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
import { validateFieldQuality } from './form-generation-quality.js';
test('field identifier preflight keeps provider-dependent lengths as warnings and rejects absolute overflow before writes', async () => {
    for (const length of [31, 64]) {
        const field = { name: 'a'.repeat(length), label: '长字段', component: 'Text' };
        const checked = validateFieldQuality(field);
        assert.equal(checked.errors.length, 0);
        assert.ok(checked.warnings.some(message => /9\.0\.3/.test(message) && /真实目标库/.test(message) && /OceanBase/.test(message)));
        assert.ok(buildPlan(manifest(field)).warnings.some(message => /预检通过不保证/.test(message)));
    }
    const overflow = { name: 'a'.repeat(65), label: '超长字段', component: 'Text' };
    assert.ok(validateFieldQuality(overflow).errors.some(message => /64/.test(message)));
    assert.ok(buildPlan(manifest(overflow)).errors.some(message => /64/.test(message)));
    assert.equal(validateFieldQuality({ Id: 'f1', config: {} }).warnings.some(message => /31–64/.test(message)), false);
    let writes = 0;
    const client = Object.create(MicroiClient.prototype);
    client.config = { osClient: 'test' };
    client.post = async () => { writes++; return { Code: 1 }; };
    await assert.rejects(() => client.addField({ TableId: 't1', Name: overflow.name, Label: '超长字段', Component: 'Text' }), /64/);
    assert.equal(writes, 0);
});
test('business numbering diagnostics distinguish machine defaults from internal ids and historical external codes', () => {
    const uuid = 'ORG-c96f8b88-067c-4fbc-b830-e70000000001';
    const bad = validateFieldQuality({ name: 'Code', label: '组织编号', component: 'Text', defaultValue: uuid });
    assert.equal(bad.errors.length, 0);
    assert.ok(bad.warnings.some(message => message.includes('业务编号')));
    assert.ok(validateFieldQuality({ name: 'Code', label: '组织编号', component: 'Guid' }).warnings.some(message => message.includes('业务编号')));
    for (const field of [
        { name: 'Id', label: '主键', component: 'Guid' },
        { name: 'ExternalCode', label: '历史外部编码', component: 'Text', defaultValue: uuid },
        { name: 'Code', label: '组织编号', component: 'AutoNumber', config: { AutoNumberFixed: 'ZZ', AutoNumberLength: 3 } },
    ])
        assert.equal(validateFieldQuality(field).warnings.some(message => message.includes('业务编号')), false);
});
test('Manifest guide exposes numbering and traceability as guidance without inventing field attributes', async () => {
    const result = parsed(await tools().get('microi_get_manifest_schema')({}));
    assert.match(result.businessNumbering.allocation, /AutoNumber/);
    assert.match(result.businessNumbering.traceability, /权限/);
    assert.equal(Object.hasOwn(result.naturalFieldKeys.fields, 'businessNumber'), false);
});
function tools(client = {}) {
    const handlers = new Map();
    registerAdvancedTools({ tool(name, ...args) { handlers.set(name, args.at(-1)); } }, client, { osClient: 'test' });
    return handlers;
}
const manifest = (field) => ({ tables: [{ name: 'Biz_Task', fields: [{ name: 'Name', label: '名称', component: 'Text' }, field] }] });
const parsed = (result) => JSON.parse(result.content[0].text);
test('MCP exposes all current components with focused configuration and source evidence', async () => {
    const handler = tools().get('microi_get_form_component_catalog');
    assert.equal(typeof handler, 'function');
    const all = parsed(await handler({}));
    assert.equal(all.components.length, 44);
    const focused = parsed(await handler({ component: 'DateTime' }));
    assert.ok(focused.components[0].configPaths.includes('DateTimeType'));
    assert.ok(focused.sourceHash);
    for (const [component, configKey] of [['CollapseGroup', 'CollapseGroup'], ['Tabs', 'FieldTabs']]) {
        const { components: [layout] } = parsed(await handler({ component }));
        assert.ok(layout.configPaths.includes(`${configKey}.DescriptionMode`));
        const editor = layout.settings.find((setting) => setting.binding === 'configForm.DescriptionMode');
        assert.deepEqual(editor.choices.map((choice) => choice.value), ['', 'inline', 'tooltip']);
    }
    assert.equal((await handler({ component: 'invented' })).isError, true);
});
test('builder validates every native component and keeps supplied false and zero', async () => {
    const build = tools().get('microi_build_field_config');
    const result = parsed(await build({ sourceType: 'Slider', options: { config: { Slider: { Min: 0, Max: 20, Step: 2, ShowInput: false } } } }));
    assert.equal(result.ok, true);
    assert.equal(result.config.Slider.Min, 0);
    assert.equal(result.config.Slider.ShowInput, false);
    assert.equal(parsed(await build({ sourceType: 'Slider', options: { config: { Slider: { Min: 10, Max: 1 } } } })).ok, false);
});
test('MCP discovers and builds the rich text editing height with the existing field config tool', async () => {
    const handlers = tools();
    const catalog = parsed(await handlers.get('microi_get_form_component_catalog')({ component: 'RichText' }));
    const [richText] = catalog.components;
    assert.ok(richText.configPaths.includes('RichText.Height'));
    const setting = richText.settings.find((item) => item.binding === 'configForm.Height');
    assert.equal(setting.configPath, 'RichText.Height');
    assert.deepEqual([setting.min, setting.max], [80, 1200]);
    const built = parsed(await handlers.get('microi_build_field_config')({
        sourceType: 'RichText', options: { config: { RichText: { Height: 240, Limit: false } } }
    }));
    assert.equal(built.ok, true);
    assert.deepEqual(built.config.RichText, { Height: 240, Limit: false });
});
test('date builder preserves supported granularities and rejects invented picker formats', async () => {
    const build = tools().get('microi_build_field_config');
    for (const dateTimeType of ['date', 'datetime_HHmm', 'HH:mm:ss', 'month', 'year', 'MM-dd']) {
        const result = parsed(await build({ sourceType: 'DateTime', options: { dateTimeType } }));
        assert.equal(result.ok, true);
        assert.equal(result.config.DateTimeType, dateTimeType);
    }
    assert.equal(parsed(await build({ sourceType: 'DateTime', options: { dateTimeType: 'mm-dd' } })).ok, false);
});
test('manifest preflight rejects wrong date semantics and malformed configuration before any write', async () => {
    const bad = manifest({ name: 'Birthday', label: '生日', component: 'Text', valueKind: 'monthDay' });
    assert.ok(buildPlan(bad).errors.some(error => /DateTime/.test(error)));
    let writes = 0;
    const generate = tools({ createTable: async () => { writes++; throw new Error('should not write'); } }).get('microi_generate_system');
    const result = await generate({ manifest: bad, dryRun: false, confirmExecution: 'test' });
    assert.equal(result.isError, true);
    assert.equal(writes, 0);
    assert.ok(buildPlan(manifest({ name: 'Date', label: '日期', component: 'DateTime', config: '{bad json' })).errors.length);
});
test('preflight checks numeric, option, tree, JSON, upload, layout and security contracts', () => {
    for (const field of [
        { component: 'NumberText', config: { NumberTextPrecision: -1 } },
        { component: 'Select', config: { DataSource: 'Typo' } },
        { component: 'SelectTree', config: { SelectTree: { PageSize: -1 } } },
        { component: 'JsonTable', config: { JsonTable: { Columns: [{ Key: 'A', Label: 'A' }, { Key: 'A', Label: 'B' }] } } },
        { component: 'FileUpload', config: { FileUpload: { MaxCount: 0 } } },
        { component: 'CollapseGroup', config: { CollapseGroup: { FieldCount: -1 } } },
        { component: 'Map', config: { MapKey: 'do-not-echo-secret' } },
    ]) {
        const errors = buildPlan(manifest({ name: 'Value', label: '值', ...field })).errors;
        assert.ok(errors.length, field.component);
        assert.ok(!errors.join().includes('do-not-echo-secret'));
    }
});
test('auto-fill builds explicit owned mappings and safe asynchronous code for scalar and object selections', async () => {
    const build = tools().get('microi_build_field_config');
    const result = parsed(await build({ sourceType: 'Sql', options: { sql: 'select Id,Name from Biz_Project limit 20', autoFill: {
                fieldName: 'Project', targetTable: 'Biz_Project', valueField: 'Id', mappings: { ProjectId: 'Id', LeaderPhone: 'Phone', LeaderName: 'Leader' },
            } } }));
    assert.equal(result.ok, true);
    assert.ok(result.v8Code);
    assert.equal(result.config.V8Code, result.v8Code);
    const AsyncFunction = Object.getPrototypeOf(async function () { }).constructor;
    const run = new AsyncFunction('V8', result.v8Code);
    for (const value of [0, 'p1', { Id: 'p1' }, JSON.stringify({ Id: 'p1' })]) {
        const form = { Id: 'task1', Project: value, LeaderPhone: 'old' };
        const V8 = { ThisValue: value, EventName: 'FieldValueChange', Form: form, FormMode: 'Add', LoadMode: 'View',
            FormSet: (key, val) => { form[key] = val; }, Tips() { },
            FormEngine: { GetFormData: async (_table, query) => ({ Code: 1, Data: { Id: query.Id, Phone: '123', Leader: 'A' } }) },
        };
        await run(V8);
        assert.equal(form.ProjectId, value === 0 ? 0 : 'p1');
        assert.equal(form.LeaderPhone, '123');
        assert.equal(form.Id, 'task1');
    }
    const cleared = { Project: '', ProjectId: 'old', LeaderPhone: 'old', LeaderName: 'old' };
    await run({ ThisValue: '', Form: cleared, FormMode: 'Add', FormSet: (k, v) => { cleared[k] = v; } });
    assert.equal(cleared.ProjectId, '');
    assert.equal(cleared.LeaderPhone, '');
});
test('auto-fill rejects protected targets and ambiguous multi-select instead of silently assigning', async () => {
    const build = tools().get('microi_build_field_config');
    for (const options of [
        { mappings: { Id: 'Id' } }, { mappings: { '__proto__': 'Name' } }, { mappings: { Phone: 'Phone' }, multiple: true },
    ]) {
        const result = parsed(await build({ sourceType: 'Sql', options: { sql: 'select Id from Biz_Project limit 20', autoFill: { fieldName: 'Project', targetTable: 'Biz_Project', ...options } } }));
        assert.equal(result.ok, false);
    }
});
test('auto-fill discards A→B→A stale requests and record switches without leaking values', async () => {
    const result = parsed(await tools().get('microi_build_field_config')({ sourceType: 'Sql', options: { sql: 'select Id,Name from Biz_Project limit 20', autoFill: { fieldName: 'Project', targetTable: 'Biz_Project', mappings: { Phone: 'Phone' } } } }));
    const AsyncFunction = Object.getPrototypeOf(async function () { }).constructor;
    const run = new AsyncFunction('V8', result.v8Code);
    const form = { Id: 'record1', Project: 'A', Phone: 'old' };
    const pending = [];
    const environment = (value) => ({ Form: form, ThisValue: value, FormMode: 'Edit', FormSet: (key, val) => { form[key] = val; }, Tips() { },
        FormEngine: { GetFormData: () => new Promise(resolve => pending.push(resolve)) } });
    const first = run(environment('A'));
    form.Project = 'B';
    const second = run(environment('B'));
    form.Project = 'A';
    const third = run(environment('A'));
    pending[2]({ Code: 1, Data: { Id: 'A', Phone: 'latest-A' } });
    await third;
    pending[0]({ Code: 1, Data: { Id: 'A', Phone: 'old-A' } });
    await first;
    pending[1]({ Code: 1, Data: { Id: 'B', Phone: 'B' } });
    await second;
    assert.equal(form.Phone, 'latest-A');
    const fourth = run(environment('A'));
    form.Id = 'record2';
    form.Phone = 'second-record';
    pending[3]({ Code: 1, Data: { Id: 'A', Phone: 'late' } });
    await fourth;
    assert.equal(form.Phone, 'second-record');
});
test('auto-fill skips view/design and leaves a visible failure for missing or inaccessible source', async () => {
    const result = parsed(await tools().get('microi_build_field_config')({ sourceType: 'Sql', options: { sql: 'select Id from Biz_Project limit 20', autoFill: { fieldName: 'Project', targetTable: 'Biz_Project', mappings: { Phone: 'Phone' } } } }));
    const AsyncFunction = Object.getPrototypeOf(async function () { }).constructor;
    const run = new AsyncFunction('V8', result.v8Code);
    for (const mode of [{ FormMode: 'View' }, { LoadMode: 'Design' }]) {
        await run({ ...mode, FormEngine: { GetFormData() { throw new Error('must not read'); } } });
    }
    for (const response of [{ Code: 2 }, { Code: 0 }, { Code: 1, Data: { Id: 'other' } }, new Error('network')]) {
        const form = { Project: 'A', Phone: 'old' }, tips = [];
        await run({ Form: form, ThisValue: 'A', FormSet: (key, val) => { form[key] = val; }, Tips: (message) => tips.push(message),
            FormEngine: { GetFormData: async () => { if (response instanceof Error)
                    throw response; return response; } } });
        assert.equal(form.Phone, '');
        assert.equal(tips.length, 1);
    }
});
test('direct metadata client rejects invalid config before any transport write', async () => {
    let posts = 0;
    const client = Object.create(MicroiClient.prototype);
    client.config = { osClient: 'test' };
    client.post = async () => { posts++; return { Code: 1 }; };
    await assert.rejects(() => client.addField({ TableId: 't1', Name: 'A', Label: 'A', Component: 'DateTime', Config: '{bad' }), /JSON/);
    await assert.rejects(() => client.updateField({ Id: 'f1', Config: '{"DateTimeType":"invalid"}' }), /DateTimeType/);
    assert.equal(posts, 0);
    await client.updateField({ Id: 'f1', Config: '{"DateTimeType":"MM-dd"}' });
    assert.equal(posts, 1);
});
test('generator preserves field events, merges configs and applies explicit date semantics in actual add payload', async () => {
    const writes = [];
    const handlers = tools({
        writeAuditLog: async () => ({ Code: 1 }), createTable: async () => ({ Code: 1, Data: { Id: 'table1' } }),
        addField: async (payload) => { writes.push(payload); return { Code: 1, Data: { Id: 'field' + writes.length } }; },
        updateTable: async () => ({ Code: 1 }), getDbSchema: async () => ({ Code: 1, Data: {} }),
        validateLowCodeSystem: async () => ({ Code: 1, Data: { Passed: true } }),
        getTableData: async () => ({ Code: 1, Data: [] }),
    });
    await handlers.get('microi_generate_system')({ dryRun: false, confirmExecution: 'test', manifest: { tables: [{ name: 'Biz_Task', fields: [
                        { name: 'Project', label: '项目', component: 'Select', configSource: { sourceType: 'KeyValue', data: 'A|项目A' }, config: { EnableSearch: true }, v8Code: 'if (V8.LoadMode === "Design") return;' },
                        { name: 'Birthday', label: '月日', component: 'DateTime', valueKind: 'monthDay', configSource: { sourceType: 'DateTime' } },
                        { name: 'ClearEvent', label: '清空事件', component: 'Text', v8Code: '' },
                    ] }] } });
    assert.equal(writes.length, 3);
    const config = JSON.parse(writes[0].Config);
    assert.equal(config.DataSource, 'KeyValue');
    assert.equal(config.EnableSearch, true);
    assert.equal(config.V8Code, writes[0].V8Code);
    assert.equal(JSON.parse(writes[1].Config).DateTimeType, 'MM-dd');
    assert.equal(writes[2].V8Code, '');
    assert.equal(JSON.parse(writes[2].Config).V8Code, '');
});
test('config and event conflicts, unknown mapping targets and explicit false/zero are not silently dropped', () => {
    for (const bad of [
        { component: 'Select', config: { V8Code: 'a' }, v8Code: 'b' },
        { component: 'Select', autoFill: { targetTable: 'Biz_Project', mappings: { Missing: 'Id' } } },
        { component: 'Select', v8Code: 'old code', autoFill: { targetTable: 'Biz_Project', mappings: { Name: 'Name' } } },
    ])
        assert.ok(buildPlan(manifest({ name: 'Project', label: '项目', ...bad })).errors.length);
    assert.equal(buildPlan(manifest({ name: 'Score', label: '评分', component: 'Rate', config: { Rate: { ShowScore: false } }, defaultValue: '0' })).errors.length, 0);
});
test('validator independently reads Config and both event copies instead of trusting structure Passed', async () => {
    const field = { name: 'OccurredAt', label: '时间', component: 'DateTime', config: { DateTimeType: 'HH:mm', V8Code: 'return;' }, v8Code: 'return;' };
    const table = { name: 'Biz_Task', fields: [field] };
    for (const scenario of ['good', 'wrong-format', 'missing-code', 'unreadable']) {
        const handlers = tools({
            validateLowCodeSystem: async () => ({ Code: 1, Data: { Passed: true, Errors: [] } }),
            getTableData: async () => ({ Code: 1, Data: [{ Name: table.name, ...buildDefaultFormBanner(table) }] }),
            getFieldList: async () => scenario === 'unreadable' ? { Code: 0 } : { Code: 1, Data: [{ Name: field.name,
                        Config: { DateTimeType: scenario === 'wrong-format' ? 'date' : 'HH:mm', V8Code: 'return;', extraDefault: false },
                        ...(scenario !== 'missing-code' ? { V8Code: 'return;' } : {}),
                    }] },
        });
        const result = await handlers.get('microi_validate_system')({ manifest: { tables: [table] }, detail: 'summary' });
        assert.equal(result.isError, scenario !== 'good', scenario);
        if (scenario !== 'good')
            assert.equal(parsed(result).Data?.Passed ?? parsed(result).validation?.Data?.Passed ?? parsed(result).ok, false);
    }
});
test('real MCP protocol advertises the catalog and accepts native component configuration schemas', async () => {
    const server = createMcpServer({}, { osClient: 'form-quality', apiBaseUrl: 'https://example.test', label: 'form quality protocol test' });
    const client = new Client({ name: 'form-quality-contract', version: '1.0.0' });
    const [left, right] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(right), client.connect(left)]);
        const listed = await client.listTools();
        assert.ok(listed.tools.some(tool => tool.name === 'microi_get_form_component_catalog'));
        const catalogResult = await client.callTool({ name: 'microi_get_form_component_catalog', arguments: { component: 'DateTime' } });
        assert.notEqual(catalogResult.isError, true);
        assert.ok(parsed(catalogResult).dateTimeTypes.includes('MM-dd'));
        const built = await client.callTool({ name: 'microi_build_field_config', arguments: { sourceType: 'Slider', options: { config: { Slider: { Min: 0, Max: 10 } } } } });
        assert.notEqual(built.isError, true);
        assert.equal(parsed(built).ok, true);
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('complete native Config does not fall through legacy flat builders or silently accept wrong roots', async () => {
    const build = tools().get('microi_build_field_config');
    const join = parsed(await build({ sourceType: 'JoinForm', options: { config: { JoinForm: { TableId: 'source-table', JoinFieldName: 'CustomerId' } } } }));
    assert.equal(join.ok, true);
    assert.equal(join.config.JoinForm.JoinFieldName, 'CustomerId');
    const date = parsed(await build({ sourceType: 'DateTime', options: { config: { DateTimeType: 'HH:mm' } } }));
    assert.equal(date.config.DateTimeType, 'HH:mm');
    const file = parsed(await build({ sourceType: 'FileUpload', options: { config: { FileUpload: { EnableRolePermission: true }, Upload: { BeforeUploadV8: 'keep' } } } }));
    assert.equal(file.ok, true);
    assert.equal(file.config.FileUpload.Limit, true);
    assert.equal(file.config.Upload.BeforeUploadV8, 'keep');
    const wrongRoot = parsed(await build({ sourceType: 'Slider', options: { config: { Min: 0, Max: 10 } } }));
    assert.equal(wrongRoot.ok, false);
    assert.ok(wrongRoot.warnings.some((message) => message.includes('Config')));
});
test('field readback resolves portable relations against current tenant ids while preserving explicit options', async () => {
    const tables = [
        { name: 'Biz_Task', fields: [{ name: 'CustomerId', label: '客户Id', component: 'Text' }, { name: 'Profile', label: '客户资料', component: 'JoinForm', config: { JoinForm: { TableId: 'old-tenant-id', FormMode: 'View' } }, relation: { cardinality: 'N:1', targetTable: 'Biz_Customer', joinFieldName: 'CustomerId' } }] },
        { name: 'Biz_Customer', fields: [{ name: 'Name', label: '名称', component: 'Text' }] },
    ];
    const handlers = tools({
        validateLowCodeSystem: async () => ({ Code: 1, Data: { Passed: true, Errors: [] } }),
        getTableData: async () => ({ Code: 1, Data: tables.map(table => ({ Name: table.name, Id: table.name === 'Biz_Customer' ? 'current-source-id' : 'task-id', ...buildDefaultFormBanner(table) })) }),
        getFieldList: async () => ({ Code: 1, Data: [{ Name: 'Profile', Config: { JoinForm: { TableId: 'current-source-id', TableName: 'Biz_Customer', JoinFieldName: 'CustomerId', FormMode: 'View' } } }] }),
    });
    const result = await handlers.get('microi_validate_system')({ manifest: { tables }, detail: 'summary' });
    assert.equal(result.isError, false, JSON.stringify(result));
});
//# sourceMappingURL=form-generation-quality.test.js.map