import {createHash} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import path from 'node:path';

const consumer='Microi.Server/Microi.Tests/V8/uniapp-login-navigation.test.mjs';
const contractName='Microi.Server/tools/release-mobile-test-inputs.json';
const readers=['microi.uniapp/scripts/test-login-navigation.mjs','microi.uniapp/scripts/test-auth-expired-policy.mjs'];
const samePaths=(left,right)=>JSON.stringify([...left].sort())===JSON.stringify([...right].sort());

function relativeSource(name){
 if(typeof name!=='string'||!name||path.isAbsolute(name)||/[:\\\0]/.test(name)
  ||name.split('/').some(part=>!part||part==='.'||part==='..'))throw Error('Unsafe mobile regression input path');
 return name;
}

// 逐段检查父目录，防止 Git 忽略的联接/符号链接把固定回归输入替换为工作区外文件。
async function sourceBytes(root,name){
 relativeSource(name);
 let current=path.resolve(root);
 const rootStat=await lstat(current);
 if(rootStat.isSymbolicLink()||!rootStat.isDirectory())throw Error('Mobile regression root must be a real directory');
 const parts=name.split('/');
 for(let index=0;index<parts.length;index++){
  current=path.join(current,parts[index]);
  let stat;
  try{stat=await lstat(current);}catch(error){if(error.code==='ENOENT')return null;throw error;}
  if(stat.isSymbolicLink())throw Error(`Mobile regression input uses a symbolic link: ${name}`);
  if(index<parts.length-1?!stat.isDirectory():!stat.isFile())throw Error(`Mobile regression input must be a regular file with real parent directories: ${name}`);
 }
 return readFile(current);
}

function validateReaderPaths(contract,texts){
 const navigation=texts.get(readers[0]);
 if(navigation===null||texts.get(readers[1])===null)return;
 const fixtures=/const AUTHENTICATED_NATIVE_PAGES\s*=\s*\[([\s\S]*?)\n\]/.exec(navigation);
 if(!fixtures)throw Error('Mobile login regression fixture declaration differs from its versioned contract');
 const pages=[...fixtures[1].matchAll(/\bfile:\s*['"]([a-z0-9-]+)['"]/g)].map(([,name])=>`microi.uniapp/src/pages/native/${name}.vue`);
 if(!samePaths(pages,contract.nativePages))throw Error('Mobile login regression pages differ from the versioned contract');
 const files=new Set(readers);
 for(const text of texts.values()){
  for(const [,name]of text.matchAll(/\bfrom\s*['"](\.\.\/src\/[^'"]+)['"]/g))files.add('microi.uniapp/'+name.slice(3));
  for(const [,name]of text.matchAll(/new URL\(\s*['"](\.\.\/src\/[^'"]+)['"]/g))files.add('microi.uniapp/'+name.slice(3));
 }
 // utils 已由 PC/API 候选整体冻结；这里只补当前公共登录回归额外实际读取的路径。
 const extra=[...files].filter(name=>!name.startsWith('microi.uniapp/src/utils/'));
 if(!samePaths(extra,contract.files))throw Error('Mobile login regression static reads differ from the versioned contract');
}

export async function snapshotMobileTestInputs(root){
 const files={},hash=bytes=>createHash('sha256').update(bytes).digest('hex');
 const wrapper=await sourceBytes(root,consumer);
 if(wrapper===null)return files;
 files[consumer]=hash(wrapper);
 const bytes=await sourceBytes(root,contractName);
 if(bytes===null)throw Error('Mobile login regression source contract is missing');
 if(bytes.length>32*1024)throw Error('Mobile login regression source contract is too large');
 const contract=JSON.parse(bytes.toString('utf8'));
 if(contract.schemaVersion!==1||contract.consumer!==consumer||!Array.isArray(contract.files)||!Array.isArray(contract.nativePages)
  ||!contract.files.length||!contract.nativePages.length||contract.files.length+contract.nativePages.length>64)
  throw Error('Invalid mobile login regression source contract');
 const names=[...contract.files,...contract.nativePages],unique=new Set();
 for(const name of names){
  relativeSource(name);
  if(!/^microi\.uniapp\/(?:scripts\/[a-z0-9-]+\.mjs|src\/platform\/[a-z0-9-]+\.mjs|src\/pages\/(?:login\/index|native\/[a-z0-9-]+)\.vue)$/.test(name)
   ||unique.has(name.toLowerCase()))throw Error('Unsafe or duplicate mobile regression contract input');
  unique.add(name.toLowerCase());
 }
 if(contract.nativePages.some(name=>!/^microi\.uniapp\/src\/pages\/native\/[a-z0-9-]+\.vue$/.test(name))
  ||readers.some(name=>!contract.files.includes(name)))throw Error('Invalid mobile login regression reader/page ownership');
 files[contractName]=hash(bytes);
 const texts=new Map();
 for(const name of names){
  const content=await sourceBytes(root,name);
  files[name]=content===null?null:hash(content);
  if(readers.includes(name))texts.set(name,content===null?null:content.toString('utf8'));
  if(!contract.nativePages.includes(name)||content===null)continue;
  // 与登录夹具相同：仅读取直接默认 SFC import 的原始字节，子组件不挂载、不递归执行客户依赖。
  for(const [,binding,relative]of content.toString('utf8').matchAll(/^import\s+(\w+)\s+from\s+['"]@\/(.+?\.vue)['"]/gm)){
   relativeSource(relative);
   const child='microi.uniapp/src/'+relative,childBytes=await sourceBytes(root,child);
   if(childBytes!==null&&!/<template(?:\s|>)/.test(childBytes.toString('utf8')))throw Error(`Mobile regression child component ${binding} has no template`);
   files[child]=childBytes===null?null:hash(childBytes);
  }
 }
 validateReaderPaths(contract,texts);
 return files;
}
