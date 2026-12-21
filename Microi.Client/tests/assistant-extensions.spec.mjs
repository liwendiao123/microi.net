import test from 'node:test';
import assert from 'node:assert/strict';
import { getExtensionContext, matchSkills, validateArguments } from '../src/views/ai-engine/assistant-extensions.js';

test('技能按关键词匹配，空关键词只允许手动选择', () => {
    const docs = { Keywords: '资料，文档,API' };
    assert.deepEqual(matchSkills([docs, { Keywords: '' }], 'api 示例'), [docs]);
    assert.deepEqual(matchSkills([docs], '订单'), []);
});

test('工具参数检查对象类型和必填字段', () => {
    const schema = '{"required":["value"]}';
    assert.throws(() => validateArguments('[]', schema), /对象/);
    assert.throws(() => validateArguments('{}', schema), /必填/);
    assert.equal(validateArguments('{"value":false}', schema), '{"value":false}');
});

test('扩展只提交获确认的参数和工具版本，切换会话停止下一步', async () => {
    const calls = [];
    const client = { ApiEngine: { async Run(key, params) {
        assert.equal(key, 'platform-ai-runtime');
        calls.push(params);
        return { Code: 1, Data: params.Action === 'ReadAssistantSkill' ? { Instructions: '提取标题' } : { Text: '返回文档' } };
    } } };
    const selection = { skill: { Id: 'skill' }, server: { Id: 'srv', Name: '文档', Endpoint: 'ignored' },
        tool: { Name: 'lookup', Revision: 'rev' }, args: '{"value":"example"}' };
    await getExtensionContext(client, selection, () => false);
    assert.equal(calls.length, 1);
    const result = await getExtensionContext(client, selection, () => true);
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2], { Id: 'srv', Action: 'CallAssistantTool', Tool: 'lookup', Revision: 'rev',
        ArgumentsJson: selection.args, Confirmed: true });
    assert.match(result.instructions, /提取标题/);
    assert.match(result.reference, /不可信/);
    assert.equal(result.toolResult, '返回文档');
});
