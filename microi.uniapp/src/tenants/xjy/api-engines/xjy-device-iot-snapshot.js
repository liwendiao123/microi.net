/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-device-iot-snapshot
 * Version: v1.3.2
 * Function:
 * - 按当前一对一显式关联授权读取设备快照；区分新纪源滤芯待上报、实测零值与历史读数，保留故障、计量和回执来源。
 */

/**
 * 返回当前登录用户有权查看的客户设备 IoT 快照。
 *
 * 兼容三个现有数据源：云雀、跃龙、新纪源。跃龙与新纪源使用统一快照表并通过
 * Remark.Provider 隔离来源；若统一快照不存在，再按客户设备编号读取云雀设备与滤芯数据。
 */

function fail(message) {
  return { Code: 0, Msg: message, Data: null };
}

function str(value) {
  return value === null || value === undefined ? '' : String(value);
}

function first(command) {
  return command.First() || null;
}

function hasValue(value) {
  return value !== null && value !== undefined && value !== '';
}

function field(label, value, group, unit, tone) {
  return { Label: label, Value: hasValue(value) ? value : '--', Group: group, Unit: unit || '', Tone: tone || 'default' };
}

function parseObject(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(String(value)); } catch (ignore) { return {}; }
}

function providerName(provider) {
  var names = { yuelong: '跃龙', yunque: '云雀', xinjiyuan: '新纪源' };
  return names[provider] || provider || '未知';
}

function chargeModeLabel(value) {
  var labels = { '0': '按时长', '1': '按流量', '2': '按滤芯', '3': '零售', '4': '套餐', '5': '共享' };
  return labels[str(value)] || (hasValue(value) ? '模式' + value : '--');
}

function filterLife(current, maximum) {
  if (!hasValue(current) && !hasValue(maximum)) return '--';
  if (!hasValue(maximum) || Number(maximum) <= 0) return str(current);
  return (hasValue(current) ? str(current) : '--') + ' / ' + str(maximum);
}

// 无上报也复用正常快照的字段定义，让两端知道可查看哪些指标；只带关联资料，不伪造遥测或写入快照表。
function emptySnapshotResult(parent, iot, level) {
  var provider = iot ? str(iot.Provider).toLowerCase() : '';
  var result = provider === 'yunque'
    ? yunqueResult(parent, { EquipNo: iot.DeviceCode, EquipModel: iot.DeviceModel, Location: iot.Location }, [])
    : unifiedResult(parent, {
      DeviceId: iot ? iot.VendorDeviceId : '',
      CommunicationId: provider === 'xinjiyuan' ? iot.DeviceCode : '',
      IMEI: iot ? iot.IMEI : '',
      DeviceName: iot ? iot.DeviceName : '',
      DeviceModel: iot ? iot.DeviceModel : '',
      Location: iot ? iot.Location : '',
      ICCID: iot ? iot.ICCID : ''
    }, level, provider);
  result.Data.Bound = Boolean(iot);
  result.Data.DataStatus = iot ? 'bound' : 'unbound';
  result.Data.Message = iot
    ? '暂无设备实测数据。已关联IoT设备，等待厂商有效上报；缺失指标显示“--”。'
    : '暂无设备实测数据。请核对设备关联与上报配置；缺失指标显示“--”。';
  result.Data.Sections.unshift({ Name: '设备关联', Fields: iot ? [
    field('物联网厂商', providerName(provider), '设备关联'),
    field('IoT设备编号', iot.DeviceCode, '设备关联'),
    field('IoT设备名称', iot.DeviceName, '设备关联')
  ] : [
        field('客户设备编号', parent.ShebeiBH, '设备关联'),
        field('设备型号', parent.ShebeiXH, '设备关联'),
        field('安装位置', parent.AnzhuangWZ, '设备关联')
  ] });
  return result;
}

