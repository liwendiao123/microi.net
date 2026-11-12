import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const pdf = { FileName:'饮水方案_20261110.pdf', FileByteBase64:Buffer.from('%PDF-1.4\nfixture').toString('base64') }
const root = 'http://usr'
const bytes = Buffer.from(pdf.FileByteBase64,'base64').length
const quotaError = 'writeFile:fail the maximum size of the file storage limit is exceeded'

function harness(options={}) {
  const files=new Map(options.files || []), events=[], opened=[], deleted=[]
  let writes=0, tick=1794295000000, failWrite=options.failWrite, failOpen=options.failOpen
  const fileSystem={
    readdir(o){options.failRead?o.fail({errMsg:'readdir:fail permission denied'}):o.success({files:[...files.keys()].map(p=>p.slice(root.length+1))})},
    unlink(o){deleted.push(o.filePath);events.push(['unlink',o.filePath]);files.delete(o.filePath);o.success({})},
    writeFile(o){
      writes++;events.push(['write',o.filePath])
      if(failWrite){if(options.partialWrite)files.set(o.filePath,bytes);return o.fail({errMsg:failWrite})}
      const size=Buffer.from(o.data,'base64').length
      if([...files.values()].reduce((a,b)=>a+b,0)+size>(options.capacity ?? Infinity))return o.fail({errMsg:quotaError})
      files.set(o.filePath,size);o.success({})
    }
  }
  const context={Buffer,Promise,Date:{now:()=>options.sameTick?tick:tick++},
    wx:{env:{USER_DATA_PATH:root},getFileSystemManager:()=>fileSystem},
    uni:{openDocument(o){opened.push(o);events.push(['open',o.filePath]);assert.ok(files.has(o.filePath));failOpen?o.fail({errMsg:failOpen}):o.success({})}}
  }
  const helper=new URL('../src/platform/wechat-pdf-file.mjs',import.meta.url)
  if(fs.existsSync(helper))vm.runInNewContext(fs.readFileSync(helper,'utf8').replace(/\bexport /g,''),context)
  const source=fs.readFileSync(new URL('../src/platform/pdf-file.js',import.meta.url),'utf8')
    .replace(/^import .*\r?\n/gm,'')
    .replace(/\/\/ #ifdef ([\w-]+)\s*\r?\n([\s\S]*?)\/\/ #endif/g,(_,target,body)=>target==='MP-WEIXIN'?body:'')
    .replace('export async function openPdfFile','async function openPdfFile')
  vm.runInNewContext(source+'\nglobalThis.open=openPdfFile',context)
  return {files,events,opened,deleted,open:context.open,get writes(){return writes},
    set failWrite(value){failWrite=value},set failOpen(value){failOpen=value}}
}

test('连续导出30次不会用满文件配额，保留当前PDF供预览菜单分享',async()=>{
  const h=harness({capacity:bytes*2})
  for(let i=0;i<30;i++){
    await h.open(pdf)
    assert.equal(h.files.size,1)
    assert.ok(h.files.has(h.opened.at(-1).filePath))
  }
  assert.equal(h.opened.length,30)
  assert.equal(new Set(h.opened.map(o=>o.filePath)).size,30,'同毫秒导出不能覆盖当前预览文件')
  h.opened.forEach(o=>{assert.equal(o.fileType,'pdf');assert.equal(o.showMenu,true)})
})

test('空间不足时仅回收当前同名旧导出后重试一次，不动附件、二维码及其他PDF',async()=>{
  const legacy=[`${root}/1794293000000-${pdf.FileName}`,`${root}/1794294000000-饮水方案_20261109.pdf`]
  const unrelated=[`${root}/合同.pdf`,`${root}/1794294000000-其他方案.pdf`,`${root}/microi-qrcode-code.png`,`${root}/draft.json`]
  const h=harness({files:[...legacy,...unrelated].map(p=>[p,bytes]),capacity:bytes*6})
  await h.open(pdf)
  assert.equal(h.writes,2)
  legacy.forEach(p=>assert.ok(!h.files.has(p)))
  unrelated.forEach(p=>assert.ok(h.files.has(p)))
  assert.equal(h.opened.length,1)
})

test('无可回收文件的配额错误显示中文原因，不反复写入或打开空文件',async()=>{
  const h=harness({capacity:0})
  await assert.rejects(h.open(pdf),/本地文件空间不足/)
  assert.equal(h.writes,1)
  assert.equal(h.opened.length,0)
})

test('新PDF成功打开后才清理上一个，避免提前破坏预览与分享',async()=>{
  const h=harness({sameTick:true})
  await h.open(pdf)
  const first=h.opened[0].filePath
  await h.open({...pdf,FileName:'另一个方案.pdf'})
  const second=h.opened[1].filePath
  assert.ok(h.events.findIndex(e=>e[0]==='unlink'&&e[1]===first)>h.events.findIndex(e=>e[0]==='open'&&e[1]===second))
  assert.ok(!h.deleted.includes(second))
})

test('写入或打开失败回收本次文件，保留先前预览；下一次仍可导出',async()=>{
  for(const kind of ['write','open']){
    const h=harness({partialWrite:true});await h.open(pdf)
    const previous=h.opened[0].filePath
    if(kind==='write')h.failWrite='writeFile:fail permission denied'
    else h.failOpen='openDocument:fail unavailable'
    await assert.rejects(h.open(pdf),/permission denied|unavailable/)
    assert.equal(h.files.size,1);assert.ok(h.files.has(previous))
    h.failWrite='';h.failOpen='';await h.open(pdf)
    assert.equal(h.files.size,1)
  }
})

test('并发导出串行处理，文件名称清洗后仍在专用命名空间中',async()=>{
  const h=harness({sameTick:true})
  await Promise.all([h.open({...pdf,FileName:'../../bad\u0000.pdf'}),h.open(pdf)])
  assert.equal(h.files.size,1)
  assert.ok(h.opened.every(o=>o.filePath.startsWith(root+'/microi-pdf-export-')&&!o.filePath.slice(root.length+1).includes('/')))
})

test('回收旧文件后仍不足时最多写两次，当前预览不会为了腾空间被删除',async()=>{
  const legacy=`${root}/1794293000000-${pdf.FileName}`
  const full=harness({capacity:0,files:[[legacy,bytes]]})
  await assert.rejects(full.open(pdf),/本地文件空间不足/)
  assert.equal(full.writes,2);assert.equal(full.opened.length,0);assert.equal(full.files.size,0)
  const options={capacity:bytes},h=harness(options)
  await h.open(pdf)
  const current=h.opened[0].filePath
  await assert.rejects(h.open(pdf),/本地文件空间不足/)
  assert.ok(h.files.has(current));assert.ok(!h.deleted.includes(current))
  options.capacity=bytes*2;await h.open(pdf)
  assert.equal(h.files.size,1)
})

test('H5沿用PDF下载与对象URL回收，不访问微信文件系统',async()=>{
  const context={Blob,Uint8Array,atob:s=>Buffer.from(s,'base64').toString('binary')}
  const urls=[],timers=[],anchor={click(){this.clicked=true}}
  context.URL={createObjectURL(blob){urls.push(blob);return 'blob:pdf'},revokeObjectURL(url){urls.push(url)}}
  context.document={createElement:()=>anchor}
  context.setTimeout=callback=>timers.push(callback)
  vm.runInNewContext(fs.readFileSync(new URL('../src/platform/wechat-pdf-file.mjs',import.meta.url),'utf8').replace(/\bexport /g,''),context)
  const source=fs.readFileSync(new URL('../src/platform/pdf-file.js',import.meta.url),'utf8')
    .replace(/^import .*\r?\n/gm,'')
    .replace(/\/\/ #ifdef ([\w-]+)\s*\r?\n([\s\S]*?)\/\/ #endif/g,(_,target,body)=>target==='H5'?body:'')
    .replace('export async function openPdfFile','async function openPdfFile')
  vm.runInNewContext(source+'\nglobalThis.open=openPdfFile',context)
  await context.open(pdf)
  assert.equal(anchor.download,pdf.FileName);assert.equal(anchor.clicked,true)
  assert.equal(urls[0].type,'application/pdf');assert.equal(urls[0].size,bytes)
  timers.forEach(callback=>callback());assert.equal(urls.at(-1),'blob:pdf')
})

test('缓存目录不可读时停止新增文件，非法PDF在文件访问前失败',async()=>{
  const h=harness({failRead:true})
  await assert.rejects(h.open(pdf),/缓存|readdir/)
  assert.equal(h.writes,0)
  await assert.rejects(h.open({...pdf,FileByteBase64:'bad'}),/内容无效/)
  assert.equal(h.writes,0)
})

test('案例册与需求方案使用相同的受控PDF保存入口',()=>{
  const source=fs.readFileSync(new URL('../src/pages/native/casebook.vue',import.meta.url),'utf8')
  const start=source.indexOf('async openPdf(file)')
  const method=source.slice(start,source.indexOf('openChildDetail(item)',start))
  assert.match(method,/openPdfFile\(file,/)
  assert.doesNotMatch(method,/writeFile|USER_DATA_PATH/)
})
