import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc";
import { createRenderer, h, nextTick, reactive } from "vue";

const filename = "ServiceRecord.vue";
const source = await readFile(new URL(`../src/views/custom/xjy/${filename}`, import.meta.url), "utf8");
const { descriptor, errors } = parse(source, { filename });
assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: "service-record-test" }).content
    .replaceAll(/"@\/utils\/([^"]+)"/g, (_, file) => JSON.stringify(new URL(`../src/utils/${file}`, import.meta.url).href));
const { default: component } = await import(`data:text/javascript;base64,${Buffer.from(script).toString("base64")}`);
const recordEditor = { ...component, render: () => null };

const recordId = "01M1K95C9Z9BFBE10S2HPN7FE1";
const deviceId = "01M1K95C9Z9BFBE10S2HPN7FE2";
const originalPath = "/xjy/device/old.jpg";
const uploadedPath = `/xjy/service-record/${recordId.toLowerCase()}/${deviceId.toLowerCase()}/202612/new.jpg`;
const original = {
    Id: recordId,
    UpdateTime: "2026-09-15 10:03:23",
    KaishiSJ: "2026-07-01",
    JieshuSJ: "2028-10-12",
    FuwuJLBSJ: JSON.stringify([{
        Id: "service",
        Leixing: "安装",
        FinishTime: "2026-08-26 16:47:52",
        ShouhouSPArr: [{
            Id: deviceId,
            AnzhuangWZ: "二楼",
            JieguoTP: JSON.stringify([{ Id: "old", Path: originalPath }]),
            _PrivateFileContext: { FieldId: "photo-field", SysMenuId: "device-menu" }
        }]
    }])
};

const renderer = createRenderer({
    createComment: () => ({}),
    createElement: () => ({}),
    insert: (node, parent) => { node.parent = parent; },
    remove: () => {},
    parentNode: (node) => node.parent,
    nextSibling: () => null,
    patchProp: () => {}
});

function mount(t, options = {}) {
    const form = reactive({ ...original });
    const mode = reactive({ value: "View" });
    const updates = [];
    let saved = { ...original };
    let view;
    const app = renderer.createApp({
        render: () => h(recordEditor, {
            ref: (instance) => { view = instance; },
            TableRowId: recordId,
            FormMode: mode.value,
            FormDiyTableModel: form,
            ParentV8: { FormEngine: { GetFormData: async () => ({ Code: 1, Data: { ...saved } }) } },
            onFormSet: (field, value) => { form[field] = value; }
        })
    });
    app.config.globalProperties.DiyApi = { Upload: () => "/api/HDFS/Upload" };
    app.config.globalProperties.DiyCommon = {
        Tips: () => {},
        Result: (result) => result.Code === 1,
        Post: (_url, _data, callback) => callback({ Code: 0 }),
        PostAsync: async ({ url, data }) => {
            if (url === "/api/HDFS/Upload") {
                assert.equal(data.get("Path"), `xjy/service-record/${recordId}/${deviceId}`);
                assert.equal(data.get("Limit"), "true");
                if (options.upload) return options.upload;
                return { Code: 1, Data: { Id: "new", Path: uploadedPath, Url: "https://files.invalid/signed", Limit: true } };
            }
            if (data.Action === "Capabilities") {
                return { Code: 1, Data: {
                    CanEdit: options.canEdit ?? true,
                    UpdateTime: saved.UpdateTime,
                    PhotoUrls: { [uploadedPath]: "https://files.invalid/reloaded" }
                } };
            }
            updates.push(data);
            if (options.conflict) return { Code: 0, Msg: "版本冲突" };
            saved = { ...saved, UpdateTime: "2026-12-14 15:30:00", FuwuJLBSJ: JSON.stringify(data.Snapshots) };
            return { Code: 1, Data: { Id: recordId } };
        }
    };
    app.mount({});
    t.after(() => app.unmount());
    return {
        form,
        mode,
        updates,
        get view() { return view; },
        async edit() {
            mode.value = "Edit";
            await nextTick();
            await setImmediate();
        }
    };
}

