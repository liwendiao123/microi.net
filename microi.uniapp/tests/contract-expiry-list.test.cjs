const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'../src/tenants/xjy');
const code=fs.readFileSync(path.join(root,'api-engines/xjy-order-expiry-list.js'),'utf8');
const run=new Function('V8','Date',code);
const MENU='fc56123e-cfa1-4690-a6a4-929f202a817b';
class Clock extends Date { static now(){return Date.parse('2026-11-17T04:00:00Z');} }

function normalize(item){
  if(!Array.isArray(item))return {...item};
  const start=['AND','OR'].includes(item[0])?1:0;
  return {AndOr:start?item[0]:'AND',Name:item[start],Type:item[start+1],Value:item[start+2]};
}
// 按 SQL 的 NULL/AND 优先级计算，验证正分组与补集覆盖所有记录且不重叠。
function matches(row,where){
  const tokens=[];
  where.forEach((c,i)=>{
    if(i)tokens.push(c.AndOr==='OR'?'||':'&&');
    if(c.GroupStart)tokens.push('(');
    const a=row[c.Name.replace(/^(?:A\.|Diy_Dingdan\.)/,'')],b=c.Value;
    let v=false;
    if(c.Type==='=')v=b===null?a==null:a===b;
    else if(c.Type==='<>')v=b===null?a!=null:a!=null&&a!==b;
    else if(c.Type==='In')v=a!=null&&b.includes(a);
    else if(c.Type==='NotIn')v=a!=null&&!b.includes(a);
    else if(c.Type==='>=')v=a!=null&&a>=b;
    else if(c.Type==='<')v=a!=null&&a<b;
    else throw Error('unsupported fixture operator '+c.Type);
    tokens.push(v?'true':'false');
    if(c.GroupEnd)tokens.push(')');
  });
  return !tokens.length||new Function('return '+tokens.join(' '))();
}
function fixture(params={},change){
  const rows=Array.from({length:60},(_,i)=>({Id:'N'+String(i).padStart(3,'0'),HetongJSSJ:'2027-11-20',FuwuJSSJ:'2027-11-20',DingdanZTZ:2,HetongZT:'未断约',DingdanSFXQ:'未续签',CreateTime:'2026-11-'+String(i%15+1).padStart(2,'0'),DingdanJE:i,KehuMC:'普通'}));
  for(let i=0;i<23;i++)rows.push({Id:'U'+String(i).padStart(3,'0'),HetongJSSJ:'2026-11-'+(17+i%4),FuwuJSSJ:i%2?null:'',DingdanZTZ:i%2?2:3,HetongZT:null,DingdanSFXQ:null,CreateTime:'2020-01-01',KehuMC:'临期'});
  const base={HetongJSSJ:'2026-11-19',FuwuJSSJ:'2027-11-20',DingdanZTZ:2,HetongZT:'未断约',DingdanSFXQ:'未续签',CreateTime:'2026-11-16'};
  [
    {Id:'pending',DingdanZTZ:1},{Id:'termination-pending',DingdanZTZ:5},{Id:'terminated',DingdanZTZ:4},
    {Id:'renewed',DingdanSFXQ:'已续签'},{Id:'broken',HetongZT:'已断约'},{Id:'service-expired',FuwuJSSJ:'2026-11-16'},
    {Id:'expired',HetongJSSJ:'2026-11-16'},{Id:'four-days',HetongJSSJ:'2026-11-21'},{Id:'empty',HetongJSSJ:''},
    {Id:'null-date',HetongJSSJ:null},{Id:'invalid',HetongJSSJ:'2026-02-30'},{Id:'null-state',DingdanZTZ:null}
  ].forEach(r=>rows.push({...base,...r}));
  const calls=[];
  const V8={Param:{ModuleEngineKey:'Diy_Dingdan',...params},OsClient:'xjy',CurrentUser:{Id:'staff'},Method:{
    GetCurrentToken(){return {OsClient:'xjy',CurrentUser:{Id:'staff'},Token:'session'};},
    ParseWhere(json){return JSON.parse(json).map(normalize);}
  },Http:{PostResponse(request){
    const p=JSON.parse(request.PostParamString);calls.push(p);
    assert.equal(request.Url,'https://api.jifulii.com/api/FormEngine/GetTableData');
    assert.equal(p._SysMenuId,MENU);assert.equal(p.FormEngineKey,'Diy_Dingdan');
    let selected=rows.filter(r=>matches(r,p._Where));
    if(p._Keyword)selected=selected.filter(r=>(r.KehuMC||'').includes(p._Keyword));
    for(const [field,range] of Object.entries(p._SearchDateTime||{}))selected=selected.filter(r=>r[field]>=range[0]&&r[field]<=range[1]);
    const sums=selected.reduce((n,r)=>n+(r.DingdanJE||0),0);
    selected.sort((a,b)=>{for(const [field,dir]of Object.entries(p._OrderBys)){if(a[field]!==b[field])return(a[field]>b[field]?1:-1)*(dir==='desc'?-1:1);}return 0;});
    const result={Code:1,Data:selected.slice((p._PageIndex-1)*p._PageSize,p._PageIndex*p._PageSize).map(r=>({...r})),DataCount:selected.length,DataAppend:{StatisticsFields:{DingdanJE:sums},ServerRunSql:'private'}};
    if(change)change(result,p,calls.length);
    return {StatusCode:200,Content:JSON.stringify(result)};
  }}};
  return {result:run(V8,Clock),calls,rows};
}
test('全局排序后分页，跨临期分界和末页无重复遗漏，汇总取整个筛选',()=>{
  const ids=[];
  for(let p=1;p<=7;p++){
    const {result:r,calls}=fixture({_PageIndex:p,_PageSize:15});
    assert.equal(r.Code,1,r.Msg);assert.equal(r.DataCount,95);assert.ok(calls.length<=5);
    assert.equal(r.DataAppend.ContractExpiry.UrgentCount,23);
    assert.equal(r.DataAppend.StatisticsFields.DingdanJE,1770);
    assert.equal(r.DataAppend.ServerRunSql,undefined);
    for(const row of r.Data){ids.push(row.Id);assert.equal(!!row.ContractExpiryAlert,row.Id.startsWith('U'));}
  }
  assert.equal(new Set(ids).size,95);assert.equal(ids.length,95);assert.ok(ids.slice(0,23).every(x=>x.startsWith('U')));
});
test('日期组内从近到远，今天到期显示明确标签',()=>{
  const {result:r}=fixture({_PageSize:100});assert.equal(r.Code,1,r.Msg);
  const urgent=r.Data.filter(x=>x.ContractExpiryAlert);
  assert.deepEqual(urgent.map(x=>x.HetongJSSJ),urgent.map(x=>x.HetongJSSJ).sort());
  assert.equal(urgent[0].ContractExpiryAlert.Label,'今天到期');
  assert.equal(urgent.at(-1).ContractExpiryAlert.Days,3);
});
test('关键词与用户顶层 OR 整体收窄；已有分组不丢括号',()=>{
  const where=[{Name:'KehuMC',Type:'=',Value:'普通',GroupStart:true},{AndOr:'OR',Name:'KehuMC',Type:'=',Value:'临期',GroupEnd:true},{AndOr:'AND',Name:'Id',Type:'<>',Value:'U000'}];
  const {result:r}=fixture({_Where:where,_Keyword:'临期',_PageSize:100});
  assert.equal(r.Code,1,r.Msg);assert.equal(r.DataCount,22);assert.equal(r.DataAppend.ContractExpiry.UrgentCount,22);
  assert.ok(r.Data.every(x=>x.Id.startsWith('U')&&x.Id!=='U000'));
});
test('普通订单保留用户组内排序，空结果成功',()=>{
  const {result:r}=fixture({_PageSize:100,_OrderBys:{DingdanJE:'asc'},_Keyword:'普通'});
  assert.equal(r.Code,1,r.Msg);assert.deepEqual(r.Data.map(x=>x.DingdanJE),Array.from({length:60},(_,i)=>i));
  const empty=fixture({_Keyword:'不存在'}).result;assert.equal(empty.Code,1,empty.Msg);assert.equal(empty.DataCount,0);
});

