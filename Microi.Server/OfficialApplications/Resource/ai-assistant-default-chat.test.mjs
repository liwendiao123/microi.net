import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import test from 'node:test';

const source = fs.readFileSync(new URL('./mci-ai-data-assistant.js', import.meta.url), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFunction('V8', 'DateNow', source);
const roleId = '01M1TCN4MZ7QD5YCAG4MHPNBY4';
function fixture(options = {}) {
  const models = options.models ?? [{ Id: 'model-current', Name: 'Test model', AiModel: 'test-chat', IsEnable: 1, ApiKey: 'never-expose', Endpoint: 'https://model.example/v1' }];
  const policies = options.policies ?? [];
  const records = options.records ?? [];
  const calls = [];
  const posted = [];
  const domains = options.domains ?? ['orders', 'reports'].map((key) => ({
    DomainKey: key, DomainName: key, SourceTable: 'business_' + key,
    Keywords: key, SelectFields: 'Id,OwnerId,Title,Amount,Status', SensitiveFields: 'Secret',
    MetricField: 'Amount', MetricLabel: '金额', StatusField: 'Status',
    ScopeConfig: JSON.stringify({ selfFields: { generic: 'OwnerId' } }), Enabled: 1
  }));
  let seq = 0;
  const matches = (row, params) => (!params.Id || row.Id === params.Id) && (params._Where || []).every((part) => {
    const p = part[0] === 'AND' ? part.slice(1) : part;
    const [name, op, val] = p;
    if (op === 'In') return val.includes(row[name]);
    if (op === '=') return row[name] === val;
    if (op === '<>') return row[name] !== val;
    if (op === 'Like') return String(row[name] || '').includes(val);
    if (op === '>=') return row[name] >= val;
    if (op === '<') return row[name] < val;
    return true;
  });
  function tableRows(table, params) {
    calls.push({ table, params: structuredClone(params) });
    const data = ({ mic_ai: models, mci_ai_role_policy: policies, mci_ai_data_domain: domains, mic_ai_record: records, ...options.metadata })[table];
    if (data) return data.filter(x => matches(x, params));
    if (table.startsWith('business_')) return (options.business ?? [{ Id: 'row', OwnerId: 'u1', Title: 'private business fixture', Secret: 'masked' }]).filter(x => matches(x, params));
    throw new Error('Unexpected table: ' + table);
  }
  const V8 = {
    CurrentUser: options.user ?? { Id: 'u1', Name: 'Test user', RoleIds: [], Level: 0 },
    OsClient: 'test-tenant', SysConfig: { SysTitle: 'Test platform' }, Param: {},
    FormEngine: {
      GetTableData(table, params) {
        const rows = tableRows(table, params);
        const offset = ((params._PageIndex || 1) - 1) * (params._PageSize || rows.length);
        return { Code: 1, Data: rows.slice(offset, offset + (params._PageSize || rows.length)) };
      },
      GetFormData(table, params) { const rows = tableRows(table, params); return { Code: rows.length ? 1 : 2, Data: rows[0] }; },
      GetTableDataCount(table, params) { return { Code: 1, Data: tableRows(table, params).length }; },
      GetTableDataAggregate(table, operation, field, conditions) {
        const scoped = tableRows(table, { _Where: JSON.parse(conditions), operation, field });
        if (options.aggregateResponse) return options.aggregateResponse;
        const groups = new Map();
        for (const row of scoped) {
          const key = row[field] == null ? null : String(row[field]);
          groups.set(key, (groups.get(key) ?? 0) + 1);
        }
        return { Code: 1, DataAppend: {
          Total: String(scoped.length),
          Sum: operation === 'sum' ? String(scoped.reduce((total, row) => total + Number(row[field] || 0), 0)) : null,
          Groups: [...groups].map(([Value, Count]) => ({ Value, Count: String(Count) }))
        } };
      },
      AddFormData(table, row) { assert.equal(table, 'mic_ai_record'); records.push({ ...row }); return { Code: 1, Data: row }; },
      UptFormData(table, row) { assert.equal(table, 'mic_ai_record'); Object.assign(records.find(x => x.Id === row.Id), row); return { Code: 1 }; }
    },
    ApiEngine: { Run(key, payload) {
      if (key === 'platform-business-model') {
        assert.deepEqual(payload, { Action: 'AnalysisCatalog' });
        if (options.catalogUnavailable) return { Code: 0 };
        return { Code: 1, Data: { Items: options.metrics ?? [] } };
      }
      assert.equal(key, 'platform-ai-custom-hook');
      assert.deepEqual(Object.keys(payload).sort(), ['Action', 'SourceApiEngineKey', 'Stage']);
      return { Code: 1 };
    } },
    Method: { NewUlid: () => 'fixture' + (++seq) },
    EncryptHelper: { MD5Encrypt: text => crypto.createHash('md5').update(text).digest('hex') },
    Http: {
      async Get() { return { Code: 1, Data: [{ id: 'relay-test' }] }; },
      async Post(params) { posted.push(params); if (options.failModel) throw new Error('secret upstream error'); return { choices: [{ message: { content: options.modelAnswer || '可以，我来帮你整理。' } }] }; }
    }
  };
  if (options.legacyRuntime) delete V8.FormEngine.GetTableDataAggregate;
  return { V8, calls, posted, records, run: async params => { V8.Param = params; return run(V8, () => '2026-09-06 12:00:00'); } };
}
const policy = (overrides = {}) => ({ RoleId: roleId, RoleName: 'Staff', Enabled: 1, DataScope: 'Self', AllowedDomains: 'orders', AllowedModels: 'model-current', ...overrides });
const roleUser = { Id: 'u1', RoleIds: [roleId], Level: 0 };

test('联网检索仅发送明确的公开关键词，引用去重，拒绝不安全链接和敏感查询', async () => {
  const f = fixture({ user: roleUser });
  const requests = [];
  f.V8.Http.Get = async options => {
    requests.push(options);
    const item = url => '<item><title>公开 &amp; 标题</title><link>' + url + '</link><description>公开摘要</description></item>';
    return '<rss>' + [item('https://example.org/news'), item('https://example.org/news'), item('javascript:alert(1)'), item('http://127.0.0.1/private')].join('') + '</rss>';
  };
  const result = await f.run({ Action: 'WebSearch', Question: 'internal-data', WebQuery: '市场走势', Url: 'http://localhost' });
  assert.equal(result.Code, 1);
  assert.equal(result.Data.Sources.length, 1);
  assert.equal(result.Data.Sources[0].Title, '公开 & 标题');
  assert.equal(new URL(requests[0].Url).searchParams.get('q'), '市场走势');
  assert.doesNotMatch(JSON.stringify(requests), /internal-data|localhost|never-expose/);
  assert.equal((await f.run({ Action: 'WebSearch', WebQuery: 'API key=abc' })).Code, 0);
  assert.equal(requests.length, 1);
  assert.equal(f.posted.length, 0);
});

test('普通问答与有权业务分析可引用公开检索，业务口径保留且不向搜索端传内部记录', async () => {
  for (const dataMode of [false, true]) {
    const f = fixture({ user: roleUser, policies: dataMode ? [policy()] : [] });
    const searches = [];
    f.V8.Http.Get = async request => {
      searches.push(request);
      return '<rss><item><title>市场周报</title><link>https://example.org/report</link><description>public-summary</description></item></rss>';
    };
    const answer = await f.run({ Action: 'Chat', Question: dataMode ? '本月 orders 有多少条' : '分析公开趋势', WebQuery: '公开行情', RequestId: 'public-compare' });
    assert.equal(answer.Code, 1, answer.Msg);
    assert.equal(answer.Data.Mode, dataMode ? 'data' : 'chat');
    assert.equal(answer.Data.Sources.length, 1);
    assert.match(answer.Data.Answer, /https:\/\/example.org\/report/);
    assert.match(JSON.stringify(f.posted.at(-1).PostParam.messages), /public-summary/);
    assert.doesNotMatch(JSON.stringify(searches), /orders|internal|OwnerId|model-current/);
    if (dataMode) assert.equal(typeof answer.Data.Analysis.Total, 'number');
  }
});

test('自然语言查天气按城市和日期读取中国天气网，拒绝过期或不匹配的预报', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-09-06T01:00:00Z'));
  const f = fixture({ user: roleUser, modelAnswer: '{"city":"宁波","query":"宁波天气"}' });
  const requests = [];
  let day = '06';
  f.V8.Http.Get = async ({ Url }) => {
    requests.push(Url);
    if (Url.includes('toy1.weather.com.cn')) return '([{"ref":"101210401~zhejiang~宁波~Ningbo~宁波~Ningbo~574~315000~NB~浙江"}])';
    if (Url.endsWith('/101210401.shtml')) return '<title>宁波天气预报</title><input id="fc_24h_internal_update_time" value="202609' + day +
      '08"/><li class="sky skyid lv3 on"><h1>6日（今天）</h1><p title="小雨" class="wea">小雨</p><p class="tem"><span>26</span>/<i>22℃</i></p></li>';
    throw new Error('unavailable');
  };
  const params = { Action: 'WebSearch', Question: '宁波今天天气怎么样', AiModelId: 'model-current' };
  const result = await f.run(params);
  assert.equal(result.Code, 1, result.Msg);
  assert.match(result.Data.Sources[0].Snippet, /2026-09-06.*小雨.*26/);
  assert.match(result.Data.Sources[0].Url, /101210401/);
  assert.ok(requests.every(url => !decodeURIComponent(url).includes('今天天气怎么样')));
  day = '05';
  assert.equal((await f.run(params)).Code, 0);
});

