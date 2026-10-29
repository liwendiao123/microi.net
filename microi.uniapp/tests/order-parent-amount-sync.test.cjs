const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '../../Microi-V8-Engine/集福鲤平台 (api.jifulii.com)/xjy.Product.Internal/表单引擎');
const event = (table, file) => fs.readFileSync(path.join(root, table, '表单V8事件', file), 'utf8');
const after = event('订单商品（Diy_DingdanSP）', '后端表单提交后V8事件（SubmitAfterServerV8）.js');
const before = event('订单商品（Diy_DingdanSP）', '后端表单提交前V8事件（SubmitBeforeServerV8）.js');
const out = event('订单商品（Diy_DingdanSP）', '前端表单提交后V8事件（OutFormV8）.js');
const parentBefore = event('订单（Diy_Dingdan）', '后端表单提交前V8事件（SubmitBeforeServerV8）.js');
const base = { Id: 'line', DingdanID: 'order', IsDeleted: 0, HezuoFS: '租赁', Xianjia: 1500, ShebeiSJDJ: 1000, Shuliang: 1, Zongjia: 1000, LvxinSJDJ: 0, LvxinZJ: 0 };

// 用真实 SQL 执行 SUM/CASE/软删除/外键过滤。SQLite 仅替代存储，FOR UPDATE 锁语义仍须线上验证。
function harness(rows = [base], options = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE Diy_Dingdan (Id TEXT PRIMARY KEY, IsDeleted INTEGER, DingdanJE NUMERIC, DingdanXJ NUMERIC, HuanxinJE NUMERIC, YouhuiHHTZJ NUMERIC, YouhuiFD NUMERIC);
    CREATE TABLE Diy_DingdanSP (Id TEXT PRIMARY KEY, DingdanID TEXT, IsDeleted INTEGER, HezuoFS TEXT, Xianjia NUMERIC, ShebeiSJDJ NUMERIC, Shuliang INTEGER, Zongjia NUMERIC, LvxinSJDJ NUMERIC, LvxinZJ NUMERIC,
      KehuID TEXT, TenantId TEXT, ShangpinID TEXT, RenewalSourceSPID TEXT, RenewalChargeMode TEXT, HezuoFSZ TEXT, LvxinYJ NUMERIC, ShijiJG NUMERIC, ShebeiYHFD NUMERIC, YouhuiFD NUMERIC);
    INSERT INTO Diy_Dingdan VALUES ('order',0,1500,1580,0,1500,94.94);
    INSERT INTO Diy_Dingdan VALUES ('other',0,999,999,0,999,100);`);
  for (const row of rows) {
    const keys = Object.keys(row);
    db.prepare(`INSERT INTO Diy_DingdanSP (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map(k => row[k]));
  }
  if (options.draft) db.exec("DELETE FROM Diy_Dingdan WHERE Id='order'");
  const calls = [];
  const trans = { FromSql(sql) {
    const bindings = {};
    return { AddInParameter(name, value) { bindings[name] = value; return this; }, First() {
      calls.push({ sql, bindings: { ...bindings } });
      return db.prepare(sql.replace(/ FOR UPDATE\s*$/, '')).get(bindings);
    } };
  } };
  const V8 = {
    Form: { Id: 'line', DingdanID: 'order', ShebeiSJDJ: 1000, ...options.patch },
    OldForm: options.oldForm || {}, FormSubmitAction: options.action || 'Upt', DbTrans: trans,
    ApiEngine: { Run() { return { Code: 1 }; } },
    FormEngine: {
      GetFormData() { return { Code: 1, Data: { DingdanZTZ: 1 } }; },
      GetTableData() { return { Code: 1, Data: [] }; },
      UptFormData(table, patch, tx) {
        assert.equal(table, 'Diy_Dingdan');
        assert.equal(tx, trans);
        assert.equal(patch._InvokeType, undefined, '汇总不得再次触发主表业务事件');
        calls.push({ table, patch: { ...patch } });
        if (options.writeFailure) return { Code: 0, Msg: '模拟写入失败' };
        const keys = Object.keys(patch).filter(k => k !== 'Id');
        db.prepare(`UPDATE Diy_Dingdan SET ${keys.map(k => `${k}=?`).join(',')} WHERE Id=?`).run(...keys.map(k => patch[k]), patch.Id);
        return { Code: 1 };
      }
    }
  };
  const persistProduct = () => {
    const columns = new Set(db.prepare('PRAGMA table_info(Diy_DingdanSP)').all().map(c => c.name));
    const keys = Object.keys(V8.Form).filter(k => columns.has(k) && k !== 'Id' && V8.Form[k] !== undefined);
    db.prepare(`UPDATE Diy_DingdanSP SET ${keys.map(k => `${k}=?`).join(',')} WHERE Id=?`).run(...keys.map(k => V8.Form[k]), V8.Form.Id);
  };
  db.exec('BEGIN');
  let result;
  try {
    result = vm.runInNewContext('(function(){\n' + (options.before ? before + '\npersistProduct();\n' : '') + (options.source ?? after) + '\n})()', { V8, persistProduct, console: { log() {} } });
    db.exec(result && Number(result.Code) !== 1 ? 'ROLLBACK' : 'COMMIT');
  } catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  const parent = db.prepare("SELECT * FROM Diy_Dingdan WHERE Id='order'").get();
  const other = db.prepare("SELECT * FROM Diy_Dingdan WHERE Id='other'").get();
  const line = db.prepare("SELECT * FROM Diy_DingdanSP WHERE Id='line'").get();
  db.close();
  return { parent, other, line, result, calls };
}