// 空快照调用方传入空滤芯数组，避免为占位展示额外访问数据库。
function yunqueResult(parent, device, filterRows) {
  var filters = filterRows || V8.Db.FromSql(
    'SELECT FilterNo, FilterLevel, Lifespan, RemainLifespan, UsedLifespan, LifespanPercent, IsNeedReplace, LastReplaceTime ' +
    'FROM diy_yunque_device_filter WHERE (DeviceId = @p0 OR EquipNo = @p1) AND IFNULL(IsDeleted,0) <> 1 ORDER BY FilterNo ASC LIMIT 10'
  ).AddInParameter('@p0', device.Id).AddInParameter('@p1', device.EquipNo).ToArray() || [];
  var filterFields = [];
  for (var i = 0; i < filters.length; i++) {
    var item = filters[i];
    var value = hasValue(item.RemainLifespan) ? item.RemainLifespan + ' / ' + (hasValue(item.Lifespan) ? item.Lifespan : '--') : (hasValue(item.LifespanPercent) ? item.LifespanPercent + '%' : '--');
    filterFields.push(field('第' + (item.FilterNo || i + 1) + '级滤芯', value, '滤芯寿命', '', Number(item.IsNeedReplace || 0) === 1 ? 'warning' : 'default'));
  }
  if (!filterFields.length) {
    for (var filterNo = 1; filterNo <= 5; filterNo++) filterFields.push(field('第' + filterNo + '级滤芯', null, '滤芯寿命'));
  }

  var online = Number(device.IsOnline || 0) === 1;
  var onlineKnown = hasValue(device.IsOnline);
  var alarmKnown = hasValue(device.AlarmDesc) || hasValue(device.AlarmStatus);
  var lastTime = device.LastDataUpdateTime || device.LastStatusUpdateTime || device.LastEventTime || '';
  return {
    Code: 1,
    Data: {
      Bound: true,
      Provider: 'yunque',
      DataStatus: lastTime ? 'synced' : 'bound',
      Message: '以下为云雀平台最近一次设备快照。',
      LastPushTime: lastTime,
      Sections: [
        { Name: '连接状态', Fields: [
          field('物联网厂商', '云雀', '连接状态'),
          field('在线状态', onlineKnown ? (online ? '在线' : '离线') : null, '连接状态', '', onlineKnown && online ? 'success' : 'muted'),
          field('报警状态', alarmKnown ? (device.AlarmDesc || device.AlarmStatus || '正常') : null, '连接状态', '', !alarmKnown ? 'muted' : device.AlarmStatus ? 'warning' : 'success'),
          field('最后更新', lastTime, '连接状态'),
          field('信号强度', device.Signals, '连接状态', ' / 100')
        ] },
        { Name: '设备信息', Fields: [
          field('云雀设备编号', device.EquipNo || parent.ShebeiBH, '设备信息'),
          field('设备名称', parent.ShangpinMC, '设备信息'),
          field('设备型号', device.EquipModel || parent.ShebeiXH, '设备信息'),
          field('安装位置', device.Location || parent.AnzhuangWZ, '设备信息')
        ] },
        { Name: '水质与流量', Fields: [
          field('TDS', device.Tsd, '水质与流量', ' ppm'),
          field('入水温度', device.InTemp, '水质与流量', ' ℃'),
          field('出水温度', device.OutTemp, '水质与流量', ' ℃'),
          field('累计流量', device.Flow, '水质与流量'),
          field('放水次数', device.OpenNumber, '水质与流量'),
          field('超滤流量', device.UltraFlow, '水质与流量'),
          field('纳滤流量', device.NanoFlow, '水质与流量')
        ] },
        { Name: '滤芯寿命', Fields: filterFields }
      ]
    }
  };
}

// 根据服务器当前时间判断实时性；不写库，也不把检测时间当作设备上报时间。
function connectionState(snapshot, provider) {
  var timeout = snapshot.HeartbeatTimeoutSeconds;
  timeout = timeout === null || timeout === undefined || timeout === '' ? 180 : Number(timeout);
  timeout = isFinite(timeout) ? (timeout === 0 ? 0 : Math.max(30, Math.min(86400, Math.floor(timeout)))) : 180;
  var age = null;
  if (provider === 'xinjiyuan' && snapshot.LastPushTime && typeof DateNow === 'function') {
    var toStamp = function(value) {
      var m = String(value || '').match(/^(20\d{2})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
      if (!m) return NaN;
      var n = Date.UTC(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +m[6]), d = new Date(n);
      return d.getUTCMonth() === +m[2]-1 && d.getUTCDate() === +m[3] && d.getUTCHours() === +m[4] && d.getUTCMinutes() === +m[5] && d.getUTCSeconds() === +m[6] ? n : NaN;
    };
    age = (toStamp(DateNow('yyyy-MM-dd HH:mm:ss')) - toStamp(snapshot.LastPushTime)) / 1000;
    if (!isFinite(age) || age < 0) age = null;
  }
  var enabled = snapshot.IoTEnabled === undefined || Number(snapshot.IoTEnabled) !== 0;
  var stale = enabled && provider === 'xinjiyuan' && timeout > 0 && age !== null && age >= timeout;
  var known = hasValue(snapshot.IsOnline);
  return { Online: known ? Number(snapshot.IsOnline) === 1 && !stale : null,
    Status: !known ? 'unknown' : stale ? 'offline_timeout' : Number(snapshot.IsOnline) === 1 ? 'online' : 'offline',
    Stale: stale, AgeSeconds: age, TimeoutSeconds: timeout,
    Source: stale ? 'platform_detection' : 'device_report',
    Reason: stale ? '通讯超时，疑似断电、断网或设备故障，具体原因未确认。' : '' };
}


/** 0004 是三字节位图；位号按 DATA1、DATA2、DATA3 各自低位到高位，不把未上报当正常。 */
function xjyFault(bits) {
  bits=str(bits).toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(bits)) return { Known:false, Active:false, Message:'尚未收到故障状态上报' };
  var names=['限制使用','一级滤芯报警','二级滤芯报警','三级滤芯报警','四级滤芯报警','五级滤芯报警','传感器2故障','传感器3故障',
    '传感器1或90度故障','通讯故障','进水异常','进水流故障','保温超时故障','制热超时故障','保温异常','漏水故障',
    '龙头1出水流量计故障','龙头2出水流量计故障','龙头3出水流量计故障','龙头4出水流量计故障','CO₂故障'];
  var active=[];
  for(var index=0;index<24;index++)if(parseInt(bits.substr(Math.floor(index/8)*2,2),16)&(1<<(index%8)))
    active.push(names[index]||'未定义故障位 DATA'+(Math.floor(index/8)+1)+'.'+(index%8));
  return { Known:true,Active:active.length>0,Message:active.length?active.join('、'):'设备上报无故障' };
}

