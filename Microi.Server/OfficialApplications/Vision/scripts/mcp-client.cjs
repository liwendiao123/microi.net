const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const readline = require('node:readline');
const crypto = require('node:crypto');
const root = process.env.MICROI_VISION_WORKSPACE || path.resolve(__dirname,'../../../..');

const hash = b => crypto.createHash('sha256').update(b).digest('hex');
async function connect(profile='microi_itdos_api_microi_net') {
  const cfg=JSON.parse(fs.readFileSync(path.join(root,'.vscode/mcp.json'),'utf8')).servers[profile];
  if (!cfg) throw Error('Unknown configured MCP profile');
  const child=spawn(cfg.command,cfg.args,{cwd:root,env:{...process.env,...cfg.env},windowsHide:true,stdio:['pipe','pipe','pipe']});
  let seq=0; const pending=new Map();
  readline.createInterface({input:child.stdout}).on('line',line=>{try {const m=JSON.parse(line); if(pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result)}}catch{}});
  child.stderr.on('data',()=>{});
  function rpc(method,params){const id=++seq;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(Error('MCP timeout '+method))},120000);pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')})}
  await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'vision-delivery',version:'1'}});
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
  const list=await rpc('tools/list',{});
  async function call(name,args){const r=await rpc('tools/call',{name,arguments:args});if(r.isError)throw Error(r.content?.find(x=>x.type==='text')?.text||'MCP error');return r}
  return {call,close(){child.stdin.end();child.kill()},tools:list.tools};
}
function unpack(r){for(const c of r.content||[])if(c.type==='text'){try{return JSON.parse(c.text)}catch{const a=c.text.indexOf('```json'),b=c.text.lastIndexOf('```');if(a>=0&&b>a)return JSON.parse(c.text.slice(a+7,b));const j=c.text.indexOf('{');if(j>=0)try{return JSON.parse(c.text.slice(j))}catch{}}}throw Error('MCP response is not JSON')}
module.exports={connect,unpack,root,hash};
