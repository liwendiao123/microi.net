import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {readCompleteApplicationSource,readOfficialApplicationSourceViaConfiguredMcp} from './mcp-resource-publisher.mjs';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function fixture(change={}) {
  const inputs = new Map([['src/中文.js',Buffer.from('export const value = "原始字节";\r\n')],['assets/empty.bin',Buffer.alloc(0)],['assets/file.bin',Buffer.from([0,1,254,255])]]);
  const rows=[...inputs].map(([FilePath,bytes])=>({FilePath,Size:bytes.length,ContentHash:hash(bytes)}));
  change.rows?.(rows);const calls=[];let manifests=0;
  const client={request:async(method,request)=>{
    assert.equal(method,'tools/call');assert.equal(request.name,'microi_codex');const {action,params}=request.arguments;calls.push({action,params});
    let data;
    if(action==='microi_get_application_context') {manifests++;data={Application:{Id:'app'},Files:rows,FileCount:rows.length,SourceManifestHash:change.drift&&manifests>1?'b'.repeat(64):'a'.repeat(64),Paging:{hasMore:false}};}
    else {const bytes=inputs.get(params.filePath);assert.ok(bytes);data={File:params.filePath.endsWith('.js')?{Content:bytes.toString('utf8')}:{FileByteBase64:bytes.toString('base64')},ReadSummary:{completeFile:true}};change.file?.(data,params.filePath);}
    return {content:[{type:'text',text:JSON.stringify({Code:1,Data:data})}]};
  }};
  return {client,inputs,calls};
}
test('官方源码读取保留中文、CRLF、空文件及二进制原始字节，前后完整清单一致',async()=>{
  const f=fixture();const result=await readCompleteApplicationSource(f.client,'microi-platform-service');
  assert.equal(result.files.size,3);for(const [name,bytes]of f.inputs)assert.deepEqual(result.files.get(name),bytes);
  assert.equal(f.calls.filter(row=>row.action==='microi_get_application_context').length,2);
  assert.ok(f.calls.filter(row=>row.action==='microi_get_application_file').every(row=>row.params.detail==='full'));
});
test('哈希、尺寸及完整性失配均失败，不返回可覆盖本地的半份源码',async()=>{
  for(const change of [
    {file:data=>{data.File={Content:'changed'};}},
    {rows:rows=>{rows[0].Size++;}},
    {file:data=>{data.ReadSummary.completeFile=false;}},
  ]) {const f=fixture(change);await assert.rejects(()=>readCompleteApplicationSource(f.client,'microi-platform-service'),/字节校验|不完整/);}
});
test('路径越界、绝对路径和重复路径在任何文件正文读取前拒绝',async()=>{
  for(const name of ['../outside.js','a/../outside.js','/absolute.js','C:\\outside.js','a\\outside.js','a\u0000.js']) {
    const f=fixture({rows:rows=>{rows[0].FilePath=name;}});await assert.rejects(()=>readCompleteApplicationSource(f.client,'microi-platform-service'),/路径/);
    assert.equal(f.calls.some(row=>row.action==='microi_get_application_file'),false);
  }
  const duplicate=fixture({rows:rows=>rows.push({...rows[0]})});await assert.rejects(()=>readCompleteApplicationSource(duplicate.client,'microi-platform-service'),/重复/);
});
test('下载期间清单漂移停止，不能替换原预编辑CAS基线',async()=>{
  const f=fixture({drift:true});await assert.rejects(()=>readCompleteApplicationSource(f.client,'microi-platform-service'),/远端发生变化/);
});
test('正式官方MCP读取失败也finally关闭自有stdio进程并清理测试目录',async()=>{
  const taskRoot=path.resolve('.tmp/glass-ui-20261106/contracts');await fs.mkdir(taskRoot,{recursive:true});
  const directory=await fs.mkdtemp(path.join(taskRoot,'reader-fixture-'));
  const stopFile=path.join(directory,'stopped.json'),serverFile=path.join(directory,'mcp-server.js'),configFile=path.join(directory,'mcp.json');
  try {
    const server=`const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(stopFile)},JSON.stringify({pid:process.pid}));const rl=require('node:readline').createInterface({input:process.stdin});rl.on('line',line=>{const q=JSON.parse(line);if(q.id==null)return;const result=q.method==='initialize'?{}:q.method==='tools/list'?{tools:[{name:'microi_codex'}]}:{content:[{type:'text',text:JSON.stringify({Code:0,Msg:'fixture read failure'})}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\\n');});`;
    await fs.writeFile(serverFile,server);
    await fs.writeFile(configFile,JSON.stringify({mcpServers:{microi_itdos:{command:process.execPath,args:[serverFile],cwd:directory,env:{MICROI_API_URL:'https://api.microi.net',MICROI_OS_CLIENT:'iTdos'}}}}));
    await assert.rejects(()=>readOfficialApplicationSourceViaConfiguredMcp('microi-platform-service',{configPath:configFile}),/不完整/);
    const {pid}=JSON.parse(await fs.readFile(stopFile,'utf8'));
    // Windows的自有工具停止可由TerminateProcess完成；以实际进程不存在验收，不假定一定能跑EOF回调。
    assert.throws(()=>process.kill(pid,0),error=>error.code==='ESRCH');
  } finally {
    const relative=path.relative(taskRoot,directory);assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative));assert.equal((await fs.lstat(directory)).isSymbolicLink(),false);
    await fs.rm(directory,{recursive:true});assert.equal(await fs.stat(directory).then(()=>true,()=>false),false);
  }
});
