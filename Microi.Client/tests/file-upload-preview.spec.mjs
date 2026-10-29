import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
import { fileDisplayState, requiresPrivateFileUrl, localAttachmentPreviewKind } from '../src/utils/file-upload-preview.js';
import { createPublicResourceAssignmentGuard, isExplicitPublicResource } from '../src/utils/public-resource-router.mjs';

const source = fs.readFileSync(new URL('../src/views/form-engine/diy-field-component/diy-fileupload.vue', import.meta.url), 'utf8');
const segment = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

test('附件预览组件的脚本、模板与样式能够编译', () => {
    const filename = new URL('../src/views/form-engine/diy-field-component/diy-attachment-preview.vue', import.meta.url);
    const { descriptor, errors } = parse(fs.readFileSync(filename, 'utf8'), { filename: filename.pathname });
    assert.deepEqual(errors, []);
    const script = compileScript(descriptor, { id: 'attachment-preview' });
    const template = compileTemplate({ source: descriptor.template.content, filename: filename.pathname,
        id: 'attachment-preview', compilerOptions: { bindingMetadata: script.bindings } });
    assert.deepEqual(template.errors, []);
    for (const style of descriptor.styles) {
        assert.deepEqual(compileStyle({ source: style.content, id: 'attachment-preview', scoped: style.scoped }).errors, []);
    }
});

function setup({ multiple = true, limit = false, fileLimit = true, office = false, denied = false } = {}) {
    const file = Object.freeze({ Id: 'attachment', Name: '客户资料.docx', Path: '/tenant/file/document.docx', Limit: fileLimit });
    const files = multiple ? [file] : file;
    const props = {
        modelValue: files, field: { Name: 'Attachments', Id: 'field', Config: { FileUpload: { Multiple: multiple, Limit: limit } } },
        FormDiyTableModel: { Id: 'customer', Attachments: files }, DiyTableModel: { Name: 'customers' },
        SysMenuId: 'menu', TableChildAuth: { ParentRowId: 'parent' }
    };
    const requests = [], opened = [], emitted = [];
    const context = {
        props, requiresPrivateFileUrl, localAttachmentPreviewKind, createPublicResourceAssignmentGuard, isExplicitPublicResource,
        rolePermissionEnabled: { value: false }, getMultipleFlag: { value: multiple }, showMultipleFileList: { value: multiple },
        singleFileMeta: { value: file }, attachmentPreview: { value: null }, SysConfig: { value: office ? { OnlyOfficeApiBase: 'https://office.test' } : {} },
        console: { log() {}, warn() {}, error() {} }, watch() {}, nextTick: fn => fn?.(), initSortable() {}, onMounted: fn => fn(),
        canReadFile: () => !denied, normalizeValue: v => v, getSingleFileMeta: () => file,
        getFileStoragePath: () => file.Path, getSingleFileRawSize: () => 10, GetFileName: () => file.Name,
        isImageFile: () => false, isOfficeFile: name => /\.(docx|xlsx)$/.test(name || ''), isOfficePreviewEnabled: () => office,
        isOfficeEditAllowed: () => false, emit: (...args) => emitted.push(args),
        window: { open: (...args) => opened.push(args) },
        DiyCommon: {
            GetOsClient: () => 'tenant', IsNull: v => v == null || v === '', Result: r => r.Code === 1, Tips() {},
            Post: (url, params, done, fail) => requests.push({ url, params, done, fail }),
            GetServerPath: () => { throw new Error('私有附件不能回退到公有地址'); },
            GetPublicResourceRoute: async path => ({ url: `https://cdn.example.test${path}` })
        }
    };
    vm.runInNewContext(segment('const publicFileAssignments =', '// 确认删除上传的文件')
        + segment('const GetUploadPath =', '// 同一个文件 Id')
        + segment('const openPublicNavigationWindow =', '// 获取文件名')
        + segment('// 组件挂载后初始化', '// 组件卸载前清理')
        + '\nglobalThis.getPath = GetUploadPath; globalThis.goUrl = GoUrl; globalThis.officePayload = buildOnlineOfficePayload;', context);
    return { context, props, file, requests, opened, emitted };
}

