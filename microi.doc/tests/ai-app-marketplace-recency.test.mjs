import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import crypto from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const source=await fs.readFile(new URL('../scripts/engines/official-ai-apps.js',import.meta.url),'utf8')
const viewSource=await fs.readFile(new URL('../scripts/engines/official-marketplace-app-open.js',import.meta.url),'utf8')
const favoriteSource=await fs.readFile(new URL('../scripts/engines/official-ai-app-favorite.js',import.meta.url),'utf8')
const contract=JSON.parse(await fs.readFile(new URL('../scripts/engines/official-website-engines.contract.json',import.meta.url),'utf8'))
test('官网三引擎唯一责任源、版本与线上原始字节合同一致',async()=>{
 assert.equal(contract.scope,'official-website-only');assert.equal(contract.target.apiBase,'https://api.microi.net');assert.equal(contract.target.osClient,'iTdos');assert.equal(contract.platformPackageOwner,null);assert.equal(new Set(contract.engines.map(x=>x.apiEngineKey)).size,3);assert.equal(new Set(contract.engines.map(x=>x.file)).size,3)
 for(const item of contract.engines){const bytes=await fs.readFile(new URL('../scripts/engines/'+item.file,import.meta.url));assert.equal(bytes.length,item.bytes);assert.equal(bytes.includes(13),false);assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),item.sha256);assert.ok(bytes.toString().includes('Version: '+item.version));assert.ok(bytes.toString().includes('ApiEngineKey: '+item.apiEngineKey))}
})
const row=(Id,rest={})=>({Id,AppKey:'app-'+Id,AppName:'制造应用 '+Id,ApplicationType:'Platform',Category:'business',IsApprove:1,IsPublic:1,IsRecommend:1,...rest})
function list(rows,params={}){let reads=0;const result=new Function('V8',source)({Param:{PageIndex:1,PageSize:24,SortBy:'AppUpdateTime',...params},SysConfig:{},FormEngine:{GetTableData(_table,q){reads++;const begin=(q._PageIndex-1)*q._PageSize;return {Code:1,Data:rows.slice(begin,begin+q._PageSize),DataCount:rows.length}}}});return {result,reads}}
test('最近更新选择AppUpdateTime和UpdateTime的较新有效值，CreateTime兜底',()=>{
 const rows=[row('old',{AppUpdateTime:'2026-09-01 12:00:00'}),row('edited',{AppUpdateTime:'2026-01-01 00:00:00',UpdateTime:'2026-11-05 09:00:00'}),row('created',{AppUpdateTime:null,UpdateTime:null,CreateTime:'2026-11-05 08:00:00'}),row('unknown',{AppUpdateTime:'bad',UpdateTime:'2026-02-30 12:00:00'})]
 const {result}=list(rows);assert.deepEqual(result.Data.map(r=>r.Id),['edited','created','old','unknown']);assert.equal(result.Data[0].AppUpdateTime,'2026-11-05 09:00:00')
})
test('有效时间跨表示格式比较、日期平局按Id稳定且相同比较为零',()=>{
 const rows=[row('z',{AppUpdateTime:'2026-11-05 08:00:00'}),row('a',{AppUpdateTime:'2026-11-05T00:00:00Z'}),row('latest',{AppUpdateTime:'2026-11-05T01:00:00+00:00'})]
 assert.deepEqual(list(rows).result.Data.map(r=>r.Id),['latest','a','z']);assert.deepEqual(list([...rows].reverse()).result.Data.map(r=>r.Id),['latest','a','z'])
 const compare=new Function(source.slice(0,source.indexOf('var applicationTypeAliases ='))+';return compareByRequestedSort')();assert.equal(compare(rows[0],rows[0],'AppUpdateTime',-1),0)
})

test('官方无时区审计值与+08/Z同刻等价，真实较新时间不会跨格式误排',()=>{
 const rows=[row('z-local',{AppUpdateTime:'2026-11-05 12:00:00'}),row('b-offset',{AppUpdateTime:'2026-11-05T12:00:00+08:00'}),row('a-utc',{AppUpdateTime:'2026-11-05T04:00:00Z'}),row('newer',{AppUpdateTime:'2026-11-05T05:00:00Z'})]
 assert.deepEqual(list(rows).result.Data.map(r=>r.Id),['newer','a-utc','b-offset','z-local'])
 const {result}=list([row('audit-newer',{AppUpdateTime:'2026-11-05T12:00:00+08:00',UpdateTime:'2026-11-05 12:30:00'}),row('declared-newer',{AppUpdateTime:'2026-11-05T05:00:00Z',UpdateTime:'2026-11-05 12:00:00'})]);assert.deepEqual(result.Data.map(r=>r.Id),['declared-newer','audit-newer']);assert.equal(result.Data[1].AppUpdateTime,'2026-11-05 12:30:00')
})

