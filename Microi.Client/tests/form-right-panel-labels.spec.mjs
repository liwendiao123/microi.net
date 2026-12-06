import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import postcss from "postcss";
import { compileString } from "sass";
import zhLocale from "../src/lang/zh.js";

const panelFilename = new URL("../src/views/form-engine/form-right-panel.vue", import.meta.url);

test("form right panel uses compact Chinese log, comment and version labels", function () {
    assert.deepEqual(
        [zhLocale.Msg.DataLog, zhLocale.Msg.DataComment, zhLocale.Msg.DataVersion],
        ["日志", "评论", "版本"]
    );

    const panel = fs.readFileSync(panelFilename, "utf8");
    for (const type of ["DataLog", "DataComment", "DataVersion"]) {
        assert.equal(panel.split("GetRelatedTitle('" + type + "')").length - 1, 2);
    }
    assert.match(panel, /DataLog: "日志", DataComment: "评论", DataVersion: "版本"/);

    const source = panel.match(/<style\b[^>]*lang=["']scss["'][^>]*>([\s\S]*?)<\/style>/)?.[1];
    assert.ok(source, "the panel should define its compact tab sizing");
    const css = postcss.parse(compileString(source).css);
    const sizing = new Map();
    css.walkRules(rule => {
        if (!rule.selector.includes(".form-right-tabs") || !rule.selector.includes(".el-tabs__item")) return;
        const declarations = new Map();
        rule.walkDecls(declaration => declarations.set(declaration.prop, declaration.value));
        sizing.set(rule.selector, declarations);
    });
    const exact = suffix => [...sizing].find(([selector]) => selector.endsWith(suffix))?.[1];
    assert.equal(exact(".el-tabs__item")?.get("padding-inline"), "var(--mci-space-1, 4px)");
    assert.equal(exact(".tab-label")?.get("gap"), "4px");
    const badge = exact(".tab-label .mci-tab-badge");
    assert.equal(badge?.get("min-width"), "0");
    assert.equal(badge?.get("padding"), "0");
    assert.equal(badge?.get("background"), "transparent");
    assert.equal(badge?.get("font-variant-numeric"), "tabular-nums");
});