test('小程序已保存文件缺少 State 时显示已上传，明确等待/失败仍保留', () => {
    assert.equal(fileDisplayState(Object.freeze({ Path: '/file/a.docx' })), 1);
    assert.equal(fileDisplayState({ Path: '/file/a.docx', State: 0 }), 0);
    assert.equal(fileDisplayState({ Path: '/file/a.docx', State: -1 }), -1);
    assert.equal(fileDisplayState({}), 0);
    assert.match(source, /v-else-if="canReadFile\(file\) && fileDisplayState\(file\) == 1"/);
});

test('文件实际私有、字段私有或角色限制任一存在，均需鉴权签名', () => {
    for (const value of [true, 1, '1', 'true']) assert.equal(requiresPrivateFileUrl({ Limit: value }, { Limit: false }), true);
    assert.equal(requiresPrivateFileUrl({ Limit: false }, { Limit: true }), true);
    assert.equal(requiresPrivateFileUrl({}, { EnableRolePermission: true }), true);
    assert.equal(requiresPrivateFileUrl({ Limit: false }, { Limit: false }), false);
});

for (const multiple of [true, false]) {
    test(`${multiple ? '多文件挂载' : '单文件加载'}使用附件实际 Limit 且保留完整鉴权上下文`, () => {
        const { context, props, requests } = setup({ multiple });
        if (!multiple) context.getPath(props.field, null);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].params.FormDataId, 'customer');
        assert.equal(requests[0].params.FieldId, 'field');
        assert.equal(requests[0].params.SysMenuId, 'menu');
        assert.equal(requests[0].params._TableChildAuth.ParentRowId, 'parent');
        const key = multiple ? 'Attachments_attachment_RealPath' : 'Attachments_Attachments_RealPath';
        requests[0].done({ Code: 1, Data: 'https://api.test/OpenPrivateFile?t=temporary' });
        assert.equal(props.FormDiyTableModel[key], 'https://api.test/OpenPrivateFile?t=temporary');
    });
}

test('私有签名失败保持失败占位，不尝试公有地址', () => {
    const { props, requests } = setup();
    requests[0].fail();
    assert.equal(props.FormDiyTableModel.Attachments_attachment_RealPath, './static/img/img-load-fail.jpg');
});

test('私有代理 URL 无后缀仍按文件名选择视频和本地 Word 预览', async () => {
    const { context, opened, file } = setup();
    const url = 'https://api.test/OpenPrivateFile?t=temporary';
    await context.goUrl(url, file);
    assert.equal(context.attachmentPreview.value.kind, 'docx');
    await context.goUrl(url, { ...file, Name: '录像.mp4', Path: '/tenant/file/video.mp4' });
    assert.equal(context.attachmentPreview.value.kind, 'video');
    assert.equal(context.attachmentPreview.value.url, url);
    assert.equal(opened.length, 0);
});

test('公有附件仍先经过公开资源路由，随后在页内预览', async () => {
    const { context, opened, file } = setup({ fileLimit: false });
    await context.goUrl('https://old-cdn.test/document.docx', file);
    assert.equal(context.attachmentPreview.value.url, 'https://cdn.example.test/tenant/file/document.docx');
    assert.equal(opened.length, 0);
});

test('配置 OnlyOffice 后保留原有流程且传递实际私有标记；拒绝访问不打开预览', async () => {
    const { context, file, emitted } = setup({ office: true });
    await context.goUrl('https://api.test/OpenPrivateFile', file);
    assert.equal(context.attachmentPreview.value, null);
    assert.equal(emitted[0][0], 'CallbackGoUrl');
    assert.equal(emitted[0][1].isPrivate, true);
    const denied = setup({ denied: true });
    await denied.context.goUrl('https://api.test/OpenPrivateFile', denied.file);
    assert.equal(denied.context.attachmentPreview.value, null);
    assert.equal(denied.opened.length, 0);
    assert.equal(denied.requests.length, 0);
    assert.equal(localAttachmentPreviewKind(file, '', { EnableOfficePreview: false }), '');
});