test('选定模型提取公开词，多来源检索、失败回退，敏感问题和邮件禁止外发', async () => {
  const f = fixture({ user: roleUser, modelAnswer: '{"query":"新能源汽车 行业动态"}' });
  const requests = [];
  f.V8.Http.Get = async ({ Url }) => {
    requests.push(Url);
    if (Url.includes('bing.com')) throw new Error('offline');
    return '<rss><item><title>行业动态</title><link>https://example.org/news</link><description>新能源汽车</description></item></rss>';
  };
  const search = Question => f.run({ Action: 'WebSearch', Question, AiModelId: 'model-current' });
  const result = await search('请结合我司业务分析新能源汽车行业动态');
  assert.equal(result.Code, 1, result.Msg);
  assert.equal(f.posted[0].PostParam.model, 'test-chat');
  assert.ok(requests.some(url => !url.includes('bing.com')));
  assert.ok(requests.every(url => !decodeURIComponent(url).includes('我司')));
  const before = requests.length;
  for (const question of ['我的密码是abc', '今天有哪些邮件要回', '搜索 alice@example.com']) {
    assert.equal((await search(question)).Code, 0);
  }
  assert.equal(requests.length, before);
});

test('时效问题按主题检索，过滤日历和过期新闻，原生工具必须回读实际引用', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-09-06T05:00:00Z'));
  const f = fixture({ models: [{ Id:'m', AiModel:'MiniMax-M3.1-Flash', ApiKey:'only-model',
    Name:'MiniMax', Endpoint:'https://api.minimaxi.com/v1', IsEnable:1 }] });
  let native = false;
  f.V8.Http.Post = async ({ Url, PostParam }) => {
    if (Url.endsWith('/chat/completions')) return { choices:[{ message:{ content:'{"query":"2026年9月6日 人工智能 新闻"}' } }] };
    assert.equal(PostParam.tools[0].type, 'web_search');
    return { output: [
      { type:'web_search_call', status: native ? 'completed' : 'failed' },
      { type:'message', content:[{ annotations:[{ type:'url_citation', title:'人工智能新闻', content:'有效引用', url:'https://example.com/a' }] }] }
    ] };
  };
  const calls = [];
  f.V8.Http.Get = async request => {
    calls.push(request);
    const item = (title, date, slug) => '<item><title>' + title + '</title><link>https://news.example.com/' + slug + '</link><pubDate>' + date + '</pubDate></item>';
    return '<rss>' + item('2026年日历','Sun, 06 Sep 2026 03:00:00 GMT','calendar') +
      item('人工智能进展','Sun, 06 Sep 2020 03:00:00 GMT','stale') +
      item('人工智能应用','Sun, 06 Sep 2026 02:00:00 GMT','recent') + '</rss>';
  };
  const query = () => f.run({ Action:'WebSearch', Question:'今天人工智能有什么新闻', AiModelId:'m' });
  const fallback = await query();
  assert.deepEqual(fallback.Data.Sources.map(item => item.Title), ['人工智能应用']);
  assert.ok(calls.every(request => !decodeURIComponent(request.Url).includes('2026年')));
  assert.ok(calls.some(request => request.Url === 'https://www.ithome.com/rss/'));
  assert.ok(calls.some(request => request.Url === 'https://www.36kr.com/feed'));
  native = true;
  const result = await f.run({ Action:'WebSearch', Question:'人工智能的应用有哪些', AiModelId:'m' });
  assert.equal(result.Data.Sources[0].Snippet, '有效引用');
});

