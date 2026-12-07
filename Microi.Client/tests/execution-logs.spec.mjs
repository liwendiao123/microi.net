import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import dayjs from 'dayjs';
import { ref, computed, createRenderer, h, KeepAlive, nextTick } from 'vue';
import tableState from '../src/views/form-engine/mixins/diy-table-state.mixin.js';

// 直接执行组件脚本，验证隐藏页签、跨任务竞争和游标请求的行为；真实 DOM 在 Full 浏览器中验收。
const source = fs.readFileSync(new URL('../src/views/job-engine/ExecutionLogs.vue', import.meta.url), 'utf8');
const script = source.match(/<script setup>([\s\S]*?)<\/script>/)[1]
  .replace(/import .*? from '(?:vue|dayjs)';/g, '');
function create(post) {
  const calls = [];
  let mounted, intersection;
  const props = { field: { Config: {} }, FormDiyTableModel: { JobName: 'job-a' }, ParentV8: {
    Http: { Post: async request => { calls.push(request); return post(request, calls.length); } }
  } };
  const context = vm.createContext({
    defineProps: () => props, ref, computed, dayjs, watch: () => {}, onBeforeUnmount: () => {},
    onMounted: callback => { mounted = callback; },
    IntersectionObserver: class { constructor(callback) { intersection = callback; } observe() {} disconnect() {} }
  });
  vm.runInContext(script + '\nglobalThis.state={rows,loading,error,cursors,nextCursor,load,reset,next,previous,month,formatExecutionTime};', context);
  mounted();
  return { ...context.state, props, calls, show: visible => intersection([{ isIntersecting: visible }]) };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const result = (data = [], append = {}) => JSON.stringify({ Code: 1, Data: data, DataAppend: append });

test('隐藏日志页签不查询，显示后按任务月份读取且不发送总数/偏移/租户', async () => {
  const state = create(() => result([{ Id: 'a' }]));
  await tick(); assert.equal(state.calls.length, 0);
  state.show(true); await tick();
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].PostParam.Action, 'logs');
  assert.equal(state.calls[0].PostParam.JobName, 'job-a');
  assert.match(state.calls[0].PostParam.SearchMonth, /^\d{6}$/);
  for (const key of ['OsClient', '_PageIndex', 'Skip', 'Count']) assert.equal(state.calls[0].PostParam[key], undefined);
});

test('下一页使用稳定游标，上一页回到原游标；历史表使用独立动作', async () => {
  const state = create((_, count) => result([{ Id: String(count) }], count === 1 ? {
    HasMore: true, BeforeLogTime: '2026-09-15T01:00:00Z', BeforeLogId: 'event-20'
  } : {}));
  state.props.field.Config.ScheduleLogSource = 'History';
  state.show(true); await tick(); state.next(); await tick();
  assert.equal(state.calls[1].PostParam.Action, 'historylogs');
  assert.equal(state.calls[1].PostParam.BeforeLogId, 'event-20');
  assert.equal(state.cursors.value.length, 1);
  state.previous(); await tick();
  assert.equal(state.calls[2].PostParam.BeforeLogId, undefined);
});

test('MongoDB 执行时间按浏览器时区显示，兼容旧响应及夏令时', async t => {
  const before = process.env.TZ;
  t.after(() => {
    if (before == null) delete process.env.TZ;
    else process.env.TZ = before;
  });
  const state = create(() => result([], { Source: 'MongoDB' }));
  state.show(true); await tick();
  const legacy = { CreateTime: '2026-12-06 16:03:04' };
  const current = { CreateTime: '1999-02-01 00:00:00', CreateTimeUtc: '2026-12-06 16:03:04.987Z' };
  process.env.TZ = 'Asia/Shanghai';
  assert.equal(state.formatExecutionTime(current), '2026-12-07 00:03:04');
  assert.equal(state.formatExecutionTime(legacy), '2026-12-07 00:03:04');
  process.env.TZ = 'Asia/Ho_Chi_Minh';
  assert.equal(state.formatExecutionTime(current), '2026-12-06 23:03:04');
  process.env.TZ = 'America/New_York';
  assert.equal(state.formatExecutionTime({ CreateTimeUtc: '2026-07-01T16:00:00Z' }), '2026-07-01 12:00:00');
  assert.equal(state.formatExecutionTime(current), '2026-12-06 11:03:04');
  assert.equal(state.formatExecutionTime({ CreateTime: '2026-12-06T17:03:04+01:00' }), '2026-12-06 11:03:04');
  assert.equal(state.formatExecutionTime({ CreateTime: '旧日志原值', CreateTimeUtc: 'invalid' }), '旧日志原值');
  assert.equal(state.formatExecutionTime({}), '');
  assert.match(source, /:formatter="formatExecutionTime"/);
});

test('SQL 兜底保留历史墙上时间并固定游标来源，刷新时重新尝试 MongoDB', async () => {
  const cursor = { BeforeLogTime: '2026-12-06 16:03:04.987', BeforeLogId: 'legacy-20' };
  const row = { Id: 'legacy-20', CreateTime: cursor.BeforeLogTime };
  const state = create((request, count) => result([row], count === 1
    ? { Source: 'MySQL', HasMore: true, ...cursor }
    : { Source: request.PostParam.Action === 'historylogs' ? 'MySQL' : 'MongoDB' }));
  state.show(true); await tick();
  assert.equal(state.formatExecutionTime(row), cursor.BeforeLogTime);
  state.next(); await tick();
  assert.equal(state.calls[1].PostParam.Action, 'historylogs');
  assert.equal(state.calls[1].PostParam.BeforeLogTime, cursor.BeforeLogTime);
  assert.equal(state.calls[1].PostParam.BeforeLogId, cursor.BeforeLogId);
  state.previous(); await tick();
  assert.equal(state.calls[2].PostParam.Action, 'historylogs');
  assert.equal(state.calls[2].PostParam.BeforeLogTime, undefined);
  state.reset(); await tick();
  assert.equal(state.calls[3].PostParam.Action, 'logs');
});

