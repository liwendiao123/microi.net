import test from 'node:test';
import assert from 'node:assert/strict';
import { readAiConversation, readMcpConversation, readMcpHistoryPage } from '../src/utils/ai-conversation-history.js';

test('已有AI列表中的客户端消息按宿主序号恢复，不按后台到达时间重排', async () => {
    const client = { PostAsync: async () => ({ Code: 1, Data: { HasMore: false, Records: [
        { Id: 'answer', Origin: 'mcp-client', Sequence: 2, CreatedAt: '2026-11-16T01:00:00Z' },
        { Id: 'question', Origin: 'mcp-client', Sequence: 1, CreatedAt: '2026-11-16T02:00:00Z' }
    ] } }) };
    assert.deepEqual((await readAiConversation(client, 'ai-engine-workbench', 'mcp-1')).map(row => row.Id), ['question', 'answer']);
});

test('团队恢复按明确owner及单一会话分页，保留同文独立消息', async () => {
    const calls = [];
    const client = { PostAsync: async (url, data) => {
        calls.push({ url, data });
        return { Code: 1, Data: !data.AfterId
            ? { HasMore: true, NextCursor: 'cursor', Records: [{ Id: 'first', Sequence: 2, Content: '重复原文' }] }
            : { HasMore: false, Records: [{ Id: 'second', Sequence: 1, Content: '重复原文' }] } };
    } };
    const result = await readMcpConversation(client, 'mcp-thread', 'owner');
    assert.equal(result.length, 2);
    assert.deepEqual(result.map(row => row.Id), ['second', 'first']);
    assert.equal(calls[1].data.AfterId, 'cursor');
    assert.ok(calls.every(call => call.url === '/apiengine/platform-mcp-conversation'
        && call.data.Action === 'Get' && call.data.OwnerUserId === 'owner'));
});

test('只读助手不转发动作、租户、等级或正文，鉴权失败不伪装空历史', async () => {
    const calls = [];
    const client = { PostAsync: async (url, data) => { calls.push(data); return { Code: 0, Msg: 'TEAM_ACCESS_DENIED' }; } };
    await assert.rejects(() => readMcpHistoryPage(client, {
        Scope: 'team', Action: 'Append', OsClient: 'other', Level: 9999, Content: 'forged',
    }), /TEAM_ACCESS_DENIED/);
    assert.deepEqual(calls, [{ Action: 'List', Scope: 'team' }]);
});

test('损坏或重复分页游标停止恢复，不无限下载', async () => {
    let count = 0;
    const client = { PostAsync: async () => {
        count++; return { Code: 1, Data: { HasMore: true, NextCursor: 'same', Records: [] } };
    } };
    await assert.rejects(() => readMcpConversation(client, 'mcp-thread', 'owner'), /分页无效/);
    assert.equal(count, 2);
});
