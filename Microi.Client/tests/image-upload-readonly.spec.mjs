import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse, compileScript } from '@vue/compiler-sfc';
import { compile } from '@vue/compiler-dom';
import * as Vue from 'vue';
import { normalizeImageCropConfig, isCropSupportedImage, IMAGE_CROP_RATIOS } from '../src/views/form-engine/diy-field-component/image-crop-config.js';

const source = readFileSync(new URL('../src/views/form-engine/diy-field-component/diy-imgupload.vue', import.meta.url), 'utf8');
const descriptor = parse(source).descriptor;
const compiled = compileScript(descriptor, { id: 'image-upload-readonly' });
const code = compiled.content.replace(/^import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?\r?\n/gm, '').replace('export default', 'return');
const renderCode = compile(descriptor.template.content, { mode: 'function' }).code;

// 运行真实 SFC setup、事件处理与模板，仅隔离网络、文件选择器和拖拽库。
function fixture(patch = {}) {
    const events = [], confirms = [], sortables = [], requests = [];
    const image = { Id: 'a', Name: 'a.png', Path: '/a.png', State: 1 };
    const props = Vue.reactive({
        modelValue: JSON.stringify(image), field: { Id: 'field', Name: 'Photo', Visible: 1, Config: { ImgUpload: { Multiple: false, Limit: true, MaxCount: 9, Crop: { Enabled: false } }, Upload: {} } },
        FormDiyTableModel: { Photo: JSON.stringify(image), Photo_Photo_RealPath: '/preview.png' }, FormMode: 'Edit',
        FieldReadonly: false, ReadonlyFields: [], SysConfig: {}, DiyTableModel: {}, TableRowId: 'row', SysMenuId: 'menu', ...patch
    });
    const common = { IsNull: value => value == null || value === '', Result: result => result.Code === 1, Tips() {}, Authorization: () => 'fixture', GetOsClient: () => 'fixture', GetServerPath: path => path, Post: (_url, _body, callback) => callback({ Code: 1, Data: '/preview.png' }) };
    const bindings = {
        ...Vue, getCurrentInstance: () => ({ appContext: { config: { globalProperties: { DiyCommon: common, DiyApi: { Upload: () => '/upload' } } } } }),
        useI18n: () => ({ t: value => value }), useDiyStore: () => ({ IsPhoneView: true }), onMounted() {}, onBeforeUnmount() {},
        ElMessageBox: { confirm: () => new Promise(resolve => confirms.push(resolve)) },
        Sortable: { create: (_element, options) => { const item = { options, destroyed: false, destroy() { this.destroyed = true; } }; sortables.push(item); return item; } },
        createPublicResourceAssignmentGuard: () => ({ tickets: () => [], get: () => null, invalidate() {}, dispose() {} }), isExplicitPublicResource: () => false,
        normalizeImageCropConfig, isCropSupportedImage, IMAGE_CROP_RATIOS, getUploadErrorMessage: () => 'fixture',
        getUploadPreviewUrl: () => '/preview.png', normalizeUploadResponseItem: value => value, resolveUploadLimit: () => true, sanitizeUploadMeta: value => value,
        appendFormFieldUploadContext() {}, DiyImageCropDialog: {}, DiyUploadCompactSummary: {}, Delete: {}, Rank: {}, Edit: {}, Crop: {}, Camera: {},
        XMLHttpRequest: class { constructor() { requests.push(this); this.upload = { addEventListener() {} }; } open() {} setRequestHeader() {} addEventListener() {} send() {} },
        console: { log() {}, warn() {}, error() {} }
    };
    const component = new Function('bindings', `with (bindings) { ${code} }`)(bindings);
    const scope = Vue.effectScope();
    const state = scope.run(() => component.setup(props, { expose() {}, emit: (...args) => events.push(args) }));
    const render = new Function('Vue', renderCode)({ ...Vue, resolveComponent: name => name });
    const tree = () => render(new Proxy({ ...props, ...Vue.proxyRefs(state) }, { has: (_target, name) => !String(name).startsWith('_') && name !== 'undefined', get(target, name) { return name === Symbol.unscopables ? undefined : target[name]; } }), []);
    return { props, state, events, confirms, sortables, requests, component, tree, stop: () => scope.stop() };
}
const file = () => Object.assign(new File(['image'], 'new.png', { type: 'image/png' }), { uid: 42 });
const flatten = vnode => !vnode ? [] : [vnode, ...(Array.isArray(vnode.children) ? vnode.children.flatMap(flatten) : [])];

test('真实上传模板声明只读合同，禁止相册、拍摄、删除和命名入口，图片仍可预览', () => {
    const f = fixture({ FieldReadonly: true });
    try {
        assert.ok(f.component.props.FieldReadonly);
        assert.ok(f.component.props.ReadonlyFields);
        const nodes = flatten(f.tree());
        assert.equal(nodes.some(node => node.type === 'el-upload'), false);
        assert.equal(nodes.some(node => node.type === 'input' && node.props?.type === 'file'), false);
        assert.equal(nodes.some(node => node.type === 'el-input'), false);
        assert.equal(nodes.some(node => node.type === 'el-button'), false);
        assert.equal(nodes.some(node => node.type === 'el-image'), true);
    } finally { f.stop(); }
});