test('UTC 执行时间的显示转换不会修改 MongoDB 的毫秒游标', async () => {
  const cursor = { BeforeLogTime: '2026-12-06 16:03:04.987Z', BeforeLogId: 'event-20' };
  const state = create((_, count) => result([{ CreateTimeUtc: cursor.BeforeLogTime }], count === 1
    ? { Source: 'MongoDB', HasMore: true, ...cursor }
    : { Source: 'MongoDB' }));
  state.show(true); await tick();
  state.formatExecutionTime(state.rows.value[0]);
  state.next(); await tick();
  assert.equal(state.calls[1].PostParam.Action, 'logs');
  assert.equal(state.calls[1].PostParam.BeforeLogTime, cursor.BeforeLogTime);
  assert.equal(state.calls[1].PostParam.BeforeLogId, cursor.BeforeLogId);
});

test('KeepAlive 切回调度列表只刷新当前页，保留筛选并跳过首次展示或在途查询', async () => {
  const calls = [];
  const route = { fullPath: '/job-engine?Keyword=report' };
  const currentTab = ref('jobs');
  let list;
  const jobList = {
    name: 'JobList',
    data: () => ({
      IsTopLevelModuleContext: true,
      CurrentDiyTableModel: { Name: 'diy_schedule_job' },
      diyStore: { IsPhoneView: false },
      DiyTableRowPageIndex: 3,
      SearchWhere: [['JobName', 'like', 'report']],
      tableLoading: false,
      IsTrashMode: false,
      LoadMode: ''
    }),
    mounted() { list = this; this._lastLoadedRoute = route.fullPath; },
    activated: tableState.activated,
    deactivated: tableState.deactivated,
    methods: {
      GetDiyTableRow(query) {
        calls.push({ query, where: this.SearchWhere.map(condition => [...condition]) });
      },
      CancelListFormPrefetch() {},
      InitSearch() { assert.fail('不应清空搜索条件'); },
      Init() { assert.fail('不应重新读取模块和字段'); }
    },
    render: () => null
  };
  const otherPage = { name: 'OtherPage', render: () => null };
  function remove(node) {
    if (!node.parent) return;
    const siblings = node.parent.children;
    siblings.splice(siblings.indexOf(node), 1);
    node.parent = null;
  }
  const renderer = createRenderer({
    createElement: () => ({ children: [] }),
    createComment: () => ({}),
    insert(node, parent, anchor) {
      remove(node);
      const at = parent.children.indexOf(anchor);
      parent.children.splice(at < 0 ? parent.children.length : at, 0, node);
      node.parent = parent;
    },
    remove,
    parentNode: node => node.parent,
    nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null
  });
  const app = renderer.createApp({
    render: () => h(KeepAlive, null, () => h(currentTab.value === 'jobs' ? jobList : otherPage))
  });
  app.config.globalProperties.$route = route;
  const leaveAndReturn = async () => {
    currentTab.value = 'other';
    await nextTick();
    currentTab.value = 'jobs';
    await nextTick();
  };
  app.mount({ children: [] });
  try {
    assert.equal(calls.length, 0);
    await leaveAndReturn();
    assert.deepEqual(calls, [{ query: { _PageIndex: 3 }, where: [['JobName', 'like', 'report']] }]);
    for (const [key, value] of [
      ['IsTopLevelModuleContext', false],
      ['tableLoading', true],
      ['CurrentDiyTableModel', { Name: 'another_table' }],
      ['IsTrashMode', true],
      ['LoadMode', 'Design']
    ]) {
      const previous = list[key];
      list[key] = value;
      await leaveAndReturn();
      list[key] = previous;
    }
    assert.equal(calls.length, 1);
  } finally {
    app.unmount();
  }
});

test('隐藏时重置不会被旧请求的 loading 锁住，旧响应不得覆盖新任务', async () => {
  let finishOld;
  const state = create((_, count) => count === 1 ? new Promise(resolve => { finishOld = resolve; }) : result([{ Id: 'new' }]));
  state.show(true); await tick(); assert.equal(state.loading.value, true);
  state.show(false); state.reset(); assert.equal(state.loading.value, false);
  state.show(true); await tick(); assert.equal(state.calls.length, 2);
  finishOld(result([{ Id: 'old' }])); await tick();
  assert.equal(state.rows.value[0].Id, 'new');
});

test('服务端故障和非法响应明确报错，不显示成功空表状态', async () => {
  const state = create(() => JSON.stringify({ Code: 0, Msg: 'Mongo unavailable' }));
  state.show(true); await tick();
  assert.equal(state.error.value, 'Mongo unavailable');
  assert.equal(state.nextCursor.value, null);
  assert.match(source, /error \? '日志读取失败'/);
  const invalid = create(() => '<html>Gateway Timeout</html>');
  invalid.show(true); await tick(); assert.match(invalid.error.value, /未返回有效结果/);
  const malformed = create(() => JSON.stringify({ Code: 1, Data: {} }));
  malformed.show(true); await tick(); assert.match(malformed.error.value, /数据格式不正确/);
  const cursorMissing = create(() => result([], { HasMore: true }));
  cursorMissing.show(true); await tick(); assert.match(cursorMissing.error.value, /完整翻页信息/);
});
