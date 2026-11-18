import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { compileString, Logger } from "sass";
import postcss from "postcss";

import {
    createMobileAiAssistantRoute,
    isMobileAiAssistantEnabled
} from "../src/components/MobileTabBar/mobile-ai-entry.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const componentSource = fs.readFileSync(
    path.resolve(testDir, "../src/components/MobileTabBar/index.vue"),
    "utf8"
);
const visibilitySource = fs.readFileSync(
    path.resolve(testDir, "../src/components/MobileTabBar/mobile-ai-entry.js"),
    "utf8"
);
const designSource = fs.readFileSync(
    path.resolve(testDir, "../src/styles/mci-design.scss"),
    "utf8"
);
const clientRobot = fs.readFileSync(
    path.resolve(testDir, "../public/static/mci/ai/assistant-robot.png")
);
const miniappRobot = fs.readFileSync(
    path.resolve(testDir, "../../microi.uniapp/src/static/mci/ai/assistant-robot.png")
);

test("AI entry is enabled by default and only an explicit negative switch hides it", () => {
    assert.equal(isMobileAiAssistantEnabled(), true);
    assert.equal(isMobileAiAssistantEnabled({}), true);
    assert.equal(isMobileAiAssistantEnabled({ DisableAiAssistant: 0 }), true);
    assert.equal(isMobileAiAssistantEnabled({ DisableAiAssistant: "0" }), true);
    assert.equal(isMobileAiAssistantEnabled({ DisableAiAssistant: false }), true);
    assert.equal(isMobileAiAssistantEnabled({ DisableAiAssistant: "false" }), true);
    assert.equal(isMobileAiAssistantEnabled({ DisableAiAssistant: null }), true);
    assert.equal(isMobileAiAssistantEnabled({ DisableAiAssistant: "unexpected" }), true);
    assert.equal(isMobileAiAssistantEnabled({ DisableAiAssistant: 1 }), false);
    assert.equal(isMobileAiAssistantEnabled({ DisableAiAssistant: "1" }), false);
    assert.equal(isMobileAiAssistantEnabled({ DisableAiAssistant: true }), false);
    assert.equal(isMobileAiAssistantEnabled({ DisableAiAssistant: "true" }), false);
    assert.equal(isMobileAiAssistantEnabled({ IsShowAiAssistant: 0 }), true);
    assert.equal(isMobileAiAssistantEnabled({ IsShowAiAssistant: 1 }), true);
    assert.equal(isMobileAiAssistantEnabled({ IsShowAiAssistant: 1, DisableAiAssistant: 1 }), false);
    assert.doesNotMatch(visibilitySource, /IsShowAiAssistant/);
});

test("AI entry targets the dedicated data assistant page", () => {
    assert.deepEqual(createMobileAiAssistantRoute(), {
        path: "/mobile/ai-assistant"
    });
});

test("tabbar keeps the AI control in a separate safe-area-aware touch slot", () => {
    assert.match(componentSource, /class="mobile-tabbar-shell"/);
    assert.match(componentSource, /<nav class="mobile-tabbar"/);
    assert.match(componentSource, /class="mobile-ai-entry"/);
    assert.match(componentSource, /data-testid="mobile-ai-entry"/);
    assert.match(componentSource, /v-if="aiAssistantEnabled"/);
    assert.match(componentSource, /aria-label="打开AI助手"/);
    assert.match(componentSource, /src="\/static\/mci\/ai\/assistant-robot\.png"/);
    assert.doesNotMatch(componentSource, /<Avatar|mobile-ai-entry__spark/);
    assert.deepEqual(clientRobot, miniappRobot, "Client must use the exact same robot bitmap as UniApp");
    // 精确检查编译后的各个触摸区域，避免其他选择器的尺寸恰好匹配而掩盖按钮变小。
    const style = componentSource.match(/<style\b[^>]*>([\s\S]*?)<\/style>/)?.[1];
    assert.ok(style, "mobile tab bar scoped style must exist");
    const css = postcss.parse(compileString(style, { logger: Logger.silent }).css);
    const declarations = (selector) => {
        const rule = css.nodes.find((node) => node.type === "rule" && node.selector === selector);
        assert.ok(rule, `missing CSS rule ${selector}`);
        return Object.fromEntries(rule.nodes.filter((node) => node.type === "decl")
            .map((node) => [node.prop, node.value]));
    };
    const shell = declarations(".mobile-tabbar-shell");
    const nav = declarations(".mobile-tabbar");
    const tab = declarations(".mobile-tabbar .tabbar-item");
    const ai = declarations(".mobile-ai-entry");
    assert.equal(shell.position, "fixed");
    assert.equal(shell.bottom, "0");
    assert.match(shell.padding, /var\(--mci-safe-bottom/);
    assert.equal(shell["pointer-events"], "none");
    assert.equal(nav["pointer-events"], "auto");
    assert.equal(ai["pointer-events"], "auto");
    for (const [name, button] of [["tab", tab], ["AI", ai]]) {
        assert.ok(Number.parseFloat(button["min-width"]) >= 44, `${name} touch width`);
        assert.ok(Number.parseFloat(button["min-height"]) >= 44, `${name} touch height`);
    }
    const contentReserve = Number(designSource.match(/--mci-tabbar-height:\s*(\d+)px/)?.[1]);
    const borderHeight = Number.parseFloat(shell["border-top"]) || 0;
    assert.ok(contentReserve >= Math.max(Number.parseFloat(nav.height), Number.parseFloat(ai.height)) + borderHeight,
        "page content reserves at least the complete bar height");
});
