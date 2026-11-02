/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 所属官方应用：视觉引擎。官方安装、更新、重装会恢复本Managed核心。
 * 个性化规则使用独立接口或platform-vision-custom-hook，不在本中继保存租户定制。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-vision-edge-relay
 * Version: v1.0.8
 * EnableLog: 0
 * Function:
 * - DiyToken有界HTTPS视觉请求中继
 */

var P = JSON.parse(JSON.stringify(V8.Param || {}));
var U = V8.CurrentUser || {};
var TABLE = 'mci_vision_edge_job';
var PREFIX = 'VisionRelay:';
var SLOT_COUNT = 16;
var LEASE_MS = 110000;

function ok(data) { return { Code: 1, Data: data }; }
function fail(message) { return { Code: 0, Msg: message }; }
function text(value) { return value == null ? '' : String(value); }
function guid() { return V8.Method.NewGuid().replace(/-/g, ''); }
function key(part) { return PREFIX + part; }
function sha(value) { return text(V8.EncryptHelper.Sha256Hex(value)).toLowerCase(); }
function requireUser() { if (!U.Id) throw Error('请先登录当前租户'); }
function requireNode() { requireUser(); if (Number(U.Level) < 9999) throw Error('仅管理员的受限视觉节点连接可领取请求'); }
function rows(query) {
  // FormEngine的_Cache是可空整数，传false会使部分旧宿主整个查询退回空参数。
  query._Cache = 0;
  var r = V8.FormEngine.GetTableData(TABLE, query);
  if (!r || Number(r.Code) !== 1) {console.log('VisionRelay query: '+String(r && r.Msg || 'missing result'));throw Error('视觉中继共享状态不可用');}
  return JSON.parse(JSON.stringify(r.Data || []));
}
function rowFor(job) { return rows({ _Where: [['JobNo', '=', job]], _PageSize: 1 })[0]; }

// 256KB是既有保护原子的硬边界；按128KB ASCII分片保护，缺片/哈希漂移均失败关闭。
function putBlob(id, value, ttl, maximum) {
  var raw = JSON.stringify(value).replace(/[\u007f-\uffff]/g, function(c) { return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4); });
  if (raw.length > maximum) throw Error('视觉中继单项数据超限');
  var count = Math.ceil(raw.length / 131072);
  for (var i = 0; i < count; i++) {
    if (!V8.Cache.Set(key(id + ':' + i), V8.Method.ProtectApiEngineSecret(raw.slice(i * 131072, (i + 1) * 131072)), ttl)) throw Error('视觉中继私有缓存写入失败');
  }
  if (!V8.Cache.Set(key(id), JSON.stringify({ Count: count, Hash: sha(raw) }), ttl)) throw Error('视觉中继索引写入失败');
}
function getBlob(id) {
  var header = V8.Cache.Get(key(id));
  if (!header) return null;
  var meta = JSON.parse(header), raw = '';
  if (!(meta.Count >= 1 && meta.Count <= 48)) throw Error('视觉中继缓存索引无效');
  for (var i = 0; i < meta.Count; i++) {
    var part = V8.Cache.Get(key(id + ':' + i));
    if (!part) throw Error('视觉中继数据已过期，请重试');
    raw += V8.Method.UnprotectApiEngineSecret(part);
  }
  if (sha(raw) !== meta.Hash) throw Error('视觉中继缓存校验失败');
  return JSON.parse(raw);
}