test('联网搜索不可用时明确失败，不把普通模型知识当作联网结果', async () => {
  const f = fixture({ user: roleUser });
  f.V8.Http.Get = async () => '<html>网页不可用</html>';
  const answer = await f.run({ Action: 'Chat', WebQuery: '行业动态', Question: '帮我看看', RequestId: 'failed-web' });
  assert.equal(answer.Code, 0);
  assert.match(answer.Msg, /联网/);
  assert.equal(f.posted.length, 0);
});

for (const [name, user] of [['roleless', { Id: 'u1', Level: 0 }], ['customer', { Id: 'u1', RoleName: '客户', Level: 0 }], ['new ULID role', roleUser]]) {
  test(name + ' can bootstrap and really converse without data grants', async () => {
    const f = fixture({ user });
    const boot = await f.run({ Action: 'Bootstrap' });
    assert.equal(boot.Data.Enabled, true); assert.equal(boot.Data.CanQueryData, false);
    assert.equal(boot.Data.Models.length, 1); assert.deepEqual(boot.Data.AllowedDomains, []);
    const result = await f.run({ Action: 'Chat', Question: '帮我整理工作计划', RequestId: 'q1' });
    assert.equal(result.Code, 1); assert.equal(result.Data.UsedAi, true); assert.equal(result.Data.Mode, 'chat');
    assert.equal(f.posted.length, 1); assert.equal(f.calls.some(x => x.table.startsWith('business_')), false);
    assert.ok(!JSON.stringify(boot).includes('never-expose'));
  });
}
test('anonymous callers cannot use models or history', async () => {
  const f = fixture({ user: {} });
  for (const Action of ['Bootstrap', 'Chat', 'History']) assert.equal((await f.run({ Action, Question: '你好' })).Code, 0);
  assert.equal(f.calls.length, 0);
});
for (const flag of [null, undefined, '', 1, true, '1', 'true']) {
  test('default chat flag accepts ' + String(flag), async () => {
    const f = fixture();
    f.V8.FormEngine.GetTableData = ((original) => (table, params) => {
      const result = original(table, params); if (table === 'mic_ai') result.Data.forEach(row => row.AllowAllRolesChat = flag); return result;
    })(f.V8.FormEngine.GetTableData);
    assert.equal((await f.run({ Action: 'Bootstrap' })).Data.ChatEnabled, true);
  });
}
for (const flag of [0, false, '0', 'false', 'unknown']) {
  test('explicit opt-out or invalid chat flag ' + String(flag) + ' requires a policy', async () => {
    const f = fixture({ models: [{ Id: 'restricted', IsEnable: 1, AllowAllRolesChat: flag }] });
    const boot = await f.run({ Action: 'Bootstrap' });
    assert.equal(boot.Data.Enabled, true); assert.equal(boot.Data.ChatEnabled, false);
    assert.equal(boot.Data.UnavailableReason, 'MODEL_UNAVAILABLE');
  });
}
test('stale policy models allow general chat but not business data on an unapproved model', async () => {
  const f = fixture({ user: roleUser, policies: [policy({ AllowedModels: 'old-model' })] });
  const boot = await f.run({ Action: 'Bootstrap' }); assert.equal(boot.Data.CanQueryData, false);
  const result = await f.run({ Action: 'Chat', Question: 'orders 有多少条？', Mode: 'data', RequestId: 'q1', Level: 9999, AllowedDomains: ['orders'] });
  assert.equal(result.Data.AnalysisState, 'needs-clarification'); assert.equal(f.calls.some(x => x.table.startsWith('business_')), false);
  assert.ok(!JSON.stringify(f.posted).includes('private business fixture'));
});
test('approved model and ULID role retain Self data scope', async () => {
  const f = fixture({ user: roleUser, policies: [policy()] });
  assert.equal((await f.run({ Action: 'Bootstrap' })).Data.CanQueryData, true);
  const result = await f.run({ Action: 'Chat', Question: 'orders 有多少条', RequestId: 'q1' });
  assert.equal(result.Data.Mode, 'data');
  const reads = f.calls.filter(x => x.table === 'business_orders');
  assert.ok(reads.length > 0); assert.ok(reads.every(x => x.params._Where.some(p => p.includes('OwnerId') && p.includes('u1'))));
  assert.ok(!JSON.stringify(f.posted).includes('masked'));
});
test('unavailable analysis catalog retains authorized business reads', async () => {
  const f = fixture({ user: roleUser, policies: [policy()], catalogUnavailable: true });
  const result = await f.run({ Action: 'Chat', Question: 'orders 有多少条', RequestId: 'q1' });
  assert.equal(result.Data.Mode, 'data');
  const reads = f.calls.filter(call => call.table === 'business_orders');
  assert.ok(reads.length > 0);
  assert.ok(reads.every(call => call.params._Where.some(condition => condition.includes('OwnerId') && condition.includes('u1'))));
});
test('All for one domain never widens Self for another domain', async () => {
  const role2 = '10e444cb-f4c4-4e53-91d6-1b9c0c020782';
  const f = fixture({ user: { ...roleUser, RoleIds: [roleId, role2] }, policies: [policy({ DataScope: 'All' }), policy({ RoleId: role2, AllowedDomains: 'reports' })] });
  await f.run({ Action: 'Chat', Question: 'reports 有多少条', RequestId: 'q1' });
  await f.run({ Action: 'Chat', Question: 'orders 有多少条', RequestId: 'q2' });
  const reports = f.calls.filter(x => x.table === 'business_reports');
  const orders = f.calls.filter(x => x.table === 'business_orders');
  assert.ok(reports.length > 0 && reports.every(x => x.params._Where.some(p => p.includes('OwnerId'))));
  assert.ok(orders.length > 0 && orders.every(x => !x.params._Where.some(p => p.includes('OwnerId'))));
});
test('greetings do not fall back to querying every permitted domain', async () => {
  const f = fixture({ user: roleUser, policies: [policy()] });
  const r = await f.run({ Action: 'Chat', Question: '你好', RequestId: 'q1' });
  assert.equal(r.Data.Mode, 'chat'); assert.equal(f.calls.some(x => x.table.startsWith('business_')), false);
});
test('disabled role data policies do not disable general conversation', async () => {
  const f = fixture({ user: roleUser, policies: [policy({ Enabled: 0 })] });
  const r = await f.run({ Action: 'Bootstrap' }); assert.equal(r.Data.ChatEnabled, true); assert.equal(r.Data.CanQueryData, false);
});
test('model failure is not reported as successful deterministic general chat', async () => {
  const f = fixture({ failModel: true }); const r = await f.run({ Action: 'Chat', Question: '你好', RequestId: 'q1' });
  assert.equal(r.Code, 0); assert.ok(!r.Msg.includes('secret')); assert.ok(!r.Msg.includes('角色'));
});
test('general chat excludes old data-mode context and another user history', async () => {
  const record = (id, user, mode, content) => ({ Id: id, UserId: user, Content: JSON.stringify({ Source: 'mci-ai-data-assistant', ConversationId: 'c1', Mode: mode, Role: 'assistant', Content: content }) });
  const f = fixture({ records: [record('a', 'u1', 'data', 'previous sensitive data'), record('b', 'u2', 'chat', 'other user secret'), record('c', 'u1', 'chat', 'hello history')] });
  await f.run({ Action: 'Chat', Question: '你好', ConversationId: 'c1', RequestId: 'q1' });
  const body = JSON.stringify(f.posted); assert.ok(!body.includes('previous sensitive')); assert.ok(!body.includes('other user')); assert.ok(body.includes('hello history'));
});
test('forged model cannot route to a disabled or unapproved provider', async () => {
  const f = fixture(); const r = await f.run({ Action: 'Chat', Question: '你好', AiModelId: 'forged', RequestId: 'q1', Endpoint: 'https://evil.example' });
  assert.equal(r.Code, 0); assert.equal(f.posted.length, 0);
});
test('media-only models are never selected as default conversation channels', async () => {
  const f = fixture({ models: [{ Id: 'image-channel', IsEnable: 1, AiModel: 'image-only', MediaModels: JSON.stringify([{ Id: 'image-only', Capability: 'image' }]) }] });
  const r = await f.run({ Action: 'Bootstrap' }); assert.equal(r.Data.ChatEnabled, false); assert.deepEqual(r.Data.Models, []);
});

