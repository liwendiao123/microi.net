const MODEL='opencv-yunet-2023mar+face-location-v1';
const validBox=b=>b&&Object.keys(b).length===4&&['x','y','w','h'].every(k=>Number.isFinite(b[k]))&&b.x>=0&&b.y>=0&&b.w>0&&b.h>0&&b.x+b.w<=1.000001&&b.y+b.h<=1.000001;
async function sha256(text){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('');}

// 只有一个原帧请求；连接快照和代次同时固定，换源后的回执不能建立新画面锚点。
/** @param {{createRequest:()=>((path:string, options:any)=>Promise<any>),capture:()=>Promise<any>,onResult:(result:any)=>void,onState?:(state:any)=>void,hash?:(text:string)=>Promise<string>,delay?:(ms:number)=>Promise<any>}} options */
export function createFaceLocator({createRequest,capture,onResult,onState=(_state)=>{},hash=sha256,delay=ms=>new Promise(r=>setTimeout(r,ms))}){
  let generation=0,controller=null;
  function stop(){generation++;controller?.abort();controller=null;onResult(null);}
  function start(session){stop();const own=generation,request=createRequest();void pump(own,session,request);}
  async function pump(own,session,request){
    let sequence=0,lastTime=-1,failures=0;
    while(own===generation){
      let timeout;
      try{
        const frame=await capture();if(own!==generation)return;
        if(!frame||!Number.isFinite(frame.time)||frame.time<=lastTime){await delay(500);continue;}
        if(typeof frame.image!=='string'||frame.image.length>1024*1024)throw Error('定位帧超限');
        const imageSha256=await hash(frame.image);if(own!==generation)return;
        lastTime=frame.time;sequence++;const current=new AbortController();controller=current;
        timeout=setTimeout(()=>current.abort(),5000);
        const result=await request('/face-locations',{method:'POST',signal:current.signal,body:JSON.stringify({session,sequence,time:frame.time,image:frame.image})});
        if(own!==generation)return;
        if(result?.protocol!=='VisionFaceLocations/1'||result.model!==MODEL||result.session!==session||result.sequence!==sequence||result.time!==frame.time||result.imageSha256!==imageSha256||typeof result.valid!=='boolean'||!Array.isArray(result.faces)||result.faces.length>30||result.faces.some(face=>!face||Object.keys(face).length!==2||!validBox(face.box)||!Number.isFinite(face.score)||face.score<.9||face.score>1))throw Error('人脸定位原帧绑定无效');
        // 不返回身体、人数、身份或统计。无脸只清除此通道的框，不宣布无人。
        onResult({time:frame.time,sequence,valid:result.valid,faces:result.valid?result.faces.map(face=>({box:{...face.box},score:face.score})):[]});
        onState({status:'Ready',elapsedMs:result.elapsedMs});failures=0;
      }catch(error){
        if(own!==generation)return;
        onResult(null);onState({status:'Unavailable'});failures=Math.min(4,failures+1);
      }finally{clearTimeout(timeout);if(own===generation)controller=null;}
      if(own===generation)await delay(Math.min(5000,500*2**failures));
    }
  }
  return {start,stop};
}

export function createFaceFrameCapture(makeCanvas=()=>document.createElement('canvas'),longEdge=640){
  if(![640,1280].includes(longEdge))throw Error('定位采样尺寸无效');
  let canvas=null;
  return {
    async read(video,clock,onSnapshot=(_surface,_time)=>{}){
      if(!video||video.paused||video.readyState<2||!video.videoWidth||!video.videoHeight)return null;
      canvas??=makeCanvas();const scale=Math.min(1,longEdge/Math.max(video.videoWidth,video.videoHeight));
      canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);
      const time=clock();canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);onSnapshot(canvas,time);
      const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('定位采样失败')),'image/jpeg',.78));
      return {blob,time};
    },
    close(){if(canvas){canvas.width=0;canvas.height=0;}canvas=null;}
  };
}
