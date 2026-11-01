/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 所属官方应用：视觉引擎。官方安装、更新、重装会恢复本Managed核心。
 * 此接口只承担受控私有媒体响应，不允许改为任意URL代理。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-vision-edge-media
 * Version: v1.0.6
 * Function:
 * - 短期票据私有HLS媒体播放
 */

function response(status, type, body, binary) {
  var value={StatusCode:status,ContentType:type,Headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}};
  if(binary) value.BodyBase64=body; else value.Body=body;
  return {Code:1,DataAppend:{HttpResponse:value}};
}
try {
  var ticket=String(V8.Param.Ticket || ''), resource=String(V8.Param.Resource || 'index.m3u8');
  if(!/^[a-f0-9]{64}$/.test(ticket)) return response(401,'text/plain; charset=utf-8','媒体授权无效',false);
  var started=V8.ApiEngine.Run('platform-vision-edge-relay',{Action:'MediaSubmit',Ticket:ticket,Resource:resource,RequestId:V8.Method.NewGuid().replace(/-/g,'')});
  if(!started || started.Code!==1) return response(403,'text/plain; charset=utf-8','媒体授权或节点不可用',false);
  var end=Date.now()+20000;
  while(Date.now()<end) {
    // 嵌套接口自行提交入队后才等待；此处不手动提交/回滚，也不持有共享业务事务。
    var result=V8.ApiEngine.Run('platform-vision-edge-relay',{Action:'MediaRead',Ticket:ticket,JobNo:started.Data.JobNo});
    if(!result || result.Code!==1) return response(410,'text/plain; charset=utf-8','媒体请求已过期',false);
    if(result.Data.State==='Done') {
      var media=result.Data.Response;
      if(media.Status!==200) return response(media.Status,'text/plain; charset=utf-8','媒体未就绪或授权已过期',false);
      if(resource.indexOf('.m3u8')>=0) {
        var playlist=String(media.Body || '');
        function url(path) {
          if(!/^[a-zA-Z0-9_.-]{1,120}(\?[a-zA-Z0-9_%=&.-]{0,512})?$/.test(path) || path.indexOf('..')>=0) throw Error('播放列表资源无效');
          return '/apiengine/platform-vision-edge-media?OsClient='+encodeURIComponent(V8.OsClient)+'&Ticket='+encodeURIComponent(ticket)+'&Resource='+encodeURIComponent(path);
        }
        playlist=playlist.split(/\r?\n/).map(function(line){return line && line.charAt(0)!=='#' ? url(line) : line.replace(/URI="([^"]+)"/g,function(_,path){return 'URI="'+url(path)+'"';});}).join('\n');
        return response(200,'application/vnd.apple.mpegurl',playlist,false);
      }
      return response(200,String(media.ContentType || 'video/mp2t'),String(media.BodyBase64 || ''),true);
    }
    await System.Threading.Tasks.Task.Delay(100);
  }
  return response(504,'text/plain; charset=utf-8','视觉节点响应超时',false);
} catch(error) { return response(502,'text/plain; charset=utf-8','私有媒体请求未完成',false); }
