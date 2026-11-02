import {CAMERA_VIDEO_LIMITS} from './capture-budget.js';
// 设备类型独立于窗口宽度：手机横屏仍默认摄像头，桌面缩窄窗口仍默认录像。
export function defaultVideoSource(nav=globalThis.navigator) {
  return nav?.userAgentData?.mobile || /Android|iPhone|iPad|iPod/i.test(nav?.userAgent||'') ||
    /Macintosh/i.test(nav?.userAgent||'') && nav?.maxTouchPoints>1 ? 'Camera' : 'File';
}

export function createLiveClock() {
  let origin=null,lastRaw=null,elapsed=0;
  return {
    reset(){origin=null;lastRaw=null;elapsed=0;},
    read(raw,live){
      if(!Number.isFinite(raw)||raw<0)return elapsed;
      if(!live)return raw;
      // MediaStream.currentTime 可从设备运行时间开始；统计只使用本次采集的相对时间。
      if(raw===0&&origin===null)return 0;
      if(origin===null)origin=raw;
      if(lastRaw!==null&&raw<lastRaw)origin=raw-elapsed;
      lastRaw=raw;elapsed=Math.max(0,raw-origin);return elapsed;
    }
  };
}

export function cameraErrorMessage(error) {
  return ({NotAllowedError:'未获得摄像头权限，请在浏览器或微信设置中允许访问后重试。',NotFoundError:'没有找到可用摄像头。',NotReadableError:'摄像头正被其他应用占用，请释放后重试。',OverconstrainedError:'未找到另一侧摄像头，可重新打开当前摄像头。'})[error?.name] || error?.message || '摄像头打开失败，请重试。';
}

export function createCameraSource(devices) {
  let generation=0,stream=null,deviceId='';
  const stop=()=>{generation++;stream?.getTracks().forEach(t=>t.stop());stream=null;};
  return {
    stop,
    async open(facing,switching=false){
      const previousId=deviceId;stop();const op=generation;
      if(!devices?.getUserMedia)throw Error('摄像头需要 HTTPS 或 localhost，以及浏览器授权。');
      let opened;
      try{opened=await devices.getUserMedia({audio:false,video:{...CAMERA_VIDEO_LIMITS,facingMode:switching?{exact:facing}:{ideal:facing}}});}
      catch(error){
        // 部分桌面/旧移动浏览器不支持 facingMode，授权后按设备 Id 切换；权限拒绝不重试弹窗。
        if(!switching||error?.name!=='OverconstrainedError'||op!==generation)throw error;
        const choices=await devices.enumerateDevices?.()||[],other=choices.find(d=>d.kind==='videoinput'&&d.deviceId&&d.deviceId!==previousId);
        if(op!==generation)throw new DOMException('摄像头操作已取消','AbortError');
        if(!other)throw error;
        opened=await devices.getUserMedia({audio:false,video:{...CAMERA_VIDEO_LIMITS,deviceId:{exact:other.deviceId}}});
      }
      if(op!==generation){opened.getTracks().forEach(t=>t.stop());throw new DOMException('摄像头操作已取消','AbortError');}
      const settings=opened.getVideoTracks()[0]?.getSettings()||{};
      if(switching&&(settings.facingMode&&settings.facingMode!==facing||previousId&&settings.deviceId===previousId)){
        opened.getTracks().forEach(t=>t.stop());throw new DOMException('未找到另一侧摄像头，可重新打开当前摄像头。','OverconstrainedError');
      }
      stream=opened;deviceId=settings.deviceId||'';
      return {stream:opened,facing:settings.facingMode||facing};
    }
  };
}
