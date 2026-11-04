const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const code = fs.readFileSync(path.join(__dirname, '../../src/tenants/xjy/api-engines/kehu_dingqirw.js'), 'utf8');
const execute = new Function('V8', 'System', code);

function fixture(options = {}) {
  const customer = { Id: 'customer-1', KehuMC: '客户甲', TenantId: 'tenant-1', TenantName: '商家甲', KehuGJZTZ: 1,
    FuwuKSSJ: '2027-01-01', FuwuJSSJ: '2027-07-01', BaoyangZQ: 2, DanganCXZQ: 3, HuifangZQ: 3, ShuizhiJCZQ: 3, ShoukuanZQ: 3,
    LianxiR: '客户联系人', LianxiDH: '010-00000000', AnzhuangLXR: '已保存安装联系人', AnzhuangLXRDH: '010-12345678-09',
    ShouhouRY: '服务人员', ShouhouRYID: 'service-1', ShouhouRYDH: '010-11111111',
    ZhuanshuKF: '专属客服', ZhuanshuKFID: 'support-1', ZhuanshuKFDH: '010-22222222', ...options.customer };
  const order = { Id: 'order-1', KehuID: customer.Id, TenantId: customer.TenantId, DingdanBH: 'HT-1', DingdanZTZ: 2,
    DingdanHZFS: '租赁', DingdanJE: 1200, HuanxinJE: 600, FuwuKSSJ: '2027-01-01', FuwuJSSJ: '2027-07-01', ...options.order };
  const user = { Id: 'operator-1', Name: '操作人甲', Account: 'operator1', State: 1, Level: 9998, TenantId: 'tenant-1', RoleIds: ['manager'], ...options.user };
  const state = {
    diy_kehu: [customer], diy_dingdan: options.orders || [order],
    diy_kehusb: [{ Id: 'device-1', KehuID: customer.Id, TenantId: customer.TenantId, ShebeiZTZ: 1,
      DingdanID: order.Id, DingdanSPID: 'product-1', ShangpinMC: '设备甲', FuwuKSSJ: order.FuwuKSSJ, FuwuJSSJ: order.FuwuJSSJ }],
    diy_dingdansp: [{ Id: 'product-1', DingdanID: order.Id, KehuID: customer.Id, TenantId: customer.TenantId }],
    diy_dingdansphc: [{ Id: 'filter-1', DingdanSPID: 'product-1', GenghuanZQ: 2, LvxinMC: '滤芯甲', LvxinXH: 'X1', Paixu: 1 }],
    diy_order_device_service: [], diy_shouhoudd: [], diy_shouhousp: [], diy_huanxinlb: [],
    ...options.tables
  };
  let serial = 0;
  const calls = [];
  function match(row, where = []) {
    return where.every(([name, op, value]) => {
      const v = row[name];
      if (op === '=') return String(v) === String(value);
      if (op === 'In') return value.map(String).includes(String(v));
      if (op === 'NotIn') return !value.map(String).includes(String(v));
      throw Error('Unsupported fixture operator ' + op);
    });
  }
  function fromSql(sql) {
    const args = {};
    const read = () => {
      calls.push({ sql, args: { ...args } });
      if (sql.includes('FROM sys_user ')) return options.missingUser ? [] : [{ ...user }];
      if (sql.includes('FROM sys_role ')) return options.roles || [{ Id: 'manager', Level: 9998 }];
      if (sql.includes('FROM sys_rolelimit ')) return [{ Permission: options.permissions || '["Edit"]' }];
      if (sql.includes('FROM diy_field ')) return options.missingField ? [] : [{ BindRole: JSON.stringify(options.bindRoles || ['manager']), Visible: 1 }];
      if (sql.includes('FROM Diy_Dingdan ')) return state.diy_dingdan.filter(o => !o.IsDeleted && o.KehuID === args.k && o.TenantId === args.t && (!args.o || o.Id === args.o)).sort((a,b) => a.Id.localeCompare(b.Id));
      if (sql.includes('FROM diy_order_device_service ')) return state.diy_order_device_service.filter(p => p.CustomerId === args.k && p.TenantId === args.t && p.Status === 'Approved' && state.diy_dingdan.some(o => o.Id === p.OrderId && [2,3,7].includes(o.DingdanZTZ) && !o.IsDeleted));
      if (sql.includes('FROM Diy_ShouhouDD ')) return state.diy_shouhoudd.filter(t => t.KehuID === args.k && t.TenantId === args.t && t.ShifouZQXSH === 1 && Object.keys(args).filter(k => k.startsWith('o')).some(k => args[k] === t.DingdanID)).sort((a,b) => a.Id.localeCompare(b.Id));
      throw Error('Unmocked SQL: ' + sql);
    };
    return { AddInParameter(k,v){args[k.slice(1)] = v; return this;}, ToArray(){return structuredClone(read());}, First(){return structuredClone(read()[0] || null);} };
  }
  const v8 = { Param: {}, CurrentUser: user, DbTrans: { FromSql: fromSql },
    Action: { GetDateTimeNow: () => '2026-10-28 12:00:00' },
    EncryptHelper: { SHA256: v => crypto.createHash('sha256').update(v).digest('hex') },
    FormEngine: {
      GetFormData(name, q, trans) { assert.equal(trans, v8.DbTrans); const r=state[name.toLowerCase()].find(r => r.Id === q.Id); return { Code: r?1:2, Data: structuredClone(r) }; },
      GetTableData(q, trans) { assert.equal(trans, v8.DbTrans); assert.ok(q._SelectFields?.length); calls.push({ read:q.FormEngineKey }); const data=state[q.FormEngineKey.toLowerCase()].filter(r => match(r,q._Where)); return { Code:1, Data:structuredClone(data), DataCount:data.length }; },
      DelFormDataByWhere(name,q,trans) { assert.equal(trans,v8.DbTrans); calls.push({ delete:name, where:q._Where }); const key=name.toLowerCase(); state[key]=state[key].filter(r => !match(r,q._Where)); return {Code:1}; },
      AddFormDataBatch(batch,trans) { assert.equal(trans,v8.DbTrans); calls.push({ add:batch[0].FormEngineKey }); if(options.failTable===batch[0].FormEngineKey) return {Code:0,Msg:'模拟写入失败'}; batch.forEach(b => state[b.FormEngineKey.toLowerCase()].push({...structuredClone(b._RowModel), Id:String(b.Id || 'row-'+(++serial))})); return {Code:1}; }
    },
    ApiEngine: { Run(key, p, trans) { assert.equal(key,'shouhoudd_resolve_stage_owners'); assert.equal(trans,v8.DbTrans); calls.push({ engine:key, params:structuredClone(p) }); return options.resolveOwners ? options.resolveOwners(p, state) : {Code:1,Data:{HouxuFZR:'阶段客服',HouxuFZRID:'support-1'}}; } }
  };
  return { state, customer, order, user, calls,
    run(params={},currentUser=user) { calls.length=0; const before=structuredClone(state); v8.Param={Id:customer.Id,...params}; v8.CurrentUser=currentUser; const result=execute(v8,{Guid:{NewGuid:()=> 'task-'+(++serial)}}); if(result.Code!==1){Object.keys(state).forEach(k=>{state[k]=before[k];});} return {result,tasks:state.diy_shouhoudd,deletes:calls.filter(c=>c.delete).length}; }
  };
}
module.exports = { fixture };
