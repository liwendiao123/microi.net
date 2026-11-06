import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { video } from "../src/views/page-engine/engine/utils/builtWidget/video.js";
import { webgl } from "../src/views/page-engine/engine/utils/builtWidget/webgl.js";

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const fallbackMethod = (source, name) => source.match(new RegExp(`${name}: function \\([^)]*\\) \\{([\\s\\S]*?)\\n    \\}`))?.[1];

test("official file and media defaults use file.microi.net while preserving a configured server", () => {
    const source = read("utils/diy.common.js");
    for (const name of ["GetFileServer", "GetMediaServer"]) {
        const body = fallbackMethod(source, name);
        assert.ok(body);
        const run = new Function("store", "DiyCommon", "FileServer", body);
        const common = { IsNull: value => value == null || value === "", GetOsClient: () => "tenant" };
        assert.equal(run({ state: { DiyStore: {} } }, common), "https://file.microi.net", name);
        // TrimEnd 属于旧平台原型扩展；这里只对配置值模拟其实际接口，不改用户地址。
        const configured = { TrimEnd: () => "http://private.example:9000/files" };
        const store = { state: { DiyStore: { FileServer: configured, MediaServer: configured } } };
        assert.equal(run(store, common), "http://private.example:9000/files", name);
    }
    const legacy = read("utils/itdos.osclient.js");
    for (const name of ["GetFileServer", "GetMediaServer"]) {
        const run = new Function("FileServer", fallbackMethod(legacy, name));
        assert.equal(run(), "https://file.microi.net", `legacy ${name}`);
    }
    assert.equal(new Function("FileServer", fallbackMethod(legacy, "GetFileServer"))("http://private.example/files"), "http://private.example/files");
});

test("new page-engine demo media and the error background use the current public file domain", () => {
    assert.equal(video.widgetParams[0].value, "https://file.microi.net/download/microi/microi.pageengine/demo.mp4");
    assert.equal(webgl.widgetParams[0].typeOptions.dataJson.hdrPath, "https://file.microi.net/download/microi/microi.pageengine/demo.hdr");
    assert.ok(read("views/error-page/404.vue").includes("url(https://file.microi.net/static/img/404-border.png)"));
});
