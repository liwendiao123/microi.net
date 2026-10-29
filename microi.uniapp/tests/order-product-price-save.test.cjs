const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const source = fs.readFileSync(path.join(__dirname, '../../Microi-V8-Engine/集福鲤平台 (api.jifulii.com)/xjy.Product.Internal/表单引擎/订单商品（Diy_DingdanSP）/表单V8事件/后端表单提交前V8事件（SubmitBeforeServerV8）.js'), 'utf8');
const product = { Id: 'sku', Xianjia: 11000, ZulinXJ: 5000 };

// 执行完整保存事件，模拟数据库只按 SELECT 投影返回字段，避免夹具掩盖遗漏的旧值。
function save(patch, options = {}) {
  const old = options.old === null ? null : { Id: 'line', DingdanID: 'order', ShangpinID: 'sku', HezuoFS: '买断+包年换芯', HezuoFSZ: '4', Xianjia: 11000, ShebeiSJDJ: 11000, Shuliang: 1, LvxinSJDJ: 200, LvxinYJ: 200, ...options.old };
  const form = { Id: 'line', ...patch };
  const calls = [];
  const context = { V8: { Form: form, FormSubmitAction: options.action || 'Upt',
    DbTrans: { FromSql(sql) { return { AddInParameter() { return this; }, First() {
      if (!old) return null;
      const fields = sql.match(/^SELECT (.*?) FROM/i)[1].split(',');
      return Object.fromEntries(fields.map(name => [name, old[name]]));
    } }; } },
    ApiEngine: { Run() { return options.denied ? { Code: 0, Msg: '无权操作订单' } : { Code: 1 }; } },
    FormEngine: {
      GetFormData(arg, query, transaction) {
        const key = typeof arg === 'string' ? arg : arg.FormEngineKey;
        calls.push({ key, query: typeof arg === 'string' ? query : arg, transaction });
        if (key === 'Diy_Shangpin') return options.productResult || { Code: 1, Data: product };
        return { Code: 1, Data: { DingdanZTZ: options.approved ? 2 : 1 } };
      },
      GetTableData() { return { Code: 1, Data: [] }; }
    }
  }, console: { log() {} } };
  const result = vm.runInNewContext('(function(){' + source + '\n})()', context);
  return { form, result, calls, transaction: context.V8.DbTrans };
}

test('旧小程序省略原单价，切租赁仍落库5000和100%', () => {
  const r = save({ HezuoFS: '租赁', ShebeiSJDJ: 5000 });
  assert.equal(r.result, undefined);
  assert.equal(r.form.Xianjia, 5000);
  assert.equal(r.form.ShebeiYHFD, 100);
  assert.equal(r.form.Zongjia, 5000);
  assert.equal(r.calls.find(c => c.key === 'Diy_Shangpin').transaction, r.transaction);
});
test('切回买断，忽略客户端旧基价并保留人工议价与数量', () => {
  const r = save({ HezuoFS: '买断+包年换芯', Xianjia: 5000, ShebeiSJDJ: 9000, Shuliang: 2 }, { old: { HezuoFS: '租赁', Xianjia: 5000 } });
  assert.equal(r.form.Xianjia, 11000);
  assert.equal(r.form.ShebeiSJDJ, 9000);
  assert.equal(r.form.ShebeiYHFD, 81.82);
  assert.equal(r.form.Zongjia, 18000);
});
test('普通部分更新保留历史基价，不按当前商品价格重定价', () => {
  const r = save({ Shuliang: 2 }, { old: { HezuoFS: '租赁', Xianjia: 5500, ShebeiSJDJ: 3000 } });
  assert.equal(r.form.Xianjia, 5500);
  assert.equal(r.form.Zongjia, 6000);
  assert.equal(r.calls.filter(c => c.key === 'Diy_Shangpin').length, 0);
});
test('计价数据读取失败或非法不保存，合法零价可保存', () => {
  for (const productResult of [{ Code: 0, Msg: '商品不可用' }, { Code: 1, Data: { ZulinXJ: null } }, { Code: 1, Data: { ZulinXJ: -1 } }]) {
    assert.equal(save({ HezuoFS: '租赁', ShebeiSJDJ: 0 }, { productResult }).result?.Code, 0);
  }
  const r = save({ HezuoFS: '租赁', ShebeiSJDJ: 0 }, { productResult: { Code: 1, Data: { ZulinXJ: 0 } } });
  assert.equal(r.form.Xianjia, 0);
  assert.equal(r.form.ShebeiYHFD, 0);
});
test('无权限、已审批和删除路径不读取新报价', () => {
  for (const options of [{ denied: true }, { approved: true }, { action: 'Del' }]) {
    const r = save({ HezuoFS: '租赁' }, options);
    if (!options.action) assert.equal(r.result.Code, 0);
    assert.equal(r.calls.filter(c => c.key === 'Diy_Shangpin').length, 0);
  }
});
test('仅服务续签保持设备零收费', () => {
  const r = save({ HezuoFS: '租赁', ShebeiSJDJ: 5000 }, { old: { RenewalSourceSPID: 'original', RenewalChargeMode: 'Service' } });
  assert.equal(r.form.ShebeiSJDJ, 0);
  assert.equal(r.form.Zongjia, 0);
  assert.equal(r.form.LvxinSJDJ, 200);
});
