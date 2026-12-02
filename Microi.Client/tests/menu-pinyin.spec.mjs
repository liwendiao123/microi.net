import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { menuPinyin, NORMAL, FIRST_LETTER } from "../src/utils/menu-pinyin.mjs";
import { createMenuSearchIndex } from "../src/components/HeaderSearch/menu-search-index.mjs";

const { pinyin } = createRequire(import.meta.url)("pinyin/lib/pinyin-web.js");
test("菜单搜索和同步 V8 字段标识沿用每个单字的首选读音及非汉字分组", () => {
    for (const style of [NORMAL, FIRST_LETTER]) {
        // 覆盖整张单字表及其间连续的非汉字，再补跨 UTF-16 代理对与多音字的混排。
        const text = Array.from({length:65536}, (_, i) => String.fromCharCode(i)).join("");
        for (const value of [text, "", "a😀重庆-AB·女绿/上海", "ABC零丁", null]) {
            assert.deepEqual(menuPinyin(value, style), pinyin(value, { style }));
        }
    }
});

test("首次菜单搜索即按父级和叶菜单拼音命中，切换语言或权限后只搜当前路由", () => {
    const form = Object.freeze({ path: "/mic-form-engine", title: Object.freeze(["系统引擎", "表单引擎", "表单管理"]) });
    const queue = Object.freeze({ path: "/jobs", title: Object.freeze(["系统引擎", "任务队列"]) });
    const index = createMenuSearchIndex([form, queue], true);
    for (const query of ["biaodanyinqing", "biaodanguanli", "表单管理", "/mic-form-engine"]) {
        assert.equal(index.search(query)[0]?.item, form, query);
    }
    const plain = createMenuSearchIndex([form], false);
    assert.deepEqual(plain.search("biaodanguanli"), []);
    assert.equal(plain.search("表单管理")[0]?.item, form);
    assert.deepEqual(createMenuSearchIndex([queue], true).search("biaodanguanli"), []);
});
