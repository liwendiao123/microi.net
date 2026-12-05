import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import * as Vue from 'vue';
import { compile } from '@vue/compiler-dom';
import { parse } from '@vue/compiler-sfc';
import { getFormFieldDisplayValue } from '../src/views/form-engine/field-display-value.js';
import { createSelectedOptionHydrator } from '../src/utils/selected-option-hydration.js';

function options(source, bindings = {}) {
    const sandbox = { module: { exports: {} }, ...bindings };
    vm.runInNewContext(source.replace(/^import .*;\s*$/gm, '').replace('export default', 'module.exports ='), sandbox);
    return sandbox.module.exports;
}
const formSource = readFileSync(new URL('../src/views/form-engine/diy-form.vue', import.meta.url), 'utf8');
const readonlySource = parse(readFileSync(new URL('../src/views/form-engine/diy-field-component/diy-readonly-value.vue', import.meta.url), 'utf8')).descriptor;
const readonly = options(readonlySource.script.content);
readonly.render = new Function('Vue', compile(readonlySource.template.content, { mode: 'function', prefixIdentifiers: true }).code)(Vue);
const schema = options(readFileSync(new URL('../src/views/form-engine/mixins/diy-form-schema.mixin.js', import.meta.url), 'utf8'), { _: {}, getFormFieldDisplayValue });
// Compile the actual View branch from the production parent, not a Select stub.
const branch = formSource.match(/<DiyReadonlyValue\s[\s\S]*?\/>/)[0];
const render = new Function('Vue', compile(branch, { mode: 'function', prefixIdentifiers: true }).code)(Vue);

const readonlyFieldProps = ['field', 'FormDiyTableModel', 'FormMode', 'LoadMode', 'DiyCommon', 'ListFormPreview'];
const readonlyField = { render, props: readonlyFieldProps, methods: schema.methods, components: { DiyReadonlyValue: readonly } };

function view(fields, form) {
    const node = (type, text = '') => ({ type, text, children: [], parent: null });
    const renderer = Vue.createRenderer({
        createElement: tag => node(tag), createText: text => node('#text', text), createComment: text => node('#comment', text),
        setText: (target, text) => { target.text = text; },
        setElementText: (target, text) => { target.text = text; target.children = []; },
        patchProp() {}, parentNode: target => target.parent, nextSibling: () => null,
        insert(target, parent, anchor) { target.parent = parent; const index = anchor ? parent.children.indexOf(anchor) : -1; if (index < 0) parent.children.push(target); else parent.children.splice(index, 0, target); },
        remove(target) { const index = target.parent?.children.indexOf(target); if (index >= 0) target.parent.children.splice(index, 1); }
    });
    const root = node('root');
    const app = renderer.createApp({
        data: () => ({ fields, FormDiyTableModel: form, ListFormPreview: null, DiyCommon: { IsNull: value => value == null || value === '' } }),
        render() {
            // 等待详情时由父组件提供列表预览，正式查看态明确传 null。
            return Vue.h('section', this.fields.map(field => Vue.h(readonlyField, {
                key: field.Id,
                field,
                FormDiyTableModel: this.FormDiyTableModel,
                FormMode: 'View',
                LoadMode: 'Form',
                DiyCommon: this.DiyCommon,
                ListFormPreview: this.ListFormPreview
            })));
        }
    });
    app.config.warnHandler = message => { throw new Error(message); };
    const instance = app.mount(root);
    const text = target => target.type === '#comment' ? '' : target.text + target.children.map(text).join('');
    return { instance, text: () => text(root), close: () => app.unmount() };
}
const field = (name, id) => ({ Id: id, Name: name, Component: 'Select', Data: [], Config: { DataSource: 'Sql', Sql: 'select Id,Name from allowed_source limit 20', SelectSaveField: 'Id', SelectLabel: 'Name', SelectSaveFormat: 'Text' } });

test('the real readonly View branch updates all labels after bounded authorized selected-value lookup without mounting Select', async () => {
    const fields = Vue.reactive([field('Department', 'dept'), field('Owner', 'owner'), field('Inspector', 'inspector')]);
    const form = Vue.reactive({ Id: 'area-record', Department: 'department-id', Owner: 'owner-id', Inspector: 'inspector-id' });
    const before = JSON.stringify(form), labels = { dept: '信息部', owner: '负责人甲', inspector: '检查员乙' };
    const mounted = view(fields, form);
    assert.equal(mounted.text(), 'department-idowner-idinspector-id');
    mounted.instance.ListFormPreview = { values: { Department: 'department-id' } };
    await Vue.nextTick();
    assert.ok(!mounted.text().includes('department-id'), '列表预览缺少已授权的选项名称时不能展示保存键');
    mounted.instance.ListFormPreview = null;
    let calls = 0;
    const hydrate = createSelectedOptionHydrator({ identity: () => 'tenant/session', sqlUrl: '/selected', request: async (_url, body) => {
        calls++;
        assert.equal(body._SysMenuId, 'area-menu');
        return { Code: 1, Data: body.FieldIds.map(FieldId => ({ FieldId, Result: { Code: 1, Data: body._SelectedValues[FieldId].map(Id => ({ Id, Name: labels[FieldId] })), DataAppend: { SelectedValuesResolved: true } } })) };
    } });
    await hydrate(fields, form, { formData: form, menuId: 'area-menu' });
    await Vue.nextTick();
    assert.equal(mounted.text(), '信息部负责人甲检查员乙');
    assert.equal(calls, 1);
    assert.equal(JSON.stringify(form), before);
    mounted.close();
});

test('readonly View prefers the real same-key label over a retained Id placeholder, including when no lookup is needed', async () => {
    const fields = Vue.reactive([field('Department', 'dept')]);
    fields[0].Data = [{ Id: 'department-id', Name: 'department-id' }, { Id: 'department-id', Name: '信息部' }];
    const form = Vue.reactive({ Department: { Id: 'department-id', Name: 'department-id' } });
    const before = JSON.stringify(form), mounted = view(fields, form);
    const hydrate = createSelectedOptionHydrator({ identity: () => 'tenant/session', request: () => assert.fail('already authorized real label must not issue another query') });
    await hydrate(fields, form, { formData: form });
    await Vue.nextTick();
    assert.equal(mounted.text(), '信息部');
    assert.equal(JSON.stringify(form), before);
    mounted.close();
});
