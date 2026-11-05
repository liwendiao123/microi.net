// 有界的图像特征跟随，不检测新人员、不识别身份、不写入工位统计。
// 只有签名服务器结果能建立锚点；每次显示必须由当前帧的纹理匹配支持。
export const FOLLOW_LIMITS=Object.freeze({longEdge:256,intervalMs:125,historySeconds:6,maxAgeSeconds:6,maxGapSeconds:.4,freshSeconds:.3,maxPeople:6,maxPoints:12,stepBudgetMs:12,replayBudgetMs:80});
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const validBox=b=>b&&['x','y','w','h'].every(k=>Number.isFinite(b[k]))&&b.w>0&&b.h>0&&b.x>=0&&b.y>=0&&b.x+b.w<=1.001&&b.y+b.h<=1.001;
export function visualBox(person){return validBox(person.faceBox)&&person.faceScore>=.7?person.faceBox:person.box;}
function patch(frame,x,y){
  x=Math.round(x);y=Math.round(y);if(x<3||y<3||x>=frame.width-3||y>=frame.height-3)return null;
  const out=new Float32Array(49);let sum=0,n=0;
  for(let yy=-3;yy<=3;yy++)for(let xx=-3;xx<=3;xx++){const v=frame.gray[(y+yy)*frame.width+x+xx];out[n++]=v;sum+=v;}
  const mean=sum/49;let norm=0;for(let i=0;i<49;i++){out[i]-=mean;norm+=out[i]*out[i];}
  if(norm<49*36)return null;return {values:out,norm:Math.sqrt(norm),mean};
}
function correlation(a,b){if(!a||!b||Math.abs(a.mean-b.mean)>45)return -1;let sum=0;for(let i=0;i<49;i++)sum+=a.values[i]*b.values[i];return sum/a.norm/b.norm;}
function search(target,reference,x,y,radius=6){
  if(!reference)return null;
  let best=null,second=-1;const side=radius*2+1,scores=new Float32Array(side*side);let n=0;
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
    const px=Math.round(x+dx),py=Math.round(y+dy);let score=-1;
    if(px>=3&&py>=3&&px<target.width-3&&py<target.height-3){let sum=0,square=0,dot=0,i=0;
      for(let yy=-3;yy<=3;yy++)for(let xx=-3;xx<=3;xx++){const v=target.gray[(py+yy)*target.width+px+xx];sum+=v;square+=v*v;dot+=v*reference.values[i++];}
      const norm=square-sum*sum/49;if(norm>=49*36&&Math.abs(reference.mean-sum/49)<=45)score=dot/reference.norm/Math.sqrt(norm);
    }
    scores[n++]=score;if(!best||score>best.score)best={x:px,y:py,score};
  }
  if(!best||best.score<.82)return null;
  n=0;for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){const score=scores[n++];if(Math.hypot(Math.round(x+dx)-best.x,Math.round(y+dy)-best.y)>2)second=Math.max(second,score);}
  return best.score-second>=.025?{...best,patch:patch(target,best.x,best.y)}:null;
}
function features(frame,box){
  const candidates=[],left=box.x*frame.width,top=box.y*frame.height,w=box.w*frame.width,h=box.h*frame.height;
  if(w<12||h<12)return [];
  for(let gy=1;gy<=5;gy++)for(let gx=1;gx<=5;gx++){
    const x=left+w*(.1+gx*.8/6),y=top+h*(.1+gy*.8/6),p=patch(frame,x,y);if(!p)continue;
    let dx=0,dy=0;for(let i=0;i<49;i++){if(i%7<6)dx+=Math.abs(p.values[i+1]-p.values[i]);if(i<42)dy+=Math.abs(p.values[i+7]-p.values[i]);}
    const score=Math.min(dx,dy);if(score>140)candidates.push({x:Math.round(x),y:Math.round(y),origin:p,score});
  }
  const selected=[];for(const c of candidates.sort((a,b)=>b.score-a.score))if(selected.every(p=>Math.hypot(c.x-p.x,c.y-p.y)>=4)){selected.push(c);if(selected.length===FOLLOW_LIMITS.maxPoints)break;}
  return selected;
}
// 小脸不能在256灰度图内提供足够跟踪点时，以真实人体纹理求位移；脸区仍独立核验外观。
function facePatch(frame,box){
  if(!validBox(box)||box.w*frame.width<4||box.h*frame.height<4)return null;
  const values=new Float32Array(49);let sum=0,norm=0;
  for(let y=0;y<7;y++)for(let x=0;x<7;x++){const px=Math.min(frame.width-1,Math.floor((box.x+(x+.5)*box.w/7)*frame.width)),py=Math.min(frame.height-1,Math.floor((box.y+(y+.5)*box.h/7)*frame.height));const value=frame.gray[py*frame.width+px];values[y*7+x]=value;sum+=value;}
  const mean=sum/49;for(let i=0;i<49;i++){values[i]-=mean;norm+=values[i]*values[i];}
  return norm>=49*36?{values,norm:Math.sqrt(norm),mean}:null;
}
function advance(track,previous,next){
  const matched=[];
  for(const p of track.points){
    const ref=patch(previous,p.x,p.y),match=search(next,ref,p.x,p.y);if(!match||correlation(p.origin,match.patch)<.72)continue;
    const back=search(previous,match.patch,match.x,match.y);if(!back||Math.hypot(back.x-p.x,back.y-p.y)>1.5)continue;
    matched.push({...p,x:match.x,y:match.y,dx:match.x-p.x,dy:match.y-p.y});
  }
  if(matched.length<5||matched.length<track.points.length*.65)return null;
  const dx=median(matched.map(p=>p.dx)),dy=median(matched.map(p=>p.dy)),inliers=matched.filter(p=>Math.hypot(p.dx-dx,p.dy-dy)<=1.5);
  if(inliers.length<5||inliers.length<track.points.length*.65)return null;
  const spanX=Math.max(...inliers.map(p=>p.x))-Math.min(...inliers.map(p=>p.x)),spanY=Math.max(...inliers.map(p=>p.y))-Math.min(...inliers.map(p=>p.y));
  if(spanX<track.box.w*next.width*.22||spanY<track.box.h*next.height*.22)return null;
  const box={...track.box,x:track.box.x+dx/next.width,y:track.box.y+dy/next.height};if(!validBox(box))return null;
  let displayFaceBox=null;
  if(track.faceBox&&track.faceOrigin){const moved={...track.faceBox,x:track.faceBox.x+dx/next.width,y:track.faceBox.y+dy/next.height};if(validBox(moved)&&correlation(track.faceOrigin,facePatch(next,moved))>=.82)displayFaceBox=moved;}
  return {...track,box,points:inliers,faceBox:displayFaceBox};
}
export function createVisualFollower(){
  let frames=[],tracks=[],anchorTime=null,anchorSequence=null,complete=false;
  const reset=()=>{frames=[];tracks=[];anchorTime=null;anchorSequence=null;complete=false;};
  function push(frame){
    if(!Number.isFinite(frame.time)||!frame.gray||frame.gray.length!==frame.width*frame.height){reset();return;}
    const previous=frames.at(-1);
    if(previous&&(frame.time<previous.time||frame.time-previous.time>FOLLOW_LIMITS.maxGapSeconds||frame.width!==previous.width||frame.height!==previous.height))reset();
    const prior=frames.at(-1);if(prior&&frame.time===prior.time)return;
    if(prior&&tracks.length){const started=performance.now(),next=[];for(const t of tracks){if(performance.now()-started>FOLLOW_LIMITS.stepBudgetMs)break;const moved=advance(t,prior,frame);if(moved)next.push(moved);}if(next.length!==tracks.length)complete=false;tracks=next;}
    frames.push(frame);frames=frames.filter(f=>frame.time-f.time<=FOLLOW_LIMITS.historySeconds).slice(-64);
    // 每个跟随器的灰度历史受相同字节上限约束，不能随分辨率持续占用内存。
    let grayBytes=frames.reduce((total,item)=>total+item.gray.byteLength,0);
    while(frames.length&&grayBytes>32*1024*1024)grayBytes-=frames.shift().gray.byteLength;
    if(anchorTime!==null&&frame.time-anchorTime>FOLLOW_LIMITS.maxAgeSeconds){tracks=[];complete=false;}
  }
  function anchor(result,valid=true){
    tracks=[];complete=false;anchorTime=result?.time??null;anchorSequence=result?.sequence??null;
    if(!valid||!result?.people?.length||!Number.isFinite(anchorTime))return;
    // 精确PTS帧优先；不能因较早相邻帧也在容差内，就在错误像素上播种跟随。
    let index=-1,distance=.035;for(let i=0;i<frames.length;i++){const d=Math.abs(frames[i].time-anchorTime);if(d<distance){distance=d;index=i;}}if(index<0)return;
    const frame=frames[index];
    tracks=result.people.slice(0,FOLLOW_LIMITS.maxPeople).flatMap(person=>{
      let box=visualBox(person);if(!validBox(box))return [];let points=features(frame,box),bodyFallback=false;
      if(points.length<6&&person.evidenceKind!=='face'&&validBox(person.box)&&box!==person.box){box=person.box;points=features(frame,box);bodyFallback=true;}
      const face=bodyFallback&&validBox(person.faceBox)&&person.faceScore>=.7?person.faceBox:null,origin=face?facePatch(frame,face):null;
      return points.length>=6?[{person,box:{...box},points,bodyFallback,faceBox:origin?{...face}:null,faceOrigin:origin}]:[];
    });
    complete=tracks.length===result.people.length;
    const started=performance.now();
    for(let i=index+1;i<frames.length;i++){if(performance.now()-started>FOLLOW_LIMITS.replayBudgetMs){tracks=[];complete=false;break;}const next=tracks.map(t=>advance(t,frames[i-1],frames[i])).filter(Boolean);if(next.length!==tracks.length)complete=false;tracks=next;}
  }
  function read(time){
    const latest=frames.at(-1);if(!latest||anchorTime===null||time<anchorTime||time-anchorTime>FOLLOW_LIMITS.maxAgeSeconds||Math.abs(time-latest.time)>FOLLOW_LIMITS.freshSeconds)return null;
    return tracks.length?{time:latest.time,anchorTime,sequence:anchorSequence,complete,people:tracks.map(t=>({...t.person,displayBox:t.faceBox||t.box,displayFaceVerified:t.bodyFallback?!!t.faceBox:visualBox(t.person)!==t.person.box,visualFollowed:true}))}:null;
  }
  return {push,anchor,read,reset,diagnostics:()=>({frames:frames.length,tracks:tracks.length,grayBytes:frames.reduce((n,f)=>n+f.gray.byteLength,0)})};
}
/** @param {()=>HTMLCanvasElement} [makeCanvas] @param {number} [longEdge] */
export function createVisualSampler(makeCanvas=()=>document.createElement('canvas'),longEdge=FOLLOW_LIMITS.longEdge){
  if(![256,1280].includes(longEdge))throw Error('纹理采样尺寸无效');
  let canvas=null;
  function sample(surface,w,h,time){
    if(!w||!h)return null;
    canvas??=makeCanvas();const scale=Math.min(1,longEdge/Math.max(w,h)),width=Math.round(w*scale),height=Math.round(h*scale);
    if(canvas.width!==width)canvas.width=width;if(canvas.height!==height)canvas.height=height;
    const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)return null;
    context.drawImage(surface,0,0,width,height);const rgba=context.getImageData(0,0,width,height).data,gray=new Uint8Array(width*height);
    for(let i=0;i<gray.length;i++)gray[i]=(rgba[i*4]*77+rgba[i*4+1]*150+rgba[i*4+2]*29)>>8;
    return {time,width,height,gray};
  }
  return {read(video,time){return video.readyState>=2?sample(video,video.videoWidth,video.videoHeight,time):null;},
    readCaptured(surface,time){return sample(surface,surface.width,surface.height,time);},
    close(){if(canvas){canvas.width=canvas.height=0;canvas=null;}}};
}