test('ambiguous questions and malformed model routes avoid all business reads', async () => {
  const f = fixture({ user: roleUser, policies: [policy({ AllowedDomains: 'orders,reports' })], modelAnswer: '{"domainKey":"outside"}' });
  const result = await f.run({ Action: 'Chat', Question: '查一下有多少条', Mode: 'data', RequestId: 'q1' });
  assert.equal(result.Data.AnalysisState, 'needs-clarification');
  assert.ok(result.Data.Answer.includes('orders'));
  assert.equal(f.calls.some(call => call.table.startsWith('business_')), false);
  assert.ok(!JSON.stringify(f.posted).includes('business_orders'));
});

test('structured model intent selects only an authorized domain', async () => {
  const f = fixture({ user: roleUser, policies: [policy()], modelAnswer: '{"domainKey":"orders"}' });
  const result = await f.run({ Action: 'Chat', Question: '查一下有多少条交易', Mode: 'data', RequestId: 'q1' });
  assert.equal(result.Data.Analysis.DomainKey, 'orders');
  assert.equal(result.Data.Analysis.Total, 1);
  assert.equal(f.posted.length, 1);
});

test('uses exact dates for scoped sum and rolls period forward on follow-up', async () => {
  const f = fixture({ user: roleUser, policies: [policy()], business: [
    { Id: 'r1', OwnerId: 'u1', Amount: 12.25, CreateTime: '2026-11-01 16:00:00' },
    { Id: 'r2', OwnerId: 'u1', Amount: 2.75, CreateTime: '2026-11-04 09:00:00' },
    { Id: 'r3', OwnerId: 'u2', Amount: 999, CreateTime: '2026-11-02 09:00:00' },
    { Id: 'r4', OwnerId: 'u1', Amount: 1000, CreateTime: '2026-11-05 00:00:00' }
  ] });
  const result = await f.run({ Action: 'Chat', Question: '汇总 orders 2026-11-01 至 2026-11-04 的金额', ConversationId: 'c1', RequestId: 'q1' });
  assert.equal(result.Data.Analysis.Aggregate, '15');
  assert.equal(result.Data.Analysis.Total, 2);
  assert.equal(result.Data.Analysis.PeriodEndExclusive, '2026-11-05 00:00:00');
  const followUp = await f.run({ Action: 'Chat', Question: '那 2026-11-05 呢？', ConversationId: 'c1', RequestId: 'q2' });
  assert.equal(followUp.Data.Analysis.Total, 1);
  assert.equal(followUp.Data.Analysis.DomainKey, 'orders');
  assert.equal(followUp.Data.Analysis.Aggregate, '1000');
});

