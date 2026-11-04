const validBox=b=>b&&Object.keys(b).length===4&&['x','y','w','h'].every(k=>Number.isFinite(b[k]))&&b.x>=0&&b.y>=0&&b.w>0&&b.h>0&&b.x+b.w<=1.000001&&b.y+b.h<=1.000001;
async function sha256(text){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('');}
/** 当前画面单飞采样，不按录像秒数补队列，不写历史工位统计。 */
/** @param {{createRequest:()=>((path:string, options:any)=>Promise<any>),capture:()=>Promise<any>,onResult:(result:any)=>void,onState?:(state:any)=>void,behavior?:()=>boolean,hash?:(text:string)=>Promise<string>,delay?:(ms:number)=>Promise<any>}} options */
export function createPersonLocator({createRequest,capture,onResult,onState=(_state)=>{},behavior=()=>false,hash=sha256,delay=ms=>new Promise(r=>setTimeout(r,ms))}){
  let generation=0,controller=null;
  function stop(){generation++;controller?.abort();controller=null;onResult(null);}
  function start(session,model,modelSha256){
    stop();if(typeof model!=='string'||!model||!modelSha256?.match(/^[a-f0-9]{64}$/))throw Error('当前人体模型登记无效');
    const own=generation,request=createRequest();void pump(own,session,model,modelSha256,request);
  }
  async function pump(own,session,model,modelSha256,request){
    let sequence=0,lastTime=-1,failures=0;
    while(own===generation){
      let timeout;
      try{
        const frame=await capture();if(own!==generation)return;
        if(!frame||!Number.isFinite(frame.time)||frame.time<=lastTime){await delay(500);continue;}
        if(typeof frame.image!=='string'||frame.image.length>1024*1024)throw Error('当前人体采样帧超限');
        const imageSha256=await hash(frame.image);if(own!==generation)return;
        lastTime=frame.time;sequence++;const current=new AbortController();controller=current;timeout=setTimeout(()=>current.abort(),5000);
        const result=await request('/person-locations',{method:'POST',signal:current.signal,body:JSON.stringify({session,sequence,time:frame.time,image:frame.image,...(behavior()?{behavior:true}:{})})});
        if(own!==generation)return;
        if(result?.protocol!=='VisionPersonLocations/1'||result.model!==model||result.modelSha256!==modelSha256||result.session!==session||result.sequence!==sequence||result.time!==frame.time||result.imageSha256!==imageSha256||typeof result.valid!=='boolean'||!Array.isArray(result.people)||result.people.length>30||result.people.some(person=>!person||Object.keys(person).length!==2||!validBox(person.box)||!Number.isFinite(person.score)||person.score<.5||person.score>1))throw Error('当前人体定位原帧绑定无效');
        const meta=result.reviewFrameId?.match(/^[a-f0-9]{32}$/)&&result.reviewFrameId===result.frameId?{reviewFrameId:result.reviewFrameId,frameId:result.frameId,imageSha256,model,modelSha256,session,sequence,time:frame.time}:null;
        onResult({time:frame.time,sequence,valid:result.valid,meta,people:result.valid?result.people.map((person,index)=>({id:'current-'+index,box:{...person.box},score:person.score,locationOnly:true})):[]});
        onState({status:'Ready',elapsedMs:result.elapsedMs});failures=0;
      }catch(error){
        if(own!==generation)return;
        onResult(null);onState({status:'Unavailable'});failures=Math.min(4,failures+1);
      }finally{clearTimeout(timeout);if(own===generation)controller=null;}
      if(own===generation)await delay(Math.min(8000,1000*2**failures));
    }
  }
  return {start,stop};
}
