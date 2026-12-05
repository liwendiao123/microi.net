import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse as parseSfc } from '@vue/compiler-sfc';
import { parse } from '@babel/parser';
import { formMetadataCache, formSessionKey } from '../src/views/form-engine/form-metadata-cache.js';

const filename = new URL('../src/views/form-engine/diy-design.vue', import.meta.url);
const code = parseSfc(fs.readFileSync(filename, 'utf8')).descriptor.script.content;
const ast = parse(code, { sourceType: 'module' });
const component = ast.program.body.find(node => node.type === 'ExportDefaultDeclaration').declaration;
const methods = component.properties.find(node => node.key.name === 'methods').value.properties;
const designerMethods = vm.runInNewContext(
    `({${['UptDiyTable', 'SaveAllDiyField', 'DiyTableJsonToStr', 'DiyFieldJsonToStr'].map(name => {
        const method = methods.find(node => node.key.name === name);
        return code.slice(method.start, method.end);
    }).join(',')}})`,
    {
        lodash: { cloneDeep: structuredClone },
        formMetadataCache,
        formSessionKey,
        persistFieldValueChangeV8() {},
        isDiyFieldUniqueEnabled: () => false
    }
);

for (const [value, expected] of [[false, 0], [true, 1], [0, 0], [1, 1], [2, 2], [null, null], [undefined, undefined]]) {
    test(`设计器保存兼容 IsDeleted=${value}`, () => {
        const sent = [];
        const table = { Id: 'table-id', Name: 'projects' };
        const field = { Id: 'field-id', Name: 'Name' };
        if (value !== undefined) {
            table.IsDeleted = value;
            field.IsDeleted = value;
        }
        const ctx = {
            ...designerMethods,
            CurrentDiyTableModel: table,
            DiyFieldList: [field],
            $refs: {},
            $route: { params: { Id: table.Id } },
            DiyApi: { FormEngine: { UptFormData: '/table' }, UptDiyFieldList: '/fields' },
            DiyCommon: {
                IsNull: input => input == null,
                GetOsClient: () => 'current-tenant',
                Base64EncodeDiyTable() {},
                Base64EncodeDiyField() {},
                Post(url, data) { sent.push({ url, data }); }
            },
            NormalizeLegacyFieldTabs() {}
        };

        ctx.UptDiyTable();
        ctx.SaveAllDiyField();

        assert.equal(sent.length, 3);
        for (const row of [sent[0].data, sent[1].data, sent[2].data.FieldList[0]]) {
            assert.equal(row.IsDeleted, expected);
            assert.equal(Object.hasOwn(row, 'IsDeleted'), value !== undefined);
        }
        assert.equal(table.IsDeleted, value);
        assert.equal(field.IsDeleted, value);
    });
}

for (const name of ['UptDiyTable', 'SaveAllDiyField']) {
    test(`${name} 不使用迁移表定义中的旧租户作为会话路由`, () => {
        const node = methods.find(node => node.key.name === name);
        const method = vm.runInNewContext(`({${code.slice(node.start, node.end)}})`, {
            lodash: { cloneDeep: structuredClone },
            formMetadataCache,
            formSessionKey,
            persistFieldValueChangeV8() {}
        })[name];
        const sent = [], original = { Id: 'table-id', Name: 'projects', OsClient: 'old-tenant' };
        const ctx = {
            CurrentDiyTableModel: original, DiyFieldList: [{ Id: 'field-id', Name: 'Name', OsClient: 'old-tenant' }], $refs: {},
            $route: { params: { Id: original.Id } }, DiyApi: { FormEngine: { UptFormData: '/table' }, UptDiyFieldList: '/fields' },
            DiyCommon: { GetOsClient: () => 'current-tenant', Base64EncodeDiyTable() {}, Base64EncodeDiyField() {}, Post(url, data) { sent.push({ url, data }); } },
            DiyTableJsonToStr() {}, DiyFieldJsonToStr() {}, NormalizeLegacyFieldTabs() {}
        };
        method.call(ctx);
        assert.equal(sent[0].data.OsClient, 'current-tenant');
        assert.equal(sent[0].data.FormEngineKey, 'Diy_Table');
        assert.equal(original.OsClient, 'old-tenant', '不得改写读取到的元数据对象');
        if (name === 'SaveAllDiyField') assert.equal(sent[1].data.FieldList[0].OsClient, '');
    });
}