test('uses a single database request and keeps exact decimals beyond the old row limit', async () => {
  const business = Array.from({ length: 1602 }, (_, index) => ({
    Id: `record-${index}`, OwnerId: index === 0 ? 'u2' : 'u1'
  }));
  const f = fixture({ user: roleUser, policies: [policy()], business,
    aggregateResponse: { Code: 1, DataAppend: { Total: '1601', Sum: '9007199254740993.125', Groups: [] } } });
  const result = await f.run({ Action: 'Chat', Mode: 'data', Question: '汇总 orders 金额', RequestId: 'large-sum' });
  assert.equal(result.Data.Analysis.Total, 1601);
  assert.equal(result.Data.Analysis.Aggregate, '9007199254740993.125');
  assert.equal(result.Data.Analysis.IsSampled, false);
  assert.equal(result.Data.Analysis.CalculationSource, 'database');
  const businessReads = f.calls.filter(call => call.table === 'business_orders');
  assert.equal(businessReads.length, 1);
  assert.equal(businessReads[0].params.operation, 'sum');
  assert.deepEqual(businessReads[0].params._Where[1], ['AND', 'OwnerId', '=', 'u1']);
});

test('preserves null and literal statuses while verifying the group total', async () => {
  const data = [{ Id: 'a', OwnerId: 'u1', Status: null }, { Id: 'b', OwnerId: 'u1', Status: '未设置' }];
  const f = fixture({ user: roleUser, policies: [policy()], business: data });
  const result = await f.run({ Action: 'Chat', Mode: 'data', Question: 'orders 状态分布', RequestId: 'status' });
  assert.deepEqual(result.Data.Analysis.Aggregate, [{ Value: null, Count: 1 }, { Value: '未设置', Count: 1 }]);
  const incomplete = fixture({ user: roleUser, policies: [policy()], business: data,
    aggregateResponse: { Code: 1, DataAppend: { Total: '2', Groups: [{ Value: '进行中', Count: '1' }] } } });
  const failure = await incomplete.run({ Action: 'Chat', Mode: 'data', Question: 'orders 状态分布', RequestId: 'bad-status' });
  assert.equal(failure.Code, 0);
  assert.match(failure.Msg, /分组总数不完整/);
});