test('官方UTC+08跨日及正负偏移在不同进程TZ中保持同一时间轴',()=>{
 const program=`import fs from 'node:fs';const source=fs.readFileSync(${JSON.stringify(fileURLToPath(new URL('../scripts/engines/official-ai-apps.js',import.meta.url)))},'utf8');const f=new Function(source.slice(0,source.indexOf('var applicationTypeAliases ='))+';return validCatalogTime')();console.log(JSON.stringify(['2026-11-05','2026-11-04T16:00:00Z','2026-11-05T00:00:00+0800','2026-11-04T11:00:00-05:00'].map(x=>f(x).time)))`
 const expected=Date.UTC(2026,10,4,16),results=[]
 for(const TZ of ['UTC','America/Los_Angeles','Asia/Shanghai']){const run=spawnSync(process.execPath,['--input-type=module','-e',program],{env:{...process.env,TZ},encoding:'utf8'});assert.equal(run.status,0,run.stderr);const times=JSON.parse(run.stdout);assert.deepEqual(times,[expected,expected,expected,expected]);results.push(times)}
 assert.deepEqual(results[0],results[1]);assert.deepEqual(results[1],results[2])
})
test('推荐和分类先约束，私有/未发布仍拒绝，计数排序保持原语义',()=>{
 const rows=[row('ordinary',{IsRecommend:0,UpdateTime:'2099-01-01',ViewCount:999}),row('recommended',{UpdateTime:'2026-01-01',ViewCount:2}),row('other',{Category:'office',UpdateTime:'2099-01-01'}),row('private',{IsPublic:0,UpdateTime:'2099-01-01'}),row('draft',{ApplicationType:'Web',Status:'Draft',BuildStatus:'Success',UpdateTime:'2099-01-01'})]
 assert.deepEqual(list(rows,{Category:'business'}).result.Data.map(r=>r.Id),['recommended','ordinary']);assert.deepEqual(list(rows,{Category:'business',Recommended:true}).result.Data.map(r=>r.Id),['recommended']);assert.deepEqual(list(rows,{Category:'business',SortBy:'ViewCount'}).result.Data.map(r=>r.Id),['recommended','ordinary'])
})
test('超过首24条及内部1000行边界仍全局排序分页，不漏项或重复',()=>{
 const rows=Array.from({length:1055},(_,i)=>row(String(i).padStart(4,'0'),{AppUpdateTime:'2026-01-01',UpdateTime:null}));rows[1054]=row('fresh',{AppUpdateTime:null,UpdateTime:'2026-11-05 11:00:00'});
 const first=list(rows),second=list(rows,{PageIndex:2});assert.equal(first.reads,2);assert.equal(first.result.DataCount,1055);assert.equal(first.result.Data[0].Id,'fresh');assert.equal(first.result.Data.length,24);assert.equal(second.result.Data.length,24);assert.equal(new Set([...first.result.Data,...second.result.Data].map(r=>r.Id)).size,48)
 assert.deepEqual(second.result.Data.map(r=>r.Id),rows.slice(23,47).map(r=>r.Id));assert.equal(list(rows,{Keyword:'fresh'}).result.Data[0].Id,'fresh')
})
function counters(){const app=row('owned-fixture',{ViewCount:4,InstallCount:2,FavoriteCount:0,AppVersion:'v1.0.0',AppUpdateTime:'2026-01-01 00:00:00',UpdateTime:'2026-02-01 00:00:00'}),favorite={Id:'own-favorite',Status:'Removed'},sqls=[],saved=[];const query=sql=>{const params={};sqls.push(sql);return {AddInParameter(key,value){params[key]=value;return this},ToScalar(){return favorite.Status==='Active'?1:0},First(){return {...app}},ExecuteNonQuery(){if(/SET\s+[`"]?ViewCount/i.test(sql))app.ViewCount++;else if(/SET\s+[`"]?FavoriteCount/i.test(sql))app.FavoriteCount=params['@p0'];return 1}}};const V8={Param:{AppId:app.Id,Action:'Set',IsFavorite:true},CurrentUser:{Id:'own-user'},OsClient:'iTdos',SysConfig:{},Db:{FromSql:query},DbTrans:{FromSql:query},FormEngine:{GetFormData(table){return {Code:1,Data:{...(table==='sys_microistore'?app:favorite)}}},UptFormData(table,form){saved.push({table,form});if(table==='sys_microistore'){Object.assign(app,form);app.UpdateTime='2099-01-01 00:00:00'}else Object.assign(favorite,form);return {Code:1}},AddFormData(){throw new Error('fixture already exists')}}};return {app,favorite,sqls,saved,V8}}
test('匿名浏览只原子增加计数，不改变修改时间、版本或内容',()=>{
 const h=counters(),before={...h.app};const result=new Function('V8',viewSource)(h.V8);assert.equal(result.Code,1);assert.equal(h.app.ViewCount,before.ViewCount+1);assert.equal(h.app.UpdateTime,before.UpdateTime);assert.equal(h.app.AppUpdateTime,before.AppUpdateTime);assert.equal(h.app.AppVersion,before.AppVersion);assert.equal(h.saved.filter(s=>s.table==='sys_microistore').length,0);assert.ok(h.sqls.some(s=>/COALESCE\s*\(\s*[`"]?ViewCount/i.test(s)));assert.equal(h.sqls.some(s=>/SET[\s\S]*UpdateTime/i.test(s)),false)
})
test('本人收藏状态幂等写入和计数在原事务，保持应用排序时间',()=>{
 const h=counters(),before={...h.app};const run=new Function('V8','DateNow',favoriteSource);assert.equal(run(h.V8,()=> '2026-11-05 10:00:00').Code,1);assert.equal(h.favorite.Status,'Active');assert.equal(h.app.FavoriteCount,1);assert.equal(h.app.UpdateTime,before.UpdateTime);assert.equal(h.app.AppUpdateTime,before.AppUpdateTime);assert.equal(h.app.AppVersion,before.AppVersion);assert.equal(run(h.V8,()=> '2026-11-05 10:00:00').Code,1);assert.equal(h.app.FavoriteCount,1);assert.equal(h.saved.filter(s=>s.table==='sys_microistore').length,0);assert.equal(h.sqls.some(s=>/SET[\s\S]*UpdateTime/i.test(s)),false)
 h.V8.CurrentUser={};assert.equal(run(h.V8,()=> '').Code,0)
})
