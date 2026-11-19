import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// 直接运行官网示例，防止 AI 学到不存在的 V8 方法或覆盖其它展示配置的写法。
const doc = fs.readFileSync(new URL('../../microi.doc/docs/doc/form-engine/form-engine-info.md', import.meta.url), 'utf8');
const examples = [...doc.matchAll(/```javascript\r?\n([\s\S]*?)```/g)].map(match => match[1]);
const runtime = new Function('V8', examples.find(code => code.includes('V8.TableModel.FormPresentation')));
const persist = new Function('V8', examples.find(code => code.includes("GetFormData('diy_table'")));

test('documented frontend V8 updates only the current table presentation and skips design mode', () => {
    const v8 = { LoadMode: 'View', Form: { Name: '客户' }, TableModel: {
        FormPresentation: '{"Navigation":{"Title":"档案"},"Banner":{"Enabled":false}}'
    } };
    runtime(v8);
    assert.deepEqual(v8.TableModel.FormPresentation.Navigation, { Title: '档案', HideCount: true, HideBadge: true });
    assert.equal(v8.TableModel.FormPresentation.Banner.Enabled, false);
    assert.deepEqual(v8.Form, { Name: '客户' });
    const design = { LoadMode: 'Design', TableModel: { FormPresentation: null } };
    runtime(design);
    assert.equal(design.TableModel.FormPresentation, null);
    assert.throws(() => runtime({ LoadMode: 'View', TableModel: { FormPresentation: '[]' } }), /配置/);
});

test('documented interface engine merges a fixed target with permission and failure guards', () => {
    const writes = [], reads = [];
    let current = { Code: 1, Data: { Id: 't1', FormPresentation: '{"Navigation":{"Title":"档案"},"Sections":[{"Id":"base"}]}' } };
    const transaction = {};
    const v8 = { CurrentUser: { Level: 9999 }, DbTrans: transaction, FormEngine: {
        GetFormData(...args) { reads.push(args); return current; },
        UptFormData(...args) { writes.push(args); return { Code: 1, Data: args[1] }; }
    } };
    assert.equal(persist(v8).Code, 1);
    assert.deepEqual(reads[0][1]._Where, [['Name', '=', 'Biz_Customer']]);
    assert.equal(reads[0][2], transaction);
    assert.equal(writes[0][0], 'diy_table');
    assert.equal(writes[0][2], transaction);
    assert.deepEqual(JSON.parse(writes[0][1].FormPresentation), { Navigation: { Title: '档案', HideCount: true, HideBadge: true }, Sections: [{ Id: 'base' }] });
    assert.equal(Object.hasOwn(current.Data, 'FormHideNavigationCount'), false);
    for (const level of [1, undefined, 'invalid']) {
        v8.CurrentUser.Level = level;
        assert.equal(persist(v8).Code, 0);
    }
    assert.equal(reads.length, 1);
    v8.CurrentUser.Level = 9999;
    current = { Code: 0, Msg: '读取失败' };
    assert.equal(persist(v8).Code, 0);
    current = { Code: 1, Data: { Id: 't1', FormPresentation: '[]' } };
    assert.equal(persist(v8).Code, 0);
    current.Data.FormPresentation = '{invalid';
    assert.throws(() => persist(v8), SyntaxError);
    assert.equal(writes.length, 1);
});