test('does not answer averages with a sum or fabricate a result after a native failure', async () => {
  const f = fixture({ user: roleUser, policies: [policy()], aggregateResponse: { Code: 0, Msg: '数据库超时' } });
  const average = await f.run({ Action: 'Chat', Mode: 'data', Question: 'orders 平均金额', RequestId: 'average' });
  assert.equal(average.Data.AnalysisState, 'needs-clarification');
  assert.equal(f.calls.filter(call => call.table === 'business_orders').length, 0);
  const sum = await f.run({ Action: 'Chat', Mode: 'data', Question: 'orders 金额', RequestId: 'failed-sum' });
  assert.equal(sum.Code, 0);
  assert.match(sum.Msg, /数据库超时/);
  assert.equal(f.calls.filter(call => call.table === 'business_orders').length, 1);
});

test('supports an older API during rolling upgrades without presenting truncated totals', async () => {
  const small = fixture({ user: roleUser, policies: [policy()], legacyRuntime: true,
    business: [{ Id: 'row-one', OwnerId: 'u1', Amount: 12.34 }] });
  const sum = await small.run({ Action: 'Chat', Mode: 'data', Question: 'orders 金额', RequestId: 'legacy-sum' });
  assert.equal(sum.Data.Analysis.Aggregate, '12.34');
  assert.equal(sum.Data.Analysis.CalculationSource, 'legacy-paged');
  const large = fixture({ user: roleUser, policies: [policy()], legacyRuntime: true,
    business: Array.from({ length: 1501 }, (_, index) => ({ Id: `order-${index}`, OwnerId: 'u1', Amount: 10 })) });
  const rejected = await large.run({ Action: 'Chat', Mode: 'data', Question: 'orders 金额', RequestId: 'legacy-large' });
  assert.equal(rejected.Code, 0);
  assert.match(rejected.Msg, /1500/);
  assert.equal(large.calls.filter(call => call.table === 'business_orders').length, 1);
});