// SQL只更新固定控制列；Revision + JobNo + 期限共同拒绝过期节点和已复用槽位。
function cas(row, changes, unexpired) {
  var allowed = ['JobNo','OwnerId','OwnerSlot','State','ExpiresMs','ClaimNo','RequestId','Fingerprint','Method','Path'];
  var names = Object.keys(changes);
  if (names.some(function(n) { return allowed.indexOf(n) < 0; })) throw Error('非法中继状态字段');
  var sql = 'UPDATE ' + TABLE + ' SET ' + names.map(function(n, i) { return '`' + n + '`=@p' + i; }).join(',') + ',Revision=Revision+1 WHERE Id=@id AND Revision=@revision AND IsDeleted<>1';
  if (unexpired) sql += ' AND ExpiresMs>@now';
  var command = V8.Db.FromSql(sql).AddInParameter('@id', row.Id).AddInParameter('@revision', Number(row.Revision || 0));
  names.forEach(function(n, i) { command.AddInParameter('@p' + i, changes[n]); });
  if (unexpired) command.AddInParameter('@now', Date.now());
  return Number(command.ExecuteNonQuery()) === 1;
}
function validPath(method, path, mediaOnly) {
  if (typeof path !== 'string' || path.length > 700 || path.indexOf('..') >= 0 || /[\\#\x00-\x20]/.test(path)) return false;
  if(mediaOnly && method==='GET' && /^\/gateway\/[A-Za-z0-9_-]{32,80}\/[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_.-]{1,180}(\?[A-Za-z0-9_%=&.-]{0,512})?$/.test(path)) return true;
  var patterns = method === 'GET'
    ? [/^\/(capabilities|assets|imports|streams)$/, /^\/behavior-jobs\/[a-f0-9]{32}$/, /^\/assets\/[a-f0-9]{32}$/, /^\/relay-media\/[a-f0-9]{32}\/[a-zA-Z0-9_.-]+$/]
    : method === 'POST'
      ? [/^\/(detect|review|behavior-jobs|faces\/enroll|uploads)$/, /^\/imports\/[a-f0-9]{24}$/, /^\/assets\/[a-f0-9]{32}\/ticket$/, /^\/streams\/[a-zA-Z0-9_-]{1,80}\/ticket$/, /^\/uploads\/[a-f0-9]{32}\/(part|commit|cancel)$/]
      : method === 'DELETE' ? [/^\/assets\/[a-f0-9]{32}$/, /^\/behavior-jobs\/[a-f0-9]{32}$/] : [];
  return patterns.some(function(pattern) { return pattern.test(path); });
}
function slotName(method, path, payload) {
  if (path === '/detect') return 'Detect';
  if (path === '/review') return 'Review';
  if (/\/part$/.test(path)) return 'Upload' + text(payload.index);
  if (path.indexOf('/relay-media/') === 0 || path.indexOf('/gateway/')===0) return 'Media' + sha(path).slice(0,16);
  return 'Control' + sha(method+':'+path).slice(0,16);
}
function readOnlyExampleAssetIds(method,path) {
  if(!((method==='GET' && /^\/(assets\/[a-f0-9]{32}|relay-media\/[a-f0-9]{32}\/)/.test(path)) ||
      (method==='POST' && (path==='/detect'||/^\/assets\/[a-f0-9]{32}\/ticket$/.test(path)))))return [];
  // 只读当前租户唯一活动默认策略；不从请求 Actor/Payload、全库录像或管理员身份推导共享。
  // MediaSubmit 持短期票据但没有浏览器会话，因此此处直接读权威策略并重新计算，撤销后不续授。
  try {
    var found=V8.FormEngine.GetTableData('mci_vision_profile',{_Where:[['Enabled','=',1],['IsDefault','=',1]],_SelectFields:['Id','ExampleVideosJson'],_PageSize:2},V8.DbTrans);
    if(!found||Number(found.Code)!==1)return [];
    var profiles=JSON.parse(JSON.stringify(found.Data||[]));
    if(profiles.length!==1||Number(found.DataCount||profiles.length)!==1)return [];
    var examples=JSON.parse(String(profiles[0].ExampleVideosJson||'[]'));
    if(!Array.isArray(examples)||examples.length>20)return [];
    var ids=[];
    for(var example of examples){if(!example||!/^[a-f0-9]{32}$/.test(example.id)||typeof example.name!=='string'||!example.name.trim()||example.name.length>180||ids.indexOf(example.id)>=0)return [];ids.push(example.id);}
    return ids;
  } catch(error) {return [];}
}
function submit(actor, method, path, payload, requestId, mediaOnly) {
  if (!V8.Cache.Get(key('Heartbeat'))) throw Error('视觉节点未连接，请启动已登记节点');
  if (!validPath(method, path, mediaOnly) || !/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) throw Error('视觉中继请求无效');
  var fingerprint = sha(JSON.stringify({ method: method, path: path, payload: payload }));
  var dedupe = 'Request:' + sha(actor.Id + ':' + requestId);
  var old = getBlob(dedupe);
  if (old) {
    if (old.Fingerprint !== fingerprint) throw Error('同一请求号的数据发生变化');
    return old;
  }
  var ownerSlot = actor.Id + ':' + slotName(method, path, payload);
  // 固定16槽可在有界内存中比较毫秒期限，兼容旧FormEngine把bigint筛选值转Int32的行为。
  var busy = rows({ _Where: [['OwnerSlot','=',ownerSlot],['State','<>','Free']], _PageSize: 1 }).filter(function(row){return Number(row.ExpiresMs)>Date.now();});
  if (busy.length) throw Error('该视觉操作正在处理中，请稍后重试');
  var available = rows({ _OrderBy:'SlotNo', _OrderByType:'ASC', _PageSize:SLOT_COUNT }).filter(function(row){return row.State==='Free'||Number(row.ExpiresMs)<=Date.now();});
  // 过期行先释放唯一OwnerSlot；不能让上一次超时作业永久阻塞这个用户的同类请求。
  available.forEach(function(row){if(row.OwnerSlot && Number(row.ExpiresMs)<=Date.now()) { if(cas(row,{OwnerSlot:null,State:'Free'},false)){row.Revision=Number(row.Revision||0)+1;row.OwnerSlot=null;} }});
  if (!available.length) throw Error('视觉节点队列已满，请稍后重试');
  var job = guid(), expires = Date.now() + LEASE_MS;
  var meta = { JobNo:job, OwnerId:actor.Id, Actor:{Id:actor.Id,Level:Number(actor.Level || 0),RoleIds:actor.RoleIds || [],ReadOnlyExampleAssetIds:readOnlyExampleAssetIds(method,path)}, Method:method, Path:path, Payload:payload, Fingerprint:fingerprint, ExpiresMs:expires };
  putBlob('Job:' + job, meta, 120, 2 * 1024 * 1024);
  var acquired = false;
  for (var i=0;i<available.length;i++) {
    try { acquired = cas(available[i], {JobNo:job,OwnerId:actor.Id,OwnerSlot:ownerSlot,State:'Queued',ExpiresMs:expires,ClaimNo:null,RequestId:requestId,Fingerprint:fingerprint,Method:method,Path:path}, false); }
    catch (conflict) { console.log('VisionRelay CAS: '+String(conflict.message || 'state conflict')); throw Error('视觉状态更新失败，请查看中继诊断'); }
    if (acquired) break;
  }
  if (!acquired) throw Error('视觉队列状态已变化，请重试');
  var receipt = {JobNo:job,OwnerId:actor.Id,Fingerprint:fingerprint,ExpiresMs:expires};
  putBlob(dedupe, receipt, 120, 4096);
  return receipt;
}
function ticketUrl(ticket, resource) {
  return '/apiengine/platform-vision-edge-media?OsClient=' + encodeURIComponent(V8.OsClient) + '&Ticket=' + encodeURIComponent(ticket) + '&Resource=' + encodeURIComponent(resource);
}
function finishResponse(meta, response) {
  var body = response.Body;
  // 生物特征只在节点和后端之间传递；普通浏览器只收到匹配后的最小结果。
  if (body && body.__backend) {
    var tasks=Array.isArray(body.__backend)?body.__backend:[body.__backend],seenActions={},observation=null;
    if(!tasks.length||tasks.length>2)throw Error('视觉私有动作数量无效');
    if(meta.Path==='/detect'){
      if(typeof body.observation!=='string'||body.observation.length>100000||String(V8.Method.HmacSha256Sign(body.observation,V8.SysConfig.ServerPrivateSettings['Vision.Edge.SigningKey']))!==body.signature)throw Error('识别原帧签名无效');
      observation=JSON.parse(body.observation);
      if(observation.owner!==meta.OwnerId||String(observation.tenant).toLowerCase()!==String(V8.OsClient).toLowerCase()||observation.session!==meta.Payload.session||observation.sequence!==meta.Payload.sequence||observation.time!==meta.Payload.time)throw Error('识别原帧归属不匹配');
    }
    for(var task of tasks){
      if(!task||seenActions[task.Action]||!((meta.Path==='/detect'&&meta.Payload.identity===true&&task.Action==='MatchFaces')||(meta.Path==='/detect'&&meta.Payload.captureFaces===true&&meta.Payload.consent===true&&task.Action==='CaptureFaces')||(meta.Path==='/faces/enroll'&&meta.Payload.consent===true&&task.Action==='EnrollFace')))throw Error('视觉节点返回了非预期业务动作');
      seenActions[task.Action]=true;
      var packet=JSON.parse(task.Observation||'{}');
      if(packet.owner!==meta.OwnerId||String(packet.tenant).toLowerCase()!==String(V8.OsClient).toLowerCase()||packet.action!==task.Action||packet.consent!==true||(task.Action==='EnrollFace'&&packet.personId!==meta.Payload.personId))throw Error('人员核验请求归属不匹配');
      if(task.Action==='CaptureFaces'){
        if(observation.valid!==true||packet.valid!==true||packet.session!==observation.session||packet.sequence!==observation.sequence||packet.time!==observation.time||packet.frameId!==observation.frameId||packet.frameId!==body.reviewFrameId||packet.imageSha256!==observation.imageSha256||!Array.isArray(packet.faces)||packet.faces.length>8)throw Error('采集图像与识别原帧不匹配');
        for(var face of packet.faces){
          var detection=observation.detections[face.index],a=face.faceBox,b=detection&&detection.faceBox;
          if(!Number.isInteger(face.index)||!detection||detection.label!=='person'||!a||!['x','y','w','h'].every(k=>Number.isFinite(a[k]))||a.x<0||a.y<0||a.w<=0||a.h<=0||a.x+a.w>1.001||a.y+a.h>1.001)throw Error('采集人脸索引或坐标无效');
          // ROI二次定位可能找到全帧YuNet未输出的脸：只允许位于同帧签名人体上部，不改造人体框。
          var roiOnly=!b;if(roiOnly){var personBox=detection.box;if(!personBox)throw Error('采集人脸缺少同帧人体证据');b={x:personBox.x,y:personBox.y,w:personBox.w,h:personBox.h*.75};}
          var area=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
          if(roiOnly?!(area/(a.w*a.h)>=.75&&a.x+a.w/2>=b.x&&a.x+a.w/2<=b.x+b.w&&a.y+a.h/2>=b.y&&a.y+a.h/2<=b.y+b.h):!(area/Math.max(a.w*a.h,b.w*b.h)>=.5))throw Error('采集人脸位置与原帧不匹配');
        }
      }
      var actionReply;
      if(task.Action==='CaptureFaces'){
        // 不传第三参：原生ApiEngine为图库另建事务，失败会独立回滚，不影响已验签的人员帧。
        try{actionReply=V8.ApiEngine.Run('platform-vision-runtime',task);}catch(archiveError){throw Error('人脸归档服务未返回可信回执');}
        if(!actionReply||Number(actionReply.Code)!==1){
          var captureFailure=actionReply&&actionReply.DataAppend&&actionReply.DataAppend.CaptureFailure;
          if(!actionReply||actionReply.Code!==0||!captureFailure||captureFailure.Protocol!=='VisionCaptureFailure/1'||captureFailure.Kind!=='Operational')throw Error('人脸归档授权、签名或请求校验失败');
          body.captureError='人脸归档未完成，人员识别继续；请检查后台归档配置。';body.captureStatus='Failed';body.samplesAdded=0;observation.captureStatus='Failed';observation.samplesAdded=0;continue;
        }
        body.captureStatus='Completed';observation.captureStatus='Completed';
      }else actionReply=V8.ApiEngine.Run('platform-vision-monitor',task);
      if(!actionReply||actionReply.Code!==1)throw Error((actionReply&&actionReply.Msg)||'人员核验未完成');
      if(observation){
        var keys=task.Action==='CaptureFaces'?['gallerySubjectId','gallerySubjectName']:['subjectId','subjectName','identityQuality','similarity'];
        (actionReply.Data.Matches||[]).forEach(function(match){if(Number.isInteger(match.index)&&observation.detections[match.index])keys.forEach(function(k){if(typeof match[k]!=='undefined')observation.detections[match.index][k]=match[k];});});
        if(task.Action==='CaptureFaces'){var added=Number(actionReply.Data.samplesAdded||0);if(!Number.isInteger(added)||added<0||added>1)throw Error('单帧采集数量无效');observation.samplesAdded=added;body.samplesAdded=added;}
      }
    }
    if(observation){body.detections=observation.detections;body.observation=JSON.stringify(observation);body.signature=V8.Method.HmacSha256Sign(body.observation,V8.SysConfig.ServerPrivateSettings['Vision.Edge.SigningKey']);}
    delete body.__backend;
  }
  if (response.Status===200 && /\/ticket$/.test(meta.Path) && body) {
    var mediaTicket = guid() + guid();
    if (/^\/assets\//.test(meta.Path)) {
      var asset = meta.Path.split('/')[2];
      putBlob('Media:' + mediaTicket, {Actor:meta.Actor,AssetId:asset,ExpiresMs:Date.now()+240000}, 240, 8192);
      body = {format:'hls',path:ticketUrl(mediaTicket,'index.m3u8')};
    } else {
      // 网关票据不在浏览器暴露内网地址或摄像头凭据。
      putBlob('Media:' + mediaTicket, {Actor:meta.Actor,GatewayPath:body.path,ExpiresMs:Date.now()+240000}, 240, 8192);
      body = {format:'hls',path:ticketUrl(mediaTicket,'index.m3u8')};
    }
  }
  return JSON.parse(JSON.stringify({Status:response.Status,Body:body,BodyBase64:response.BodyBase64,ContentType:response.ContentType}));
}
function read(job, owner, internalMedia) {
  if (!/^[a-f0-9]{32}$/.test(job)) throw Error('请求编号无效');
  var meta = getBlob('Job:' + job);
  if (!meta || meta.OwnerId!==owner) throw Error('该视觉请求不存在或不属于当前用户');
  var final = getBlob('Final:' + job);
  if (final) return {State:'Done',Response:final};
  var row = rowFor(job);
  if (!row || Number(row.ExpiresMs)<=Date.now()) throw Error('视觉请求已超时，请重新识别');
  if (row.State!=='Done') return {State:row.State};
  var result = getBlob('Result:' + job);
  if (!result) throw Error('视觉结果已过期，请重试');
  final = internalMedia ? result : finishResponse(meta, result);
  putBlob('Final:' + job, final, 90, 4 * 1024 * 1024);
  cas(row, {State:'Free',OwnerSlot:null,ExpiresMs:0}, true);
  return {State:'Done',Response:final};
}

try {
  var action = text(P.Action || 'Status');
  // 只有经服务端短票据授权的只读媒体动作允许匿名嵌套；不接受调用方自报Owner/Actor。
  if (action==='MediaSubmit' || action==='MediaRead') {
    if (!/^[a-f0-9]{64}$/.test(text(P.Ticket))) throw Error('媒体授权无效');
    var ticket = getBlob('Media:' + P.Ticket);
    if (!ticket || ticket.ExpiresMs<=Date.now()) throw Error('媒体授权已过期');
    if (action==='MediaRead') {
      // 票据只能读取由本票据提交的媒体作业，绝不能跳过普通识别结果的生物特征清理。
      var binding=getBlob('MediaJob:'+text(P.JobNo));
      if(!binding || binding.TicketHash!==sha(P.Ticket)) throw Error('媒体请求与授权不匹配');
      return ok(read(text(P.JobNo),ticket.Actor.Id,true));
    }
    if (!/^[a-zA-Z0-9_.-]{1,120}(\?[a-zA-Z0-9_%=&.-]{0,512})?$/.test(text(P.Resource)) || text(P.Resource).indexOf('..')>=0) throw Error('媒体资源无效');
    var mediaPath = ticket.AssetId ? '/relay-media/' + ticket.AssetId + '/' + P.Resource : ticket.GatewayPath.replace(/index\.m3u8(?:\?.*)?$/, '') + P.Resource;
    if (!ticket.AssetId && !/^\/gateway\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\//.test(mediaPath)) throw Error('监控源授权无效');
    // 票据授权的网关路径由服务端构造；通用Submit从不允许用户指定gateway/任意URL。
    var receipt=submit(ticket.Actor,'GET',mediaPath,{},text(P.RequestId),true);
    putBlob('MediaJob:'+receipt.JobNo,{TicketHash:sha(P.Ticket)},120,4096);
    return ok(receipt);
  }
  requireUser();
  if (action==='Status') return ok({Online:!!V8.Cache.Get(key('Heartbeat')),Transport:'HTTPSRelay/1'});
  if (action==='Submit') return ok(submit(U,text(P.Method),text(P.Path),P.Payload || {},text(P.RequestId)));
  if (action==='Read') return ok(read(text(P.JobNo),text(U.Id),false));
  if (action==='Cancel') {
    var cancelJob=text(P.JobNo),cancelMeta=getBlob('Job:'+cancelJob);
    if(!/^[a-f0-9]{32}$/.test(cancelJob)||!cancelMeta||cancelMeta.OwnerId!==text(U.Id))throw Error('该视觉请求不存在或不属于当前用户');
    var cancelRow=rowFor(cancelJob);
    // 取消轮询也要释放用户独占槽位；迟到的NodeComplete由JobNo/ClaimNo围栏拒绝。
    // 原始加密载荷仍按原TTL回收，不改动已保存的巡检或媒体业务记录。
    if(cancelRow && cancelRow.State!=='Free')cas(cancelRow,{State:'Free',OwnerSlot:null,ExpiresMs:0},false);
    return ok({Cancelled:true});
  }
  if (action==='NodeRegister') {
    requireNode();
    for (var s=1;s<=SLOT_COUNT;s++) if (!rows({_Where:[['SlotNo','=',s]],_PageSize:1}).length) {
      var created=V8.FormEngine.AddFormData(TABLE,{SlotNo:s,State:'Free',Revision:0,ExpiresMs:0});
      if (!created || created.Code!==1) { if(!rows({_Where:[['SlotNo','=',s]],_PageSize:1}).length) throw Error('视觉中继槽位初始化失败'); }
    }
    V8.Cache.Set(key('Heartbeat'),JSON.stringify({UserId:U.Id,Time:Date.now()}),20);
    return ok({Ready:true,Slots:SLOT_COUNT});
  }
  if (action==='NodeClaim') {
    requireNode();
    V8.Cache.Set(key('Heartbeat'),JSON.stringify({UserId:U.Id,Time:Date.now()}),20);
    var candidates=rows({_Where:[['State','=','Queued']],_OrderBy:'SlotNo',_OrderByType:'ASC',_PageSize:SLOT_COUNT}).filter(function(row){return Number(row.ExpiresMs)>Date.now();}).slice(0,4);
    var claimed=[];
    for(var q=0;q<candidates.length;q++) {
      var item=candidates[q], metadata=getBlob('Job:'+item.JobNo);
      if(!metadata) continue;
      var claim=guid();
      if(cas(item,{State:'Running',ClaimNo:claim},true)) claimed.push({JobNo:item.JobNo,ClaimNo:claim,Actor:metadata.Actor,Method:metadata.Method,Path:metadata.Path,Payload:metadata.Payload});
    }
    return ok({Jobs:claimed});
  }
  if (action==='NodeComplete') {
    requireNode();
    var running=rowFor(text(P.JobNo));
    if(!running || running.State!=='Running' || running.ClaimNo!==P.ClaimNo || Number(running.ExpiresMs)<=Date.now()) throw Error('视觉请求领取已失效');
    if(!P.Response || typeof P.Response.Status!=='number' || P.Response.Status<100 || P.Response.Status>599) throw Error('节点结果格式无效');
    putBlob('Result:'+running.JobNo,P.Response,90,4*1024*1024);
    if(!cas(running,{State:'Done'},true)) throw Error('视觉请求状态已变化');
    return ok({Saved:true});
  }
  throw Error('未知视觉中继动作');
} catch (error) { return fail(error.message || '视觉中继未完成'); }
