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
        assert.deepEqual(writes.at(-1), { Id: 'table-1', FormHideNavigationCount: count === null ? null : Number(count),
            FormHideNavigationBadge: badge === null ? null : Number(badge) });
    }
    await run({ name: 'Biz_Record' });
    assert.deepEqual(writes.at(-1), { Name: 'Biz_Record' });
});

test('physical flags reject invalid values before sending the client request', () => {
    const source = fs.readFileSync(new URL('../src/form-presentation.ts', import.meta.url), 'utf8');
    const module = { exports: {} };
    new Function('exports', ts.transpile(source, { module: ts.ModuleKind.CommonJS }))(module.exports);
    const validate = module.exports.validateFormNavigationVisibility;
    for (const name of ['FormHideNavigationCount', 'FormHideNavigationBadge']) {
        for (const value of [undefined, null, 0, 1]) assert.doesNotThrow(() => validate({ [name]: value }));
        for (const value of ['0', false, true, 2, {}, []]) assert.throws(() => validate({ [name]: value }), /只允许/);
    }
    const client = fs.readFileSync(new URL('../src/microi-client.ts', import.meta.url), 'utf8');
    assert.match(client, /async updateTable\([^]*?validateFormNavigationVisibility\(patch\);[^]*?return this\.post/);
});

test('wire schema accepts only nullable optional booleans and failures remain visible', async () => {
    const schema = registration.arguments[2];
    for (const name of ['formHideNavigationCount', 'formHideNavigationBadge']) {
        const property = schema.properties.find(item => item.name?.getText(tree) === name);
        assert.match(property.initializer.getText(tree), /^z\.boolean\(\)\.nullable\(\)\.optional\(\)/);
    }
    const run = new Function('client', `${compiled}; return run;`)({ updateTable: async () => ({ Code: 0, Msg: '缺少新版物理列' }) });
    const result = await run({ id: 'table-1', formHideNavigationBadge: true });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /缺少新版物理列/);
});
