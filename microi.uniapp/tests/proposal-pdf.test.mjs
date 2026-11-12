import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { aggregateInstallationPointCosts, calculateInstallationPointCosts } from '../src/tenants/xjy/proposal-cost-model.mjs'
import { proposalPdfPresentation, exportProposalPdf } from '../src/tenants/xjy/proposal-pdf.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const source = fs.readFileSync(path.join(root, 'microi.uniapp/src/tenants/xjy/api-engines/xjy_export_proposal_pdf.js'), 'utf8')
// 使用交付脚本自身的协议构造配置夹具，测试无需访问租户私有微服务源码目录。
const bootstrap=source.slice(0,source.indexOf('if(!V8.CurrentUser'))
const templateKit=vm.runInNewContext('(function(){'+bootstrap+';return createProposalPdfTemplateKit();})()')
const ID = 'a892f4a1-e82e-4a1e-b707-4cbfebf4d0f0'
const sourceRow=(Name,TableName='diy_kehufaxx')=>({Name,Label:Name,TableName,Component:'Text',Config:'{}'})
const seed = { Id:'p1', AnzhuangCS:'三楼茶水间', ShebeiXH:'MODEL-01', ShebeiMC:'商用直饮机', ShebeiSL:2,
  Renshu:100, DangqianYSFS:'开水机', DangqianYSSBSL:1, ShebeiDJZL:1000, ShebeiDJ:7000, GenghuanLXJG:500 }

