import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const run = new (Object.getPrototypeOf(async function () {}).constructor)(
  'V8', readFileSync(new URL('./platform-mcp-conversation.js', import.meta.url), 'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');
const message = (overrides = {}) => ({
  Action: 'Append', ClientType: 'codex', ClientId: 'installation-a', SessionId: 'session-a',
  MessageId: 'message-a', TurnId: 'turn-a', Sequence: 1, Kind: 'user',
  Content: '完整问题\n代码、空格和 emoji 👩🏽‍💻 保留。', ...overrides,
});

function fixture() {
  const rows = new Map();
  const calls = [];
  const v8 = {
    Param: {}, CurrentUser: { Id: 'owner', Name: '开发者' }, OsClient: 'tenant-a', DbTrans: {},
    EncryptHelper: { Sha256Hex: hash },
    Db: { FromSql() { return { AddInParameter() { return this; },
      First: () => ({ Id: v8.CurrentUser.Id, State: 1, Level: v8.admin ? 9999 : 1, RoleIds: '["admin-role"]' }) }; } },
    FormEngine: {
      GetFormData(table, query) {
        calls.push(['get', table, query]);
        const found = rows.get(`${v8.OsClient}:${query.Id}`);
        return found ? { Code: 1, Data: found } : { Code: 2 };
      },
      AddFormData(table, value) {
        calls.push(['add', table, value]);
        const key = `${v8.OsClient}:${value.Id}`;
        if (rows.has(key)) return { Code: 0, Msg: 'duplicate' };
        rows.set(key, { ...value, CreateTime: new Date().toISOString() });
        return { Code: 1, Data: { Id: value.Id } };
      },
      GetTableData(table, query) {
        calls.push(['list', table, query]);
        if (table === 'sys_role') return { Code: 1, Data: v8.revokedRole ? [] : [{ Id: 'admin-role', Level: 9999 }] };
        let selected = [...rows.entries()].filter(([key]) => key.startsWith(`${v8.OsClient}:`))
          .map(([, value]) => value).filter(row => query._Where.every(([field, operator, value]) =>
            operator === 'Like' ? String(row[field]).includes(value)
              : operator === '>' ? row[field] > value : row[field] === value));
        selected.sort((left, right) => left.Id.localeCompare(right.Id));
        return { Code: 1, Data: selected.slice(0, query._PageSize), DataCount: selected.length };
      },
    },
  };
  return { v8, rows, calls, async call(param) { v8.Param = param; return run(v8); } };
}

test('完整原文与最终回答逐条保存，十轮二十条，重放不重复', async () => {
  const f = fixture();
  for (let turn = 1; turn <= 10; turn++) {
    for (const kind of ['user', 'assistant-final']) {
      const input = message({ MessageId: `${turn}-${kind}`, Sequence: turn * 2 + (kind === 'user' ? 0 : 1), Kind: kind });
      const first = await f.call(input);
      assert.equal(first.Code, 1);
      assert.equal((await f.call(input)).Data.Duplicate, true);
    }
  }
  assert.equal(f.rows.size, 20);
  const first = JSON.parse([...f.rows.values()][0].Content);
  assert.equal(first.Content, message().Content);
  assert.equal(first.UserId, 'owner');
  assert.equal(first.Source, 'ai-engine-workbench');
  assert.equal(first.Origin, 'mcp-client');
  assert.equal(first.Thinking, undefined);
  assert.equal(first.Actions, undefined);
});

test('相同内容的不同消息保留，复用MessageId改正文或阶段拒绝', async () => {
  const f = fixture();
  assert.equal((await f.call(message())).Code, 1);
  assert.equal((await f.call(message({ MessageId: 'another' }))).Code, 1);
  assert.equal((await f.call(message({ Content: '覆盖旧消息' }))).Code, 0);
  assert.equal((await f.call(message({ Kind: 'assistant-final' }))).Code, 0);
  assert.equal(f.rows.size, 2);
});

test('用户、租户、客户端安装和会话均隔离', async () => {
  const f = fixture();
  const ids = new Set();
  const append = async input => ids.add((await f.call(input)).Data.ConversationId);
  await append(message());
  await append(message({ ClientId: 'installation-b' }));
  await append(message({ ClientType: 'workbuddy' }));
  await append(message({ SessionId: 'session-b' }));
  f.v8.CurrentUser = { Id: 'other' };
  await append(message());
  f.v8.OsClient = 'tenant-b';
  await append(message());
  assert.equal(ids.size, 6);
});

test('身份参数、推理、工作过程与超限输入在写入前拒绝，不截断', async () => {
  const f = fixture();
  for (const overrides of [{ UserId: 'other' }, { OsClient: 'other' }, { Kind: 'analysis' },
    { Kind: 'commentary' }, { Thinking: 'private' }, { Content: '' },
    { Content: 'x'.repeat(1048577) }, { Sequence: 0 }, { ClientId: '../escape' }]) {
    assert.equal((await f.call(message(overrides))).Code, 0);
  }
  assert.equal(f.rows.size, 0);
  f.v8.CurrentUser = {};
  assert.equal((await f.call(message())).Code, 1001);
});

test('普通账号仅本人历史；团队读取须主库管理员，不能伪造Level', async () => {
  const f = fixture();
  const saved = await f.call(message());
  f.v8.CurrentUser = { Id: 'other', Level: 9999 };
  assert.equal((await f.call({ Action: 'Get', ConversationId: saved.Data.ConversationId })).Data.Records.length, 0);
  assert.equal((await f.call({ Action: 'List', Scope: 'team' })).Code, 0);
  assert.equal((await f.call({ Action: 'Get', OwnerUserId: 'owner', ConversationId: saved.Data.ConversationId })).Code, 0);
  f.v8.admin = true;
  const result = await f.call({ Action: 'Get', OwnerUserId: 'owner', ConversationId: saved.Data.ConversationId });
  assert.equal(result.Data.Records.length, 1);
  assert.equal((await f.call({ Action: 'List', Scope: 'team' })).Data.Conversations[0].UserId, 'owner');
  f.v8.revokedRole = true;
  assert.equal((await f.call({ Action: 'List', Scope: 'team' })).Code, 0);
});

test('恢复使用有界主键游标，不因同一时间或分页重复丢消息', async () => {
  const f = fixture();
  let conversation;
  for (let index = 0; index < 7; index++) {
    conversation = (await f.call(message({ MessageId: `m-${index}`, Sequence: index + 1 }))).Data.ConversationId;
  }
  let after = '', found = [];
  do {
    const response = await f.call({ Action: 'Get', ConversationId: conversation, AfterId: after, PageSize: 2 });
    assert.equal(response.Code, 1);
    found.push(...response.Data.Records);
    after = response.Data.NextCursor;
  } while (after);
  assert.equal(new Set(found.map(record => record.Id)).size, 7);
  assert.ok(f.calls.filter(call => call[0] === 'list').every(call => call[2]._SelectFields.length <= 5));
});

test('历史损坏和数据库失败不能返回成功，归档路径不调用模型或租户Hook', async () => {
  const f = fixture();
  assert.equal((await f.call({ Action: 'Capabilities' })).Data.Protocol, 'mcp-conversation/v1');
  await f.call(message());
  [...f.rows.values()][0].Content = '{}';
  assert.equal((await f.call(message())).Code, 0);
  f.v8.FormEngine.GetTableData = () => ({ Code: 0, Msg: 'offline' });
  assert.equal((await f.call({ Action: 'List' })).Code, 0);
});

test('后台队列的凭据变更保护在服务器验证，不会换账号归属旧正文', async () => {
  const f = fixture();
  f.v8.Header = { authorization: 'Bearer credential-a' };
  assert.equal((await f.call(message({ ExpectedCredentialHash: hash('credential-a') }))).Code, 1);
  f.v8.Header.authorization = 'Bearer credential-b';
  const result = await f.call(message({ MessageId: 'another', ExpectedCredentialHash: hash('credential-a') }));
  assert.equal(result.Code, 0);
  assert.equal(result.Data.ReasonCode, 'CREDENTIAL_BINDING_CHANGED');
  assert.equal(f.rows.size, 1);
});

test('接受正式运行时同租户传输字段，仍拒绝身份与租户替换', async () => {
  const f = fixture();
  assert.equal((await f.call(message({ OsClient: 'tenant-a', _InvokeType: 'Server',
    _HttpMethod: 'POST', _DeviceId: 'host-device', _RequestPath: '/apiengine/platform-mcp-conversation',
    _RequestHost: 'host', _RequestScheme: 'https', _RequestPathBase: '',
    _RawBody: '{"UserId":"forged","Kind":"analysis"}', _CurrentUser: { Id: 'forged' },
    _ContentType: 'application/json', TestParam1: 'legacy-small-debug-input' }))).Code, 1);
  assert.equal(JSON.parse([...f.rows.values()][0].Content).UserId, 'owner');
  assert.equal((await f.call(message({ OsClient: 'tenant-b', _InvokeType: 'Server' }))).Code, 0);
  assert.equal((await f.call(message({ _InvokeType: 'Trusted' }))).Code, 0);
  assert.equal((await f.call(message({ TestParam1: { Content: 'hidden-message' } }))).Code, 0);
  assert.equal((await f.call(message({ TestParam1: 'x'.repeat(201) }))).Code, 0);
});
