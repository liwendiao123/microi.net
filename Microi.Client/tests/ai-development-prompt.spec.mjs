import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { AI_DEVELOPMENT_PROMPT } from '../src/utils/ai-connection.js';

test('前端和官网使用同一简短提示词，完整要求由总控 Skill 承接', async () => {
    const doc = await readFile(new URL('../../microi.doc/docs/doc/v8-engine/ai-apiengine.md', import.meta.url), 'utf8');
    const prompt = doc.match(/::: tip AI开发推荐提示词\r?\n([\s\S]*?)\r?\n:::/)?.[1];
    assert.equal(AI_DEVELOPMENT_PROMPT, prompt?.replaceAll('\r\n', '\n'));
    const summary = doc.slice(doc.indexOf('| 条目 | Skills 默认执行的要求 |'), doc.indexOf('前端“开发工具 MCP 连接”'));
    const numbers = [...summary.matchAll(/^\| (\d+) \|/gm)].map(match => Number(match[1]));
    assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.ok(AI_DEVELOPMENT_PROMPT.length < 250);
    assert.match(AI_DEVELOPMENT_PROMPT, /microi.skills\/microi-system-delivery\/SKILL.md/);
    assert.match(AI_DEVELOPMENT_PROMPT, /指定开发租户.*验收数据/);
    const skill = await readFile(new URL('../../microi.skills/microi-system-delivery/SKILL.md', import.meta.url), 'utf8');
    const checklist = await readFile(new URL('../../microi.skills/microi-system-delivery/references/progressive-01-标准工作流.md', import.meta.url), 'utf8');
    assert.match(skill, /完整系统开发默认交付清单/);
    assert.match(checklist, /老板经营.*领导管理报表/);
    assert.match(checklist, /原菜单.*预览/);
    assert.match(checklist, /预览可见不代表交付完成|展示预览不能冒充最终完成/);
});