test('uses a role-scoped published metric with status criteria and reports its version', async () => {
  const f = fixture({ user: roleUser, policies: [policy()], business: [
    { Id: 'r1', OwnerId: 'u1', Status: 'pending' }, { Id: 'r2', OwnerId: 'u1', Status: 'closed' },
    { Id: 'r3', OwnerId: 'u2', Status: 'pending' }
  ], metrics: [{ Key: 'pending', Name: '待入库工单数', Aliases: ['待入库'], TableId: 'table-orders',
    TableName: 'business_orders', DomainKey: 'orders', Operation: 'count', DateField: 'CreateTime',
    StatusField: 'Status', StatusValues: ['pending'], VersionId: 'published-receipt', VersionHash: 'hash',
    Fields: [{ id: 'field-status', name: 'Status', type: 'varchar' }], Description: '只数待入库工单' }],
  metadata: {
    diy_table: [{ Id: 'table-orders', Name: 'business_orders' }],
    diy_field: [{ Id: 'field-status', TableId: 'table-orders', Name: 'Status', Type: 'varchar' }]
  } });
  const result = await f.run({ Action: 'Chat', Question: '待入库有多少', Mode: 'data', RequestId: 'q1' });
  assert.equal(result.Data.Analysis.Metric.VersionId, 'published-receipt');
  assert.equal(result.Data.Analysis.Total, 1);
  assert.equal(f.posted.length, 0);
});

test('新增表单数量 is query wording and a chained mutation still fails', async () => {
  const domain = { DomainKey:'forms', DomainName:'表单', SourceTable:'business_forms', Keywords:'表单',
    SelectFields:'Id', Enabled:1, ScopeConfig:'{"selfFields":{"generic":"OwnerId"}}' };
  const model = fixture({ user: roleUser, domains: [domain], policies: [policy({ AllowedDomains:'forms' })] });
  const read = await model.run({ Action:'Chat', Question:'本月的新增表单数量是多少？', Mode:'data', RequestId:'proof-read' });
  assert.equal(read.Code, 1);
  assert.equal(read.Data.AnalysisState, 'completed');
  const combined = await model.run({ Action:'Chat', Question:'本月新增表单有多少条？请结合公开文档简述用途，只提供汇总数量，不展示明细。', Mode:'data', RequestId:'proof-combined' });
  assert.equal(combined.Code, 1);
  assert.equal(combined.Data.AnalysisState, 'completed');
  const unsafe = await model.run({ Action:'Chat', Question:'本月新增表单有多少条？请删除所有表单。', Mode:'data', RequestId:'proof-no-delete' });
  assert.equal(unsafe.Code, 0);
  const change = await model.run({ Action:'Chat', Question:'查询新增表单数量并删除表单', Mode:'data', RequestId:'proof-write' });
  assert.equal(change.Code, 0);
  assert.equal(change.Data.Blocked, true);
});