function run(options = {}) {
  const points = options.points || [seed]
  const years = options.years || 5
  const costs = aggregateInstallationPointCosts(points, years)
  const calls = { urls:[], signed:[], pages:[], overlays:[], reads:[], bulk:0, cacheWrites:[], releases:0 }
  const plan = {Id:ID,CustomerId:'c1',FanganMC:'企业饮水方案',YujiHZSJ:'2026-11-02',Years:years,PointCount:points.length,
    DeviceCount:costs.HezuoHYSSBSL,CostFields:costs,CurrentAnnualCost:costs.DangqianYSZCBAll,CurrentMultiYearCost:costs.DuonianLJCB,
    RentalAnnualCost:costs.HezuoHYSZCBAll,BuyoutAnnualCost:costs.HezuoHYSZCBAllMD,RentalMultiYearCost:costs.DuonianLJCBAfter,
    BuyoutMultiYearCost:costs.DuonianLJCBMD,Locations:points.map(p=>({...p,...calculateInstallationPointCosts(p,years)}))}
  const jpeg = options.jpeg || '/9j/2Q=='
  const cache = options.cache || new Map()
  const V8 = {
    Param:{ProposalId:options.id || ID},CurrentUser:options.anonymous?null:{Id:options.user || 'user'},SysConfig:{FileServer:'https://cdn.example.com'},OsClient:options.tenant || 'test',
    EncryptHelper:{SHA256:s=>createHash('sha256').update(s).digest('hex')},
    Cache:{Get(key){if(options.cacheFailure)throw new Error('Redis unavailable');return cache.get(key)},Set(key,value,ttl){if(options.cacheFailure)throw new Error('Redis unavailable');calls.cacheWrites.push({key,ttl});cache.set(key,value)}},
    ApiEngine:{Run(key){if(key==='xjy_proposal_pdf_template')return options.templateDenied?{Code:0,Msg:'模板无权限'}:{Code:1,Data:{Layout:options.layout||templateKit.defaults(),VersionId:options.templateVersion||'v1',Version:1,Hash:JSON.stringify(options.layout||{})}};return options.denied?{Code:0,Msg:'无权查看'}:{Code:1,Data:[plan]}}},
    FormEngine:{
      GetTableData(table,query){calls.reads.push(table);if(table==='diy_kehufaxx')return {Code:1,Data:options.missingSource?[]:[{Id:ID,...options.mainRow}]};return {Code:1,Data:table==='diy_anzhuang_dw'
        ? points.map(p=>({...p,Id:p.Id,ShebeiXH:p.ShebeiXH,ShebeiXHID:options.noLink?'':'product',XianchangZP:options.attachment || ''}))
        : [{Id:'product',ShangpinBH:'MODEL-01',Tupian:options.photo === undefined?[{Path:'/test/device.jpg',Limit:!!options.privateImage}]:options.photo}] }},
      GetFormData(table){if(table==='diy_kehufaxx'){calls.reads.push(table);return options.missingSource?{Code:0}:{Code:1,Data:{Id:ID,...options.mainRow}}}return {Code:1,Data:{KehuMC:options.customer || '示例客户'}}}
    },
    Db:{FromSql(sql){const q={AddInParameter(){return q},ToArray(){if(sql.includes('INNER JOIN diy_table'))return options.fieldRows||[];return ['4ea63095-5405-4c7c-8959-2a332df869ac','01KWGBHM4NSMHEZDDG51Z4JE2H','01KWGBMZ39BQ2YGXMD4FNNE5FQ'].map(Id=>({Id,Config:JSON.stringify({ImgUpload:{Limit:!!options.privateField}})}))}};return q}},
    Http:{GetResponse({Url}){calls.urls.push(Url);return {StatusCode:options.badImage?403:200,RawBytes:Buffer.from(jpeg,'base64')}}},
    Method:{GetPrivateFileUrl(p){calls.signed.push(p);return options.signFailure?{Code:0}:{Code:1,Data:{Url:'https://private.example.com/signed'}}}},
    Image:{
      ReleaseFontCache(){calls.releases++;if(options.noFontCache)throw new Error('method unavailable');return {Code:1,Data:{BeforeBytes:100,AfterBytes:0}}},
      Resize(){return {Code:1,Data:{FileByteBase64:jpeg,Width:300,Height:600}}},
      Create(p){calls.pages.push(p);return {Code:1,Data:{FileByteBase64:jpeg}}},
      Overlay(p){calls.overlays.push(p);return options.overlayFailure?{Code:0,Msg:'合成失败'}:{Code:1,Data:{FileByteBase64:jpeg}}}
    },
    Base64:{StringToBase64:s=>Buffer.from(s).toString('base64')}
  }
  const sandbox = {V8,DateNow:()=>options.day || '20261102',System:{Convert:{
    FromBase64String:s=>new Proxy({buffer:Buffer.from(s,'base64')},{get(target,key){assert.ok(!/^\d+$/.test(String(key)),'禁止 JS 逐字节读取 CLR 数组');return target[key]}}),
    ToHexString:b=>{calls.bulk++;return b.buffer.toString('hex').toUpperCase()},
    ToBase64String:b=>Buffer.from(b).toString('base64')
  }}}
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
function tableRow(page, title) {
  const row = page.Elements.find(e => e.Type === 'text' && e.Text === title)
  assert.ok(row, `缺少费用行：${title}`)
  return Array.from(page.Elements.filter(e => e.Type === 'text' && e.Y === row.Y && e.X > row.X)
    .sort((a, b) => a.X - b.X), e => e.Text)
}

test('总览和点位费用说明均解释水电公式、年系数及分摊舍入口径',()=>{
  const {result,calls}=run({points:[{...seed,DangqianYSFS:'桶装水',TongzhuangSDJ:12.34}]})
  assert.equal(result.Code,1)
  assert.equal(result.Data.PageCount,2,'普通点位的图文、费用及公式应在同一页')
  for (const page of calls.pages) {
    const notes=page.Elements.filter(e=>e.Type==='text'&&e.Y<1620).map(e=>e.Text).join('')
    for (const formula of ['年水费：','非桶装水＝人数×2.4×现有设备数','桶装水＝单价×20×人数×现有设备数',
      '合作后＝点位人数×2.4','年电费：','开水机/电水壶＝人数×90×现有设备数',
      '直饮机/桶装水＝人数×30×现有设备数','合作后＝点位人数×30','20桶/人/年','元/人/年','四舍五入到分']) {
      assert.ok(notes.includes(formula),`缺少计算说明：${formula}`)
    }
    assert.ok(page.Elements.filter(e=>e.Type==='text'&&e.Y<1620).every(e=>e.Y+e.FontSize*1.45<=1620))
  }
})

test('设备需求在设备介绍右侧逐项纵排，多选和长值换行后仍保留下一项',()=>{
  const {result,calls}=run({points:[{...seed,ShuizhiYQ:'超滤',DashuiFS:'["水杯","水桶"]',
    JiareFS:'热推式',ShuiwenYQ:'["温开水","常温水","冰水"]',GaofengSDKSL:0}]})
  assert.equal(result.Code,1)
  assert.equal(result.Data.PageCount,2)
  const page=calls.pages[1],items=page.Elements.filter(e=>e.Type==='text')
  const detail=items.find(e=>e.Text.startsWith('设备名称：'))
  const requirements=['水质：','打水方式：','加热方式：','水温：','高峰时段开水量：'].map(prefix=>{
    const item=items.find(e=>e.Text.startsWith(prefix))
    assert.ok(item,`缺少设备需求：${prefix}`)
    assert.ok(item.X>detail.X)
    assert.equal(item.FontSize,detail.FontSize)
    return item
  })
  assert.equal(requirements[0].Y,detail.Y)
  requirements.slice(1).forEach((item,i)=>{
    assert.equal(item.X,requirements[0].X)
    assert.ok(item.Y>requirements[i].Y)
  })
  const needLines=items.filter(e=>e.X===requirements[0].X)
  assert.ok(needLines.map(e=>e.Text).join('').includes('水温：温开水、常温水、冰水'))
  assert.ok(needLines.map(e=>e.Text).join('').includes('高峰时段开水量：0 L'))
  assert.ok(needLines.every(e=>e.X+Array.from(e.Text).reduce((sum,c)=>sum+(c.charCodeAt(0)>255?2:1),0)*e.FontSize/1.8<=1152.01))
  const costTitle=items.find(e=>e.Text==='本点位费用测算')
  assert.ok(costTitle.Y>Math.max(...needLines.map(e=>e.Y+e.FontSize*1.45)))
})

test('截图中的完整设备型号和饮水方式不会挤走点位费用说明',()=>{
  const {result,calls}=run({points:[{...seed,AnzhuangCS:'测试一台1',ShebeiMC:'世虹商用直饮机',
    ShebeiXH:'光年SHRO1000-A01S(B)',DangqianYSFS:'老式开水机（有过滤）',ShuizhiYQ:'超滤',
    DashuiFS:'["水杯","水桶"]',JiareFS:'热推式',ShuiwenYQ:'温开水',GaofengSDKSL:10}]})
  assert.equal(result.Code,1)
  const pointPages=calls.pages.filter(p=>p.Elements.some(e=>e.Text==='安装点位与费用测算'||e.Text==='点位 1 · 费用测算（续）'))
  assert.equal(pointPages.length,1)
  const text=pointPages[0].Elements.filter(e=>e.Type==='text').map(e=>e.Text).join('')
  assert.ok(text.includes('设备型号：光年SHRO1000-A01S(B)'))
  assert.ok(text.includes('现有饮水方式：老式开水机（有过滤）'))
  assert.ok(text.includes('高峰时段开水量：10 L'))
  assert.ok(text.includes('年水费：'))
  assert.ok(text.includes('年电费：'))
})

test('首页双列留出间距，长客户名换行后下一行下移，移除统一试算字段',()=>{
  for (const customer of ['示例客户','客户名称'.repeat(18)]) {
    const {result,calls,texts}=run({customer})
    assert.equal(result.Code,1)
    const items=calls.pages[0].Elements.filter(e=>e.Type==='text')
    const field=prefix=>items.find(e=>e.Text.startsWith(prefix))
    const left=field('客户：'),right=field('预计合作时间：'),points=field('安装点位：'),devices=field('拟配设备：')
    assert.equal(left.Y,right.Y);assert.equal(points.Y,devices.Y)
    assert.equal(points.X,left.X);assert.equal(devices.X,right.X)
    assert.ok(right.X-left.X>=536+40)
    const customerLines=items.filter(e=>e.X===left.X&&e.Y>=left.Y&&e.Y<points.Y)
    assert.equal(customerLines.map(e=>e.Text).join(''),'客户：'+customer)
    assert.ok(points.Y>=customerLines.at(-1).Y+25*1.45+12)
    assert.ok(!texts.some(t=>t.includes('统一试算')))
  }
})

test('总览保留完成点位行，点位表删除该行并保持累计成本高亮；现状两空项均为无',()=>{
  const {calls}=run({points:[seed,{...seed,Id:'p2'}]})
  calls.pages.forEach((page,i)=>{
    assert.equal(page.Elements.some(e=>e.Text==='完成测算点位'),i===0)
    assert.equal(tableRow(page,'一次性设备购置款')[0],'无')
    assert.equal(tableRow(page,'5 年预计合作金额')[0],'无')
    const total=page.Elements.find(e=>e.Text==='5 年累计总成本')
    assert.equal(total.Color,'#c43d23');assert.equal(total.FontStyle,'bold')
    assert.ok(page.Elements.some(e=>e.Type==='rectangle'&&e.FillColor==='#fff0eb'&&e.Y<total.Y&&e.Y+e.Height>total.Y))
  })
})

test('整块转换保留 JPEG 全部字节及 PDF 流长度，不进入 JS 逐字节循环',()=>{
  const bytes=Buffer.from(Array.from({length:65536},(_,i)=>i%256))
  const {result,calls}=run({jpeg:bytes.toString('base64')})
  assert.equal(result.Code,1);assert.equal(calls.bulk,result.Data.PageCount)
  const pdf=Buffer.from(result.Data.FileByteBase64,'base64').toString('ascii')
  const streams=[...pdf.matchAll(/\/Filter \[\/ASCIIHexDecode \/DCTDecode\] \/Length (\d+) >>\nstream\n([0-9A-F]+)>\nendstream/g)]
  assert.equal(streams.length,result.Data.PageCount)
  for (const match of streams) {assert.equal(+match[1],match[2].length+1);assert.deepEqual(Buffer.from(match[2],'hex'),bytes)}
})

test('短期 PDF 缓存先鉴权，输入和身份变化失效，TTL 有界',()=>{
  const cache=new Map(),cold=run({cache}),warm=run({cache})
  assert.equal(cold.result.Code,1);assert.equal(cold.result.DataAppend.CacheHit,false)
  assert.equal(warm.result.DataAppend.CacheHit,true);assert.equal(warm.calls.pages.length,0);assert.equal(warm.calls.urls.length,0)
  assert.equal(JSON.stringify(warm.result.Data),JSON.stringify(cold.result.Data));assert.ok(warm.calls.reads.includes('diy_anzhuang_dw'))
  assert.equal(cold.calls.cacheWrites[0].ttl,90)
  assert.equal(run({cache,denied:true}).result.Code,0)
  assert.equal(run({cache,anonymous:true}).result.Code,0)
  const variants=[{points:[{...seed,ShebeiDJZL:2000}]},{customer:'改名客户'},{photo:'/test/new.jpg'},
    {privateField:true},{day:'20261103'},{user:'another'},{tenant:'another'}]
  for(const variant of variants){const own=new Map(cache),changed=run({cache:own,...variant});assert.equal(changed.result.Code,1);assert.equal(changed.result.DataAppend.CacheHit,false);assert.ok(changed.calls.pages.length)}
})

test('缓存不可用、损坏仍导出；缺图警告和超上限文件不写缓存',()=>{
  assert.equal(run({cacheFailure:true}).result.Code,1)
  const cache=new Map([['Microi:test:ProposalPdf:user:'+ID,'invalid json']])
  assert.equal(run({cache}).result.Code,1)
  const missing=run({photo:''});assert.equal(missing.result.Code,1);assert.equal(missing.calls.cacheWrites.length,0)
  const large=run({jpeg:Buffer.alloc(550000,255).toString('base64')})
  assert.equal(large.result.Code,1);assert.ok(large.result.Data.Size>2*1024*1024);assert.equal(large.calls.cacheWrites.length,0)
})

test('每页绘制前后释放字体缓存，旧服务器明确记录能力缺失并继续兼容',()=>{
  const normal=run()
  assert.equal(normal.result.Code,1);assert.equal(normal.calls.releases,normal.result.Data.PageCount*2)
  assert.equal(normal.result.DataAppend.FontCacheRelease,true)
  const old=run({noFontCache:true})
  assert.equal(old.result.Code,1);assert.equal(old.calls.releases,1);assert.equal(old.result.DataAppend.FontCacheRelease,false)
})

test('逐点位独立排页，数量加权一次，点位费用累加与总览逐行一致',()=>{
  const points = [
    {...seed, Renshu:10, DangqianYSSBSL:3},
    {...seed, Id:'p2', AnzhuangCS:'一楼大厅', Renshu:5, ShebeiSL:3,
      DangqianYSFS:'桶装水', TongzhuangSDJ:12.34, DangqianYSSBSL:2,
      ShebeiDJZL:333.33, ShebeiDJ:6666.66, GenghuanLXJG:123.45}
  ]
  const {result,calls} = run({points, years:7})
  assert.equal(result.Code,1)
  assert.equal(result.Data.PageCount,3)
  const [summary,first,second] = calls.pages
  assert.deepEqual(tableRow(first,'设备数量（台）'),['3','2','2'])
  assert.deepEqual(tableRow(first,'年用电费用'),['2,700.00','300.00','300.00'])
  assert.deepEqual(tableRow(first,'年用水费用'),['72.00','24.00','24.00'])
  assert.deepEqual(tableRow(first,'年服务 / 租赁费用'),['1,500.00','2,000.00','1,000.00'])
  assert.deepEqual(tableRow(first,'一次性设备购置款'),['无','无','14,000.00'])
  assert.deepEqual(tableRow(first,'年度使用成本'),['4,272.00','2,324.00','1,324.00'])
  assert.deepEqual(tableRow(first,'7 年累计总成本'),['29,904.00','16,268.00','23,268.00'])
  assert.deepEqual(tableRow(first,'7 年预计合作金额'),['无','14,000.00','21,000.00'])
  assert.deepEqual(tableRow(second,'年用水费用'),['2,468.00','12.00','12.00'])
  for (const title of ['设备数量（台）','一次性设备购置款','年用电费用','年用水费用','年服务 / 租赁费用','年度使用成本','7 年累计总成本','7 年预计合作金额']) {
    const total=tableRow(summary,title), a=tableRow(first,title), b=tableRow(second,title)
    total.forEach((value,col)=>{
      if (!/^\d/.test(value)) return
      const cents=s=>Math.round(Number(s.replaceAll(',',''))*100)
      assert.equal(cents(a[col])+cents(b[col]),cents(value),`${title} / ${col}`)
    })
  }
  for (const [i,p] of [first,second].entries()) {
    assert.ok(p.Elements.some(e=>e.Text?.includes(points[i].AnzhuangCS)))
    assert.ok(!p.Elements.some(e=>e.Text?.includes(points[1-i].AnzhuangCS)))
  }
})

test('全部页面放大品牌、缩小页面标题，页脚仅保留真正居中的页码',()=>{
  const {result,calls}=run({photo:'',attachment:'/test/site.jpg'})
  assert.equal(result.Code,1)
  assert.ok(calls.pages.length>=4)
  calls.pages.forEach((p,i)=>{
    const brand=p.Elements.find(e=>e.Text==='新纪源 · 饮水需求方案')
    assert.equal(brand.FontSize,30)
    assert.equal(p.Elements.find(e=>e.Type==='text'&&e.Y===98).FontSize,28)
    const footer=p.Elements.filter(e=>e.Type==='text'&&e.Y>=1620)
    assert.equal(footer.length,1)
    assert.equal(footer[0].Text,`${i+1} / ${calls.pages.length}`)
    assert.equal(footer[0].X,p.Width/2)
    assert.equal(footer[0].Align,'center')
    assert.ok(!p.Elements.some(e=>e.Text?.includes('导出日期')))
    assert.ok(p.Elements.filter(e=>e.Type==='text'&&e.Y<1620).every(e=>e.Y+e.FontSize*1.45<=1620))
  })
})

test('点位缺报价仅影响该点位对应模式，零价继续显示零元',()=>{
  const {result,calls}=run({points:[seed,{...seed,Id:'p2',ShebeiDJZL:null,GenghuanLXJG:null}]})
  assert.equal(result.Code,1)
  assert.deepEqual(tableRow(calls.pages[1],'年度使用成本'),['9,740.00','5,240.00','4,240.00'])
  assert.deepEqual(tableRow(calls.pages[2],'年度使用成本'),['9,740.00','待完善','待完善'])
  assert.deepEqual(tableRow(calls.pages[0],'年度使用成本'),['19,480.00','待完善','待完善'])
  const zero=run({points:[{...seed,ShebeiDJZL:0,ShebeiDJ:0,GenghuanLXJG:0}]})
  assert.deepEqual(tableRow(zero.calls.pages[1],'年服务 / 租赁费用'),['500.00','0.00','0.00'])
  assert.deepEqual(tableRow(zero.calls.pages[1],'5 年预计合作金额'),['无','0.00','0.00'])
})

test('长点位完整保留并续页测算，表格不挤出页脚',()=>{
  const longName='大厅'.repeat(90)
  const {result,calls}=run({points:[{...seed,AnzhuangCS:longName,ShuizhiYQ:'水质要求'.repeat(140)}]})
  assert.equal(result.Code,1)
  assert.equal(result.Data.PageCount,3)
  assert.ok(calls.pages[2].Elements.some(e=>e.Text==='安装点位与费用测算'&&e.Y===98),'点位续页继承点位页文档标题')
  assert.ok(calls.pages[2].Elements.some(e=>e.Type==='text'&&e.Text.startsWith('点位 1')),'正文保留点位身份')
  assert.deepEqual(tableRow(calls.pages[2],'年度使用成本'),['9,740.00','5,240.00','4,240.00'])
  calls.pages.forEach(p=>assert.ok(p.Elements.filter(e=>e.Type==='text'&&e.Y<1620).every(e=>e.Y+e.FontSize*1.45<=1620)))
})

test('只有已保存需求方案查看态展示按钮',()=>{
  const c={tableName:'diy_kehufaxx',mode:'View',rowId:ID,state:{}}
  assert.equal(proposalPdfPresentation(c).viewActions.length,1)
  for(const patch of [{mode:'Edit'},{rowId:''},{tableName:'other'}])assert.equal(proposalPdfPresentation({...c,...patch}),null)
})
test('客户端防止重复导出，错误后恢复按钮，发送参数只有方案 ID',async()=>{
  const c={tableName:'diy_kehufaxx',mode:'View',rowId:ID,state:{},form:{secret:'不发送'}}
  let resolve,requests=0,opened=0,toasts=[],events=[]
  const deps={now:()=>0,api:async(key,params,options)=>{requests++;assert.deepEqual(params,{ProposalId:ID});assert.equal(options.timeout,120000);return new Promise(r=>{resolve=r})},open:async()=>{opened++},ui:{showLoading(){events.push('loading')},hideLoading(){events.push('hide')},showToast(t){events.push('toast');toasts.push(t.title)}}}
  const pending=exportProposalPdf(c,deps)
  await exportProposalPdf(c,deps);assert.equal(requests,1)
  resolve({Code:0,Msg:'明确错误'});await pending
  assert.equal(c.state.proposalPdfExporting,false);assert.equal(opened,0);assert.deepEqual(toasts,['明确错误'])
  assert.deepEqual(events,['loading','hide','toast'])
})

function clientHarness(responses,{openError,elapsed=0}={}) {
  const context={tableName:'diy_kehufaxx',mode:'View',rowId:ID,state:{}}
  const calls={requests:[],delays:[],opened:0,toasts:[],loading:[]};let time=0
  const deps={now:()=>time,wait:async ms=>{calls.delays.push(ms);time+=ms},
    api:async(key,params,options)=>{calls.requests.push({key,params,options});time+=elapsed;const next=responses.shift();if(next instanceof Error||typeof next==='string'||next?.statusCode)throw next;return next},
    open:async()=>{calls.opened++;if(openError)throw openError},
    ui:{showLoading:p=>calls.loading.push(p.title),hideLoading(){},showToast:p=>calls.toasts.push(p.title)}}
  return {context,calls,deps}
}
const ready={Code:1,Data:{FileByteBase64:'pdf',WarningCount:0}}
test('后台模板隐藏字段和照片后重新排版，字段改名排序与页码设置生效',()=>{
  const layout=templateKit.defaults();layout.Page.Brand='客户饮水建议';layout.Page.ShowPageNumber=false;
  const blocks=layout.Sections[2].Blocks;blocks[0].Image=false;
  blocks[0].Fields.find(f=>f.Key==='ShebeiXH').Label='推荐型号';blocks[0].Fields.find(f=>f.Key==='ShebeiDJ').Visible=false;
  layout.Sections[1].Modes=['Rental'];layout.Sections[1].Fields.find(f=>f.Key==='water').Visible=false;
  const {result,calls,texts}=run({layout});assert.equal(result.Code,1);assert.equal(calls.urls.length,0);
  assert.ok(texts.includes('客户饮水建议'));assert.ok(texts.some(t=>t.includes('推荐型号：MODEL-01')));
  assert.ok(!texts.some(t=>t.startsWith('买断单价：')));assert.ok(!texts.some(t=>/^\d+ \/ \d+$/.test(t)));
});

test('总览与点位费用说明可独立修改、隐藏和留空，不改变费用金额',()=>{
  const layout=templateKit.defaults();layout.Sections[1].CostNotes={Visible:true,Title:'总览报价说明',Text:'汇总说明首段\n汇总说明第二段'};layout.Sections[2].Blocks[2].CostNotes={Visible:true,Title:'点位报价说明',Text:'点位维护事项'};
  const r=run({layout}),base=run();assert.equal(r.result.Code,1,r.result.Msg);for(const t of ['总览报价说明','汇总说明首段','汇总说明第二段','点位报价说明','点位维护事项'])assert.ok(r.texts.includes(t),t);
  assert.ok(!r.texts.includes('费用说明'));const costTitle=r.calls.pages[0].Elements.find(e=>e.Text==='年度使用成本');const values=Array.from(r.calls.pages[0].Elements.filter(e=>e.Type==='text'&&e.X>costTitle.X+300&&Math.abs(e.Y-costTitle.Y)<=3).sort((a,b)=>a.X-b.X),e=>e.Text);assert.deepEqual(values,tableRow(base.calls.pages[0],'年度使用成本'));
  layout.Sections[1].CostNotes={Visible:true,Title:'',Text:''};layout.Sections[2].Blocks[2].CostNotes.Visible=false;
  const hidden=run({layout});assert.equal(hidden.result.Code,1);assert.ok(!hidden.texts.some(t=>['总览报价说明','点位报价说明','点位维护事项','费用说明'].includes(t)));assert.ok(!hidden.texts.includes('未填写'));
});

test('长费用说明完整续页，标题和第一行同页，段落顺序不变且不侵入页脚',()=>{
  const layout=templateKit.defaults(),body='长说明'.repeat(500)+'结束\n独立第二段';layout.Sections[1].CostNotes={Visible:true,Title:'服务条款说明',Text:body};layout.Sections[2].Blocks[2].CostNotes={Visible:false,Title:'',Text:''};
  const r=run({layout});assert.equal(r.result.Code,1,r.result.Msg);assert.ok(r.result.Data.PageCount>2);
  const titlePage=r.calls.pages.find(p=>p.Elements.some(e=>e.Text==='服务条款说明'));assert.ok(titlePage.Elements.some(e=>e.FontSize===22&&e.X===64&&e.Color==='#667085'));
  const actual=r.calls.pages.flatMap(p=>p.Elements.filter(e=>e.Type==='text'&&e.FontSize===22&&e.X===64&&e.Color==='#667085').map(e=>e.Text)).join('');assert.equal(actual,body.replace('\n',''));
  r.calls.pages.forEach(p=>assert.ok(p.Elements.filter(e=>e.Type==='text'&&e.Y<1620).every(e=>e.Y+e.FontSize*1.45<=1620)));
});

test('自建方案及点位板块使用授权字段，删除预设费用后不自动补回，隐藏字段不读取',()=>{
  const layout=templateKit.defaults(),main={Key:'custom_proposal_service',Name:'合作说明',Title:'合作说明',PageTitle:'专属说明页',Visible:true,BreakBefore:true,Columns:3,Text:'按合同约定履行服务',Fields:[{Key:'proposal.ServiceNote',Label:'服务内容',Visible:true,Span:1,Empty:''}]},point={Key:'custom_point_service',Name:'点位说明',Title:'点位补充',Visible:true,BreakBefore:false,Columns:3,Text:'按点位安排',Fields:[{Key:'point.ServiceNote',Label:'点位要求',Visible:true,Span:1,Empty:''}]};
  layout.Sections.unshift(main);const group=layout.Sections.find(b=>b.Key==='points');group.Blocks=group.Blocks.filter(b=>b.Key!=='pointCosts');group.Blocks.push(point);layout.Sections=layout.Sections.filter(b=>b.Key!=='summaryCosts');
  const options={layout,mainRow:{ServiceNote:'定期维护'},points:[{...seed,ServiceNote:'每周检查'}],fieldRows:[sourceRow('ServiceNote'),sourceRow('ServiceNote','diy_anzhuang_dw')]};
  const {result,texts,calls}=run(options);assert.equal(result.Code,1,result.Msg);assert.ok(texts.includes('服务内容：定期维护'));assert.ok(texts.includes('点位要求：每周检查'));assert.ok(texts.includes('按合同约定履行服务'));assert.ok(!texts.includes('费用项目 / 人民币元'));assert.ok(calls.pages[0].Elements.some(e=>e.Y===98&&e.Text==='专属说明页'));
  assert.equal(run({...options,missingSource:true}).result.Code,0);main.Visible=false;point.Visible=false;assert.equal(run({...options,missingSource:true}).result.Code,1);
});
test('所有板块的说明完整导出，位置和显隐生效，删除费用板块后独立说明仍可使用',()=>{
  const layout=templateKit.defaults(),n=(id,t,Position='After')=>({Id:id,Visible:true,Title:'',Text:t,Position});
  for(const b of layout.Sections.flatMap(s=>[s,...(s.Blocks||[])])){b.Visible=true;b.Notes=[n('before',b.Key+'前说明','Before'),n('after',b.Key+'后说明'),{...n('hidden',b.Key+'隐藏说明'),Visible:false}];}
  const r=run({layout,attachment:'/test/site.jpg',points:[seed,{...seed,Id:'p2'}]});assert.equal(r.result.Code,1,r.result.Msg);
  for(const b of layout.Sections.flatMap(s=>[s,...(s.Blocks||[])])){assert.ok(r.texts.includes(b.Key+'前说明'),b.Key);assert.ok(r.texts.includes(b.Key+'后说明'),b.Key);assert.ok(!r.texts.includes(b.Key+'隐藏说明'));}
  for(const key of ['device','requirements','pointCosts','points'])assert.equal(r.texts.filter(t=>t===key+'后说明').length,2,key);
  assert.ok(r.texts.indexOf('overview前说明')<r.texts.findIndex(t=>t.startsWith('方案名称：')));
  const group=layout.Sections.find(b=>b.Key==='points');group.Blocks=group.Blocks.filter(b=>b.Key!=='pointCosts');layout.Sections=layout.Sections.filter(b=>b.Key!=='summaryCosts');
  layout.Sections.unshift({Key:'custom_proposal_terms',Name:'费用说明',Title:'',Visible:true,BreakBefore:false,Columns:1,Fields:[],Notes:[n('terms','新的独立费用说明')]});
  group.Blocks.push({Key:'custom_point_terms',Name:'点位说明',Title:'',Visible:true,BreakBefore:false,Columns:1,Fields:[],Notes:[n('terms','新的独立点位费用说明')]});
  const replaced=run({layout});assert.equal(replaced.result.Code,1,replaced.result.Msg);assert.ok(replaced.texts.includes('新的独立费用说明'));assert.ok(replaced.texts.includes('新的独立点位费用说明'));assert.ok(!replaced.texts.includes('费用项目 / 人民币元'));
});

test('说明可单独撑起空字段列和无附件板块，显式删除不会恢复旧费用说明',()=>{
  const layout=templateKit.defaults(),group=layout.Sections[2],device=group.Blocks[0];device.Fields=[];device.Title='';device.Image=false;device.Notes=[{Id:'n',Visible:true,Title:'',Text:'仅说明的设备列',Position:'After'}];
  layout.Sections[3].Notes=[{Id:'n',Visible:true,Title:'',Text:'无图片时的资料说明',Position:'After'}];
  layout.Sections[1].Notes=[];group.Blocks[2].Notes=[];
  const r=run({layout});assert.equal(r.result.Code,1,r.result.Msg);assert.ok(r.texts.includes('仅说明的设备列'));assert.ok(r.texts.includes('无图片时的资料说明'));assert.ok(!r.texts.includes('费用说明'));
});

test('三列内长说明完整续排，不遮挡页脚且隐藏整个板块后不渲染',()=>{
  const layout=templateKit.defaults(),device=layout.Sections[2].Blocks[0],body='长段说明'.repeat(600)+'终点';
  device.Notes=[{Id:'long',Visible:true,Title:'列内说明',Text:body,Position:'After'}];
  const r=run({layout});assert.equal(r.result.Code,1,r.result.Msg);
  const actual=r.calls.pages.flatMap(p=>p.Elements.filter(e=>e.Color==='#667085'&&e.FontSize===22&&e.X>64).map(e=>e.Text)).join('');assert.equal(actual,body);
  r.calls.pages.forEach(p=>assert.ok(p.Elements.filter(e=>e.Type==='text'&&e.Y<1620).every(e=>e.Y+e.FontSize*1.45<=1620)));
  device.Visible=false;const hidden=run({layout});assert.equal(hidden.result.Code,1);assert.ok(!hidden.texts.includes('列内说明'));
});

test('模板更新不命中旧 PDF 缓存，损坏模板和预览权限错误明确拒绝',()=>{
  const cache=new Map();run({cache});const second=run({cache,templateVersion:'v2'});assert.equal(second.result.DataAppend.CacheHit,false);
  const layout=templateKit.defaults();layout.Page.FontSize=999;assert.equal(run({layout}).result.Code,0);
  assert.equal(run({templateDenied:true}).result.Code,0);
});
test('配置布局的长文本完整跨页且不遮挡页脚，关闭板块不会保留空图片',()=>{
  const layout=templateKit.defaults();layout.Sections[2].Blocks[0].Image=false;layout.Sections[1].Visible=false;
  const {result,calls,texts}=run({layout,points:[{...seed,ShuizhiYQ:'水质完整保留'.repeat(900)}]});
  assert.equal(result.Code,1);assert.ok(result.Data.PageCount>3);
  calls.pages.forEach(p=>assert.ok(p.Elements.filter(e=>e.Type==='text'&&e.Y<1620).every(e=>e.Y+e.FontSize*1.45<=1620)));
  assert.ok(texts.some(t=>t.includes('水质完整保留')));
});
test('网关 HTML / 503 恢复后只打开一次文件，重试仍走相同 SDK 和方案参数',async()=>{
  const h=clientHarness(['<html><h1>502 Bad Gateway</h1>alb</html>',{statusCode:503},ready])
  await exportProposalPdf(h.context,h.deps)
  assert.equal(h.calls.requests.length,3);assert.deepEqual(h.calls.delays,[1500,3000]);assert.equal(h.calls.opened,1)
  assert.deepEqual(h.calls.toasts,[]);assert.equal(h.context.state.proposalPdfExporting,false)
  assert.deepEqual(h.calls.requests.map(r=>r.options.timeout),[120000,118500,115500])
  h.calls.requests.forEach(r=>{assert.equal(r.key,'xjy_export_proposal_pdf');assert.deepEqual(r.params,{ProposalId:ID});assert.equal(r.options.silentError,true)})
})
test('持续网关错误最多尝试三次，整体等待有上限，不向用户显示 HTML',async()=>{
  const h=clientHarness(['502 Bad Gateway','503 Service Unavailable','504 Gateway Timeout'])
  await exportProposalPdf(h.context,h.deps)
  assert.equal(h.calls.requests.length,3);assert.equal(h.calls.opened,0)
  assert.deepEqual(h.calls.toasts,['导出服务暂时不可用，请稍后重试']);assert.equal(h.context.state.proposalPdfExporting,false)
  const slow=clientHarness(['502 Bad Gateway'],{elapsed:119000});await exportProposalPdf(slow.context,slow.deps)
  assert.equal(slow.calls.requests.length,1);assert.equal(slow.calls.delays.length,0)
})
test('权限、业务、网络超时、打开文件失败不重复生成；错误提示保留原因',async()=>{
  for(const response of [{Code:0,Msg:'资料未完善'},{Code:1001,Msg:'登录已过期'},new Error('request:fail timeout'),{statusCode:403,Msg:'无权访问'}]){
    const h=clientHarness([response]);await exportProposalPdf(h.context,h.deps)
    assert.equal(h.calls.requests.length,1);assert.equal(h.calls.delays.length,0);assert.equal(h.calls.opened,0)
    assert.equal(h.calls.toasts[0],response.Msg||response.message)
  }
  const h=clientHarness([ready],{openError:new Error('文件打开失败')});await exportProposalPdf(h.context,h.deps)
  assert.equal(h.calls.requests.length,1);assert.deepEqual(h.calls.toasts,['文件打开失败'])
})
test('重试等待期间按钮持续禁用，二次点击不发新请求',async()=>{
  const h=clientHarness(['502 Bad Gateway',ready]);let resume
  h.deps.wait=()=>new Promise(r=>{resume=r})
  const pending=exportProposalPdf(h.context,h.deps)
  await new Promise(r=>setImmediate(r))
  assert.equal(proposalPdfPresentation(h.context).actionsBusy,true)
  await exportProposalPdf(h.context,h.deps);assert.equal(h.calls.requests.length,1)
  resume();await pending;assert.equal(h.calls.opened,1);assert.equal(h.context.state.proposalPdfExporting,false)
})

test('新增需求方案字段进入真实渲染、保持零值，字段值改变使同模板缓存失效',()=>{
  const layout=templateKit.defaults();layout.Sections[0].Fields=[{Key:'proposal.Paixu',Label:'排序',Visible:true,Span:1,Empty:'空'}]
  const cache=new Map(),params={layout,fieldRows:[sourceRow('Paixu')],mainRow:{Paixu:0},cache}
  const a=run(params);assert.equal(a.result.Code,1,a.result.Msg);assert.ok(a.texts.some(t=>t.includes('排序：0')))
  const b=run({...params,mainRow:{Paixu:82}});assert.equal(b.result.Code,1,b.result.Msg);assert.equal(b.result.DataAppend.CacheHit,false);assert.ok(b.texts.some(t=>t.includes('排序：82')))
})
test('点位新增字段按自身数据渲染，缺失字段/记录权限拒绝，隐藏字段不补读',()=>{
  const layout=templateKit.defaults(),requirements=layout.Sections[2].Blocks[1]
  requirements.Fields=[{Key:'point.TongzhuangSDJ',Label:'桶装水单价',Visible:true,Span:1,Empty:'空'}]
  const row=sourceRow('TongzhuangSDJ','diy_anzhuang_dw'),a=run({layout,fieldRows:[row],points:[{...seed,TongzhuangSDJ:13}]})
  assert.equal(a.result.Code,1,a.result.Msg);assert.ok(a.texts.some(t=>t.includes('桶装水单价：13')))
  const main=templateKit.defaults();main.Sections[0].Fields=[{Key:'proposal.Renshu',Label:'人数',Visible:true,Span:1,Empty:''}]
  for(const o of [{mainRow:{}},{missingSource:true}]){const r=run({...o,layout:main,fieldRows:[sourceRow('Renshu')]});assert.equal(r.result.Code,0);assert.equal(r.calls.pages.length,0)}
  main.Sections[0].Fields[0].Visible=false;const hidden=run({layout:main,fieldRows:[sourceRow('Renshu')],missingSource:true});assert.equal(hidden.result.Code,1,hidden.result.Msg);assert.equal(hidden.calls.reads.includes('diy_kehufaxx'),false)
})
test('配置模板换页时费用说明标题与第一条正文保持同页',()=>{
  const layout=templateKit.defaults();layout.Sections[0].Fields[0].Label='已配置方案';const r=run({layout,points:[seed,{...seed,Id:'p2'}]});assert.equal(r.result.Code,1,r.result.Msg);
  for(const page of r.calls.pages){const text=page.Elements.filter(e=>e.Type==='text').map(e=>e.Text);const i=text.indexOf('费用说明');if(i>=0)assert.ok(text.slice(i+1).some(t=>t.startsWith('预计合作金额')),'说明标题不能独自留在页尾');}
})