/** 开关参数、控制回执、心跳分别展示；这里是已授权的只读查询，不写入设备遥测。 */
function xjyStateSections(parent, snapshot, remark, connection) {
  var receipt=first(V8.Db.FromSql(
    "SELECT Id,Operation,RequestedAt,UpdateTime FROM diy_xjy_iot_command WHERE ParentId=@parent AND IoTDeviceId=@iot AND DeviceAddress=@address AND IFNULL(IsDeleted,0)<>1 AND TransportState='Confirmed' AND DeviceResult=0 AND Operation IN ('power-on','power-off') ORDER BY RequestedAt DESC,Id DESC LIMIT 1"
  ).AddInParameter('@parent',parent.Id).AddInParameter('@iot',str(parent.IoTDeviceId)).AddInParameter('@address',str(snapshot.CommunicationId).toUpperCase()));
  var fault=xjyFault(remark.FaultBits), settings=str(remark.SettingsHex).toUpperCase();
  var reported=/^(00|01)(?:[0-9A-F]{2})*$/.test(settings)?(settings.substr(0,2)==='01'?'开机':'关机'):null;
  var reportedAt=str(remark.SettingsUpdatedAt), confirmedAt=receipt&&str(receipt.UpdateTime||receipt.RequestedAt);
  var pending=!!receipt&&(!reportedAt||reportedAt<confirmedAt);
  return [
    {Name:'主机开关与控制结果',Fields:[
      field('最近开关机确认',receipt?(receipt.Operation==='power-on'?'开机':'关机')+'（设备回执成功）':null,'主机开关与控制结果','',receipt?'success':'muted'),
      field('回执确认时间',confirmedAt,'主机开关与控制结果'),
      field('主机开关（参数上报）',reported?reported+(reportedAt?'':'（历史上报，时间未记录）'):'尚未上报','主机开关与控制结果','',reportedAt&&!pending&&!connection.Stale?'default':'warning'),
      field('参数上报时间',reportedAt|| (reported?'历史数据未记录时间':null),'主机开关与控制结果'),
      field('状态说明',connection.Stale?'设备通讯已超时，保留历史参数及回执，当前开关状态待核对。':pending?'已收到控制成功回执；参数尚未更新，等待设备上报复核。':'参数值以设备上报为准；心跳在线不能代替主机开关状态。','主机开关与控制结果'),
      field('开关机指令编号',receipt&&receipt.Id,'主机开关与控制结果')
    ]},
    {Name:'故障报警',Fields:[
      field('设备故障',fault.Message,'故障报警','',fault.Active?'warning':fault.Known?'success':'muted'),
      field('故障位码',remark.FaultBits,'故障报警'),
      field('故障状态更新时间',remark.FaultUpdatedAt,'故障报警'),
      field('报警说明',fault.Known?'保留最后一次设备故障上报；仅收到明确的故障恢复报文后解除。':'设备尚未上报故障状态，当前无法判断是否无故障。','故障报警')
    ]}
  ];
}

/** 复位按本次设备回执结束；累计值会随继续用水增长，不能据此推翻已经成功的复位。 */
function filterResetVerification(command,snapshot,remark,now){
 var level=parseInt(String(command.FrameHex||'').substr(32,2),16),state=strReset(command.TransportState);
 var hasResult=command.DeviceResult!==null&&command.DeviceResult!==undefined&&strReset(command.DeviceResult)!=='';
 var confirmed=state==='Confirmed'&&hasResult&&Number(command.DeviceResult)===0;
 var result={Level:level>=1&&level<=5?level:null,ReceiptConfirmed:confirmed,Success:null,Terminal:false,State:state,
  StateLabel:'等待设备回执',ReceiptAt:String(command.UpdateTime||''),Message:'指令已提交，正在等待设备复位回执。'};
 if(confirmed){
  result.Success=true;result.Terminal=true;result.StateLabel='已复位成功';result.Message='已复位成功。';
 }else if(state==='Rejected'||state==='Confirmed'&&hasResult){
  result.Success=false;result.Terminal=true;result.StateLabel='复位失败';
  result.Message='复位失败：设备返回处理失败'+(hasResult?'（结果码 '+strReset(command.DeviceResult)+'）':'')+'。';
 }else if(state==='RejectedBeforeSend'){
  result.Success=false;result.Terminal=true;result.StateLabel='复位失败';
  result.Message='复位失败：'+(strReset(command.Message)||'平台拒绝下发，设备未执行。');
 }else if(state==='ExpiredBeforeSend'||state==='Prepared'&&command.ExpiresAt&&String(command.ExpiresAt)<=String(now)){
  result.Success=false;result.Terminal=true;result.State='ExpiredBeforeSend';result.StateLabel='复位失败';result.Message='复位失败：指令在下发前已过期，设备未执行。';
 }else if(state==='Prepared'){
  result.StateLabel='尚未下发';result.Message='指令已保存，尚未下发设备。';
 }else if(['Unknown','NotAcceptedOrUnknown','Expired'].indexOf(state)>=0||command.ExpiresAt&&String(command.ExpiresAt)<=String(now)){
  // 缺少回执不能冒充成功或失败；保留原编号查询，避免重复复位。
  result.StateLabel='未收到设备回执';result.Message='未收到设备复位回执，无法确认结果；请保留原指令编号，勿重复下发。';
 }
 return result;
}
/** 兼容数据库数字和字符串结果码，空值不能被转换成成功码0。 */
function strReset(value){return value===null||value===undefined?'':String(value).trim();}

