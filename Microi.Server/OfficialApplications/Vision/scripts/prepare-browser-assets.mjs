import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('..',import.meta.url)),lock=JSON.parse(fs.readFileSync(path.join(root,'browser-runtime.lock.json'),'utf8'))
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
export function verifiedBytes(file,expected){const b=fs.readFileSync(file);if(b.length!==expected.bytes||sha(b)!==expected.sha256)throw Error('浏览器识别资源校验失败：'+expected.name);return b}
export function runtimeFile(name){if(name===lock.model.name)return process.env.MICROI_VISION_BROWSER_MODEL_FILE||'';if(lock.files.some(f=>f.name===name))return path.join(root,'node_modules/@mediapipe/tasks-vision/wasm',name);return ''}
export async function buildBrowserAssets(){
 const directory=path.join(root,'dist/assets/realtime');fs.mkdirSync(directory,{recursive:true})
 for(const item of lock.files)fs.writeFileSync(path.join(directory,item.name),verifiedBytes(runtimeFile(item.name),item))
 let model
 if(runtimeFile(lock.model.name))model=verifiedBytes(runtimeFile(lock.model.name),lock.model)
 else for(const url of [lock.model.mirror,lock.model.source])try{const r=await fetch(url,{signal:AbortSignal.timeout(60000)});if(!r.ok)continue;const b=Buffer.from(await r.arrayBuffer());if(b.length!==lock.model.bytes||sha(b)!==lock.model.sha256)throw Error('浏览器模型下载校验失败');model=b;break}catch(error){if(url===lock.model.source)throw error}
 if(!model)throw Error('无法准备浏览器实时识别模型')
 fs.writeFileSync(path.join(directory,lock.model.name),model)
 // 二进制只进入编译产物并经MCP发布到公有HDFS，不进入Git或私有源码清单。
 fs.copyFileSync(path.join(root,'THIRD-PARTY-NOTICES.md'),path.join(directory,'THIRD-PARTY-NOTICES.txt'))
 fs.copyFileSync(path.join(root,'THIRD-PARTY-LICENSES.txt'),path.join(directory,'THIRD-PARTY-LICENSES.txt'))
 console.log('Browser inference assets verified: '+(lock.files.length+1)+' files')
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await buildBrowserAssets()
