import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { buildRuntimeVersionText } from "../src/utils/runtime-version-text.js";

test("runtime version text renders the fixed API health version and Web package version", () => {
    assert.equal(
        buildRuntimeVersionText({
            backendVersion: "v7.6.5",
            frontendVersion: "v7.6.5"
        }),
        "Api v7.6.5 - Web v7.6.5"
    );

    assert.equal(
        buildRuntimeVersionText({
            backendVersion: "7.6.6",
            frontendVersion: "7.6.5"
        }),
        "Api v7.6.6 - Web v7.6.5"
    );
});

test("runtime version text keeps a stable placeholder until a version is available", () => {
    assert.equal(
        buildRuntimeVersionText({ frontendVersion: "v7.6.5" }),
        "Api v-- - Web v7.6.5"
    );
});

test("connection and development prompts use the CLI for the exact deployment brand", async () => {
    const subject = new URL("../src/utils/ai-connection.js", import.meta.url);
    const previous = Object.getOwnPropertyDescriptor(globalThis, "PowerBy");
    try {
        for (const powerBy of ["", "CSWork", "cswork ", "cswork"]) {
            globalThis.PowerBy = powerBy;
            const { AI_DEVELOPMENT_PROMPT, buildAiConnectionPrompt } = await import(`${subject}?brand=${encodeURIComponent(powerBy)}`);
            const connection = buildAiConnectionPrompt({ OsClient: "test", Token: "<fixture>" });
            if (powerBy === "cswork") {
                assert.match(connection, /npm install -g @cswork\/cli@latest/);
                assert.match(connection, /cswork auth import --session-stdin/);
                assert.match(connection, /cswork ai init/);
                for (const prompt of [connection, AI_DEVELOPMENT_PROMPT]) {
                    assert.match(prompt, /npm view @cswork\/cli version/);
                    assert.match(prompt, /【CSWork当前工作进度】/);
                    assert.doesNotMatch(prompt, /@microi\.net\/cli/);
                }
            } else {
                assert.match(connection, /npm install -g @microi\.net\/cli@latest/);
                assert.doesNotMatch(connection + AI_DEVELOPMENT_PROMPT, /CSWork|@cswork\/cli/);
            }
        }
    } finally {
        if (previous) Object.defineProperty(globalThis, "PowerBy", previous);
        else delete globalThis.PowerBy;
    }
});

test("TagsView subscribes to the shared health state and preserves the shell right-edge alignment", async () => {
    const source = await readFile(
        new URL("../src/layout/components/TagsView/index.vue", import.meta.url),
        "utf8"
    );

    assert.match(source, /apiServiceState\.backendVersion/);
    assert.match(source, /apiServiceState\.frontendVersion/);
    assert.match(source, /<MciAiConnectionDialog :text="runtimeVersionText"/);
    const dialog = await readFile(new URL("../src/components/MciAiConnectionDialog/index.vue", import.meta.url), "utf8");
    assert.match(dialog, /data-testid="runtime-version"/);
    assert.match(dialog, /cursor:\s*pointer/);
    assert.match(source, /--mci-shell-version-right:\s*18px/);
    assert.match(source, /align-items:\s*center/);
    assert.match(source, /margin:\s*0 var\(--mci-shell-version-right\)/);
    assert.match(source, /background:\s*color-mix\([\s\S]*?--mci-color-primary/);
    assert.match(source, /border:\s*1px solid color-mix\([\s\S]*?--mci-color-primary/);
});
