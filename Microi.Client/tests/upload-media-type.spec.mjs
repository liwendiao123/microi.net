import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { uploadMediaType, uploadMediaAccept, matchesUploadMedia } from '../src/utils/upload-media-type.js';
import { fileRoleConfig } from '../src/utils/file-role-permission.js';

test('旧配置保持普通文件，媒体配置归一化且不修改原对象', () => {
    for (const config of [undefined, null, {}, { MediaType: 'unknown' }]) {
        assert.equal(uploadMediaType(config), 'file');
        assert.equal(uploadMediaAccept(config), '');
    }
    const config = { MediaType: ' VIDEO ', Limit: true, MaxCount: 3 };
    assert.equal(uploadMediaType(config), 'video');
    assert.equal(uploadMediaAccept(config), 'video/*');
    assert.equal(config.MediaType, ' VIDEO ');
    assert.equal(uploadMediaAccept({ MediaType: 'image' }), 'image/*');
});

test('媒体筛选支持 MIME 和缺失 MIME 的文件名，普通文件仍允许文档', () => {
    assert.equal(matchesUploadMedia({ name: '合同.pdf', type: 'application/pdf' }, {}), true);
    assert.equal(matchesUploadMedia({ name: '无扩展名', type: 'video/mp4' }, { MediaType: 'video' }), true);
    assert.equal(matchesUploadMedia({ name: '视频.MOV', type: '' }, { MediaType: 'video' }), true);
    assert.equal(matchesUploadMedia({ name: '照片.HEIC', type: 'application/octet-stream' }, { MediaType: 'image' }), true);
    assert.equal(matchesUploadMedia({ name: '伪装.mp4', type: 'application/pdf' }, { MediaType: 'video' }), false);
    assert.equal(matchesUploadMedia({ name: '合同.pdf' }, { MediaType: 'image' }), false);
});

test('配置弹窗编译通过，媒体类型绑定完整，格式检查先于上传占位', () => {
    const filename = new URL('../src/views/form-engine/diy-field-component/diy-fileupload.vue', import.meta.url);
    const source = readFileSync(filename, 'utf8');
    const { descriptor, errors } = parse(source, { filename: filename.pathname });
    assert.deepEqual(errors, []);
    const script = compileScript(descriptor, { id: 'upload-media-type' });
    const template = compileTemplate({ source: descriptor.template.content, filename: filename.pathname, id: 'upload-media-type', compilerOptions: { bindingMetadata: script.bindings } });
    assert.deepEqual(template.errors, []);
    assert.match(source, /v-model="configForm\.MediaType"/);
    assert.match(source, /MediaType: uploadMediaType\(props\.field\.Config\.FileUpload\)/);
    assert.match(source, /props\.field\.Config\.FileUpload\.MediaType = uploadMediaType\(configForm\.value\)/);
    assert.match(source, /:accept="uploadMediaAccept\(field\.Config\.FileUpload\)"/);
    const beforeUpload = source.slice(source.indexOf('const BeforeFileUpload ='), source.indexOf('// 文件上传移除'));
    assert.ok(beforeUpload.indexOf('matchesUploadMedia') < beforeUpload.indexOf('setupBeforeFileUpload(file)'));
});

test('真实配置方法保存并重开媒体类型，同时保留权限、限制、自定义选项与 V8', () => {
    const source = readFileSync(new URL('../src/views/form-engine/diy-field-component/diy-fileupload.vue', import.meta.url), 'utf8');
    const original = {
        FileUpload: { Limit: true, Multiple: true, MaxCount: 3, MaxSize: 10, Tips: '视频说明',
            EnableRolePermission: true, ConfigurableRoleIds: ['role-a'], CustomOption: 'preserved' },
        Upload: { BeforeUploadV8: 'return true;', UploadSuccessV8: 'V8.RefreshTable();', CustomEvent: 'preserved' }
    };
    const context = {
        props: { field: { Config: structuredClone(original) } },
        configForm: { value: {} }, configDialogVisible: { value: false },
        configRolesLoading: { value: false }, configRoleOptions: { value: [] },
        fileRoleConfig, uploadMediaType,
        DiyApi: { GetSysRole: () => '/test/roles' },
        DiyCommon: { Post: (_url, _params, done) => done({ Data: [] }), Result: () => true, Tips: () => {} }
    };
    vm.createContext(context);
    vm.runInContext(source.slice(source.indexOf('const openConfig ='), source.indexOf('// V8代码编辑器相关方法')) + '\nglobalThis.actions = { openConfig, saveConfig };', context);
    for (const media of ['video', 'image', 'file']) {
        context.actions.openConfig();
        context.configForm.value.MediaType = media;
        context.actions.saveConfig();
        context.actions.openConfig();
        assert.equal(context.configForm.value.MediaType, media);
        const saved = context.props.field.Config;
        for (const [key, value] of Object.entries(original.FileUpload)) assert.deepEqual(saved.FileUpload[key], value);
        assert.deepEqual(saved.Upload, original.Upload);
    }
});