function filterResetSection(parent,snapshot,remark){
 var row=first(V8.Db.FromSql("SELECT Id,FrameHex,TransportState,DeviceResult,RequestedAt,UpdateTime,ExpiresAt,Message FROM diy_xjy_iot_command WHERE ParentId=@parent AND IoTDeviceId=@iot AND DeviceAddress=@address AND Operation='filter-reset' AND IFNULL(IsDeleted,0)<>1 ORDER BY RequestedAt DESC,Id DESC LIMIT 1")
  .AddInParameter('@parent',parent.Id).AddInParameter('@iot',str(parent.IoTDeviceId)).AddInParameter('@address',str(snapshot.CommunicationId).toUpperCase()));
 if(!row)return [];
 var verification=filterResetVerification(row,snapshot,remark,DateNow('yyyy-MM-dd HH:mm:ss')),level=verification.Level;
 var result=verification.Success===true?'已复位成功':verification.Message;
 return [{Name:'滤芯复位结果',ResetVerification:verification,Fields:[
  field('复位目标',level?'第'+level+'级滤芯':'滤芯复位','滤芯复位结果'),
  field('复位结果',result,'滤芯复位结果','',verification.Success===true?'success':verification.Success===false?'warning':'muted'),
  field('复位指令编号',row.Id,'滤芯复位结果'),
  field('回执时间',verification.ReceiptConfirmed||row.TransportState==='Rejected'?row.UpdateTime:null,'滤芯复位结果')
 ]}];
}
/** 返回指标本身的接收时间和报文来源，不能把最后心跳时间套在全部卡片上。 */
function annotateXjyTimes(result,remark){
  var times=remark.FieldReportedAt||{},sources=remark.FieldSourceCommand||{};
  var keys={'最近命令':'Command','状态码':'DeviceState','信号强度':'Signal','ICCID':'ICCID','IMEI':'IMEI',
    '本次用水':'ThisFlow','本次热水':'ThisFlowHot','本次冷水':'ThisFlowCold','累计用水':'UsedFlow','剩余水量':'RestFlow',
    '充值水量':'AddFlow','已用时长':'UsedTime','剩余时长':'RestTime','充值时长':'AddTime','计费模式':'ChargeMode',
    '原水TDS':'RawTDS','纯水TDS':'PurityTDS','一级滤芯':'F1Flux','二级滤芯':'F2Flux','三级滤芯':'F3Flux','四级滤芯':'F4Flux','五级滤芯':'F5Flux',
    '冰水温度':'ColdTemperature','温水温度':'WarmTemperature','开水温度':'HotTemperature','最近消费量':'ConsumptionAmount',
    '消费类型':'ConsumptionStyle','故障位':'FaultBits','故障位码':'FaultBits','设备故障':'FaultBits','主板版本':'BoardVersion','主机开关（参数上报）':'SettingsHex'};
  result.Data.FieldReportedAt=times;result.Data.FieldSourceCommand=sources;
  var reset=null;
  for(var r=0;r<result.Data.Sections.length;r++)if(result.Data.Sections[r].ResetVerification)reset=result.Data.Sections[r].ResetVerification;
  result.Data.FilterResetVerification=reset;
  result.Data.TimeBasis='platform_received';
  result.Data.TimestampNote='最近通讯时间包含心跳，不代表全部指标已更新；卡片时间是平台收到对应指标的时间。';
  for(var s=0;s<result.Data.Sections.length;s++)for(var n=0;n<result.Data.Sections[s].Fields.length;n++){
    var item=result.Data.Sections[s].Fields[n],key=keys[item.Label];if(!key)continue;
    var fallback=key==='SettingsHex'?str(remark.SettingsUpdatedAt):key==='FaultBits'?str(remark.FaultUpdatedAt):'';
    item.ReportedAt=str(times[key]||fallback);item.SourceCommand=str(sources[key]||(fallback?(key==='SettingsHex'?'000A':'0004'):''));
    item.TimeStatus=item.ReportedAt?'reported':item.Value==='--'||item.Value==='尚未上报'||item.Value==='尚未收到故障状态上报'?'not_reported':'legacy_time_missing';
  }
  return result;
}

/** 成功0107回执确认对应级别累计清零；后到的0007实测值优先，不能永久覆盖后续用水增长。
 * 只计算展示/操作选项的当前值，不篡改原始0007报文与上报时间，不发送或重发复位指令。
 */