for (const patch of [{ FieldReadonly: true }, { ReadonlyFields: ['Photo'] }, { FormMode: 'View' }, { field: { Id: 'field', Name: 'Photo', Visible: 1, Readonly: true, Config: { ImgUpload: {}, Upload: {} } } }]) {
    test(`只读状态阻止选择、删除、替换与真实上传发起 ${JSON.stringify(patch)}`, async () => {
        const f = fixture(patch);
        try {
            let clicks = 0;
            f.state.cameraInputRef.value = { click() { clicks++; } };
            const before = f.props.FormDiyTableModel.Photo;
            f.state.openImagePicker('camera');
            f.state.ConfirmDelSingleUpload();
            f.state.DelSingleUpload();
            f.state.ConfirmDelUploadImgs({ Id: 'a' });
            f.state.DelUploadImgs({ Id: 'a' });
            f.state.updateSingleImageName();
            f.state.ImgUploadRemove({}, []);
            assert.equal(await f.state.BeforeImgUpload(file()), false);
            f.state.performImageUpload({ file: file(), onError() {} });
            assert.equal(clicks, 0);
            assert.equal(f.confirms.length, 0);
            assert.equal(f.requests.length, 0);
            assert.equal(f.events.length, 0);
            assert.equal(f.props.FormDiyTableModel.Photo, before);
        } finally { f.stop(); }
    });
}

test('异步上传前 V8 等待期间变为只读，不替换旧图片也不发起网络上传', async () => {
    const f = fixture();
    try {
        f.props.field.Config.Upload.BeforeUploadV8 = 'await approval';
        const before = f.props.FormDiyTableModel.Photo;
        const pending = f.state.BeforeImgUpload(file());
        const v8 = f.events.find(([event]) => event === 'CallbackRunV8Code')[1];
        f.props.FieldReadonly = true;
        v8.callback(true);
        assert.equal(await pending, false);
        assert.equal(f.props.FormDiyTableModel.Photo, before);
    } finally { f.stop(); }
});

test('已打开的删除确认变为只读后不再删除，拖拽排序回调也不写值', async () => {
    const f = fixture();
    try {
        const before = f.props.FormDiyTableModel.Photo;
        f.state.ConfirmDelSingleUpload();
        f.state.sortableContainer.value = {};
        f.state.initSortable();
        await Vue.nextTick();
        const sortable = f.sortables[0];
        f.props.FieldReadonly = true;
        f.confirms[0]();
        sortable.options.onEnd({ oldIndex: 0, newIndex: 1 });
        await Vue.nextTick();
        assert.equal(f.props.FormDiyTableModel.Photo, before);
        assert.equal(f.events.length, 0);
        assert.equal(sortable.destroyed, true);
    } finally { f.stop(); }
});

test('相册、拍摄选择转发和拖拽在只读时均拒绝，普通编辑仍可转发原生文件', async () => {
    const f = fixture({ FieldReadonly: true });
    try {
        let clicks = 0, changes = 0;
        const gallery = { value: '', click() { clicks++; }, dispatchEvent() { changes++; } };
        f.state.uploadRef.value = { $el: { querySelector: () => gallery } };
        f.state.sortableContainer.value = {};
        f.state.openImagePicker('gallery');
        f.state.handleCameraSelection({ target: { files: [file()], value: 'file' } });
        f.state.initSortable();
        await Vue.nextTick();
        assert.equal(clicks, 0);
        assert.equal(changes, 0);
        assert.equal(f.sortables.length, 0);
        f.props.FieldReadonly = false;
        f.state.openImagePicker('gallery');
        f.state.handleCameraSelection({ target: { files: [file()], value: 'file' } });
        assert.equal(clicks, 1);
        assert.equal(changes, 1);
    } finally { f.stop(); }
});

test('裁剪等待期间只读会关闭裁剪，保留原图片并拒绝排队任务', async () => {
    const f = fixture();
    try {
        f.props.field.Config.ImgUpload.Crop.Enabled = true;
        await Vue.nextTick();
        const before = f.props.FormDiyTableModel.Photo;
        const pending = f.state.BeforeImgUpload(file());
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(f.state.cropDialogVisible.value, true);
        f.props.ReadonlyFields = ['Photo'];
        await Vue.nextTick();
        assert.equal(await pending, false);
        assert.equal(f.state.cropDialogVisible.value, false);
        assert.equal(f.state.pendingCropUploads.size, 0);
        assert.equal(f.props.FormDiyTableModel.Photo, before);
        assert.equal(f.requests.length, 0);
    } finally { f.stop(); }
});

test('多图只读模板隐藏拖拽、改名、删除，仍保留图片预览', () => {
    const value = [{ Id: 'a', Name: 'a.png', Path: '/a.png', State: 1 }];
    const f = fixture({ modelValue: value, FormDiyTableModel: { Photo: value }, ReadonlyFields: ['Photo'] });
    try {
        f.props.field.Config.ImgUpload.Multiple = true;
        const nodes = flatten(f.tree());
        assert.equal(nodes.some(node => node.type === 'el-upload'), false);
        assert.equal(nodes.some(node => node.props?.class === 'drag-handle'), false);
        // 组件插槽包含多图预览；只读不能靠移除整张图片卡片实现。
        assert.equal(nodes.some(node => node.type === 'el-card'), true);
    } finally { f.stop(); }
});

test('普通可编辑图片仍可选择、上传、改名和删除', async () => {
    const f = fixture();
    try {
        let clicked = 0;
        f.state.cameraInputRef.value = { click() { clicked++; } };
        f.state.openImagePicker('camera');
        assert.equal(clicked, 1);
        f.state.singleImageName.value = 'renamed.png';
        f.state.updateSingleImageName();
        assert.equal(JSON.parse(f.props.FormDiyTableModel.Photo).Name, 'renamed.png');
        assert.equal(await f.state.BeforeImgUpload(file()), true);
        f.state.performImageUpload({ file: file(), onError() {} });
        assert.equal(f.requests.length, 1);
        f.state.DelSingleUpload();
        assert.equal(f.props.FormDiyTableModel.Photo, '');
    } finally { f.stop(); }
});
