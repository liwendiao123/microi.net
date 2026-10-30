import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
const source=fs.readFileSync(new URL('./mci-tree-drag-sort.js',import.meta.url),'utf8');
const initial=()=>[
 {Id:'a',ParentId:'',Sort:3,ParentIds:'',HasChild:1},
 {Id:'b',ParentId:'',Sort:77,ParentIds:'',HasChild:1},
 {Id:'a1',ParentId:'a',Sort:5,ParentIds:'a',HasChild:1},
 {Id:'a2',ParentId:'a',Sort:50,ParentIds:'a',HasChild:0},
 {Id:'a11',ParentId:'a1',Sort:1,ParentIds:'a,a1',HasChild:0},
 {Id:'b1',ParentId:'b',Sort:42,ParentIds:'b',HasChild:0}
];
function host(rows=initial(),options={}) {
 let data=structuredClone(rows),lastSql='',updates=[],authorizations=[];
 async function run(request){let staged=structuredClone(data);const sandbox={V8:{Param:request,CurrentUser:{Id:'server-user'},OsClient:'tenant',OsClientModel:{DbType:options.provider||'MySql'},FormEngine:{
  GetFormData(table,input){return {Code:1,Data:table==='sys_menu'?{Id:'menu',DiyTableId:'table',TreeDragSortEnabled:1,TreeDragSortField:'Sort',SelectApi:options.selectApi||'',SqlWhere:options.sqlWhere||''}:table==='diy_table'?{Id:'table',Name:'Biz_Flat',IsTree:options.flat?0:1}:options.relation&&input.Id?{Readonly:options.readonly?1:0,Config:JSON.stringify({TableChildTableId:'table',TableChildSysMenuId:'menu',TableChildFkFieldName:'OwnerId'})}:{Name:'Sort',Type:'int',Readonly:0}}},
  async AuthorizeClientTableOperationAsync(input,operation){authorizations.push({input:structuredClone(input),operation});return {Code:options.denyList&&operation==='List'||options.denied&&options.denied===input.Id?0:1}},
  UptFormData(table,input){const update=Object.fromEntries(Object.entries(input).filter(([key])=>!key.startsWith('_')));updates.push(update);Object.assign(staged.find(row=>row.Id===input.Id),update);return {Code:options.failWrite===input.Id?0:1}}
 },EncryptHelper:{Sha256Hex:s=>crypto.createHash('sha256').update(s).digest('hex')},DbTrans:{FromSql(sql){lastSql=sql;let scope;return{AddInParameter(key,value){scope=value;return this},ToArray:()=>structuredClone(staged).filter(row=>scope===undefined||row.OwnerId===scope).sort((a,b)=>a.Id.localeCompare(b.Id))}}},Method:{TreeMutationClientOperation(input){
  if(input.Action==='Context')return{Code:1,Data:{TableName:'Biz_Tree',SortField:'Sort',ParentField:'ParentId',AncestorField:'ParentIds',HasChildrenField:'HasChild',DbType:options.provider||'MySql'}};
  updates=structuredClone(input.Rows);
  for(const update of input.Rows){if(options.denied===update.Id)return{Code:0,Msg:'NoAuth'};Object.assign(staged.find(row=>row.Id===update.Id),update)}
  return{Code:1};
 }}}};const result=JSON.parse(JSON.stringify(await vm.runInNewContext('(async function(){'+source+'})()',sandbox)));
  if(result.Code===1)data=staged;return result;
 }
 return{run,async move(moved,target,position,extra={}){const snapshot=(await run({Action:'Snapshot',MenuId:'menu',...extra})).Data.Snapshot;return run({Action:'Move',MenuId:'menu',MovedId:moved,TargetId:target,Position:position,ExpectedSnapshot:snapshot,...extra})},get rows(){return data},get sql(){return lastSql},get updates(){return updates},get authorizations(){return authorizations}};
}
test('同级拖动按间隔10重排全部兄弟节点',async()=>{const h=host();assert.equal((await h.move('a2','a1','Before')).Code,1);assert.equal(h.rows.find(r=>r.Id==='a2').Sort,10);assert.equal(h.rows.find(r=>r.Id==='a1').Sort,20);assert.deepEqual(h.updates.map(r=>r.Id).sort(),['a1','a2']);});
test('跨级移动维护两组兄弟、父标记和完整子树祖先链',async()=>{const h=host();assert.equal((await h.move('a1','b','Inside')).Code,1);const by=id=>h.rows.find(r=>r.Id===id);assert.equal(by('a1').ParentId,'b');assert.equal(by('a1').Sort,20);assert.equal(by('b1').Sort,10);assert.equal(by('a2').Sort,10);assert.equal(by('a11').ParentIds,'b,a1');assert.equal(by('a1').ParentIds,'b');assert.equal(by('a').HasChild,1);});
test('移出最后一个子级清空父标记并支持根级',async()=>{const h=host();assert.equal((await h.move('b1','','Root')).Code,1);assert.equal(h.rows.find(r=>r.Id==='b').HasChild,0);assert.equal(h.rows.find(r=>r.Id==='b1').ParentId,'');assert.deepEqual(h.rows.filter(r=>!r.ParentId).map(r=>r.Sort).sort((a,b)=>a-b),[10,20,30]);});
test('旧库零Guid根节点参与统一同级重排',async()=>{const rows=initial();rows[0].ParentId='00000000-0000-0000-0000-000000000000';rows[1].ParentId='0';const h=host(rows);assert.equal((await h.move('b','a','Before')).Code,1);assert.equal(h.rows.find(r=>r.Id==='b').Sort,10);assert.equal(h.rows.find(r=>r.Id==='a').Sort,20);});
test('循环、缺失父节点和非法位置不产生写入',async()=>{const h=host();const before=structuredClone(h.rows);assert.equal((await h.move('a','a11','Inside')).Code,0);assert.equal((await h.move('a','a','Before')).Code,0);assert.equal((await h.move('a','missing','Inside')).Code,0);assert.equal((await h.move('a','b','Unknown')).Code,0);assert.deepEqual(h.rows,before);});
test('过期快照拒绝覆盖别人提交的排序',async()=>{const h=host();const snapshot=(await h.run({MenuId:'menu'})).Data.Snapshot;await h.move('b','a','Before');const current=structuredClone(h.rows);const r=(await h.run({MenuId:'menu',Action:'Move',MovedId:'a2',TargetId:'a1',Position:'Before',ExpectedSnapshot:snapshot}));assert.equal(r.DataAppend.ReasonCode,'TREE_SNAPSHOT_CONFLICT');assert.deepEqual(h.rows,current);});
test('受影响的任一兄弟无编辑权限时整批事务回滚',async()=>{const h=host(initial(),{denied:'a1'});const before=structuredClone(h.rows);assert.equal((await h.move('a2','a1','Before')).Code,0);assert.deepEqual(h.rows,before);});
test('只接受意图参数，宿主注入参数被忽略，禁止表名和身份覆盖',async()=>{const h=host();assert.equal((await h.run({MenuId:'menu',_DeviceId:'device',_RequestScheme:'https',_RequestHost:'local',TestParam1:'debug'})).Code,1);assert.equal((await h.run({MenuId:'menu',TableName:'sys_user'})).Code,0);assert.equal((await h.run({MenuId:'menu',TestParam1:{Level:9999}})).Code,0);});
for(const provider of ['MySql','SqlServer','PostgreSql','Oracle','DaMeng','Kingbase'])test(provider+' 快照不取写锁、移动仍限量锁定',async()=>{const h=host(initial(),{provider});assert.equal((await h.run({MenuId:'menu'})).Code,1);assert.match(h.sql,/20001/);assert.doesNotMatch(h.sql,/FOR UPDATE|UPDLOCK|HOLDLOCK/);if(['Oracle','DaMeng'].includes(provider)){assert.match(h.sql,/ROWNUM <= 20001/);assert.doesNotMatch(h.sql,/FETCH FIRST/);}assert.equal((await h.move('b','a','Before')).Code,1);assert.match(h.sql,/FOR UPDATE|UPDLOCK/);});

