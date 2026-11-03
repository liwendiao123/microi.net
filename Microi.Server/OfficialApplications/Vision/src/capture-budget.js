// 手机只采集有界图像，不运行检测模型；单个请求结束后再取下一帧，禁止积压旧画面。
export const CAMERA_VIDEO_LIMITS = Object.freeze({
  width: {ideal:1280,max:1280}, height: {ideal:720,max:720}, frameRate: {ideal:15,max:15}
});
export function createCaptureBudget() {
  let failures=0;
  return {
    reset(){failures=0;},
    success(){failures=0;},
    fail(){failures=Math.min(failures+1,5);},
    delay(){return failures?Math.min(10000,500*2**failures):500;}
  };
}
export function createFrameCapture(makeCanvas=()=>document.createElement('canvas')) {
  let canvas=null,qualityCanvas=null,previous=null;
  return {
    reset(){previous=null;},
    async read(video,{clock=()=>video.currentTime,onSnapshot=(_surface,_time)=>{}}={}) {
      if(!video.videoWidth||!video.videoHeight||video.readyState<2)throw Error('摄像头尚未提供有效画面');
      canvas??=makeCanvas();qualityCanvas??=makeCanvas();
      const scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));
      const width=Math.round(video.videoWidth*scale),height=Math.round(video.videoHeight*scale);
      if(canvas.width!==width)canvas.width=width;if(canvas.height!==height)canvas.height=height;
      const capturedTime=clock();
      canvas.getContext('2d').drawImage(video,0,0,width,height);
      // 灰度锚点和JPEG必须取自这张画布；toBlob异步期间视频继续前进也不改变原帧时刻。
      onSnapshot(canvas,capturedTime);
      if(qualityCanvas.width!==64)qualityCanvas.width=64;if(qualityCanvas.height!==36)qualityCanvas.height=36;
      const context=qualityCanvas.getContext('2d',{willReadFrequently:true});context.drawImage(canvas,0,0,64,36);
      const pixels=context.getImageData(0,0,64,36).data,gray=new Uint8Array(64*36);
      let difference=0,changed=0;
      for(let i=0;i<gray.length;i++){gray[i]=Math.round((pixels[i*4]+pixels[i*4+1]+pixels[i*4+2])/3);if(previous){const d=Math.abs(gray[i]-previous[i]);difference+=d;if(d>25)changed++;}}
      // 低分辨率变化检查只保护工位时间线，不识别人、不决定有人/无人。
      const moving=!!previous&&difference/gray.length>18&&changed/gray.length>.45;previous=gray;
      const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('无法读取视频帧')),'image/jpeg',.82));
      return {blob,moving,width,height,time:capturedTime};
    },
    close(){previous=null;if(canvas){canvas.width=0;canvas.height=0;}if(qualityCanvas){qualityCanvas.width=0;qualityCanvas.height=0;}canvas=null;qualityCanvas=null;}
  };
}