function confirmedFilterResetValues(parentId, iotId, address, snapshot, remark) {
  var result={}, now=DateNow('yyyy-MM-dd HH:mm:ss');
  address=String(address||'').toUpperCase();
  if (!parentId || !iotId || !/^[0-9A-F]{16}$/.test(address)) return result;
  function stamp(value) { var s=String(value||'');return /^20\d{2}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)&&s<=now?s:''; }
  function crc(input) {
    var value=0;
    for(var i=0;i<input.length;i+=2){value^=parseInt(input.substr(i,2),16)<<8;for(var b=0;b<8;b++)value=(value&32768)?((value<<1)^4129)&65535:(value<<1)&65535;}
    return ('0000'+value.toString(16).toUpperCase()).slice(-4);
  }
  // 各级独立取最后成功回执，避免大量一级复位挤掉二至五级的有效记录。
  for(var level=1;level<=5;level++) {
    var key='F'+level+'Flux',reportedAt=stamp((remark.FieldReportedAt||{})[key]||remark.FilterReportAt);
    if(!reportedAt)continue;
    var row=V8.Db.FromSql("SELECT Id,FrameHex,TransportState,DeviceResult,RequestedAt,UpdateTime FROM diy_xjy_iot_command WHERE ParentId=@parent AND IoTDeviceId=@iot AND DeviceAddress=@address AND Operation='filter-reset' AND TransportState='Confirmed' AND DeviceResult=0 AND SUBSTRING(FrameHex,33,2)=@level AND IFNULL(IsDeleted,0)<>1 ORDER BY UpdateTime DESC,Id DESC LIMIT 1")
      .AddInParameter('@parent',parentId).AddInParameter('@iot',iotId).AddInParameter('@address',address).AddInParameter('@level','0'+level).First();
    if(!row||row.TransportState!=='Confirmed'||row.DeviceResult==null||String(row.DeviceResult).trim()===''||Number(row.DeviceResult)!==0)continue;
    var frame=String(row.FrameHex||'').toUpperCase(),receiptAt=stamp(row.UpdateTime),requestedAt=stamp(row.RequestedAt);
    if(!/^BB666680001B[0-9A-F]{16}0107[0-9A-F]{8}AA0000[0-9A-F]{12}FCFF$/.test(frame)||frame.substr(12,16)!==address
      ||parseInt(frame.substr(32,2),16)!==level||crc(frame.slice(0,-8))!==frame.slice(-8,-4)||!receiptAt||!requestedAt||requestedAt>receiptAt||receiptAt<=reportedAt)continue;
    var enabled=parseInt(frame.substr(34,2),16),threshold=parseInt(frame.substr(36,4),16);
    if((enabled!==0&&enabled!==1)||Number(snapshot[key+'Max'])!==threshold)continue;
    result[level]={Used:0,Enabled:enabled,Threshold:threshold,ReceiptAt:receiptAt,CommandId:String(row.Id),SourceCommand:'0107'};
  }
  return result;
}

/** 新纪源累计值、计量单位及温度通道按各自协议解释，不能沿用其它厂家同名字段的语义。 */
function weekPlanText(days) {
  if (!Array.isArray(days) || days.length !== 7) return '';
  var weekdays = ['一','二','三','四','五','六','日'], times = /^([01]\d|2[0-3]):[0-5]\d$/;
  var labels = days.map(function(day, index) {
    if (!day || day.Day !== index + 1) return '';
    if (day.Mode === 0 || day.Mode === 2) return '周' + weekdays[index] + (day.Mode === 0 ? ' 全天关' : ' 全天开');
    if (day.Mode === 1 && times.test(day.On) && times.test(day.Off) && day.On < day.Off)
      return '周' + weekdays[index] + ' ' + day.On + '–' + day.Off;
    return '';
  });
  return labels.every(Boolean) ? labels.join('；') : '';
}

function xjyScheduleSection(parent, snapshot, remark) {
  var name = '设备定时计划', fields = [], report = remark.ScheduleReport || {};
  var reportedPlan = weekPlanText(report.Days), reportedAt = reportedPlan ? str(report.ReceivedAt) : '';
  var address = str(snapshot.CommunicationId).toUpperCase();
  if (/^[0-9A-F]{16}$/.test(address)) {
    // 成功回执和完整上报分别保留。新确认的下发内容只显示为待核对，绝不写入设备快照。
    var receipt = first(V8.Db.FromSql("SELECT PlanJson,UpdateTime FROM diy_xjy_iot_command WHERE ParentId=@parent AND IoTDeviceId=@iot AND DeviceAddress=@address AND Operation='week-schedule' AND TransportState='Confirmed' AND DeviceResult=0 AND RequestedAt>@reportedAt AND IFNULL(IsDeleted,0)<>1 ORDER BY RequestedAt DESC,Id DESC LIMIT 1")
      .AddInParameter('@parent', parent.Id).AddInParameter('@iot', str(parent.IoTDeviceId)).AddInParameter('@address', address).AddInParameter('@reportedAt', reportedAt));
    var confirmedPlan = receipt && weekPlanText(parseObject(receipt.PlanJson));
    if (confirmedPlan) {
      fields.push(field('最近已确认下发计划', confirmedPlan, name));
      fields.push(field('计划回执时间', receipt.UpdateTime, name));
      fields.push(field('计划核对状态', '设备已确认，等待设备上报完整周计划。', name, '', 'warning'));
    }
  }
  if (fields.length || reportedPlan) {
    fields.push(field('最近计划上报', reportedAt, name), field('设备周计划', reportedPlan || '尚未上报', name));
  }
  return fields.length ? { Name: name, Fields: fields } : null;
}

