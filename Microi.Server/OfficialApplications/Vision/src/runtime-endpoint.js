// Only deployment-owned configuration selects an API. Asset URLs and query strings do not.
const record=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{}
const text=(source,...keys)=>{for(const key of keys)if(typeof source[key]==='string'&&source[key].trim())return source[key].trim();return ''}
function apiBase(value){
 try{const u=new URL(value);if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)return '';return u.origin+u.pathname.replace(/\/+$/,'')}
 catch{return ''}
}
function tenant(value){return value.length<=128&&!/[\s\u0000-\u001f\u007f\\/?#&=%]/.test(value)?value:''}
export function resolveRuntimeEndpoint({host,runtime,injected,defaults}={}){
 const r=record(runtime),sources=[record(host),r.protocol==='microi.runtime-endpoint.v1'?r:{},record(injected),record(defaults)]
 const rawApi=sources.map(s=>text(s,'apiBase','ApiBase','apiBaseUrl')).find(Boolean)||''
 const rawTenant=sources.map(s=>text(s,'osClient','OsClient')).find(Boolean)||''
 // A malformed explicit target fails closed, rather than silently using another tenant/server.
 return {apiBase:apiBase(rawApi),osClient:tenant(rawTenant)}
}
