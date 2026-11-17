/*
 * 合同订单列表实例扩展，Version: v1.0.2
 * 由页面按钮显隐事件初始化；仅消费服务端 ContractExpiryAlert，不在浏览器重排分页。
 */
V8.Result = false;
if (typeof self === 'undefined' || String(self.SysMenuId) !== 'fc56123e-cfa1-4690-a6a4-929f202a817b' || self.PropsTableType === 'OpenTable') return false;
if (self.__contractExpiryPresentation) {
  if (self.__contractExpiryPresentation.version==='v1.0.2') return false;
  if (typeof self.__contractExpiryPresentation.dispose==='function') self.__contractExpiryPresentation.dispose();
  else return false;
}
if (typeof self.$watch !== 'function') return false;

(function install(table) {
  var state = {version:'v1.0.2',disposed:false,queued:false,watchers:[],style:null,root:null,observer:null};
  var original = table.SelectionRowClassName;
  var scope = 'contract-expiry-' + String(table.$ && table.$.uid || table._uid || 'main');
  var selector = '[data-contract-expiry-scope="' + scope + '"]';
  table.__contractExpiryPresentation = state;

  // 追加告警类而非替换选择状态；业务数据中的文字只通过 textContent 写入。
  function alert(row) {
    var value = row && row.ContractExpiryAlert;
    return value && Number.isInteger(Number(value.Days)) && Number(value.Days)>=0 && Number(value.Days)<=3 && /^\d{4}-\d{2}-\d{2}$/.test(String(value.EndDate)) ? value : null;
  }
  function key(row) { return 'contract-expiry-row-' + String(row.Id).replace(/[^A-Za-z0-9_-]/g,'_'); }
  var wrapper = function(context) {
    var previous = typeof original==='function' ? original.apply(table,arguments) || '' : '';
    return previous + (alert(context.row) ? ' contract-expiry-alert ' + key(context.row) : '');
  };
  if (typeof original==='function') table.SelectionRowClassName = wrapper;

  // 样式只归当前列表根所有；仅展示到期文字标签，保留原列表行样式。
  function mountStyle(root) {
    if (state.root !== root) {
      if (state.observer) state.observer.disconnect();
      if (state.root) state.root.removeAttribute('data-contract-expiry-scope');
      state.root = root;
      root.setAttribute('data-contract-expiry-scope',scope);
      state.observer = new MutationObserver(schedule);
      state.observer.observe(root,{childList:true,subtree:true});
    }
    if (state.style) return;
    state.style = document.createElement('style');
    state.style.textContent = selector+' tr.contract-expiry-alert .module-composite-primary{display:flex;align-items:center;min-width:0;}'
      +selector+' tr.contract-expiry-alert .module-composite-primary>span:not(.contract-expiry-label){min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}'
      +selector+' .contract-expiry-label{display:inline-flex;flex-shrink:0;align-items:center;margin-left:8px;padding:1px 6px;border:1px solid #e5484d;border-radius:4px;color:#c62828;background:#fff1f0;font-size:12px;font-weight:600;line-height:18px;white-space:nowrap;}'
      +'html.dark '+selector+' .contract-expiry-label{color:#ffb4b4;background:#442427;}'
      +'@media(forced-colors:active){'+selector+' .contract-expiry-label{color:CanvasText;background:Canvas;border-color:CanvasText;}}';
    document.head.appendChild(state.style);
  }
  function render() {
    state.queued = false;
    if (state.disposed || String(table.SysMenuId) !== 'fc56123e-cfa1-4690-a6a4-929f202a817b') return;
    var root = table.$el;
    if (!root || !root.querySelectorAll) return;
    mountStyle(root);
    var desired = new Map(), rows=table.RenderedTableRowList || table.DiyTableRowList || [];
    // 兼容旧客户端没有行 class 回调的版本；每个表体（含旧版固定列副本）按当前渲染列表映射。
    // 限定同一个原生表格，排除弹窗、内嵌子表和其它页面实例。
    var nativeTable=document.getElementById('diy-table-'+table.TableId);
    if (nativeTable && root.contains(nativeTable)) nativeTable.querySelectorAll('tbody').forEach(function(body) {
      if (body.closest('.el-table')!==nativeTable) return;
      Array.from(body.children).filter(function(tr) { return tr.classList.contains('el-table__row'); }).forEach(function(tr,index) {
        var row=rows[index],value=alert(row);
        tr.classList.toggle('contract-expiry-alert',!!value);
        var host=tr.querySelector('.module-composite-primary');
        if (host && value) desired.set(host,value);
      });
    });
    root.querySelectorAll('.contract-expiry-label').forEach(function(node) { if (!desired.has(node.parentNode)) node.remove(); });
    desired.forEach(function(value,host) {
      var label = host.querySelector('.contract-expiry-label');
      if (!label) { label=document.createElement('span'); label.className='contract-expiry-label'; host.appendChild(label); }
      var text = Number(value.Days)===0 ? '今天到期' : '剩余 '+Number(value.Days)+' 天';
      if (label.textContent !== text) label.textContent=text;
      var title = '合同结束日期：'+value.EndDate+'（北京时间）';
      if (label.title !== title) label.title=title;
    });
  }
  function schedule() {
    if (state.disposed || state.queued) return;
    state.queued=true;
    table.$nextTick(render);
  }
  var currentDay = function() { return new Date(Date.now()+8*3600000).toISOString().slice(0,10); };
  var checkedDay=currentDay();
  function checkDay() {
    if (state.disposed || document.visibilityState==='hidden' || currentDay()===checkedDay) return;
    checkedDay=currentDay();
    V8.Tips('日期已变化，请刷新合同订单列表更新到期提醒。');
  }
  state.watchers.push(table.$watch(function() { return [table.DiyTableRowList,table.tableLoading,table.TableDisplayMode]; },schedule));
  state.watchers.push(table.$watch(function() { return table.SysMenuId; },function(value) { if (String(value)!=='fc56123e-cfa1-4690-a6a4-929f202a817b') state.dispose(); }));
  window.addEventListener('focus',checkDay);
  document.addEventListener('visibilitychange',checkDay);
  state.dispose=function() {
    if (state.disposed) return;
    state.disposed=true;
    state.watchers.forEach(function(stop) { stop(); });
    if (state.observer) state.observer.disconnect();
    window.removeEventListener('focus',checkDay);
    document.removeEventListener('visibilitychange',checkDay);
    if (state.style) state.style.remove();
    if (state.root) {
      state.root.querySelectorAll('.contract-expiry-label').forEach(function(node) { node.remove(); });
      state.root.removeAttribute('data-contract-expiry-scope');
    }
    if (table.SelectionRowClassName===wrapper) table.SelectionRowClassName=original;
    if (table.__contractExpiryPresentation===state) delete table.__contractExpiryPresentation;
  };
  if (table.$ && table.$.scope && Array.isArray(table.$.scope.cleanups)) table.$.scope.cleanups.push(state.dispose);
  schedule();
  if (table.$forceUpdate) table.$forceUpdate();
})(self);
return false;
