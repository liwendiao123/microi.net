// Read-only shared state. Identity is RAM-only and never returned in snapshots or diagnostics.
const scopes=['host','container','service'],states=['ok','warning','critical','unavailable','stale'];
const object=v=>v&&typeof v==='object'&&!Array.isArray(v),id=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(v);
const text=(v,max=100)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v),timestamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const number=v=>v===null||typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER,hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function parseStatusSnapshot(v){
 if(!object(v)||v.schemaVersion!==1||!object(v.resource)||!id(v.resource.id)||!scopes.includes(v.resource.sourceScope)||!text(v.resource.label,80)||!timestamp(v.observedAtUtc)||!Number.isSafeInteger(v.staleAfterMs)||v.staleAfterMs<15000||v.staleAfterMs>60000||!['ws','http'].includes(v.transport)||!Array.isArray(v.metrics)||v.metrics.length>48||!Array.isArray(v.sections)||v.sections.length>8)throw Error('StatusSnapshotInvalid');
 const seen=new Set();for(const m of v.metrics){if(!object(m)||!id(m.id)||seen.has(m.id)||!text(m.label,48)||!['percent','bytes','count','celsius'].includes(m.unit)||!number(m.value)||!number(m.total)||!states.includes(m.status)||!scopes.includes(m.sourceScope)||!id(m.resourceId)||m.mountPoint!==null&&!text(m.mountPoint,128)||m.observedAtUtc!==null&&!timestamp(m.observedAtUtc)||m.status==='unavailable'&&m.value!==null||m.unit==='percent'&&m.value>100)throw Error('StatusMetricInvalid');seen.add(m.id);}
 const sections=new Set();for(const s of v.sections){if(!object(s)||!id(s.id)||sections.has(s.id)||!text(s.label,48)||!Array.isArray(s.metricIds)||s.metricIds.length>24||new Set(s.metricIds).size!==s.metricIds.length||s.metricIds.some(x=>!seen.has(x)))throw Error('StatusSectionInvalid');sections.add(s.id);}
 return{schemaVersion:1,resource:{id:v.resource.id,sourceScope:v.resource.sourceScope,label:v.resource.label},observedAtUtc:v.observedAtUtc,staleAfterMs:v.staleAfterMs,transport:v.transport,metrics:v.metrics.map(m=>Object.fromEntries(['id','label','unit','value','total','status','sourceScope','resourceId','mountPoint','observedAtUtc'].map(k=>[k,m[k]]))),sections:v.sections.map(s=>({id:s.id,label:s.label,metricIds:[...s.metricIds]}))};
}
export function parseStatusConfig(v){
 const ids=(xs,max)=>Array.isArray(xs)&&xs.length<=max&&new Set(xs).size===xs.length&&xs.every(id);
 if(!object(v)||v.schemaVersion!==1||typeof v.enabled!=='boolean'||!object(v.top)||typeof v.top.enabled!=='boolean'||!ids(v.top.metricIds,8)||!Number.isSafeInteger(v.top.collapseAtPx)||v.top.collapseAtPx<640||v.top.collapseAtPx>1200||!object(v.sidebar)||typeof v.sidebar.enabled!=='boolean'||!ids(v.sidebar.metricIds,3)||!Number.isSafeInteger(v.sidebar.maxRows)||v.sidebar.maxRows<1||v.sidebar.maxRows>3||!Array.isArray(v.sections)||v.sections.length>8||!Array.isArray(v.widgets)||v.widgets.length>8)throw Error('StatusConfigurationInvalid');
 const unique=new Set();for(const s of v.sections){if(!object(s)||!id(s.id)||unique.has(s.id)||!text(s.label,48)||!ids(s.metricIds,24))throw Error('StatusConfigurationInvalid');unique.add(s.id);}unique.clear();for(const w of v.widgets){if(!object(w)||!id(w.id)||unique.has(w.id)||!id(w.providerId)||!ids(w.metricIds,24))throw Error('StatusConfigurationInvalid');unique.add(w.id);}
 return{schemaVersion:1,enabled:v.enabled,top:{enabled:v.top.enabled,metricIds:[...v.top.metricIds],collapseAtPx:v.top.collapseAtPx},sidebar:{enabled:v.sidebar.enabled,metricIds:[...v.sidebar.metricIds],maxRows:v.sidebar.maxRows},sections:v.sections.map(s=>({id:s.id,label:s.label,metricIds:[...s.metricIds]})),widgets:v.widgets.map(w=>({id:w.id,providerId:w.providerId,metricIds:[...w.metricIds]}))};
}
export function metricDisplay(m,now=Date.now(),staleAfterMs=30000){
 if(!m||m.value===null||m.status==='unavailable')return{value:'—',detail:'未连接',state:'unavailable'};
 const t=Date.parse(m.observedAtUtc),stale=m.status==='stale'||!Number.isFinite(t)||now-t>staleAfterMs||t-now>60000;let value=String(m.value);
 if(m.unit==='percent')value=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(m.value)+'%';
 if(m.unit==='bytes'){const units=['B','KiB','MiB','GiB','TiB'];let n=m.value,i=0;while(n>=1024&&i<units.length-1){n/=1024;i++;}value=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(n)+' '+units[i];}
 if(m.unit==='celsius')value=m.value+' °C';return{value,detail:stale?'数据已过期':'',state:stale?'stale':m.status};
}
export function retryDelay(failures,random=Math.random){return Math.min(60000,Math.round(Math.min(60000,15000*2**Math.min(2,Math.max(0,failures-1)))*(.8+random()*.4)));}
export function createFrameworkStatusClient({http,createSocket,getContext,now=Date.now,random=Math.random,schedule=setTimeout,cancel=clearTimeout}){
 const initial=()=>({phase:'checking',snapshot:null,config:null,configRevision:null,configHash:null,transport:null,reason:null,reasonCode:null,httpStatus:null,observedNow:now()});const listeners=new Set();let state=initial(),timer=null,freshnessTimer=null,socket=null,connecting=null,generation=0,visible=true,working=false,key='',wsFailures=0,httpFailures=0,nextWsAt=0,missingKey='',missingConfig=null;
 const fingerprint=c=>c&&text(c.apiBase,500)&&text(c.tenant,80)&&text(c.userId)&&text(c.token,8192)?[c.apiBase,c.tenant,c.userId,c.token].join('\n'):'';
 const emit=patch=>{state={...state,...patch,observedNow:now()};for(const l of listeners)l(state);};
 const clearTimer=()=>{if(timer!==null)cancel(timer);timer=null;},clearFresh=()=>{if(freshnessTimer!==null)cancel(freshnessTimer);freshnessTimer=null;};
 const stopSocket=()=>{const a=socket,b=connecting;socket=null;connecting=null;for(const s of new Set([a,b]))if(s)Promise.resolve(s.stop()).catch(()=>{});};
 const current=(g,k)=>g===generation&&k===key&&k===fingerprint(getContext())&&visible&&listeners.size>0;
 const later=delay=>{clearTimer();if(visible&&listeners.size&&missingKey!==fingerprint(getContext()))timer=schedule(()=>{timer=null;void tick();},delay);};
 function freshness(){clearFresh();if(!visible||!listeners.size||!state.snapshot)return;const s=state.snapshot,times=[s.observedAtUtc,...s.metrics.filter(m=>m.value!==null).map(m=>m.observedAtUtc)].filter(timestamp).map(t=>Date.parse(t)+s.staleAfterMs+1).filter(t=>t>now());if(!times.length)return;const g=generation;freshnessTimer=schedule(()=>{freshnessTimer=null;if(g!==generation||!visible||!listeners.size||state.snapshot!==s)return;emit({phase:now()-Date.parse(s.observedAtUtc)>s.staleAfterMs?'stale':state.phase});freshness();},Math.max(1,Math.min(...times)-now()));}
 async function connect(k,g){if(socket||now()<nextWsAt)return;const candidate=createSocket(getContext());connecting=candidate;try{await candidate.start();if(!current(g,k)){await candidate.stop();return;}socket=candidate;wsFailures=0;}catch{await Promise.resolve(candidate.stop()).catch(()=>{});wsFailures++;nextWsAt=now()+retryDelay(wsFailures,random);}finally{if(connecting===candidate)connecting=null;}}
 async function tick(){
  if(working||!visible||!listeners.size)return;const nextKey=fingerprint(getContext());
  if(!nextKey){generation++;key='';stopSocket();clearFresh();emit({...initial(),phase:'disabled'});return;}
  // 可选引擎缺失按本会话止住404；换布局/显隐不热轮询，显式重试或身份变化再探测。
  if(missingKey&&nextKey===missingKey){emit({config:missingConfig,phase:missingConfig&&(!missingConfig.enabled||missingConfig.widgets.length===0)?'disabled':'unavailable',reason:'状态组件尚未安装',reasonCode:'not-installed',httpStatus:404});return;}
  if(nextKey!==key){missingKey='';missingConfig=null;generation++;key=nextKey;stopSocket();clearFresh();state=initial();wsFailures=0;httpFailures=0;nextWsAt=0;}
  const g=generation,k=key;working=true;let delay=15000;
  try{
   if(!state.config||state.phase==='disabled'){
    emit({phase:'checking'});const r=await http('Bootstrap');if(!current(g,k))return;
    if(r?.Code!==1||r.Data?.Protocol!=='FrameworkStatusBootstrap/1'||r.Data.Supported!==true||!Number.isSafeInteger(r.Data.Config?.Revision)||r.Data.Config.Revision<0||!hash(r.Data.Config.Hash))throw Error('StatusBackendUnavailable');
    const config=parseStatusConfig(r.Data.Config.Config);
    const t=r.Data.Transport;if(t?.Preferred!=='ws'||t.HubPath!=='/api-engine-socket'||t.ApiEngineKey!=='platform-framework-status-live'||t.Method!=='Invoke'||t.SnapshotIntervalMs!==15000||t.HttpFallbackIntervalMs!==15000||t.Mode!=='PeriodicSnapshot')throw Error('StatusTransportContractMismatch');
    emit({config,configRevision:r.Data.Config.Revision,configHash:r.Data.Config.Hash});
    if(!config.enabled||config.widgets.length===0){clearFresh();stopSocket();emit({phase:'disabled',snapshot:null,transport:null});delay=60000;return;}
   }
   await connect(k,g);if(!current(g,k))return;let result,transport='http';
   if(socket){try{result=await socket.invoke('Invoke','status-'+g+'-'+now(),{Action:'Snapshot'});if(!current(g,k))return;
    // 连接成功不代表实时引擎接受消息；明确失败也释放旧WS，走同租户、同鉴权的只读HTTP快照。
    if(result?.Code!==1)throw Error('StatusSocketSnapshotRejected');transport='ws';
   }catch{result=null;stopSocket();wsFailures++;nextWsAt=now()+retryDelay(wsFailures,random);}}
   if(!result){result=await http('Snapshot');transport='http';}if(!current(g,k))return;
   if(result?.Code!==1)throw Error('StatusSnapshotUnavailable');
   if(!Number.isSafeInteger(result.Data?.ConfigRevision)||!hash(result.Data.ConfigHash))throw Error('StatusConfigurationProofMissing');
   if(result.Data.ConfigRevision!==state.configRevision||result.Data.ConfigHash!==state.configHash){clearFresh();stopSocket();emit({...initial(),phase:'checking'});delay=15000;return;}
   if(result.Data.Disabled===true){clearFresh();stopSocket();emit({phase:'disabled',snapshot:null,transport:null});delay=60000;return;}
   const snapshot=parseStatusSnapshot({...result.Data.Snapshot,transport});
   if(state.snapshot&&state.snapshot.resource.id===snapshot.resource.id&&Date.parse(snapshot.observedAtUtc)<Date.parse(state.snapshot.observedAtUtc))throw Error('StaleStatusReplyRejected');
   httpFailures=0;emit({phase:now()-Date.parse(snapshot.observedAtUtc)>snapshot.staleAfterMs?'stale':'live',snapshot,transport,reason:null,reasonCode:null,httpStatus:null});freshness();
  }catch(error){if(current(g,k)){
   const status=Number.isInteger(error?.response?.status)?error.response.status:null;
   if(status===404){missingKey=k;missingConfig=state.config;clearFresh();stopSocket();emit({phase:state.config&&(!state.config.enabled||state.config.widgets.length===0)?'disabled':'unavailable',snapshot:null,transport:null,reason:'状态组件尚未安装',reasonCode:'not-installed',httpStatus:404});}
   else{httpFailures++;const invalid=/^(Status|StaleStatus)/.test(String(error?.message||''));emit({phase:state.snapshot?'stale':'unavailable',reason:status?'连接异常（HTTP '+status+'）':invalid?'状态响应不符合约定':'连接暂不可用',reasonCode:status?'http-error':invalid?'invalid-response':'network-error',httpStatus:status});delay=retryDelay(httpFailures,random);}
  }}
  finally{working=false;if(visible&&listeners.size)later(current(g,k)?delay:0);}
 }
 function reset(){missingKey='';missingConfig=null;generation++;clearTimer();clearFresh();stopSocket();key='';emit(initial());if(!working)void tick();}
 return{
  acquire(listener){listeners.add(listener);listener(state);if(listeners.size===1)void tick();return()=>{listeners.delete(listener);if(!listeners.size){generation++;clearTimer();clearFresh();stopSocket();state=initial();key='';}};},
  setVisible(value){if(visible===value)return;visible=value;generation++;clearTimer();clearFresh();stopSocket();if(visible){key='';emit(initial());if(!working)void tick();}},
  identityChanged:reset,read:()=>state,retry(){if(!working){if(missingKey){missingKey='';missingConfig=null;key='';}nextWsAt=0;clearTimer();void tick();}},
  dispose(){listeners.clear();generation++;clearTimer();clearFresh();stopSocket();state={...initial(),phase:'disabled'};key='';}
 };
}
