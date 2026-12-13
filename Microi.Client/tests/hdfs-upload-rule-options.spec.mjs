import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, compileTemplate } from '@vue/compiler-sfc';
import { uploadDirectories, uploadRoleIds } from '../src/views/form-engine/diy-field-component/hdfs-upload-rule-options.js';

test('目录选择只给出当前租户单层可授权目录，保留原始大小写', () => {
    const folders = ['t/Foo/', 'other/x/', 't/micro-app/', 't/database-backups/', 't/app-store/', 't/_internal/',
        't/Foo/Bar/', 't/ai-app-source/', 't/Foo/*/', 't/Foo/../', 't/Foo/Bar/'].map(FullPath => ({ FullPath }));
    assert.deepEqual(uploadDirectories(folders, 'T'), ['Foo']);
    assert.deepEqual(uploadDirectories(folders, 'T', 'Foo'), ['Foo/Bar']);
});
test('角色多选回显旧 JSON 和新数组，历史失效角色保留至显式移除', () => {
    assert.deepEqual(uploadRoleIds('["one","two","one"]'), ['one','two']);
    assert.deepEqual(uploadRoleIds(['orphan', { Id:'role' }]), ['orphan','role']);
    assert.deepEqual(uploadRoleIds(''), []);
    const source = readFileSync(new URL('../src/views/form-engine/diy-field-component/diy-jsontable.vue', import.meta.url),'utf8');
    const {descriptor, errors} = parse(source);
    assert.deepEqual(errors, []);
    assert.deepEqual(compileTemplate({source:descriptor.template.content,filename:'diy-jsontable.vue',id:'upload'}).errors, []);
});