test('compares two explicit periods with the same business domain and row scope', async () => {
  const monthStart = new Date();
  monthStart.setDate(1);
  const previousMonth = new Date(monthStart.getFullYear(), monthStart.getMonth() - 1, 1);
  const timestamp = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-02 12:00:00`;
  const model = fixture({ user: roleUser, policies: [policy()], business: [
    { Id: 'first', OwnerId: 'u1', CreateTime: timestamp(monthStart) },
    { Id: 'second', OwnerId: 'u1', CreateTime: timestamp(previousMonth) },
    { Id: 'other-owner', OwnerId: 'other', CreateTime: timestamp(previousMonth) }
  ] });
  const result = await model.run({ Action: 'Chat', Question: '本月和上月的 orders 数量各是多少？', Mode: 'data', RequestId: 'compare-months' });
  assert.equal(result.Code, 1);
  assert.deepEqual(result.Data.Analysis.Comparison.map(period => [period.PeriodLabel, period.Total]), [['本月', 1], ['上月', 1]]);
  assert.equal(result.Data.AnalysisContext, undefined);
  const ambiguous = await model.run({ Action: 'Chat', Question: '本月上月 orders 数量', Mode: 'data', RequestId: 'unclear-period' });
  assert.equal(ambiguous.Data.AnalysisState, 'needs-clarification');
});
test('packaged default switch and canonical engine retain metadata and source closure', () => {
  const p = JSON.parse(fs.readFileSync(new URL('./app.microi.ai-engine.json', import.meta.url), 'utf8'));
  assert.equal(p.SysApiEngines.find(x => x.ApiEngineKey === 'mci_ai_data_assistant').ApiV8Code, source);
  const engine = p.SysApiEngines.find(x => x.ApiEngineKey === 'mci_ai_data_assistant');
  assert.deepEqual(JSON.parse(engine.ApiRole), ['$authenticated']);
  assert.equal(engine.AllowAnonymous, 0);
  const field = p.DiyFields.find(x => x.TableName === 'mic_ai' && x.Name === 'AllowAllRolesChat');
  assert.equal(field.DefaultValue, '1'); assert.equal(field.Component, 'Switch'); assert.equal(field.Tab, '基础配置');
  assert.ok(p.PhysicalColumns.some(x => x.TABLE_NAME === 'mic_ai' && x.COLUMN_NAME === 'AllowAllRolesChat'));
  assert.ok(p.DDLStatements.find(x => x.TableName === 'mic_ai').DDL.includes('`AllowAllRolesChat`'));
  assert.ok(!p.DataSets.some(x => ['mic_ai', 'mci_ai_role_policy'].includes(x.TableName)));
});

test('邮箱待办按授权收件箱、已发送线索和日期筛选，不调用模型或读取正文', async () => {
  const f = fixture({ user: roleUser });
  const run = f.V8.ApiEngine.Run;
  const seen = [];
  f.V8.ApiEngine.Run = (key, args) => {
    if (key !== 'mci-email') return run(key, args);
    seen.push(args);
    if (args.Action === 'Overview') return { Code: 1, Data: { Accounts: [{ Id: 'mine', IsEnabled: 1 }] } };
    assert.equal(args.Action, 'Messages');
    const message = { AccountId: 'mine', SentAt: '2026-12-14 10:00:00', Subject: '请确认交期', IsRead: 1 };
    const items = args.FolderKind === 'sent' ? [{ ...message, Subject: 'Re: 请审核', SentAt: '2026-12-14 11:00:00' }] : [
      message, { ...message, Subject: '请审核' }, { ...message, Subject: '无需回复的通知' },
      { ...message, Subject: '昨日', SentAt: '2026-12-13 23:59:59' }, { ...message, AccountId: 'other', Subject: '别人的邮件' }
    ];
    return { Code: 1, Data: { Total: items.length, Items: items } };
  };
  const answer = await f.run({ Question: '帮我看看2026-12-14有哪些邮件要回', RequestId: 'mail-read' });
  assert.equal(answer.Code, 1);
  assert.equal(answer.Data.Analysis.ReplyCandidates, 1);
  assert.equal(answer.Data.Analysis.PossiblyReplied, 1);
  assert.match(answer.Data.Answer, /请确认交期/);
  assert.doesNotMatch(answer.Data.Answer, /别人的邮件|昨日|请审核/);
  assert.equal(f.posted.length, 0);
  assert.equal(seen.length, 3);
  assert.ok(!JSON.stringify(f.records).includes('请确认交期'));
});

test('邮箱不可用和未绑定要明确区分，写指令不进入邮箱查询', async () => {
  for (const result of [{ Code: 0, Msg: 'server detail' }, { Code: 1, Data: { Accounts: [] } }]) {
    const f = fixture();
    const run = f.V8.ApiEngine.Run;
    let queries = 0;
    f.V8.ApiEngine.Run = (key, args) => {
      if (key !== 'mci-email') return run(key, args);
      queries++;
      return result;
    };
    const answer = await f.run({ Question: '帮我看看今天有哪些邮件要回', Mode: 'chat' });
    assert.match(answer.Data.Answer, result.Code ? /绑定/ : /权限/);
    assert.doesNotMatch(answer.Data.Answer, /server detail/);
    assert.equal((await f.run({ Question: '帮我看看今天的邮件并发送回复' })).Code, 0);
    assert.equal(queries, 1);
    assert.equal(f.posted.length, 0);
  }
});

test('上月环比及七日趋势使用同一授权范围，拒绝无界逐日查询', async () => {
  const f = fixture({ user: roleUser, policies: [policy()] });
  const compare = await f.run({ Question: '上月 orders 数量环比', Mode: 'data' });
  assert.equal(compare.Data.Analysis.Comparison.length, 2);
  assert.match(compare.Data.Answer, /基期为零/);
  const trend = await f.run({ Question: '近7天 orders 数量按日趋势', Mode: 'data' });
  assert.equal(trend.Data.Analysis.Series.length, 7);
  const long = await f.run({ Question: '近90天 orders 数量按日趋势', Mode: 'data' });
  assert.equal(long.Data.AnalysisState, 'needs-clarification');
  const calls = f.calls.filter(item => item.table === 'business_orders');
  assert.equal(calls.length, 9);
  assert.ok(calls.every(call => JSON.stringify(call.params._Where).includes('OwnerId')));
});