test('真实小程序列表参数可直接调用，搜索、状态、时间与翻页保持同一范围',async()=>{
  const {buildListApiEnginePayload}=await import('../src/platform/list-api-engine.mjs');
  const config={menuId:MENU,table:'Diy_Dingdan',statusField:'DingdanZTZ',periodField:'CreateTime',defaultOrderBy:'CreateTime',defaultOrderType:'DESC'};
  const mobile=(options={},range=null)=>({...buildListApiEnginePayload(config,options,range),FormEngineKey:config.table,_ClientType:'MiniProgram'});
  const first=fixture(mobile()).result;assert.equal(first.Code,1,first.Msg);assert.equal(first.DataCount,95);
  const query=mobile({keyword:' 临期 ',status:2,pageSize:10});
  const {result:r,calls}=fixture(query);assert.equal(r.Code,1,r.Msg);assert.equal(r.DataCount,11);
  assert.ok(r.Data.every(row=>row.DingdanZTZ===2&&row.ContractExpiryAlert));
  assert.ok(calls.every(p=>p._Keyword==='临期'&&!('Keyword' in p)));
  const second=fixture({...query,_PageIndex:2}).result;assert.equal(second.Code,1,second.Msg);assert.equal(second.Data.length,1);
  assert.equal(new Set([...r.Data,...second.Data].map(x=>x.Id)).size,11);
  assert.equal(fixture(mobile({keyword:'不存在'})).result.DataCount,0);
  const recent=fixture(mobile({},['2026-11-01','2026-11-30 23:59:59'])).result;
  assert.equal(recent.Code,1,recent.Msg);assert.equal(recent.DataAppend.ContractExpiry.UrgentCount,0);assert.equal(recent.DataCount,72);
});

