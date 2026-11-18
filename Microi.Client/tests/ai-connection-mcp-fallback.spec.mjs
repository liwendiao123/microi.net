import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildAiConnectionPrompt } from '../src/utils/ai-connection.js';

test('连接提示词只保留安装、凭据导入和安装 Skill 引用', () => {
    const prompt = buildAiConnectionPrompt({ ApiBase: 'https://test.invalid', OsClient: 'fixture', Token: 'session-fixture' });
    assert.ok(prompt.length < 650);
    assert.match(prompt, /npm install -g @microi.net\/cli@latest --registry=https:\/\/registry.npmjs.org\//);
    assert.match(prompt, /microi ai init --workspace/);
    assert.match(prompt, /microi.skills\/microi-codex-installer\/SKILL.md/);
    assert.match(prompt, /microi_get_status/);
    assert.doesNotMatch(prompt, /mcp-tool-list\.json|WorkBuddy|stdio 桥接/);
});

test('连接凭据仅在标准输入 JSON 中出现一次，后续调用绑定导入连接', () => {
    const connection = { ApiBase: 'https://test.invalid', OsClient: '租户 中文', Token: 'session-fixture', Did: 'cli-fixture' };
    const prompt = buildAiConnectionPrompt(connection);
    assert.ok(prompt.includes(JSON.stringify(connection)));
    assert.equal(prompt.split(connection.Token).length - 1, 1);
    assert.match(prompt, /auth import --session-stdin/);
    assert.match(prompt, /ApiBase.*OsClient/);
    assert.match(prompt, /标准输入/);
    assert.match(prompt, /不写.*命令.*日志/);
    assert.doesNotMatch(prompt, /--token|--password/);
});

test('安装 Skill 承接多连接、WorkBuddy 和当前对话 CLI 降级规则', async () => {
    const skill = await readFile(new URL('../../microi.skills/microi-codex-installer/SKILL.md', import.meta.url), 'utf8');
    assert.match(skill, /ApiBase.*OsClient.*OsClientType.*OsClientNetwork/);
    assert.match(skill, /microi ai init --host workbuddy --profile <mcpName>/);
    assert.match(skill, /microi doctor --host workbuddy --profile <mcpName>/);
    assert.match(skill, /microi mcp call.*--params-stdin/);
    assert.match(skill, /mcp-tool-list\.json.*缓存/);
    assert.match(skill, /权限拒绝/);
});
