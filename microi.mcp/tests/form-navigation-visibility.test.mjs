import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const ts = createRequire(import.meta.url)('typescript');
const source = fs.readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
const tree = ts.createSourceFile('server.ts', source, ts.ScriptTarget.Latest, true);
let registration;
function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === 'server.tool'
        && node.arguments[0]?.text === 'microi_update_table') registration = node;
    ts.forEachChild(node, visit);
}
visit(tree);
assert.ok(registration, 'existing table update tool must remain the entry point');
const callback = registration.arguments.at(-1).getText(tree);
const compiled = ts.transpile(`const run = ${callback};`, { target: ts.ScriptTarget.ES2022 });

test('actual MCP update callback persists each independent flag and preserves omissions', async () => {
    const writes = [];
    const run = new Function('client', `${compiled}; return run;`)({
        updateTable: async patch => { writes.push(patch); return { Code: 1, Data: patch }; }
    });
    for (const count of [true, false, null]) for (const badge of [true, false, null]) {
        const result = await run({ id: 'table-1', formHideNavigationCount: count, formHideNavigationBadge: badge });
        assert.notEqual(result.isError, true);
        assert.deepEqual(writes.at(-1), { Id: 'table-1', FormNavigationVisibility: { HideCount: count, HideBadge: badge } });
    }
    await run({ name: 'Biz_Record' });
    assert.deepEqual(writes.at(-1), { Name: 'Biz_Record' });
});

const helperModule = { exports: {} };
new Function('exports', ts.transpile(fs.readFileSync(new URL('../src/form-presentation.ts', import.meta.url), 'utf8'),
    { module: ts.ModuleKind.CommonJS }))(helperModule.exports);
const { fieldDescriptionModeValue, normalizeFormNavigationVisibility, mergeFormNavigationVisibility } = helperModule.exports;
const clientSource = fs.readFileSync(new URL('../src/microi-client.ts', import.meta.url), 'utf8');
const clientTree = ts.createSourceFile('microi-client.ts', clientSource, ts.ScriptTarget.Latest, true);
let updateMethod;
function findUpdate(node) {
    if (ts.isMethodDeclaration(node) && node.name?.getText(clientTree) === 'updateTable') updateMethod = node;
    ts.forEachChild(node, findUpdate);
}
findUpdate(clientTree);
assert.ok(updateMethod);
const update = new Function('fieldDescriptionModeValue', 'normalizeFormNavigationVisibility', 'mergeFormNavigationVisibility', 'API',
    ts.transpile(`const update = ({${updateMethod.getText(clientTree)}}).updateTable;`, { target: ts.ScriptTarget.ES2022 }) + '; return update;')(
    fieldDescriptionModeValue, normalizeFormNavigationVisibility, mergeFormNavigationVisibility, { UPDATE_TABLE: '/Mcp/UpdateTable' });

test('actual client merges independent flags into the existing JSON column without backend fields', async () => {
    const writes = [], reads = [];
    const host = { config: { osClient: 'test' }, async getTableData(name, query) {
        reads.push({ name, query });
        return { Code: 1, DataCount: 1, Data: [{ Id: 't1', Name: 'Biz_Record', FormPresentation:
            '{"Banner":{"Icon":"fa-user"},"Navigation":{"Title":"档案","HideBadge":true}}' }] };
    }, async post(endpoint, payload) { writes.push({ endpoint, payload }); return { Code: 1 }; } };
    for (const count of [true, false, null]) for (const badge of [true, false, null]) {
        await update.call(host, { Name: 'Biz_Record', FormNavigationVisibility: { HideCount: count, HideBadge: badge } });
        const payload = writes.at(-1).payload;
        assert.deepEqual(Object.keys(payload).sort(), ['FormPresentation', 'Id', 'Name', 'OsClient']);
        assert.deepEqual(JSON.parse(payload.FormPresentation), { Banner: { Icon: 'fa-user' },
            Navigation: { Title: '档案', HideCount: count === true, HideBadge: badge === true } });
        assert.equal(reads.at(-1).name, 'diy_table');
        assert.deepEqual(reads.at(-1).query._Where, [['Name', '=', 'Biz_Record']]);
    }
    await update.call(host, { Id: 't1', Name: 'Biz_Record', FormNavigationVisibility: { HideCount: true } });
    assert.deepEqual(reads.at(-1).query._Where, [['Id', '=', 't1'], ['Name', '=', 'Biz_Record']]);
    assert.equal(JSON.parse(writes.at(-1).payload.FormPresentation).Navigation.HideBadge, true);
    const count = reads.length;
    await update.call(host, { Id: 't1', Description: '保留导航配置' });
    assert.equal(reads.length, count);
    assert.deepEqual(writes.at(-1).payload, { Id: 't1', Description: '保留导航配置', OsClient: 'test' });
});

test('invalid flags, inaccessible or ambiguous targets and malformed JSON cannot write', async () => {
    let reads = 0, writes = 0;
    let result = { Code: 0, Msg: '权限不足' };
    const host = { config: { osClient: 'test' }, async getTableData() { reads++; return result; },
        async post() { writes++; return { Code: 1 }; } };
    for (const name of ['HideCount', 'HideBadge']) for (const value of ['false', 0, 1, {}, []]) {
        await assert.rejects(() => update.call(host, { Id: 't1', FormNavigationVisibility: { [name]: value } }), /布尔/);
    }
    await assert.rejects(() => update.call(host, { Id: 't1', FormNavigationVisibility: { Title: true } }), /未知/);
    await assert.rejects(() => update.call(host, { FormNavigationVisibility: { HideCount: true } }), /表 Id/);
    assert.equal(reads, 0);
    const patch = { Id: 't1', FormNavigationVisibility: { HideCount: true } };
    assert.equal((await update.call(host, patch)).Msg, '权限不足');
    for (const invalid of [{ Code: 1, Data: [] }, { Code: 1, Data: [{ Id: 't1' }, { Id: 't2' }] },
        { Code: 1, DataCount: 2, Data: [{ Id: 't1' }] }, { Code: 1, Data: [{}] }, { Code: 1, Data: [{ Id: 'other-table' }] }]) {
        result = invalid;
        assert.equal((await update.call(host, patch)).Code, 0);
    }
    for (const invalid of ['{broken', '[]', '{"Navigation":[]}']) {
        result = { Code: 1, Data: [{ Id: 't1', FormPresentation: invalid }] };
        await assert.rejects(() => update.call(host, patch), /配置/);
    }
    assert.equal(writes, 0);
    assert.deepEqual(patch, { Id: 't1', FormNavigationVisibility: { HideCount: true } });
});

test('wire schema accepts only nullable optional booleans and failures remain visible', async () => {
    const schema = registration.arguments[2];
    for (const name of ['formHideNavigationCount', 'formHideNavigationBadge']) {
        const property = schema.properties.find(item => item.name?.getText(tree) === name);
        assert.match(property.initializer.getText(tree), /^z\.boolean\(\)\.nullable\(\)\.optional\(\)/);
    }
    const run = new Function('client', `${compiled}; return run;`)({ updateTable: async () => ({ Code: 0, Msg: '无权修改表单配置' }) });
    const result = await run({ id: 'table-1', formHideNavigationBadge: true });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /无权修改表单配置/);
});
