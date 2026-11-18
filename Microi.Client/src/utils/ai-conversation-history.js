export async function readAiHistoryPage(client, source, pageIndex = 1, conversationId = '') {
    const result = await client.PostAsync('/apiengine/platform-ai-runtime', {
        Action: conversationId ? 'GetConversationRecords' : 'ListConversationSummaries',
        Source: source, PageIndex: pageIndex, ...(conversationId ? { ConversationId: conversationId } : {})
    }, null, null, 'json');
    const body = result?.data?.Code !== undefined ? result.data : result;
    if (Number(body?.Code) !== 1) throw new Error(body?.Msg || '会话读取失败');
    return body.Data || {};
}

export async function readAiConversation(client, source, conversationId) {
    const records = new Map();
    let page = 1;
    while (page) {
        const data = await readAiHistoryPage(client, source, page, conversationId);
        for (const record of data.Records || []) records.set(record.__rowId || record.Id, record);
        if (!data.HasMore) break;
        const next = Number(data.NextPage);
        if (!Number.isInteger(next) || next <= page || next > 10000) throw new Error('会话分页无效，请重新打开');
        page = next;
    }
    return [...records.values()].sort((a, b) => a.Origin === 'mcp-client' && b.Origin === 'mcp-client'
        ? Number(a.Sequence || 0) - Number(b.Sequence || 0)
        : String(a.CreatedAt || '').localeCompare(String(b.CreatedAt || '')));
}

export async function readMcpHistoryPage(client, query = {}) {
    const safe = Object.fromEntries(['Scope', 'OwnerUserId', 'ConversationId', 'AfterId', 'PageSize']
        .filter(key => query[key] !== undefined).map(key => [key, query[key]]));
    const result = await client.PostAsync('/apiengine/platform-mcp-conversation', {
        Action: query.ConversationId ? 'Get' : 'List', ...safe
    }, null, null, 'json');
    const body = result?.data?.Code !== undefined ? result.data : result;
    if (Number(body?.Code) !== 1) throw new Error(body?.Msg || '客户端会话读取失败，请检查权限及AI助手应用版本');
    return { ...(body.Data || {}), NextPage: body.Data?.NextCursor || null };
}

export async function readMcpConversation(client, conversationId, ownerUserId) {
    const records = new Map(), cursors = new Set();
    let cursor = '';
    while (true) {
        const data = await readMcpHistoryPage(client, {
            ConversationId: conversationId, OwnerUserId: ownerUserId, ...(cursor ? { AfterId: cursor } : {})
        });
        for (const record of data.Records || []) records.set(record.__rowId || record.Id, record);
        if (!data.HasMore) break;
        if (!data.NextCursor || cursors.has(data.NextCursor)) throw new Error('客户端会话分页无效');
        cursor = data.NextCursor;
        cursors.add(cursor);
    }
    return [...records.values()].sort((left, right) => Number(left.Sequence) - Number(right.Sequence));
}
