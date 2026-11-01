import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const appRoot=fileURLToPath(new URL('.',import.meta.url))
// 开发预览只暴露锁文件列出的公开模型/Wasm，不能把节点私有目录当静态站点。
function browserRuntimeAssets(){return {name:'microi-vision-browser-assets',configureServer(server:any){server.middlewares.use('/vision-runtime/',(request:any,response:any,next:any)=>{
 const name=String(request.url||'').split('?')[0].replace(/^\//,''),lock=JSON.parse(fs.readFileSync(path.join(appRoot,'browser-runtime.lock.json'),'utf8'))
 let file=''
 if(name===lock.model.name){file=process.env.MICROI_VISION_BROWSER_MODEL_FILE||'';if(!file){response.statusCode=302;response.setHeader('Location',lock.model.mirror);response.end();return}}
 else if(lock.files.some((f:any)=>f.name===name))file=path.join(appRoot,'node_modules/@mediapipe/tasks-vision/wasm',name)
 else return next()
 response.setHeader('Content-Type',name.endsWith('.wasm')?'application/wasm':name.endsWith('.js')?'application/javascript':'application/octet-stream');response.setHeader('Cache-Control','public,max-age=3600')
 const stream=fs.createReadStream(file);stream.on('error',()=>{response.statusCode=404;response.end()});stream.pipe(response)
})}}}

export default defineConfig({
  base: './',
  plugins: [vue(),browserRuntimeAssets()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false,
  },
})