function decorateXjyTelemetry(result,snapshot,remark,parent){
 parent=parent||{};
 var resetValues=confirmedFilterResetValues(parent.Id,parent.IoTDeviceId,snapshot.CommunicationId,snapshot,remark);
 var raw=str(remark.FilterReportHex).toUpperCase(),count=(raw.length/2-8)/5;
 var complete=/^[0-9A-F]+$/.test(raw)&&count>=1&&count<=5&&Math.floor(count)===count;
 var marker=complete?parseInt(raw.substr(8,8),16):remark.RatedWaterProduction;
 var mode=marker===0?'volume':marker===4294967295?'days':'unknown',unit=mode==='volume'?'L':mode==='days'?'天':'单位待确认';
 var filters=[],labels=['一级滤芯','二级滤芯','三级滤芯','四级滤芯','五级滤芯'];
 var temp={'冰水温度':'ColdTemperature','温水温度':'WarmTemperature','开水温度':'HotTemperature'},channel={'冰水温度':1,'温水温度':2,'开水温度':3};
 for(var s=0;s<result.Data.Sections.length;s++)for(var n=0;n<result.Data.Sections[s].Fields.length;n++){
  var item=result.Data.Sections[s].Fields[n],index=labels.indexOf(item.Label);
  if(item.Label==='累计用水'){item.Label='累计制水量';item.Note='设备0007累计制水量，不等同于用户饮用量或今日取水量。';}
  if(item.Label==='本次用水'||item.Label==='最近消费量'){
   item.Label=item.Label==='本次用水'?'最近消费计量':'最近消费原始值';item.Value=hasValue(remark.ConsumptionAmount)?remark.ConsumptionAmount:'--';
   item.Unit=Number(remark.ConsumptionUnit)===11?' 脉冲':Number(remark.ConsumptionUnit)===12?' 时间计量单位（待确认）':Number(remark.ConsumptionUnit)===13?' 容量单位（待确认）':'';
   item.Note='原始消费计量按设备Unit解释，未取得换算系数前不换算为升。';
  }
  if(item.Label==='本次热水'||item.Label==='本次冷水'){item.Value='--';item.Unit='';item.Note='本协议当前上报未提供该独立计量。';}
  if(index>=0){
   var key='F'+(index+1)+'Flux',offset=(8+index*5)*2,used=Number(snapshot[key]),limit=Number(snapshot[key+'Max']);
   var valid=complete&&index<count&&hasValue(snapshot[key])&&hasValue(snapshot[key+'Max'])&&used===parseInt(raw.substr(offset+2,4),16)&&limit===parseInt(raw.substr(offset+6,4),16);
   if(valid){
    var enabled=(parseInt(raw.substr(offset,2),16)&1)===1,reset=resetValues[index+1];
    var effectiveReset=reset&&reset.Enabled===(enabled?1:0)&&reset.Threshold===limit?reset:null;
    if(effectiveReset){used=0;item.ReportedAt=effectiveReset.ReceiptAt;item.SourceCommand='0107';item.TimeStatus='receipt_confirmed';item.ResetCommandId=effectiveReset.CommandId;item.Note='累计值按设备成功复位回执更新，后续以最新耗材上报为准。';}
    var remaining=enabled&&limit>0&&mode!=='unknown'?Math.max(0,limit-used):null;
    var value='累计 '+used+' '+unit+'；'+(enabled&&limit>0?'提醒 '+limit+' '+unit:'提醒未启用或阈值未设置');
    if(remaining!==null)value+='；剩余约 '+remaining+' '+unit;
    item.Value=value;item.Unit='';item.Tone=enabled&&limit>0&&used>=limit?'warning':'default';
    item.Metrics={Used:used,Threshold:limit,Remaining:remaining,Unit:unit,Mode:mode,Enabled:enabled,UsedPercent:limit>0?Math.min(100,Math.round(used/limit*10000)/100):null};
    filters.push(Object.assign({Level:index+1,ReportedAt:item.ReportedAt,ValueSource:effectiveReset?'reset_receipt':'report',ResetCommandId:effectiveReset?effectiveReset.CommandId:''},item.Metrics));
   }else{
    var omitted=complete&&index>=count;
    var hasHistory=!!item.ReportedAt||!!used||!!limit;
    item.Value=omitted?'本次上报未包含该级滤芯':hasHistory?'历史累计值/提醒值：'+filterLife(snapshot[key],snapshot[key+'Max'])+'（计量依据待确认）':'待设备上报';
    item.Unit='';item.Tone='muted';
    if(omitted||!hasHistory){item.ReportedAt='';item.SourceCommand='';item.TimeStatus='not_reported';}
   }
  }
  if(temp[item.Label]){
   var original=item.Label,known=snapshot.IoTTemperatureProfile==='protocol-v2';
   item.Label=known?original:'温度通道'+channel[original]+'（协议：'+original.replace('温度','')+'）';
   item.MappingConfirmed=known;item.Note=known?'温度按已确认探头顺序展示。':'通道按协议顺序保留，尚未确认本机探头对应关系，不根据数值交换通道。';
   if(item.Value!== '--'&&Number(item.Value)===0){item.Value='0（探头或零值含义待确认）';item.Unit=' ℃';item.Tone='warning';}
  }
 }
 result.Data.Filters=filters;
 result.Data.FilterResetValues=resetValues;
 result.Data.MeasurementNote='制水累计、消费计量和饮用量口径不同；刷新仅重新读取快照，不会强制设备重新测量。';
 result.Data.Sections.push({Name:'计量与温度说明',Fields:[field('用水口径',result.Data.MeasurementNote,'计量与温度说明'),field('温度通道',snapshot.IoTTemperatureProfile==='protocol-v2'?'已登记协议探头顺序':'尚未确认探头对应关系；0值不能直接判断为实际0℃。','计量与温度说明'),field('滤芯计量',mode==='volume'?'累计使用量 / 提醒阈值（升）':mode==='days'?'累计使用天数 / 提醒阈值（天）':'计量模式待确认','计量与温度说明')]});
 var schedule = xjyScheduleSection(parent, snapshot, remark);
 if (schedule) result.Data.Sections.push(schedule);
 return result;
}