test('原空提交后事件保留1500/1580，修复后同事务保存1000/1500/66.67%', () => {
  assert.equal(harness([base], { source: '' }).parent.DingdanJE, 1500);
  const saved = harness([{ ...base, ShebeiSJDJ: 1500, Zongjia: 1500 }], { before: true });
  assert.equal(saved.line.Zongjia, 1000);
  assert.equal(saved.parent.DingdanJE, 1000);
  assert.equal(saved.parent.YouhuiHHTZJ, 1000);
  assert.equal(saved.parent.DingdanXJ, 1500);
  assert.equal(saved.parent.YouhuiFD, 66.67);
  assert.equal(saved.other.DingdanJE, 999);
  assert.ok(saved.calls.filter(c => c.sql).every(c => c.sql.includes('@id')));
});

test('汇总写入失败回滚本次商品修改', () => {
  const saved = harness([{ ...base, ShebeiSJDJ: 1500, Zongjia: 1500 }], { before: true, writeFailure: true });
  assert.equal(saved.result.Code, 0);
  assert.equal(saved.line.ShebeiSJDJ, 1500);
  assert.equal(saved.parent.DingdanJE, 1500);
});

test('多商品数量、软删除、跨订单过滤和小数汇总', () => {
  const saved = harness([
    { ...base, Shuliang: 3, Xianjia: 0.2, Zongjia: 0.3 },
    { ...base, Id: 'line2', Shuliang: 2, Xianjia: 0.15, Zongjia: 0.2 },
    { ...base, Id: 'deleted', IsDeleted: 1, Zongjia: 20000 },
    { ...base, Id: 'unrelated', DingdanID: 'other', Zongjia: 30000 }
  ]);
  assert.equal(saved.parent.DingdanJE, 0.5);
  assert.equal(saved.parent.DingdanXJ, 0.9);
  assert.equal(saved.parent.YouhuiFD, 55.56);
});

test('超过默认分页的完整汇总、最后一条删除清零、草稿不创建主单', () => {
  const many = Array.from({ length: 1100 }, (_, i) => ({ ...base, Id: 'line' + i, Zongjia: 1 }));
  assert.equal(harness(many).parent.DingdanJE, 1100);
  const empty = harness([], { action: 'Delete' }).parent;
  for (const k of ['DingdanJE','DingdanXJ','HuanxinJE','YouhuiHHTZJ','YouhuiFD']) assert.equal(empty[k], 0);
  const draft = harness([base], { draft: true });
  assert.equal(draft.parent, undefined);
  assert.equal(draft.calls.filter(c => c.patch).length, 0);
});

