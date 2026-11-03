import {normalizeEdgeBase} from './edge-origin.js'

// 只持久化用户明确选择的模式，不缓存节点 URL、令牌或模型状态。
export function connectionPreferenceKey(apiBase,tenant){
 return 'microi-vision:connection:v1:'+JSON.stringify([apiBase.replace(/\/$/,''),tenant.toLowerCase()])
}
export function readConnectionPreference(storage,key){
 try{const v=JSON.parse(storage?.getItem(key)||'null');return v?.version===1&&['platform','direct'].includes(v.mode)?v.mode:''}catch{return ''}
}
export function saveConnectionPreference(storage,key,mode){
 if(!['platform','direct'].includes(mode))return;
 try{storage?.setItem(key,JSON.stringify({version:1,mode}))}catch{/* 禁止存储时，本页仍保留显式选择。 */}
}
export function selectBootstrapEdge({current,registered,previousRegistered,fallback,preference,hostOrigin}){
 if(preference==='platform')return 'platform';
 // 显式直连的同源代理/环回地址可保留；更换或撤销登记不得保留过期来源。
 if(preference==='direct'&&current&&current!=='platform'&&current!==previousRegistered){
  try{return normalizeEdgeBase(current,hostOrigin,registered?new URL(registered).origin:'')}catch{/* 回退至当前可信登记。 */}
 }
 return registered||fallback;
}

// 切换地址立即取消旧探测；迟到响应不得更新新连接的能力或清除其检测中状态。
export function createServiceProbe(request,publish){
 /** @type {{target:string,controller:AbortController,promise:Promise<void>}|null} */
 let active=null;
 let revision=0;
 function invalidate(){revision++;active?.controller.abort();active=null;publish({checking:false,capabilities:null,error:''})}
 return {
  invalidate,
  run(target){
   if(active?.target===target)return active.promise;
   invalidate();
   const version=revision,controller=new AbortController();
   const task={target,controller,promise:Promise.resolve()};active=task;
   publish({checking:true,capabilities:null,error:''});
   task.promise=Promise.resolve().then(async()=>{
    if(version!==revision)return;
    try{
     const capabilities=await request(target,controller.signal);
     if(version!==revision)return;
     publish({checking:false,capabilities,error:capabilities?.detectorReady?'':'人员识别模型尚未就绪，请检查节点模型文件与启动日志。'});
    }catch(e){
     if(version===revision)publish({checking:false,capabilities:null,error:e?.message||'无法连接视觉服务，请按部署说明检查节点。'});
    }finally{if(active===task)active=null}
   });
   return task.promise;
  }
 };
}
