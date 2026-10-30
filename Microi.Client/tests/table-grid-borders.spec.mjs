import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileString } from "sass";
import { compileStyle } from "@vue/compiler-sfc";

const source = readFileSync(new URL("../src/styles/diy-table.scss", import.meta.url), "utf8");
const result = compileStyle({ source: compileString(source, { logger: { warn() {}, debug() {} } }).css, id: "data-v-grid", scoped: true });
assert.deepEqual(result.errors, []);

test("DiyTable 编译后的 scoped 样式保留 Element Plus 表头和单元格纵向网格", () => {
    const rules = [...result.code.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    for (const cell of ["th", "td"]) {
        const relevant = rules.filter(([, selector]) => selector.includes(".el-table--border") && selector.includes(`${cell}.el-table__cell`));
        assert.ok(relevant.length, `${cell} 必须有可穿透 Element Plus 内部节点的网格规则`);
        const [, selector, declarations] = relevant.at(-1);
        assert.match(selector, /\.diy-table\[data-v-grid\]/);
        assert.doesNotMatch(selector, new RegExp(`${cell}\\.el-table__cell\\[data-v-grid\\]`));
        assert.match(declarations, /border-right:\s*1px solid var\(--diy-list-line/);
        assert.doesNotMatch(declarations, /border-right-(?:width:\s*0|style:\s*none)/);
    }
});

test("DiyTable 保留原生 border 拖列机制且列头分隔线不拦截鼠标", () => {
    const component = readFileSync(new URL("../src/views/form-engine/diy-table.vue", import.meta.url), "utf8");
    assert.match(component, /<el-table\s[\s\S]*?\sborder\s[\s\S]*?>/);
    assert.doesNotMatch(source, /\.el-table\.table-data\.el-table--border[^{]*\{[^}]*border-right-(?:width:\s*0|style:\s*none)/);
    assert.match(source, /\.el-table__header-wrapper th\.el-table__cell\)::after\s*\{[\s\S]*?pointer-events:\s*none/);
});
