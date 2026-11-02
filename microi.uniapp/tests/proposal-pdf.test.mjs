import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { aggregateInstallationPointCosts, calculateInstallationPointCosts } from '../src/tenants/xjy/proposal-cost-model.mjs'
import { proposalPdfPresentation, exportProposalPdf } from '../src/tenants/xjy/proposal-pdf.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const source = fs.readFileSync(path.join(root, 'microi.uniapp/src/tenants/xjy/api-engines/xjy_export_proposal_pdf.js'), 'utf8')
const ID = 'a892f4a1-e82e-4a1e-b707-4cbfebf4d0f0'
const seed = { Id:'p1', AnzhuangCS:'三楼茶水间', ShebeiXH:'MODEL-01', ShebeiMC:'商用直饮机', ShebeiSL:2,
  Renshu:100, DangqianYSFS:'开水机', DangqianYSSBSL:1, ShebeiDJZL:1000, ShebeiDJ:7000, GenghuanLXJG:500 }

function run(options = {}) {
  const points = options.points || [seed]
  const costs = aggregateInstallationPointCosts(points, 5)
  const calls = { urls:[], signed:[], pages:[], overlays:[], reads:[] }
  const plan = {Id:ID,CustomerId:'c1',FanganMC:'企业饮水方案',YujiHZSJ:'2026-11-02',Years:5,PointCount:points.length,
    DeviceCount:costs.HezuoHYSSBSL,CostFields:costs,CurrentAnnualCost:costs.DangqianYSZCBAll,CurrentMultiYearCost:costs.DuonianLJCB,
    RentalAnnualCost:costs.HezuoHYSZCBAll,BuyoutAnnualCost:costs.HezuoHYSZCBAllMD,RentalMultiYearCost:costs.DuonianLJCBAfter,
    BuyoutMultiYearCost:costs.DuonianLJCBMD,Locations:points.map(p=>({...p,...calculateInstallationPointCosts(p,5)}))}
  const jpeg = '/9j/2Q=='
  const V8 = {
    Param:{ProposalId:options.id || ID},CurrentUser:options.anonymous?null:{Id:'user'},SysConfig:{FileServer:'https://cdn.example.com'},OsClient:'test',
    ApiEngine:{Run(){return options.denied?{Code:0,Msg:'无权查看'}:{Code:1,Data:[plan]}}},
    FormEngine:{
      GetTableData(table){calls.reads.push(table);return {Code:1,Data:table==='diy_anzhuang_dw'
        ? points.map(p=>({Id:p.Id,ShebeiXH:p.ShebeiXH,ShebeiXHID:options.noLink?'':'product',XianchangZP:options.attachment || ''}))
        : [{Id:'product',ShangpinBH:'MODEL-01',Tupian:options.photo === undefined?[{Path:'/test/device.jpg',Limit:!!options.privateImage}]:options.photo}] }},
      GetFormData(){return {Code:1,Data:{KehuMC:'示例客户'}}}
    },
    Db:{FromSql(){const q={AddInParameter(){return q},ToArray(){return ['4ea63095-5405-4c7c-8959-2a332df869ac','01KWGBHM4NSMHEZDDG51Z4JE2H','01KWGBMZ39BQ2YGXMD4FNNE5FQ'].map(Id=>({Id,Config:JSON.stringify({ImgUpload:{Limit:!!options.privateField}})}))}};return q}},
    Http:{GetResponse({Url}){calls.urls.push(Url);return {StatusCode:options.badImage?403:200,RawBytes:Buffer.from(jpeg,'base64')}}},
    Method:{GetPrivateFileUrl(p){calls.signed.push(p);return options.signFailure?{Code:0}:{Code:1,Data:{Url:'https://private.example.com/signed'}}}},
    Image:{
      Resize(){return {Code:1,Data:{FileByteBase64:jpeg,Width:300,Height:600}}},
      Create(p){calls.pages.push(p);return {Code:1,Data:{FileByteBase64:jpeg}}},
      Overlay(p){calls.overlays.push(p);return options.overlayFailure?{Code:0,Msg:'合成失败'}:{Code:1,Data:{FileByteBase64:jpeg}}}
    },
    Base64:{StringToBase64:s=>Buffer.from(s).toString('base64')}
  }
  const sandbox = {V8,DateNow:()=> '20261102',System:{Convert:{FromBase64String:s=>Buffer.from(s,'base64'),ToBase64String:b=>Buffer.from(b).toString('base64')}}}
  const result = vm.runInNewContext(`(function(){${source}\n})()`, sandbox)
  const texts = calls.pages.flatMap(p=>p.Elements.filter(e=>e.Type==='text').map(e=>e.Text))
  return { result, calls, texts }
}