const flatRows=()=>[{Id:'a',Sort:10,OwnerId:'p1'},{Id:'b',Sort:20,OwnerId:'p1'},{Id:'c',Sort:30,OwnerId:'p1'},{Id:'z',Sort:7,OwnerId:'p2'}];
const child={ParentFieldId:'relation',ParentValue:'p1',ParentRowId:'p1',ParentFormMode:'Edit',Parent:{ParentRowId:'order'}};
test('普通子表仅重排当前父行，分页外同级参与、相邻未变行不写入',async()=>{const h=host(flatRows(),{flat:true,relation:true});assert.equal((await h.move('b','a','Before',{TableChildAuth:child})).Code,1);assert.deepEqual(h.rows.map(row=>row.Sort),[20,10,30,7]);assert.deepEqual(h.updates.map(row=>row.Id),['b','a']);assert.match(h.sql,/`OwnerId`=@scope/);assert.ok(h.authorizations.every(a=>a.input._CurrentUser.Id==='server-user'&&JSON.stringify(a.input._TableChildAuth)===JSON.stringify(child)));});
test('跨父行的目标和普通列表 Inside/Root 均拒绝',async()=>{const h=host(flatRows(),{flat:true,relation:true});for(const [target,position] of [['z','Before'],['b','Inside'],['','Root']])assert.equal((await h.move('a',target,position,{TableChildAuth:child})).Code,0);assert.deepEqual(h.rows,flatRows());});
test('普通列表不把查询接口报表、范围表达式或只读子表当物理行排序',async()=>{for(const options of [{selectApi:'report'},{sqlWhere:'x=1'},{relation:true,readonly:true},{denyList:true}]){const h=host(flatRows(),{flat:true,...options});const r=await h.run({MenuId:'menu',TableChildAuth:options.relation?child:null});assert.equal(r.Code,0);assert.equal(h.sql,'');}});
test('普通子表每个受影响行必须通过 Edit，失败不产生部分写入',async()=>{const h=host(flatRows(),{flat:true,relation:true,denied:'a'});assert.equal((await h.move('b','a','Before',{TableChildAuth:child})).Code,0);assert.deepEqual(h.rows,flatRows());assert.equal(h.updates.length,0);});
test('普通子表写事件失败与过期快照均整批回滚',async()=>{const h=host(flatRows(),{flat:true,relation:true,failWrite:'a'});assert.equal((await h.move('b','a','Before',{TableChildAuth:child})).Code,0);assert.deepEqual(h.rows,flatRows());const k=host(flatRows(),{flat:true,relation:true});const snapshot=(await k.run({MenuId:'menu',TableChildAuth:child})).Data.Snapshot;await k.move('b','a','Before',{TableChildAuth:child});const before=structuredClone(k.rows);assert.equal((await k.run({MenuId:'menu',TableChildAuth:child,Action:'Move',MovedId:'a',TargetId:'b',Position:'Before',ExpectedSnapshot:snapshot})).Code,0);assert.deepEqual(k.rows,before);});