function upload(view, device, photo) {
    view.pendingPhoto = { device, photo, version: view.loadVersion };
    return view.UploadSelectedPhoto({ target: { files: [new File(["photo"], "new.jpg", { type: "image/jpeg" })] } });
}

test("service record edit template compiles", () => {
    assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename, id: "service-record-test" }).errors, []);
});

test("editing saves photos by private storage path, retains failed previews, and refreshes the parent form", async (t) => {
    const page = mount(t);
    assert.equal(page.view.Editing, false);
    await page.edit();
    assert.equal(page.view.Editing, true);
    const service = page.view.formData[0];
    const device = service.ShouhouSPArr[0];
    assert.equal(device.JieguoTP[0].Path, "");
    page.view.SetDetail(service, "Neirong", "验收已补充");
    await upload(page.view, device);
    assert.throws(() => page.view.flushPendingSync(), /请先保存服务明细/);
    await page.view.SaveDetails();
    await setImmediate();
    const [update] = page.updates;
    assert.equal(update.ExpectedUpdateTime, original.UpdateTime);
    assert.equal(update.Snapshots[0].Neirong, "验收已补充");
    assert.deepEqual(update.Snapshots[0].ShouhouSPArr[0].JieguoTP.map((photo) => photo.Path), [originalPath, uploadedPath]);
    assert.doesNotMatch(JSON.stringify(update), /files\.invalid|SourcePath|JieguoTPArr/);
    assert.equal(page.form.UpdateTime, "2026-12-14 15:30:00");
    assert.equal(page.view.formData[0].ShouhouSPArr[0].JieguoTP[1].Path, "https://files.invalid/reloaded");
    assert.equal(page.view.flushPendingSync(), true);
});

test("uploading blocks save, and late replacement after cancel has no effect", async (t) => {
    const { promise, resolve } = Promise.withResolvers();
    const page = mount(t, { upload: promise });
    await page.edit();
    const device = page.view.formData[0].ShouhouSPArr[0];
    const pending = upload(page.view, device, device.JieguoTP[0]);
    assert.throws(() => page.view.flushPendingSync(), /请等待设备照片上传完成/);
    await page.view.SaveDetails();
    page.view.LoadFormData();
    resolve({ Code: 1, Data: { Id: "new", Path: uploadedPath, Limit: true } });
    await pending;
    await setImmediate();
    assert.deepEqual(page.updates, []);
    assert.equal(page.view.formData[0].ShouhouSPArr[0].JieguoTP[0].SourcePath, originalPath);
});

test("replacement and removal update only the selected device photo list", async (t) => {
    const page = mount(t);
    await page.edit();
    const device = page.view.formData[0].ShouhouSPArr[0];
    await upload(page.view, device, device.JieguoTP[0]);
    assert.deepEqual(device.JieguoTP.map((photo) => photo.SourcePath), [uploadedPath]);
    await page.view.SaveDetails();
    assert.deepEqual(page.updates[0].Snapshots[0].ShouhouSPArr[0].JieguoTP.map((photo) => photo.Path), [uploadedPath]);
    await setImmediate();
    const updatedDevice = page.view.formData[0].ShouhouSPArr[0];
    page.view.RemovePhoto(updatedDevice, updatedDevice.JieguoTP[0]);
    await page.view.SaveDetails();
    assert.deepEqual(page.updates[1].Snapshots[0].ShouhouSPArr[0].JieguoTP, []);
});

test("denied capability and version conflicts leave the saved form intact", async (t) => {
    const denied = mount(t, { canEdit: false });
    await denied.edit();
    assert.equal(denied.view.Editing, false);
    const conflict = mount(t, { conflict: true });
    await conflict.edit();
    const device = conflict.view.formData[0].ShouhouSPArr[0];
    conflict.view.RemovePhoto(device, device.JieguoTP[0]);
    await conflict.view.SaveDetails();
    assert.equal(conflict.form.FuwuJLBSJ, original.FuwuJLBSJ);
    assert.equal(conflict.view.dirty, true);
});