test('每个点位含型号和真实图层，同型号只下载一次，PDF xref 指向真实对象',()=>{
  const {result,calls,texts}=run({points:[seed,{...seed,Id:'p2',AnzhuangCS:'一楼大厅'}]})
  assert.equal(result.Code,1)
  assert.equal(result.Data.PointCount,2)
  assert.equal(calls.urls.length,1)
  assert.equal(calls.overlays.flatMap(o=>o.Images.filter(i=>i.ZIndex===10)).length,2)
  assert.ok(texts.some(s=>s.includes('三楼茶水间')))
  assert.ok(texts.some(s=>s.includes('一楼大厅')))
  assert.equal(result.Data.WarningCount,0)
  const pdf=Buffer.from(result.Data.FileByteBase64,'base64').toString('ascii')
  assert.ok(pdf.startsWith('%PDF-1.4'))
  const xref=Number(/startxref\n(\d+)/.exec(pdf)[1])
  assert.equal(pdf.slice(xref,xref+4),'xref')
  const offsets=pdf.slice(xref).split('\n').slice(3).filter(s=>/^\d{10} 00000 n/.test(s))
  offsets.forEach((s,i)=>assert.ok(pdf.slice(Number(s.slice(0,10))).startsWith(`${i+1} 0 obj`)))
})
test('未登录或无权访问，禁止读取关联产品和图片',()=>{
  for(const options of [{anonymous:true},{denied:true},{id:'bad'}]){
    const {result,calls}=run(options);assert.equal(result.Code,0);assert.equal(calls.reads.length,0);assert.equal(calls.urls.length,0)
  }
})
test('缺报价不能把其他点位部分合计显示为整套报价；零元有效',()=>{
  const {result,texts}=run({points:[seed,{...seed,Id:'p2',ShebeiDJZL:null,GenghuanLXJG:null}]})
  assert.equal(result.Code,1)
  assert.ok(result.Data.Warnings.some(s=>s.includes('租赁')))
  assert.ok(texts.includes('1/2'))
  assert.ok(texts.includes('待完善'))
  assert.equal(run({points:[{...seed,ShebeiDJZL:0,ShebeiDJ:0,GenghuanLXJG:0}]}).result.Data.WarningCount,0)
})
test('缺图、缺关联均显式提示，不按型号猜图',()=>{
  for(const options of [{photo:''},{noLink:true},{badImage:true}]){
    const {result,texts}=run(options);assert.equal(result.Code,1);assert.ok(result.Data.WarningCount>0);assert.ok(texts.includes('设备图片待补充'))
  }
})
test('私有图片或字段签发失败时不会回退公开地址',()=>{
  for(const options of [{privateImage:true},{privateField:true}]){
    const {result,calls}=run({...options,signFailure:true});assert.equal(result.Code,1);assert.ok(result.Data.WarningCount>0);assert.equal(calls.urls.length,0)
  }
})
test('拒绝外部地址、路径穿越和编码穿越；保留授权 CDN 绝对地址',()=>{
  for(const photo of ['https://evil.example.com/a.jpg','/a/../b.jpg','/%252e%252e/a.jpg','//127.0.0.1/a'])assert.equal(run({photo}).calls.urls.length,0)
  assert.equal(run({photo:'https://cdn.example.com/test/a.jpg'}).calls.urls.length,1)
})
test('照片合成失败不能返回假成功，超量点位不能静默截断',()=>{
  assert.equal(run({overlayFailure:true}).result.Code,0)
  assert.equal(run({points:Array.from({length:31},(_,i)=>({...seed,Id:'p'+i}))}).result.Code,0)
})
test('较长型号与多选用水需求可换行，现场图按附页输出',()=>{
  const {result,texts}=run({points:[{...seed,ShuiwenYQ:'["开水","常温水"]',ShuizhiYQ:'直饮水'}],attachment:'[{"Path":"/test/site.jpg"}]'})
  assert.equal(result.Code,1);assert.ok(result.Data.PageCount>=3);assert.ok(texts.some(s=>s.includes('开水、常温水')));assert.ok(texts.includes('现场资料与安装效果'))
})
test('只有已保存需求方案查看态展示按钮',()=>{
  const c={tableName:'diy_kehufaxx',mode:'View',rowId:ID,state:{}}
  assert.equal(proposalPdfPresentation(c).viewActions.length,1)
  for(const patch of [{mode:'Edit'},{rowId:''},{tableName:'other'}])assert.equal(proposalPdfPresentation({...c,...patch}),null)
})
test('客户端防止重复导出，错误后恢复按钮，发送参数只有方案 ID',async()=>{
  const c={tableName:'diy_kehufaxx',mode:'View',rowId:ID,state:{},form:{secret:'不发送'}}
  let resolve,requests=0,opened=0,toasts=[],events=[]
  const deps={api:async(key,params,options)=>{requests++;assert.deepEqual(params,{ProposalId:ID});assert.equal(options.timeout,120000);return new Promise(r=>{resolve=r})},open:async()=>{opened++},ui:{showLoading(){events.push('loading')},hideLoading(){events.push('hide')},showToast(t){events.push('toast');toasts.push(t.title)}}}
  const pending=exportProposalPdf(c,deps)
  await exportProposalPdf(c,deps);assert.equal(requests,1)
  resolve({Code:0,Msg:'明确错误'});await pending
  assert.equal(c.state.proposalPdfExporting,false);assert.equal(opened,0);assert.deepEqual(toasts,['明确错误'])
  assert.deepEqual(events,['loading','hide','toast'])
})