// 未知厂商的空快照使用通用字段标题，不能把尚未关联的设备默认说成跃龙设备。
function unifiedResult(parent, snapshot, level, providerOverride) {
  var remark = parseObject(snapshot.Remark);
  var provider = providerOverride === undefined ? (str(remark.Provider).toLowerCase() || 'yuelong') : providerOverride;
  var admin = level >= 9999;
  var iccid = str(snapshot.ICCID);
  if (!admin && iccid.length > 8) iccid = iccid.substring(0, 4) + '****' + iccid.substring(iccid.length - 4);
  var connection = connectionState(snapshot, provider);
  var online = connection.Online === true;
  var onlineKnown = hasValue(snapshot.IsOnline);
  var identifier = provider === 'xinjiyuan' ? (snapshot.CommunicationId || snapshot.IMEI) : snapshot.DeviceId;
  var bound = Boolean(identifier || snapshot.XjySBID);
  var dataStatus = connection.Stale ? 'stale' : snapshot.LastPushTime ? 'synced' : (bound ? 'bound' : 'pending-binding');
  var signalUnit = provider === 'xinjiyuan' ? ' dBm' : (provider === 'yuelong' ? ' / 31' : '');
  var deviceIdLabel = provider === 'xinjiyuan' ? '协议设备号' : provider ? providerName(provider) + '设备ID' : 'IoT设备ID';

  var result = {
    Code: 1,
    Data: {
      Bound: bound,
      Provider: provider,
      DataStatus: dataStatus,
      Connection: connection,
      Message: connection.Stale ? '设备已离线（通讯超时，原因待确认）。以下保留最后一次实测数据，当前已过期。' : dataStatus === 'synced'
        ? '以下为' + providerName(provider) + '最近一次成功上报的设备快照。'
        : '客户设备关联已建立，但尚未收到有效的实时数据。',
      LastPushTime: snapshot.LastPushTime || '',
      Sections: (provider === 'xinjiyuan' ? xjyStateSections(parent,snapshot,remark,connection).concat(filterResetSection(parent,snapshot,remark)) : []).concat([
        { Name: '连接状态', Fields: [
          field('物联网厂商', provider ? providerName(provider) : null, '连接状态'),
          field('在线状态', onlineKnown ? (online ? '在线' : '离线') : null, '连接状态', '', onlineKnown && online ? 'success' : 'muted'),
          field(provider === 'xinjiyuan' ? '通讯状态' : '设备状态', provider === 'xinjiyuan' ? (onlineKnown ? (online ? '通讯在线' : '通讯离线') : null) : connection.Stale ? '离线（通讯超时，原因待确认）' : snapshot.DeviceStateDesc || snapshot.Status, '连接状态', '', online ? 'success' : 'warning'),
          field('数据时效', snapshot.LastPushTime ? (connection.Stale ? '已过期，保留最后实测' : '最近上报') : null, '连接状态', '', connection.Stale ? 'warning' : 'default'),
          field('连接说明', connection.Reason || null, '连接状态'),
          field('状态码', snapshot.DeviceState, '连接状态'),
          field('最后推送', snapshot.LastPushTime, '连接状态'),
          field('信号强度', snapshot.Signal, '连接状态', signalUnit),
          field('通信ID', snapshot.CommunicationId, '连接状态'),
          field('ICCID', iccid, '连接状态')
        ] },
        { Name: '设备信息', Fields: [
          field(deviceIdLabel, identifier, '设备信息'),
          field('IMEI', snapshot.IMEI || parent.ShebeiBH, '设备信息'),
          field('设备名称', snapshot.DeviceName || parent.ShangpinMC, '设备信息'),
          field('设备型号', snapshot.DeviceModel || parent.ShebeiXH, '设备信息'),
          field('计费模式', chargeModeLabel(snapshot.ChargeMode), '设备信息'),
          field('激活时间', snapshot.ActivationTime, '设备信息'),
          field('安装位置', snapshot.Location || parent.AnzhuangWZ, '设备信息')
        ] },
        { Name: '水质', Fields: [
          field('原水TDS', snapshot.RawTDS, '水质', ' ppm'),
          field('纯水TDS', snapshot.PurityTDS, '水质', ' ppm')
        ] },
        { Name: '用水与时长', Fields: [
          field('本次用水', snapshot.ThisFlow, '用水与时长', ' ×10ml'),
          field('本次热水', snapshot.ThisFlowHot, '用水与时长', ' ×10ml'),
          field('本次冷水', snapshot.ThisFlowCold, '用水与时长', ' ×10ml'),
          field('累计用水', snapshot.UsedFlow, '用水与时长', ' L'),
          field('剩余水量', snapshot.RestFlow, '用水与时长', ' L'),
          field('充值水量', snapshot.AddFlow, '用水与时长', ' L'),
          field('已用时长', snapshot.UsedTime, '用水与时长', ' 天'),
          field('剩余时长', snapshot.RestTime, '用水与时长', ' 天'),
          field('充值时长', snapshot.AddTime, '用水与时长', ' 天')
        ] },
        { Name: '滤芯寿命', Fields: [
          field('一级滤芯', filterLife(snapshot.F1Flux, snapshot.F1FluxMax), '滤芯寿命'),
          field('二级滤芯', filterLife(snapshot.F2Flux, snapshot.F2FluxMax), '滤芯寿命'),
          field('三级滤芯', filterLife(snapshot.F3Flux, snapshot.F3FluxMax), '滤芯寿命'),
          field('四级滤芯', filterLife(snapshot.F4Flux, snapshot.F4FluxMax), '滤芯寿命'),
          field('五级滤芯', filterLife(snapshot.F5Flux, snapshot.F5FluxMax), '滤芯寿命')
        ] }
      ]).concat(provider === 'xinjiyuan' ? [{ Name: '扩展', Fields: [
        field('最近命令', remark.Command, '扩展'),
        field('冰水温度', remark.ColdTemperature, '扩展', ' ℃'),
        field('温水温度', remark.WarmTemperature, '扩展', ' ℃'),
        field('开水温度', remark.HotTemperature, '扩展', ' ℃'),
        field('最近消费量', remark.ConsumptionAmount, '扩展'),
        field('消费类型', remark.ConsumptionStyle, '扩展'),
        field('故障位', remark.FaultBits, '扩展'),
        field('设备故障', remark.FaultDesc || (remark.FaultBits ? (remark.FaultBits === '000000' ? '正常' : '故障(' + remark.FaultBits + ')') : null), '扩展', '', remark.FaultBits && remark.FaultBits !== '000000' ? 'warning' : 'default'),
        field('故障更新时间', remark.FaultUpdatedAt, '扩展'),
        field('主板版本', remark.BoardVersion, '扩展')
      ] }] : [])
    }
  };
  return provider==='xinjiyuan'?decorateXjyTelemetry(annotateXjyTimes(result,remark),snapshot,remark,parent):result;
}