test('所有合作方式与现有父订单提交公式一致，零基价不除零', () => {
  const start = parentBefore.indexOf('// 先清零再汇总');
  const end = parentBefore.indexOf('// 如果是删除订单', start);
  assert.ok(start >= 0 && end > start);
  for (const mode of ['租赁','买断','买断+包年换芯','包年换芯','赠送','试机','Service']) {
    const row = { ...base, HezuoFS: mode === 'Service' ? '买断' : mode, RenewalChargeMode: mode === 'Service' ? 'Service' : null, LvxinSJDJ: 200, LvxinZJ: 400, Shuliang: 2, Zongjia: 1000 };
    const current = {};
    vm.runInNewContext(parentBefore.slice(start, end), {
      V8: { Form: current, FormSubmitAction: 'Upt' }, childListResult: { Code: 1, Data: [row] },
      toFiniteNumber: v => Number.isFinite(Number(v)) ? Number(v) : 0,
      safePercent: (value, baseValue) => baseValue ? Number((value / baseValue * 100).toFixed(2)) : 0
    });
    const updated = harness([row]).parent;
    for (const key of ['DingdanJE','DingdanXJ','HuanxinJE','YouhuiHHTZJ','YouhuiFD']) assert.equal(updated[key], current[key], mode + ':' + key);
  }
  assert.equal(harness([{ ...base, Xianjia: 0, Zongjia: 0 }]).parent.YouhuiFD, 0);
});

// 前端执行完整 OutFormV8，验证金额回填不依赖重载整张表单，也不丢失用户尚未保存的文字。
async function frontend(options = {}) {
  const form = { Id: 'order', DingdanJE: 1500, Beizhu: '尚未保存的备注' };
  const parent = { Form: form, FormSet(k, v) { this.Form[k] = v; }, FormEngine: { async GetFormData() {
    if (options.switchParent) parent.Form = { Id: 'new-order', DingdanJE: 999 };
    return options.result || { Code: 1, Data: { DingdanJE: 1000, DingdanXJ: 1500, HuanxinJE: 0, YouhuiHHTZJ: 1000, YouhuiFD: 66.67 } };
  } } };
  const tips = [];
  const V8 = { Form: { DingdanID: 'order', HezuoFS: '租赁' }, ParentV8: options.standalone ? undefined : parent,
    FormOutAction: options.action || 'Update', LoadMode: options.design ? 'Design' : 'View',
    Tips: message => tips.push(message), FormSet() {}, ApiEngine: { Run() {} },
    FormEngine: { GetTableData(query, callback) { callback({ Code: 1, Data: [] }); } }
  };
  await vm.runInNewContext('(async function(){\n' + out + '\n})()', { V8 });
  return { parent: parent.Form, form, tips };
}

test('商品保存后立即回填订单金额，保留其它未保存字段', async () => {
  const result = await frontend();
  assert.equal(result.parent.DingdanJE, 1000);
  assert.equal(result.parent.DingdanXJ, 1500);
  assert.equal(result.parent.Beizhu, '尚未保存的备注');
});

test('取消、设计模式、独立商品页和延迟响应不修改错误父表', async () => {
  for (const options of [{ action: 'Close' }, { design: true }, { standalone: true }]) assert.equal((await frontend(options)).form.DingdanJE, 1500);
  const switched = await frontend({ switchParent: true });
  assert.equal(switched.parent.DingdanJE, 999);
  assert.equal(switched.form.DingdanJE, 1500);
});

test('前端汇总读取失败提示刷新；草稿无正式主单不误报', async () => {
  assert.equal((await frontend({ result: { Code: 0 } })).tips.length, 1);
  assert.equal((await frontend({ result: { Code: 2 } })).tips.length, 0);
});
