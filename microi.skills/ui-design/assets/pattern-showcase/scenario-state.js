/* 原创演示状态，与渲染分离；不读取会话、不请求网络、不模拟真实交易受理。 */
(function (scope) {
  'use strict';
  var benefits = [
    { id: 'city', kind: 'travel', label: '出行', title: '沿着街角，重新认识城市', detail: '城市漫游通行体验', mark: '路线', tone: 'route' },
    { id: 'coffee', kind: 'life', label: '日常', title: '留一个下午，给咖啡香', detail: '周末到店体验权益', mark: '时光', tone: 'coffee' },
    { id: 'care', kind: 'service', label: '服务', title: '让忙碌的日子，轻一点', detail: '到店洗护服务体验', mark: '轻松', tone: 'care' }
  ];
  var tasks = [
    { id: 'reply', title: '服务异常待回应', team: '服务支持组', time: '今天 14:00', day: 'today', priority: 1, summary: '先核对影响范围，再联系提交人确认恢复结果。', state: 'open' },
    { id: 'visit', title: '交付后的第一次回访', team: '客户成功组', time: '今天 16:30', day: 'today', priority: 2, summary: '确认使用情况，整理反馈并给出可执行的下一步。', state: 'open' },
    { id: 'info', title: '资料补全与交接', team: '运营协作组', time: '明天 10:00', day: 'later', priority: 3, summary: '对照清单补齐缺失资料，保留处理记录与负责人。', state: 'open' },
    { id: 'review', title: '服务记录已复核', team: '运营协作组', time: '今天 09:30', day: 'today', priority: 3, summary: '归档已确认的结果，之后仍可查看处理依据。', state: 'done' }
  ];
  function lifeInitial() { return { view: 'discover', category: 'all', claimed: [] }; }
  function lifeReduce(state, action) {
    if (action.type === 'view' && ['discover', 'benefits', 'profile'].indexOf(action.value) !== -1) return Object.assign({}, state, { view: action.value });
    if (action.type === 'category' && ['all', 'travel', 'life', 'service'].indexOf(action.value) !== -1) return Object.assign({}, state, { category: action.value });
    if (action.type === 'claim' && benefits.some(function (b) { return b.id === action.id; })) return Object.assign({}, state, { claimed: state.claimed.indexOf(action.id) === -1 ? state.claimed.concat(action.id) : state.claimed.slice() });
    return state;
  }
  function lifeVisible(state) { return benefits.filter(function (b) { return (state.category === 'all' || b.kind === state.category) && (state.view !== 'benefits' || state.claimed.indexOf(b.id) !== -1); }); }
  function workInitial() { return { day: 'today', filter: 'open', selected: 'reply', completed: [] }; }
  function workRows(state) { return tasks.map(function (t) { return Object.assign({}, t, { state: state.completed.indexOf(t.id) !== -1 ? 'done' : t.state }); }).filter(function (t) { return (state.day === 'all' || t.day === state.day) && (state.filter === 'all' || t.state === 'open' && (state.filter !== 'risk' || t.priority === 1)); }).sort(function (a, b) { return a.priority - b.priority; }); }
  function workReduce(state, action) {
    if (action.type === 'day' && ['today', 'all'].indexOf(action.value) !== -1) return Object.assign({}, state, { day: action.value });
    if (action.type === 'filter' && ['all', 'open', 'risk'].indexOf(action.value) !== -1) return Object.assign({}, state, { filter: action.value });
    if (action.type === 'select' && tasks.some(function (t) { return t.id === action.id; })) return Object.assign({}, state, { selected: action.id });
    if (action.type === 'complete' && tasks.some(function (t) { return t.id === action.id && t.state !== 'done'; })) return Object.assign({}, state, { completed: state.completed.indexOf(action.id) === -1 ? state.completed.concat(action.id) : state.completed.slice() });
    return state;
  }
  function workCounts(state) { var done = tasks.filter(function (t) { return t.state === 'done' || state.completed.indexOf(t.id) !== -1; }).length; return { open: tasks.length - done, done: done }; }
  scope.MciPatternScenario = { benefits: benefits, tasks: tasks, lifeInitial: lifeInitial, lifeReduce: lifeReduce, lifeVisible: lifeVisible, workInitial: workInitial, workReduce: workReduce, workRows: workRows, workCounts: workCounts };
}(typeof globalThis !== 'undefined' ? globalThis : this));
