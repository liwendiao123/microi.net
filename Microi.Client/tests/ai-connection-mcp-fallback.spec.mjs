import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAiConnectionPrompt } from '../src/utils/ai-connection.js';

test('连接提示词为未注入工具的当前对话提供同源 CLI 调用入口', () => {
    const prompt = buildAiConnectionPrompt({ ApiBase: 'https://test.invalid', OsClient: 'fixture', Token: 'session-fixture' });
    assert.match(prompt, /microi_codex/);
    assert.match(prompt, /microi mcp tools --profile <mcpName> --workspace "<工作区绝对路径>" --json/);
    assert.match(prompt, /microi mcp call microi_get_status --params-stdin --profile <mcpName> --workspace "<工作区绝对路径>" --json/);
    assert.match(prompt, /当前对话继续/);
    assert.match(prompt, /不手写 stdio 桥接/);
    assert.match(prompt, /权限拒绝|权限失败/);
    assert.match(prompt, /不.*工具数量/);
});

test('连接凭据仅在标准输入 JSON 中出现一次，后续调用绑定导入连接', () => {
    const connection = { ApiBase: 'https://test.invalid', OsClient: '租户 中文', Token: 'session-fixture', Did: 'cli-fixture' };
    const prompt = buildAiConnectionPrompt(connection);
    assert.ok(prompt.includes(JSON.stringify(connection)));
    assert.equal(prompt.split(connection.Token).length - 1, 1);
    assert.match(prompt, /auth import --session-stdin/);
    assert.match(prompt, /导入.*mcpName/);
    assert.match(prompt, /ApiBase.*OsClient/);
    assert.doesNotMatch(prompt, /--token|--password/);
});

test('WorkBuddy 原生接入使用明确宿主和连接，CLI 成功不冒充原生注册', () => {
    const prompt = buildAiConnectionPrompt({ ApiBase: 'https://test.invalid', OsClient: 'fixture', Token: 'session-fixture' });
    assert.match(prompt, /microi ai init --host workbuddy --profile <mcpName>/);
    assert.match(prompt, /microi doctor --host workbuddy --profile <mcpName>/);
    assert.match(prompt, /原生.*尚未确认/);
    assert.match(prompt, /mcp-tool-list\.json.*缓存/);
    assert.match(prompt, /不存在.*信任|信任.*不存在/);
});
