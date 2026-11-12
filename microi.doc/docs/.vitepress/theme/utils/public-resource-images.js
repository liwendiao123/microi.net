import {createMicroiV8} from './microi.v8.js'

const clients=new Map()
function runtimeIdentity(runtime){
 const {apiBase,osClient,fileServer='',fileServerBak=''}=runtime||{}
 const url=new URL(apiBase)
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/'||!/^[A-Za-z0-9_-]{1,80}$/.test(osClient||''))throw Error('InvalidPublicResourceContext')
 return JSON.stringify([url.origin,osClient,fileServer,fileServerBak])
}

/** 复用完整正规SDK；独立RAM存储不读取官网用户Token，公开配置缺失只退原地址，不编造备份Ready。 */
export async function getPublicImageSdk(runtime){
 const identity=runtimeIdentity(runtime)
 if(!clients.has(identity)){
  const pending=(async()=>{
   const memory=new Map(),sdk=createMicroiV8({...runtime,storage:{get:k=>memory.get(k),set:(k,v)=>memory.set(k,v),remove:k=>memory.delete(k)},toast:()=>{}})
   // 有些旧目录只投影FileServer；正规公开配置承载真实FileServerBak，不能在页面硬编码NAS。
   if(!runtime.fileServerBak){try{await sdk.GetSysConfig(true)}catch{/* SDK保持已验证的原主地址兼容路径。 */}}
   return sdk
  })()
  clients.set(identity,pending)
  while(clients.size>8)clients.delete(clients.keys().next().value)
 }
 return clients.get(identity)
}

/** 首次src必须等SDK完成；每个元素只有一次经正规reportFailure得到的主地址回退。 */
export function createPublicImageState({getSdk=getPublicImageSdk,onChange=()=>{}}={}){
 let alive=true,revision=0,current=null
 const state={url:'',loading:false,broken:false}
 const emit=()=>{if(alive)onChange({...state})}
 async function set(value,runtime){
  if(!alive)return
  const ticket=++revision;current=null;state.url='';state.broken=false;state.loading=Boolean(value);emit()
  if(!value)return
  try{
   const sdk=await getSdk(runtime),route=await sdk.resolvePublicResource(value,{private:false})
   if(!alive||ticket!==revision)return
   if(!route||typeof route.url!=='string'||!route.url)throw Error('PublicImageUnavailable')
   current={ticket,sdk,value,route,fallbackUsed:false,reportPending:false};state.url=route.url;state.loading=false;emit()
  }catch{if(alive&&ticket===revision){state.url='';state.loading=false;state.broken=true;emit()}}
 }
 async function failure(){
  const entry=current
  if(!alive||!entry||entry.ticket!==revision||state.broken||entry.reportPending)return
  if(!entry.fallbackUsed&&entry.route.useBackup===true){
   entry.fallbackUsed=true;entry.reportPending=true
   try{
    const fallback=await entry.sdk.reportPublicResourceFailure(entry.value,{private:false})
    if(!alive||entry!==current||entry.ticket!==revision)return
    if(fallback?.useBackup===false&&fallback.url===entry.route.primaryUrl&&fallback.url&&fallback.url!==state.url){state.url=fallback.url;emit();return}
   }catch{/* 明确失败后显示受控占位，不拼新地址或循环重试。 */}
   finally{entry.reportPending=false}
  }
  if(entry===current){state.url='';state.loading=false;state.broken=true;emit()}
 }
 function dispose(){alive=false;++revision;current=null;state.url=''}
 return{state,set,failure,dispose}
}

/** 富文本已经由AppDetail清洗；只接管去掉src的img，监听器/旧回执随DOM世代一起释放。 */
export function bindPublicRichTextImages(root,runtime,{getSdk=getPublicImageSdk}={}){
 const bindings=[]
 for(const image of root.querySelectorAll('img[data-mci-resource-source]')){
  const value=image.getAttribute('data-mci-resource-source')
  const flow=createPublicImageState({getSdk,onChange:state=>{if(state.url)image.setAttribute('src',state.url);else image.removeAttribute('src');image.hidden=state.broken;image.setAttribute('aria-busy',String(state.loading))}})
  const failure=()=>{void flow.failure()};image.addEventListener('error',failure)
  bindings.push({image,flow,failure});void flow.set(value,runtime)
 }
 return()=>{for(const{image,flow,failure}of bindings){flow.dispose();image.removeEventListener('error',failure);image.removeAttribute('src')}}
}