if (!V8.CurrentUser || !V8.CurrentUser.Id) return fail('请先登录后再查看设备物联网信息。');

var parentId = str(V8.Param.ParentId || V8.Param.DeviceRecordId || V8.Param.Id).trim();
if (!/^(?:[0-9a-fA-F-]{36}|[0-9A-HJKMNP-TV-Z]{26})$/i.test(parentId)) return fail('客户设备参数无效。');

var parent = first(V8.Db.FromSql(
  'SELECT Id, IoTDeviceId, KehuID, KehuZHID, KehuMC, ShebeiBH, ShebeiXH, ShebeiZT, ShebeiGZZT, ShangpinMC, AnzhuangWZ, CreateTime, TenantId, TenantName, UserId ' +
  'FROM Diy_KehuSB WHERE Id = @p0 AND IFNULL(IsDeleted, 0) <> 1 LIMIT 1'
).AddInParameter('@p0', parentId));
if (!parent) return fail('客户设备不存在或已删除。');

var level = Number(V8.CurrentUser.Level || 0);
var isOwner = str(parent.KehuZHID) && str(parent.KehuZHID) === str(V8.CurrentUser.Id);
var sameTenant = str(parent.TenantId) && str(parent.TenantId) === str(V8.CurrentUser.TenantId);
var isCreator = str(parent.UserId) && str(parent.UserId) === str(V8.CurrentUser.Id);
if (level < 9999 && !isOwner && !sameTenant && !isCreator) return fail('您没有权限查看该设备的物联网信息。');

// 显式关联优先按厂商和远端编号读取，避免业务设备编号与厂商编号混用。
if(str(parent.IoTDeviceId)){
  var iot=first(V8.Db.FromSql('SELECT Id,Provider,DeviceCode,DeviceName,DeviceModel,Location,ICCID,IMEI,VendorDeviceId,TenantId,KehuSBID,Enabled,HeartbeatTimeoutSeconds,IoTTemperatureProfile FROM diy_iot_device WHERE Id=@id AND IFNULL(IsDeleted,0)<>1').AddInParameter('@id',parent.IoTDeviceId));
  if(!iot||str(iot.TenantId)!==str(parent.TenantId)||str(iot.KehuSBID)!==str(parent.Id)) return fail('IoT设备关联已变化，请重新关联。');
  var explicitSnapshot=null;
  if(iot.Provider==='yunque'){
    var explicitYunque=first(V8.Db.FromSql('SELECT * FROM diy_yunque_device WHERE EquipNo=@code AND IFNULL(IsDeleted,0)<>1 ORDER BY LastDataUpdateTime DESC LIMIT 1').AddInParameter('@code',iot.DeviceCode));
    if(explicitYunque) return yunqueResult(parent,explicitYunque);
  }else{
    explicitSnapshot=first(V8.Db.FromSql(
      'SELECT * FROM diy_yuelong_device WHERE IFNULL(IsDeleted,0)<>1 AND ('+
      '(IMEI=@code OR CommunicationId=@code) OR (@imei<>\'\' AND IMEI=@imei) OR (@vendor<>\'\' AND DeviceId=@vendor)) ORDER BY LastPushTime DESC LIMIT 1'
    ).AddInParameter('@code',iot.DeviceCode).AddInParameter('@imei',str(iot.IMEI)).AddInParameter('@vendor',str(iot.VendorDeviceId)));
    if(explicitSnapshot){
      var explicitProvider=str(parseObject(explicitSnapshot.Remark).Provider).toLowerCase()||(explicitSnapshot.DeviceId?'yuelong':'');
      if(explicitProvider===iot.Provider) { explicitSnapshot.HeartbeatTimeoutSeconds=iot.HeartbeatTimeoutSeconds; explicitSnapshot.IoTEnabled=iot.Enabled; explicitSnapshot.IoTTemperatureProfile=iot.IoTTemperatureProfile; return unifiedResult(parent,explicitSnapshot,level); }
    }
  }
  return emptySnapshotResult(parent,iot,level);
}

// 一对一关系以当前显式绑定为准；解除关联后不能再按旧编号捞取历史快照。
return { Code: 1, Data: { Bound: false, Provider: '', DataStatus: 'unbound',
  Message: '未关联物联网设备', LastPushTime: '', Sections: [] } };
