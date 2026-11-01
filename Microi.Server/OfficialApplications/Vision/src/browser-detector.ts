import type {ObjectDetector as Detector} from '@mediapipe/tasks-vision'
export interface BrowserDetection{label:string;score:number;box:{x:number;y:number;w:number;h:number}}
export interface BrowserFrame{time:number;detections:BrowserDetection[];elapsedMs:number;valid:boolean;moving:boolean}
/** 端侧输出只驱动画面预览，不越过节点签名成为持久化考勤或身份事实。 */
export class BrowserDetector{
 private detector:Detector|null=null
 private closed=false
 private qualityCanvas=document.createElement('canvas')
 private tileCanvas=document.createElement('canvas')
 private previousGray:Uint8Array|null=null
 async initialize(){
  const {FilesetResolver,ObjectDetector}=await import('@mediapipe/tasks-vision')
  const base=import.meta.env.DEV?new URL('/vision-runtime/',location.origin).href:new URL('realtime/',import.meta.url).href
  const files=await FilesetResolver.forVisionTasks(base.replace(/\/$/,''))
  // 保留低分人员供已有轨迹关联；新建轨迹仍由时序层的0.35阈值限制，分数不代表准确率。
  const options={baseOptions:{modelAssetPath:base+'efficientdet_lite0.tflite',delegate:'GPU' as const},runningMode:'VIDEO' as const,categoryAllowlist:['person','cell phone'],scoreThreshold:.2,maxResults:30}
  let detector:Detector
  try{detector=await ObjectDetector.createFromOptions(files,options)}catch{detector=await ObjectDetector.createFromOptions(files,{...options,baseOptions:{...options.baseOptions,delegate:'CPU'}})}
  if(this.closed){detector.close();throw new DOMException('实时识别已关闭','AbortError')}
  this.detector=detector
 }
 detect(video:HTMLVideoElement,smallTargets=false):BrowserFrame{
  if(!this.detector||video.readyState<2||!video.videoWidth)throw Error('实时画面尚未就绪')
  const started=performance.now(),raw=this.detector.detectForVideo(video,started)
  const map=(raw:ReturnType<Detector['detectForVideo']>,width:number,height:number,ox=0,oy=0,sx=1,sy=1):BrowserDetection[]=>raw.detections.flatMap(d=>{const b=d.boundingBox,c=d.categories[0];if(!b||!c)return [];const x=Math.max(0,ox+b.originX/width*sx),y=Math.max(0,oy+b.originY/height*sy),right=Math.min(1,ox+(b.originX+b.width)/width*sx),bottom=Math.min(1,oy+(b.originY+b.height)/height*sy);return [{label:c.categoryName,score:c.score,box:{x,y,w:Math.max(0,right-x),h:Math.max(0,bottom-y)}}]})
  const detections=map(raw,video.videoWidth,video.videoHeight)
  // 远景录像整幅缩到320像素会丢失小人物；重叠分区提高有效分辨率，合并时去重。
  if(smallTargets&&video.videoWidth>=1000){const canvas=this.tileCanvas;canvas.width=384;canvas.height=320;const context=canvas.getContext('2d')!;for(const y of [0,.35])for(const x of [0,.3,.6]){context.drawImage(video,x*video.videoWidth,y*video.videoHeight,.4*video.videoWidth,.65*video.videoHeight,0,0,canvas.width,canvas.height);detections.push(...map(this.detector.detectForVideo(canvas,performance.now()),canvas.width,canvas.height,x,y,.4,.65))}}
  detections.sort((a,b)=>b.score-a.score);const kept:BrowserDetection[]=[]
  for(const d of detections){const duplicate=kept.some(p=>{if(p.label!==d.label)return false;const a=p.box,b=d.box,area=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));return area/Math.max(1e-8,a.w*a.h+b.w*b.h-area)>.35});if(!duplicate)kept.push(d)}
  this.qualityCanvas.width=64;this.qualityCanvas.height=36;const context=this.qualityCanvas.getContext('2d',{willReadFrequently:true})!;context.drawImage(video,0,0,64,36);const pixels=context.getImageData(0,0,64,36).data,gray=new Uint8Array(64*36);let sum=0,squared=0,difference=0,changed=0
  for(let i=0;i<gray.length;i++){const value=Math.round((pixels[i*4]!+pixels[i*4+1]!+pixels[i*4+2]!)/3);gray[i]=value;sum+=value;squared+=value*value;if(this.previousGray){const d=Math.abs(value-this.previousGray[i]!);difference+=d;if(d>25)changed++}}
  // 全景大幅变化时继续标人，但工位统计进入未知，避免手持移动制造离岗。
  const moving=!!this.previousGray&&difference/gray.length>18&&changed/gray.length>.45;this.previousGray=gray;const valid=Math.sqrt(Math.max(0,squared/gray.length-(sum/gray.length)**2))>3.5
  return {time:video.currentTime,detections:valid?kept.filter(d=>d.label==='person'||d.score>=.45):[],elapsedMs:Math.round(performance.now()-started),valid,moving}
 }
 close(){this.closed=true;this.detector?.close();this.detector=null}
}