test('两端关键词别名兼容，非法结构与冲突值继续拒绝',()=>{
  for(const p of [{Keyword:''},{Keyword:' 临期 '},{Keyword:'临期',_Keyword:'临期'},{Keyword:'临期',_Keyword:''}]){
    const r=fixture(p).result;assert.equal(r.Code,1,r.Msg);
  }
  for(const p of [{Keyword:{}},{Keyword:[]},{Keyword:1},{Keyword:'x'.repeat(201)},{_Keyword:{}},{Keyword:'临期',_Keyword:'普通'}]){
    const {result:r,calls}=fixture(p);assert.equal(r.Code,0,JSON.stringify(p));assert.equal(calls.length,0);
  }
});
test('非法参数、伪造身份、SQL及不平衡条件均失败关闭',()=>{
  for(const p of [{_PageSize:101},{_PageIndex:0},{_SysMenuId:'other'},{ModuleEngineKey:'Sys_User'},{sql:'select 1'},{_CurrentUser:{}},{_OrderBy:'Id desc;drop table x'},{_Where:[{Name:'Id',Type:'=',Value:'x',GroupStart:true}]}]){
    const r=fixture(p).result;assert.equal(r.Code,0,JSON.stringify(p));
  }
});
test('权限拒绝、截断、计数漂移不会伪装为空列表成功',()=>{
  for(const mutate of [(r)=>r.Code=1001,(r)=>r.Data=[],(r,p,n)=>{if(n>2)r.DataCount++;}])assert.equal(fixture({},mutate).result.Code,0);
});
test('真实 PC 传输语言参数兼容并传给原生查询；非法语言字段拒绝',()=>{
  for(const locale of ['zh-CN','en','zh_CN']){
    const {result:r,calls}=fixture({_Lang:locale,OsClient:'xjy',_ClientType:'PC',_IsTree:false,_SelectFields:['Id']});
    assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.length,15);assert.ok(calls.every(x=>x._Lang===locale));
  }
  for(const lang of [{},'x\nAuthorization:evil'])assert.equal(fixture({_Lang:lang}).result.Code,0);
});
test('完整 HTTP 宿主元数据不被误判为业务参数，也不转发给查询',()=>{
  const host={_HttpMethod:'POST',_RequestPath:'/apiengine/xjy-order-expiry-list',_RequestScheme:'https',
    _RequestHost:'api.jifulii.com',_RequestPathBase:'',_ContentType:'application/json',
    _RawBody:'{"ModuleEngineKey":"Diy_Dingdan","_Lang":"zh-CN"}',_RouteValues:{},
    _RequestMethod:'POST',_RequestApiEngineKey:'xjy-order-expiry-list',_ClientIP:'127.0.0.1'};
  const {result:r,calls}=fixture({...host,_Lang:'zh-CN',ApiAddress:'/apiengine/xjy-order-expiry-list'});
  assert.equal(r.Code,1,r.Msg);assert.equal(r.DataCount,95);
  assert.ok(calls.every(p=>Object.keys(host).every(k=>!(k in p))));
  // 与真实宿主源码的注入键对照，防止只测试内部执行而遗漏 HTTP 请求管线。
  const controller=fs.readFileSync(path.join(__dirname,'../../Microi.Server/Microi.net.Api/Controllers/ApiEngineController.cs'),'utf8');
  const injection=controller.slice(controller.indexOf('var trustedHttpRequest ='),controller.indexOf('//调用方式 Server、Client',controller.indexOf('var trustedHttpRequest =')));
  const keys=[...injection.matchAll(/param\["([^"]+)"\]\s*=/g)].map(x=>x[1]);
  assert.ok(keys.length>=7);assert.ok(keys.every(k=>Object.hasOwn(host,k)),keys.join(','));
});
