/*
 * V8 ApiEngine
 * ApiEngineKey: kehu_dingqirw
 * Version: v1.1.5
 * Function:
 * - Preview 只读预览，Generate 按已审批合同重建待办周期任务；订单周期优先，空值回退客户，0关闭。保留其他合同、已执行任务及明细。普通与续签收款、回访的服务人员取订单负责人、客户负责人；验收人员取订单专项验收人员、客户专项验收人员，人员和电话保持同一来源。周期任务按本任务设备、无设备时按本合同商品保存去重名称摘要，保留非空名称。其他类型、金额与排程规则保持原有逻辑。
 */

// 文本与集合只用于业务输入；身份始终由当前会话及主库提供。
function txt(v){return v==null?'':String(v).trim();}
function list(v){if(!v)return [];if(typeof v==='string')v=JSON.parse(v);v=JSON.parse(JSON.stringify(v));required(Array.isArray(v),'集合配置格式无效');return v;}
function required(ok,msg){if(!ok)throw new Error(msg);}
function checked(r){required(r&&Number(r.Code)===1,r&&r.Msg||'周期任务操作失败');return r.Data;}
function blank(v){return v==null||txt(v)==='';}
// 使用参数绑定，所有读写共享接口事务；预览不获取排他锁、不调用写入或负责人引擎。
function query(sql,args){var q=V8.DbTrans.FromSql(sql);Object.keys(args||{}).forEach(function(k){q=q.AddInParameter('@'+k,args[k]);});return q;}
function rows(sql,args){return query(sql,args).ToArray();}
function one(sql,args){return query(sql,args).First();}
// 日历月相加保留原日/月末，避免 1月31日跳过2月及 DateAdd 的跨年兼容问题。
function nextCycleDate(date,months){var d=new Date(date+'T00:00:00Z'),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months);d.setUTCDate(Math.min(day,new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()));return d.toISOString().slice(0,10);}
function dateText(v){var s=txt(v).slice(0,10);required(/^\d{4}-\d{2}-\d{2}$/.test(s)&&!isNaN(Date.parse(s))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s,'服务起止日期不完整或无效');return s;}
// 从主库复核有效角色，不能以角色名称、客户端 Level 或旧 Token 快照授予任务权限。
function authorize(renewal){
  required(V8.CurrentUser&&V8.CurrentUser.Id,'请登录后生成周期任务');
  var u=one('SELECT Id,Name,Account,State,IsDeleted,Level,TenantId,RoleIds FROM sys_user WHERE Id=@id',{id:V8.CurrentUser.Id});
  required(u&&Number(u.State)===1&&Number(u.IsDeleted)!==1,'当前账号已停用或不存在');
  var ids=list(u.RoleIds).map(function(r){return txt(r&&r.Id||r);}).filter(Boolean);
  required(ids.length>0&&ids.length<=200,'当前账号角色无效');
  var args={},marks=ids.map(function(id,i){args['r'+i]=id;return '@r'+i;});
  var roles=rows('SELECT Id,Level FROM sys_role WHERE Id IN ('+marks.join(',')+') AND IFNULL(IsDeleted,0)<>1',args);
  var active=roles.map(function(r){return txt(r.Id);});
  var admin=Number(u.Level)>=9999&&roles.some(function(r){return Number(r.Level)>=9999;});
  required(active.length,'当前账号角色已撤销');
  if(!renewal){
    var field=one("SELECT BindRole,Visible FROM diy_field WHERE TableId=@table AND Name='ShengchengZQRW' AND IFNULL(IsDeleted,0)<>1",{table:'9c5e803b-1906-4368-bca1-0dc9823b5510'});
    required(field&&Number(field.Visible)!==0,'生成周期任务按钮未启用');
    var allowed=list(field.BindRole).map(function(r){return txt(r&&r.Id||r);});
    required(admin||!allowed.length||active.some(function(id){return allowed.indexOf(id)>=0;}),'当前账号无生成任务权限');
  }else if(!admin){
    // 续签审批后的任务生成沿用合同编辑权限，不再误用仅待审批可进入的商品编辑动作。
    args.menu='fc56123e-cfa1-4690-a6a4-929f202a817b';
    var grants=rows("SELECT Permission FROM sys_rolelimit WHERE Type='Menu' AND FkId=@menu AND RoleId IN ("+marks.join(',')+') AND IFNULL(IsDeleted,0)<>1',args);
    required(grants.some(function(g){return list(g.Permission).indexOf('Edit')>=0;}),'当前账号无合同编辑权限');
  }
  u.Admin=admin;return u;
}
// 周期逐字段解析：只有未填写才回退；显式0关闭，非法值不能悄悄改用客户默认值。
function effective(order,customer){
  var model=Object.assign({},customer),sources={};
  var fields=['BaoyangZQ','DanganCXZQ','HuifangZQ','ShuizhiJCZQ','ShoukuanZQ'];
  fields.forEach(function(k){var from=blank(order[k])?'Customer':'Order',raw=from==='Order'?order[k]:customer[k],n=blank(raw)?0:Number(raw);required(isFinite(n)&&n%1===0&&n>=0&&n<=120,k+' 必须为0至120的整数月');model[k]=n;sources[k]=from;});
  ['FuwuKSSJ','FuwuJSSJ'].forEach(function(k){model[k]=dateText(blank(order[k])?customer[k]:order[k]);});
  required(model.FuwuKSSJ<model.FuwuJSSJ,'服务开始时间必须早于结束时间');
  required(model.FuwuJSSJ<=nextCycleDate(model.FuwuKSSJ,120),'服务区间超过120个月，请分合同生成');
  ['BaoyangBZ','HuanxinZYSX','HuifangZYSX','DanganCXZYSX','ShuizhiJCZYSX','ShoukuanZYSX','ShouhouRY','ShouhouRYID','ShouhouRYDH'].forEach(function(k){if(!blank(order[k]))model[k]=order[k];});
  if(!blank(order.ZhaunshuKFID)){model.ZhuanshuKFID=order.ZhaunshuKFID;model.ZhuanshuKF=order.ZhaunshuKF;model.ZhuanshuKFDH=order.ZhaunshuKFDH||customer.ZhuanshuKFDH;}
  return {Model:model,Sources:sources};
}
// 把设备归属到单份合同，服务记录优先；历史设备只回退其原合同，区间取与合同的交集。
function orderDevices(order,model,devices,periods){
  var byDevice={};periods.forEach(function(p){if(txt(p.OrderId)===txt(order.Id)){var k=txt(p.DeviceId);(byDevice[k]||(byDevice[k]=[])).push(p);}});
  var result=[],seen={};
  devices.forEach(function(d){
    var ps=byDevice[txt(d.Id)]||[];
    if(!ps.length&&txt(d.DingdanID)===txt(order.Id))ps=[{ProductId:d.DingdanSPID,StartDate:d.FuwuKSSJ,EndDate:d.FuwuJSSJ}];
    ps.forEach(function(p){
      var start=blank(p.StartDate)?model.FuwuKSSJ:dateText(p.StartDate),end=blank(p.EndDate)?model.FuwuJSSJ:dateText(p.EndDate);
      start=start<model.FuwuKSSJ?model.FuwuKSSJ:start;end=end>model.FuwuJSSJ?model.FuwuJSSJ:end;
      if(start>=end)return;
      var key=[d.Id,p.ProductId,start,end].join('|');if(seen[key])return;seen[key]=true;
      result.push(Object.assign({},d,{DingdanID:order.Id,DingdanBH:order.DingdanBH,DingdanSPID:p.ProductId,FuwuKSSJ:start,FuwuJSSJ:end}));
    });
  });return result;
}
// 任务业务键含合同、日期、类型、金额与设备集合；主键及指派时间不进入计划摘要。
// 收款、回访在排程完成后统一替换人员，普通和续签共用；不改变日期、金额和设备明细。
// 人员与电话按整组来源选取，避免订单姓名搭配客户电话；空配置不回退到旧专属客服。
function applyCollectionFollowupOwners(task,order,customer){
  if([7,10].indexOf(Number(task.LeixingZ))<0)return;
  var owner=(!blank(order.YewuYID)||!blank(order.YewuY))?order:null;
  task.ShouhouRYID=txt(owner?owner.YewuYID:customer.FuzeRID);
  task.ShouhouRY=txt(owner?owner.YewuY:customer.FuzeR);
  task.ShouhouRYDH=txt(owner?owner.YewuYDH:customer.FuzeRDH);
  var inspector=(!blank(order.ZhuanxiangYSRID)||!blank(order.ZhuanxiangYSR))?order:customer;
  task.HouxuFZRID=txt(inspector.ZhuanxiangYSRID);
  task.HouxuFZR=txt(inspector.ZhuanxiangYSR);
  task.HouxuFZRDH=txt(inspector.ZhuanxiangYSRDH);
  task.HouxuFPLY=(task.HouxuFZRID||task.HouxuFZR)?(inspector===order?'合同订单专项验收人员':'客户专项验收人员'):'';
}
function taskKey(t,deviceIds){return [txt(t.DingdanID),txt(t.YujiSHSJ).slice(0,10),Number(t.LeixingZ),Number(t.ShouhouFY||0),deviceIds.slice().sort().join(',')].join('|');}
function childrenMap(children){var map={};children.forEach(function(c){var r=c._RowModel||c,k=txt(r.ShouhouDDID);(map[k]||(map[k]=[])).push(txt(r.KehuSBID));});return map;}
// 名称摘要沿用主表50字符容量；只遍历已批量读取的本合同数据，不新增逐任务数据库查询。
function productNameSummary(items,field){
  var seen=Object.create(null),names=[];
  items.forEach(function(item){var name=txt(item[field]);if(name&&!seen[name]){seen[name]=true;names.push(name);}});
  var summary=names.join('、');return summary.length>50?summary.slice(0,49)+'…':summary;
}
// 有明细的任务只显示自身设备；无明细的收款、回访等显示本合同商品，不借用其他合同设备。
function applyTaskProductNames(tasks,children,products){
  var byTask=Object.create(null),orderSummary=productNameSummary(products,'ShangpinMC');
  children.forEach(function(child){var row=child._RowModel||child,key=txt(row.ShouhouDDID);(byTask[key]||(byTask[key]=[])).push(row);});
  tasks.forEach(function(task){var row=task._RowModel;if(!blank(row.ShangpinMC))return;var own=byTask[txt(task.Id)];var summary=own?productNameSummary(own,'ShebeiMC'):orderSummary;if(summary)row.ShangpinMC=summary;});
}
// 已执行任务的金额/合并类型变化时不自动再收款或再派同一设备服务，交由人工核对。
function conflicts(done,planned,oldDevices,newDevices){
  if(txt(done.DingdanID)!==txt(planned.DingdanID)||txt(done.YujiSHSJ).slice(0,10)!==txt(planned.YujiSHSJ).slice(0,10))return false;
  var a=Number(done.LeixingZ)===11?[2,3]:[Number(done.LeixingZ)],b=Number(planned.LeixingZ)===11?[2,3]:[Number(planned.LeixingZ)];
  if(!a.some(function(k){return b.indexOf(k)>=0;}))return false;
  if(oldDevices.length&&newDevices.length&&!oldDevices.some(function(id){return newDevices.indexOf(id)>=0;}))return false;
  return taskKey(done,oldDevices)!==taskKey(planned,newDevices);
}
// 大列表限定当前客户，溢出则停止，不能截断后继续重建。
function table(name,where,fields){var r=V8.FormEngine.GetTableData({FormEngineKey:name,_Where:where,_SelectFields:fields,_PageIndex:1,_PageSize:10001,_OrderBy:'Id',_OrderByType:'ASC'},V8.DbTrans);var data=checked(r)||[];required(data.length<=10000&&(!r.DataCount||Number(r.DataCount)<=data.length),'关联数据过多，请按合同分批处理');return data;}

try{
  var action=txt(V8.Param.Action)||'Generate',preview=action==='Preview',customerId=txt(V8.Param.Id),renewalId=txt(V8.Param.RenewalOrderId);
  required(action==='Preview'||action==='Generate','不支持的周期任务操作');required(customerId,'客户Id必传');
  var actor=authorize(!!renewalId);
  var customer=checked(V8.FormEngine.GetFormData('Diy_Kehu',{Id:customerId},V8.DbTrans));
  required(customer&&Number(customer.IsDeleted)!==1,'客户不存在');
  required(txt(customer.TenantId)&&(actor.Admin||txt(actor.TenantId)===txt(customer.TenantId)),'客户不属于当前商家');
  if(!renewalId)required(Number(customer.KehuGJZTZ)!==2&&txt(customer.KehuGJZT)!=='公海','请先领取客户后生成任务');
  var args={k:customerId,t:customer.TenantId};if(renewalId)args.o=renewalId;
  // 合同是生成、续签审批与作废共享的并发边界；所有计划与任务读取都在获得合同锁之后。
  var orders=rows('SELECT * FROM Diy_Dingdan WHERE KehuID=@k AND TenantId=@t AND IFNULL(IsDeleted,0)<>1'+(renewalId?' AND Id=@o':'')+' ORDER BY Id LIMIT 201'+(preview?'':' FOR UPDATE'),args);
  required(orders.length<=200,'合同超过200份，请分批处理');
  if(renewalId)required(orders.length===1&&Number(orders[0].RenewalInitialized)===1&&[2,3,7].indexOf(Number(orders[0].DingdanZTZ))>=0,'续签合同未审批或不属于该客户');
  var selected=V8.Param.OrderIds==null?null:list(V8.Param.OrderIds);
  if(selected){required(Array.isArray(selected)&&selected.length>0&&selected.length<=200,'合同范围无效');selected=selected.map(txt);required(selected.every(function(id){return orders.some(function(o){return txt(o.Id)===id;});}),'合同范围已变化或不属于该客户');orders=orders.filter(function(o){return selected.indexOf(txt(o.Id))>=0;});}
  var valid=orders.filter(function(o){return [2,3,7].indexOf(Number(o.DingdanZTZ))>=0;});
  var skipped=orders.filter(function(o){return valid.indexOf(o)<0;}).map(function(o){return {OrderId:o.Id,OrderNo:o.DingdanBH,Reason:Number(o.DingdanZTZ)===1?'订单待审批':'订单状态不支持生成'};});
  var devices=[],periods=[],products=[],filters=[];
  if(valid.length){
    devices=table('Diy_KehuSB',[['KehuID','=',customerId],['TenantId','=',customer.TenantId],['ShebeiZTZ','NotIn',[4,5,8]]],['Id','DingdanID','DingdanBH','DingdanSPID','FuwuKSSJ','FuwuJSSJ','ShangpinMC','ShangpinID','ShebeiXH','ShebeiBH','AnzhuangWZ','XianchangZP','Paixu']);
    periods=rows("SELECT s.DeviceId,s.OrderId,s.ProductId,s.StartDate,s.EndDate FROM diy_order_device_service s INNER JOIN Diy_Dingdan o ON o.Id=s.OrderId WHERE s.CustomerId=@k AND s.TenantId=@t AND o.KehuID=@k AND o.TenantId=@t AND s.Status='Approved' AND IFNULL(s.IsDeleted,0)<>1 AND IFNULL(o.IsDeleted,0)<>1 AND o.DingdanZTZ IN (2,3,7) ORDER BY s.Id LIMIT 10001",args);
    required(periods.length<=10000,'设备服务记录过多，请分批处理');
    products=table('Diy_DingdanSP',[['DingdanID','In',valid.map(function(o){return o.Id;})],['KehuID','=',customerId],['TenantId','=',customer.TenantId]],['Id','DingdanID','ShangpinMC']);
    if(products.length)filters=table('diy_dingdansphc',[['DingdanSPID','In',products.map(function(p){return p.Id;})]],['Id','DingdanSPID','GenghuanZQ','LvxinMC','LvxinXH','Paixu','ShangpinID']);
  }
  var plans=[],contact={};
  ['AnzhuangLXR','AnzhuangLXRDH'].forEach(function(k){if(V8.Param[k]!=null)contact[k]=String(V8.Param[k]);});
  valid.forEach(function(o){
    var e;
    try{e=effective(o,customer);}catch(error){skipped.push({OrderId:o.Id,OrderNo:o.DingdanBH,Reason:error.message});return;}
    var ds=orderDevices(o,e.Model,devices,periods),ps=products.filter(function(p){return txt(p.DingdanID)===txt(o.Id);}),pids=ps.map(function(p){return txt(p.Id);});
    var fs=filters.filter(function(f){return pids.indexOf(txt(f.DingdanSPID))>=0;});
    required(fs.every(function(f){return blank(f.GenghuanZQ)||(Number.isInteger(Number(f.GenghuanZQ))&&Number(f.GenghuanZQ)>=0&&Number(f.GenghuanZQ)<=120);}),o.DingdanBH+' 换芯周期必须为0至120的整数月');
    var plan=checked(planOrder(o,e.Model,ds,ps,fs,contact));
    applyTaskProductNames(plan.Tasks,plan.Children,ps);
    plan.Tasks.forEach(function(t){applyCollectionFollowupOwners(t._RowModel,o,customer);});
    if(!plan.Tasks.length){skipped.push({OrderId:o.Id,OrderNo:o.DingdanBH,Reason:ds.length?'未配置可生成的周期任务':'未配置非设备周期任务，或尚无有效设备'});return;}
    plans.push({Order:o,Model:e.Model,Sources:e.Sources,Tasks:plan.Tasks,Children:plan.Children,Filters:plan.Filters});
  });
  var planIds=plans.map(function(p){return p.Order.Id;}),existing=[],oldChildren=[];
  if(planIds.length){
    var taskArgs={k:customerId,t:customer.TenantId},taskMarks=planIds.map(function(id,i){taskArgs['o'+i]=id;return '@o'+i;});
    existing=rows('SELECT Id,DingdanID,YujiSHSJ,LeixingZ,ShouhouFY,ZhuangtaiZ FROM Diy_ShouhouDD WHERE KehuID=@k AND TenantId=@t AND DingdanID IN ('+taskMarks.join(',')+') AND ShifouZQXSH=1 AND IFNULL(IsDeleted,0)<>1 ORDER BY Id LIMIT 10001'+(preview?'':' FOR UPDATE'),taskArgs);
    required(existing.length<=10000,'已有周期任务过多，请按合同分批处理');
    if(existing.length)oldChildren=table('diy_shouhousp',[['ShouhouDDID','In',existing.map(function(t){return t.Id;})]],['Id','ShouhouDDID','KehuSBID']);
  }
  var oldMap=childrenMap(oldChildren),preserved={},preservedFilterDates={},pending=[];
  existing.forEach(function(t){if([1,2].indexOf(Number(t.ZhuangtaiZ))>=0){pending.push(t.Id);return;}var k=taskKey(t,oldMap[txt(t.Id)]||[]);preserved[k]=(preserved[k]||0)+1;if([3,11].indexOf(Number(t.LeixingZ))>=0)preservedFilterDates[txt(t.DingdanID)+'|'+txt(t.YujiSHSJ).slice(0,10)]=true;});
  var tasks=[],children=[],stats=[],fingerprint=[],summaries=[];
  plans.forEach(function(p){
    var cm=childrenMap(p.Children),keep={};
    p.Tasks.forEach(function(t){var ds=cm[txt(t.Id)]||[],k=taskKey(t._RowModel,ds);if(preserved[k]){preserved[k]--;return;}required(!existing.some(function(old){return [1,2].indexOf(Number(old.ZhuangtaiZ))<0&&conflicts(old,t._RowModel,oldMap[txt(old.Id)]||[],ds);}),p.Order.DingdanBH+' 的新计划与已执行任务冲突，请先核对任务金额、类型或设备');keep[txt(t.Id)]=true;tasks.push(t);var m=Object.assign({},t._RowModel);delete m.ZhipaiSJ;fingerprint.push([k,m]);});
    children=children.concat(p.Children.filter(function(c){return keep[txt(c._RowModel.ShouhouDDID)];}));
    stats=stats.concat(p.Filters.filter(function(f){return !preservedFilterDates[txt(p.Order.Id)+'|'+txt(f._RowModel.YujiFWSJ).slice(0,10)];}));
    summaries.push({OrderId:p.Order.Id,OrderNo:p.Order.DingdanBH,StartDate:p.Model.FuwuKSSJ,EndDate:p.Model.FuwuJSSJ,Cycles:{BaoyangZQ:p.Model.BaoyangZQ,DanganCXZQ:p.Model.DanganCXZQ,HuifangZQ:p.Model.HuifangZQ,ShuizhiJCZQ:p.Model.ShuizhiJCZQ,ShoukuanZQ:p.Model.ShoukuanZQ},Sources:p.Sources,TaskCount:Object.keys(keep).length});
  });
  required(tasks.length<=5000&&children.length<=20000,'本次生成任务过多，请按合同分批处理');
  var token=V8.EncryptHelper.SHA256(JSON.stringify([customerId,planIds,fingerprint,stats.map(function(f){return f._RowModel;}),pending.slice().sort()]));
  var reason=plans.length?'':(skipped.map(function(s){return (s.OrderNo||'订单')+'：'+s.Reason;}).join('；')||'该客户没有可生成任务的已审批订单');
  var output={CanGenerate:plans.length>0,TaskCount:tasks.length,ReplaceCount:pending.length,PreservedCount:existing.length-pending.length,OrderIds:planIds,Orders:summaries,Skipped:skipped,PreviewToken:token,Reason:reason};
  if(preview)return {Code:1,Data:output,Msg:reason||'周期任务预览成功'};
  required(plans.length>0,reason);
  if(V8.Param.PreviewToken)required(txt(V8.Param.PreviewToken)===token,'合同、周期或任务状态已变化，请重新预览后生成');
  // 先完成所有排程、负责人解析，再执行精确清理；任何失败由外层事务整体回滚。
  var ownerCache={};
  tasks.forEach(function(t){
    var m=t._RowModel,mode=[7,10].indexOf(Number(m.LeixingZ))>=0?'CollectionFollowup':'';
    // 同一个人可能同时承担其他服务类型，缓存必须区分专项与原有客服规则。
    var k=[m.DingdanID,m.ShouhouRYID||'',mode].join('|');
    if(!ownerCache[k])ownerCache[k]=checked(V8.ApiEngine.Run('shouhoudd_resolve_stage_owners',{Row:m,AssignmentMode:mode},V8.DbTrans));
    Object.assign(m,ownerCache[k]);
  });
  if(pending.length){
    checked(V8.FormEngine.DelFormDataByWhere('diy_shouhousp',{_Where:[['ShouhouDDID','In',pending]]},V8.DbTrans));
    checked(V8.FormEngine.DelFormDataByWhere('Diy_ShouhouDD',{_Where:[['Id','In',pending],['TenantId','=',customer.TenantId],['KehuID','=',customerId],['ZhuangtaiZ','In',[1,2]],['ShifouZQXSH','=',1]]},V8.DbTrans));
  }
  var oldStats=table('diy_huanxinlb',[['KehuID','=',customerId],['TenantId','=',customer.TenantId],['DingdanID','In',planIds]],['Id','DingdanID','YujiFWSJ']);
  var removeStats=oldStats.filter(function(f){return !preservedFilterDates[txt(f.DingdanID)+'|'+txt(f.YujiFWSJ).slice(0,10)];}).map(function(f){return f.Id;});
  if(removeStats.length)checked(V8.FormEngine.DelFormDataByWhere('diy_huanxinlb',{_Where:[['Id','In',removeStats],['TenantId','=',customer.TenantId],['KehuID','=',customerId]]},V8.DbTrans));
  if(tasks.length)checked(V8.FormEngine.AddFormDataBatch(tasks,V8.DbTrans));
  if(stats.length)checked(V8.FormEngine.AddFormDataBatch(stats,V8.DbTrans));
  if(children.length)checked(V8.FormEngine.AddFormDataBatch(children,V8.DbTrans));
  return {Code:1,Data:output,Msg:'已按'+plans.length+'份合同生成'+tasks.length+'项周期任务'};
}catch(error){return {Code:0,Msg:error.message||'周期任务生成失败'};}

// 纯排程：复用既有服务、换芯合并及收款规则，不读写数据库。
function planOrder(order,kehuModel,devices,products,filters,contact){
var scopedRenewalOrder=Number(order.RenewalInitialized)===1?order:null;
function getLastDayOfMonth(year, month) {
    // 注意：JavaScript中的月份是从0开始的，所以1月是0，12月是11
    // 创建下个月的第一天
    const nextMonthFirstDay = new Date(year, month, 1);
    // 减去一天得到当前月的最后一天
    const lastDay = new Date(nextMonthFirstDay - 1);
    return lastDay.getDate();
}
var debug = {};
var FuwuKSSJ = kehuModel.FuwuKSSJ;
var FuwuJSSJ = kehuModel.FuwuJSSJ;
var needAddShouhouDD = [];
//定义要新增【Diy_ShouhouDD】的数据初始值
var defaultModel = {
  ShouhouFY: 0,
  ShouhouFWBH : '',
  ShifouZQXSH : 1,
  KehuMC : kehuModel.KehuMC,
  KehuID : kehuModel.Id,
  // 批量新增不触发表单事件，必须在公共默认模型中写入售后表的真实客户资料字段。
  KehuLXRR : kehuModel.LianxiR || '',
  KehuDH : kehuModel.LianxiDH || '',
  // 优先使用按钮传入的当前表单值；旧调用方未传字段时回退客户资料，主动清空则保留空值。
  AnzhuangLXR : contact.AnzhuangLXR == null ? (kehuModel.AnzhuangLXR || '') : String(contact.AnzhuangLXR),
  AnzhuangLXRDH : contact.AnzhuangLXRDH == null ? (kehuModel.AnzhuangLXRDH || '') : String(contact.AnzhuangLXRDH),
  ZhipaiR : actor.Name || actor.Account,
  ZhipaiRID : actor.Id,
  Chengshi : kehuModel.Chengshi || '',
  Dizhi : kehuModel.XiangxiDZ || '',
  KehuDT_Lng : kehuModel.KehuDT_Lng == null ? '' : kehuModel.KehuDT_Lng,
  KehuDT_Lat : kehuModel.KehuDT_Lat == null ? '' : kehuModel.KehuDT_Lat,
  //Leixing : '安装',
  //LeixingZ : 1,
  TenantName : kehuModel.TenantName,
  TenantId : kehuModel.TenantId,
  KehuGLZH : kehuModel.KehuGLZH,
  Zhuangtai : '待接单',
  ZhuangtaiZ : 1,
  SuoshuPQ : kehuModel.SuoshuPQ,
  SuoshuPQID : kehuModel.SuoshuPQID,
  SuoshuPQPX : kehuModel.SuoshuPQPX,
};

defaultModel.DingdanID=order.Id; defaultModel.DingdanBH=order.DingdanBH;
var orderList=[order];
// 按时间计算需要生成几次
function countOccurrences(startDate, endDate, months) {
  // 将字符串日期转换为Date对象
  let start = new Date(startDate);
  let end = new Date(endDate);
  // 计算开始日期和结束日期之间的月份差
  let monthDiff = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
  // 确保月份差是正数
  if (monthDiff < 0) {
    return 0;
  }
  // 计算次数
  let occurrences = Math.floor(monthDiff / months);
  return occurrences;
}
function getDateText(value) {
  if(!value){
    return '';
  }
  value = String(value);
  if(value.length > 10){
    value = value.substring(0, 10);
  }
  return value;
}
function isValidDateText(value) {
  return !!value && value.length == 10;
}
function isDeviceServiceType(leixing) {
  return leixing == '保养' || leixing == '水质检测';
}
function getServiceGroupKey(startDate, endDate) {
  return startDate + '|' + endDate;
}
function getDeviceServiceRange(shebeiModel) {
  var shebeiFuwuKSSJ = getDateText(shebeiModel.FuwuKSSJ);
  var shebeiFuwuJSSJ = getDateText(shebeiModel.FuwuJSSJ);
  if(!isValidDateText(shebeiFuwuKSSJ) || !isValidDateText(shebeiFuwuJSSJ) || shebeiFuwuKSSJ >= shebeiFuwuJSSJ){
    return {
      FuwuKSSJ : FuwuKSSJ,
      FuwuJSSJ : FuwuJSSJ,
      IsUseKehuRange : true
    };
  }
  return {
    FuwuKSSJ : shebeiFuwuKSSJ,
    FuwuJSSJ : shebeiFuwuJSSJ,
    IsUseKehuRange : false
  };
}
function addDeviceToServiceGroups(serviceGroups, shebeiModel) {
  var range = getDeviceServiceRange(shebeiModel);
  var groupKey = getServiceGroupKey(range.FuwuKSSJ, range.FuwuJSSJ) + '|' + String(shebeiModel.DingdanID||'');
  var group = serviceGroups.find(d => d.Key == groupKey);
  if(!group){
    group = {
      Key : groupKey,
      FuwuKSSJ : range.FuwuKSSJ,
      FuwuJSSJ : range.FuwuJSSJ,
      Devices : [],
      FallbackDeviceCount : 0,
      OrderId: shebeiModel.DingdanID, OrderNo: shebeiModel.DingdanBH
    };
    serviceGroups.push(group);
  }
  if(range.IsUseKehuRange){
    group.FallbackDeviceCount++;
  }
  group.Devices.push(shebeiModel);
}
function pushNeedAddShouhouDD(rowModel, serviceGroup) {
  needAddShouhouDD.push({
    FormEngineKey : 'Diy_ShouhouDD',
    _ServiceGroupKey : serviceGroup.Key,
    _ServiceGroup : serviceGroup,
    _RowModel : Object.assign({},rowModel,serviceGroup.OrderId?{DingdanID:serviceGroup.OrderId,DingdanBH:serviceGroup.OrderNo}:{}),
  });
}
function getNeedAddRowForBatch(item) {
  var row = {
    FormEngineKey : item.FormEngineKey,
    _RowModel : item._RowModel,
  };
  if(item.Id){
    row.Id = item.Id;
  }
  return row;
}
var allSheBeiResult={Code:1,Data:devices};
var defaultServiceGroup = {
  Key : getServiceGroupKey(FuwuKSSJ, FuwuJSSJ),
  FuwuKSSJ : FuwuKSSJ,
  FuwuJSSJ : FuwuJSSJ,
  Devices : allSheBeiResult.Data,
  FallbackDeviceCount : 0
};
var deviceServiceGroups = [];
for(var i = 0; i < allSheBeiResult.Data.length; i++){
  addDeviceToServiceGroups(deviceServiceGroups, allSheBeiResult.Data[i]);
}
if(deviceServiceGroups.length == 0){
  deviceServiceGroups.push(defaultServiceGroup);
}
debug.DeviceServiceGroups = deviceServiceGroups.map(d => {
  return {
    Key : d.Key,
    FuwuKSSJ : d.FuwuKSSJ,
    FuwuJSSJ : d.FuwuJSSJ,
    DeviceCount : d.Devices.length,
    FallbackDeviceCount : d.FallbackDeviceCount
  };
});
var baoyangBZ = (contact.BaoyangBZ || kehuModel.BaoyangBZ);
if(baoyangBZ){
  baoyangBZ = '*注意事项：' + baoyangBZ;
}
var danganCXZYSX = (contact.DanganCXZYSX || kehuModel.DanganCXZYSX || '')
if(danganCXZYSX){
  danganCXZYSX = '*注意事项：' + danganCXZYSX;
}
var huifangZYSX = (contact.HuifangZYSX || kehuModel.HuifangZYSX || '')
if(huifangZYSX){
  huifangZYSX = '*注意事项：' + huifangZYSX;
}
var shuizhiJCZYSX = (contact.ShuizhiJCZYSX || kehuModel.ShuizhiJCZYSX || '')
if(shuizhiJCZYSX){
  shuizhiJCZYSX = '*注意事项：' + shuizhiJCZYSX;
}
var shoukuanZYSX = (contact.ShoukuanZYSX || kehuModel.ShoukuanZYSX || '')
if(shoukuanZYSX){
  shoukuanZYSX = '*注意事项：' + shoukuanZYSX;
}

//保养周期 BaoyangZQ 、档案呈现周期 DanganCXZQ 、回访周期 HuifangZQ 、水质检测周期 ShuizhiJCZQ 、 服务开始时间  FuwuKSSJ 、服务结束时间 FuwuJSSJ
var neeForData = [{ Key : 'BaoyangZQ', Value : '2', Name : '保养', ZhuyiSX : baoyangBZ }
                  ,{ Key : 'DanganCXZQ', Value : '6', Name : '档案呈现', ZhuyiSX : danganCXZYSX }
                  ,{ Key : 'HuifangZQ', Value : '7', Name : '回访', ZhuyiSX : huifangZYSX }
                  ,{ Key : 'ShuizhiJCZQ', Value : '8', Name : '水质检测', ZhuyiSX : shuizhiJCZYSX }
                  ,{ Key : 'ShoukuanZQ', Value : '10', Name : '收款', ZhuyiSX : shoukuanZYSX }
                  ];
for(var i = 0; i < neeForData.length; i++){
  var item = neeForData[i];
  var zhouqiValue = Number(kehuModel[item.Key]);
  if(!isFinite(zhouqiValue)||zhouqiValue<=0||zhouqiValue>120)continue;
  if(isDeviceServiceType(item.Name)&&!devices.length)continue;
  var taskServiceGroups = isDeviceServiceType(item.Name) ? deviceServiceGroups : [defaultServiceGroup];
  for(var groupIndex = 0; groupIndex < taskServiceGroups.length; groupIndex++){
    var serviceGroup = taskServiceGroups[groupIndex];
    var currentFuwuKSSJ = serviceGroup.FuwuKSSJ;
    var currentFuwuJSSJ = serviceGroup.FuwuJSSJ;
    var newModel = {...defaultModel};
    newModel.Leixing = item.Name;
    newModel.LeixingZ = item.Value;
    newModel.YujiSHSJ = currentFuwuKSSJ + ' 23:59';
    newModel.Neirong = item.ZhuyiSX;//item.Key == 'BaoyangZQ' ? '' : item.ZhuyiSX;
    // 获取客户列表中的客服、售后人员 2024-07-17加
    if (newModel.Leixing == '收款' || newModel.Leixing == '回访' || newModel.Leixing == '档案呈现') {
      if (contact.ZhuanshuKF || kehuModel.ZhuanshuKF) {
        newModel.ShouhouRY = contact.ZhuanshuKF || kehuModel.ZhuanshuKF
        newModel.ShouhouRYDH = contact.ZhuanshuKFDH || kehuModel.ZhuanshuKFDH
        newModel.ShouhouRYID = contact.ZhuanshuKFID || kehuModel.ZhuanshuKFID
        newModel.ZhipaiSJ = V8.Action.GetDateTimeNow()
      }
    } else {
      // 如果售后客服有数据给服务人员赋值（保养、换滤芯、水质检测）
      if (contact.ShouhouRY || kehuModel.ShouhouRY) {
        newModel.ShouhouRY = contact.ShouhouRY || kehuModel.ShouhouRY
        newModel.ShouhouRYDH = contact.ShouhouRYDH || kehuModel.ShouhouRYDH
        newModel.ShouhouRYID = contact.ShouhouRYID || kehuModel.ShouhouRYID
        newModel.ZhipaiSJ = V8.Action.GetDateTimeNow()
      }
    }
    // 计算第一次收款任务
    if (newModel.Leixing == '收款') {
      orderList.forEach(orderModel => {
        newModel.DingdanBH = orderModel.DingdanBH;
        newModel.DingdanID = orderModel.Id;
        // 计算需要几次收款任务。
        let Index = countOccurrences(currentFuwuKSSJ, currentFuwuJSSJ, kehuModel.ShoukuanZQ);
        debug['countOccurrences_' + i] = Index;
        // 如果是租赁
        if (orderModel.DingdanHZFS == '租赁') {
          // newModel.ShouhouFY = orderModel.DingdanJE/Index ? orderModel.DingdanJE/Index : 0;
          newModel.ShouhouFY = orderModel.DingdanJE ? orderModel.DingdanJE : 0;
        }
        // 如果是买断+包年换芯
        if (orderModel.DingdanHZFS == '买断+包年换芯') {
          newModel.ShouhouFY = orderModel.DingdanJE ? orderModel.DingdanJE : 0;
          pushNeedAddShouhouDD(newModel, serviceGroup);
          // newModel.ShouhouFY = orderModel.HuanxinJE/Index ? orderModel.HuanxinJE/Index : 0;
          newModel.ShouhouFY = orderModel.HuanxinJE ? orderModel.HuanxinJE : 0;
        }
        // 如果是买断
        if (orderModel.DingdanHZFS == '买断') {
          newModel.ShouhouFY = orderModel.DingdanJE ? orderModel.DingdanJE : 0;
        }
        // 如果是包年换芯
        if (orderModel.DingdanHZFS == '包年换芯') {
          // newModel.ShouhouFY = orderModel.HuanxinJE/Index ? orderModel.HuanxinJE/Index : 0;
          newModel.ShouhouFY = orderModel.HuanxinJE ? orderModel.HuanxinJE : 0;
        }
        pushNeedAddShouhouDD(newModel, serviceGroup);
      });
    } else {
      pushNeedAddShouhouDD(newModel, serviceGroup);
    }

    //计算需要生成几个月
    var startTime = new Date(currentFuwuKSSJ);
    var endTime = new Date(currentFuwuJSSJ);
    var tempIndex = 0;
    while (startTime <= endTime) {
      //2025-02-02修改算法：
      startTime = new Date(nextCycleDate(startTime.toISOString().slice(0,10),zhouqiValue)+'T00:00:00Z');
      var newYear = startTime.getFullYear();
      var newMonth = startTime.getMonth() + 1;
      if(startTime > endTime){
        break;
      }
      var lastDay = getLastDayOfMonth(newYear, newMonth);
      newModel.YujiSHSJ = newYear + '-' + ((newMonth) > 9 ? (newMonth) : '0' + (newMonth))
      + '-' + (lastDay > 9 ? lastDay : '0' + lastDay) + ' 23:59';
      //1、如果是收款任务，则需要统计售后费用。
      //2、并且一个订单一个收款任务。
      //3、如果是第一年，取 DingdanJE （订单金额【含首年换芯金额】）。
      //4、如果不是第一年，取【HuanxinJE 换芯金额】，但如果换芯金额为0，第二年开始不生成任务
      //5、如果是收款，还需要额外写的字段： DingdanBH （订单编号）、 DingdanID （订单Id）
      if(newModel.LeixingZ == 10){
        for(var j = 0; j < orderList.length; j++){
          var orderModel = orderList[j];
          // newModel.ShouhouFY = tempIndex == 0 ? orderModel.DingdanJE : orderModel.HuanxinJE;//要区分第一年或非第一年
          newModel.DingdanBH = orderModel.DingdanBH;
          newModel.DingdanID = orderModel.Id;
             // 收款服务人员添加2024-4-16
          if (contact.ZhuanshuKF || kehuModel.ZhuanshuKF) {
            newModel.ShouhouRY = contact.ZhuanshuKF || kehuModel.ZhuanshuKF
            newModel.ShouhouRYDH = contact.ZhuanshuKFDH || kehuModel.ZhuanshuKFDH
            newModel.ShouhouRYID = contact.ZhuanshuKFID || kehuModel.ZhuanshuKFID
            newModel.ZhipaiSJ = V8.Action.GetDateTimeNow()
          }

          // 新的周期性任务生成收款任务业务逻辑（之前的收款任务逻辑作废）： 2024-6-13
        // a、要查询出所有订单，然后循环，因为根据每个订单去生成收款任务。
        // b、每个订单根据【订单合作方式】，如果是租赁：每次都收，从第一个月开始收，根据客户信息里面的【收款周期】、以及【合同开始时间】到【合同结束时间】，收款金额为合同订单里面的【订单金额】，要注意：如果【收款周期】是6个月，每个收款任务的金额是【订单金额/2】，3个月就是【订单金额/4】，并且收款周期只能是【1、2、3、6、12】月。
        // c、如果是【买断+包年换芯】：按周期第一次要生成两笔收款任务，一笔【订单金额】，一笔是【换芯金额】，第二次只生成【换芯金额】，注意换芯金额也有/2、/4的逻辑在里面（订单金额没有这个逻辑）
        // d、如果是【买断】：只会生成一次任务，只收一次钱，收【订单金额】
        // e、如果是【包年换芯】：逻辑同c，取【换芯金额】，跟订单金额无关。
        // 计算需要几次收款任务。
        let Index = countOccurrences(currentFuwuKSSJ, currentFuwuJSSJ, kehuModel.ShoukuanZQ);
        debug['countOccurrences_' + j] = Index;
        // 第一次已经计算过，判断当前的是不是最后一次，不执行
        if ((tempIndex + 1) == Index) continue
         // 如果是租赁
          if (orderModel.DingdanHZFS == '租赁') {
            // newModel.ShouhouFY = orderModel.DingdanJE/Index ? orderModel.DingdanJE/Index : 0;
            newModel.ShouhouFY = orderModel.DingdanJE ? orderModel.DingdanJE : 0;
          }
          // 如果是买断+包年换芯
          if (orderModel.DingdanHZFS == '买断+包年换芯') {
            // newModel.ShouhouFY = orderModel.HuanxinJE/Index ? orderModel.HuanxinJE/Index : 0;
            newModel.ShouhouFY = orderModel.HuanxinJE ? orderModel.HuanxinJE : 0;
          }
          // 如果是买断
          if (orderModel.DingdanHZFS == '买断') {
            if(tempIndex != 0 && orderModel.HuanxinJE == 0){
              continue;
            } else {
              continue
              // newModel.ShouhouFY = orderModel.DingdanJE;
            }
          }
          // 如果是包年换芯
          if (orderModel.DingdanHZFS == '包年换芯') {
            // newModel.ShouhouFY = orderModel.HuanxinJE/Index ? orderModel.HuanxinJE/Index : 0;
            newModel.ShouhouFY = orderModel.HuanxinJE ? orderModel.HuanxinJE : 0;
          }

          pushNeedAddShouhouDD(newModel, serviceGroup);
        }
      }else{
        pushNeedAddShouhouDD(newModel, serviceGroup);
      }
      tempIndex++;
    }
  }
}
//定期换芯任务处理---------START
var DingdanSPIDList = [];
for(var i = 0; i < allSheBeiResult.Data.length; i++){
  DingdanSPIDList.push(allSheBeiResult.Data[i].DingdanSPID);
}

var dingdanSpList=products;
var lvxinList=filters;
var neirongList = [];
debug['lvxinList'] = lvxinList;
for (var groupIndex = 0; groupIndex < deviceServiceGroups.length; groupIndex++) {
  var serviceGroup = deviceServiceGroups[groupIndex];
  for (var i = 0; i < lvxinList.length; i++) {
    var item = lvxinList[i];
    if(item.GenghuanZQ){
      var groupDeviceCount = 0;
      var shebeiModel = null;
      for(var deviceIndex = 0; deviceIndex < serviceGroup.Devices.length; deviceIndex++){
        if(serviceGroup.Devices[deviceIndex].DingdanSPID == item.DingdanSPID){
          groupDeviceCount++;
          if(!shebeiModel){
            shebeiModel = serviceGroup.Devices[deviceIndex];
          }
        }
      }
      if(groupDeviceCount == 0){
        continue;
      }
      var tempFind1 = dingdanSpList.find(d => d.Id == item.DingdanSPID);
      if(!tempFind1){
        continue;//2025-02-25修改为continue，因为会存在错误数据，因为客户设备表存在的DingdanSPID已经被删除了。
      }
      if(!shebeiModel){
        shebeiModel = {};
      }
      //2024-11-01: 这里的判断一定要跟下面的【SIGN-1】相同
      var neirongName = item.LvxinMC + '-' + item.LvxinXH + '-' + (item.Paixu || 0) + '级';
      var neiRong = neirongList.find(d => d.Name == neirongName && d.GenghuanZQ == item.GenghuanZQ && d._ServiceGroupKey == serviceGroup.Key);
      if(neiRong){
        neiRong.Count = neiRong.Count + groupDeviceCount;
      }else{
        neirongList.push({
          //SIGN-1
          //Name : shebeiModel.ShangpinMC + '-' + shebeiModel.ShebeiXH + '-' + item.LvxinMC + '-' + item.LvxinXH + '-' + (item.Paixu || 0) + '级',//设备名称+设备型号+滤芯名称+滤芯型号+滤芯级数
          Name : neirongName,//滤芯名称+滤芯型号+滤芯级数
          LvxinMC : item.LvxinMC,
          LvxinXH : item.LvxinXH,
          ShebeiMC : shebeiModel.ShangpinMC,
          ShebeiXH : shebeiModel.ShebeiXH,
          ShebeiID : shebeiModel.ShangpinID,
          LvxinID : item.ShangpinID,
          DingdanID : shebeiModel.DingdanID,
          DingdanBH : shebeiModel.DingdanBH,
          Count : groupDeviceCount,
          GenghuanZQ : item.GenghuanZQ,
          _ServiceGroupKey : serviceGroup.Key,
          _ServiceGroup : serviceGroup,
        });
      }
    }
  }
}
//2023-11-11  diy_huanxinlb  滤芯统计
var huanxinlbModel = {
  KehuMC : kehuModel.KehuMC,
  KehuID : kehuModel.Id,
  TenantId : kehuModel.TenantId,
  TenantName : kehuModel.TenantName,
  LvxinMC : '',
  LvxinXH : '',
  ShebeiMC : '',
  ShebeiXH : '',
  YujiFWSJ : '',
  Shuliang : '',
  ShebeiID : '',
  LvxinID: '',
  DingdanID : '',
  DingdanBH : '',
};

var needAddHuanxinlb = [];
var huanxinZYSX = contact.HuanxinZYSX || kehuModel.HuanxinZYSX || '';
if(huanxinZYSX){
  huanxinZYSX = '*注意事项：' + huanxinZYSX;
}
var huanxinZhuyiAddedMap = {};
for(var i = 0; i < neirongList.length; i++){
  var item = neirongList[i];
  if(!item.GenghuanZQ){
    continue;
  }
  var serviceGroup = item._ServiceGroup || defaultServiceGroup;
  var zhouqiValue = Number(item.GenghuanZQ);
  if(!Number.isInteger(zhouqiValue)||zhouqiValue<=0||zhouqiValue>120)continue;
  var newModel = {...defaultModel};
  newModel.Leixing = '换芯';
  newModel.LeixingZ = 3;
  newModel.ShouhouRY = contact.ShouhouRY || kehuModel.ShouhouRY
  newModel.ShouhouRYDH = contact.ShouhouRYDH || kehuModel.ShouhouRYDH
  newModel.ShouhouRYID = contact.ShouhouRYID || kehuModel.ShouhouRYID
  newModel.ZhipaiSJ = V8.Action.GetDateTimeNow();
  newModel.Neirong = (!huanxinZhuyiAddedMap[serviceGroup.Key] ? (huanxinZYSX + '\n') : '') + item.Name + ' * ' + item.Count;// + ' - ' + item.GenghuanZQ
  huanxinZhuyiAddedMap[serviceGroup.Key] = true;
  //计算需要生成几个月
  // zhy将日期增加指定月数，保留月末逻辑（例如：1月31日 + 1月 -> 2月的最后一天）,主要是解决DateAdd函数错误的问题
  function addMonths(date, months) {
    var d = new Date(date);
    var day = d.getDate();
    d.setMonth(d.getMonth() + months);
    // 如果目标月没有原来的日期（如 31 -> 30/29/28），Date 会自动溢出到下个月，
    // 通过判断日期是否变化来修正为目标月的最后一天
    if (d.getDate() !== day) {
      d.setDate(0);
    }
    return d;
  };
  var startTime = new Date(serviceGroup.FuwuKSSJ);
  var endTime = new Date(serviceGroup.FuwuJSSJ);
  while (startTime <= endTime)
  {
    //2025-02-02修改算法：
    /*
    var newMonth = (startTime.getMonth() + 1) + zhouqiValue;
    var newYear = startTime.getFullYear();
    if(newMonth > 24){
      newMonth -= 24;
      newYear = newYear + 2;
    }else if(newMonth > 12){
      newMonth -= 12;
      newYear++;
    }
    startTime.setMonth(newMonth - 1);
    startTime.setFullYear(newYear);
    */
    //2025-02-02修改算法：
    //将DateAdd换成addMonths自定义函数，因为DateAdd中写了if (result.getMonth() === month - number && result.getMonth() !== 11) {
      // result.setFullYear(year + 1);
      // }，对于 number = 24（或任何 12 的倍数），该判断成立，额外把年份减错，导致 +24 变成 +12（等同只加一年的偏差）
    // startTime = new Date(DateAdd(startTime, 'M', zhouqiValue, 'yyyy-MM-dd'));
    startTime = new Date(addMonths(startTime, zhouqiValue));
    var newYear = startTime.getFullYear();
    var newMonth = startTime.getMonth() + 1;

    if(startTime > endTime){
      break;
    }
    var lastDay = getLastDayOfMonth(newYear, newMonth);
    newModel.YujiSHSJ = newYear + '-' + ((newMonth) > 9 ? (newMonth) : '0' + (newMonth)) + '-'
    + (lastDay > 9 ? lastDay : '0' + lastDay) + ' 23:59';

    pushNeedAddShouhouDD(newModel, serviceGroup);
    //2023-11-11 滤芯统计
    var newHuanxinlbModel = {...huanxinlbModel};
    newHuanxinlbModel.YujiFWSJ = newModel.YujiSHSJ;
    newHuanxinlbModel.Shuliang = item.Count;
    newHuanxinlbModel.LvxinMC = item.LvxinMC;
    newHuanxinlbModel.LvxinXH = item.LvxinXH;
    newHuanxinlbModel.ShebeiMC = item.ShebeiMC;
    newHuanxinlbModel.ShebeiXH = item.ShebeiXH;
    newHuanxinlbModel.ShebeiID = item.ShebeiID;
    newHuanxinlbModel.LvxinID = item.LvxinID;
    newHuanxinlbModel.DingdanID = item.DingdanID;
    newHuanxinlbModel.DingdanBH = item.DingdanBH;
    needAddHuanxinlb.push({
      FormEngineKey : 'diy_huanxinlb',
      _RowModel : newHuanxinlbModel,
    });
  }
}
//定期换芯任务处理---------END
// 续签周期任务严格限定在合同实际服务区间；月末排程不能越过合同到期日。
{
  needAddShouhouDD=needAddShouhouDD.filter(function(t){var g=t._ServiceGroup||{},d=String(t._RowModel&&t._RowModel.YujiSHSJ||'').slice(0,10);return d>=String(g.FuwuKSSJ||FuwuKSSJ).slice(0,10)&&d<=String(g.FuwuJSSJ||FuwuJSSJ).slice(0,10);});
  needAddHuanxinlb=needAddHuanxinlb.filter(function(t){var d=String(t._RowModel&&t._RowModel.YujiFWSJ||'').slice(0,10);return d>=String(FuwuKSSJ).slice(0,10)&&d<=String(FuwuJSSJ).slice(0,10);});
}
//循环月份进行任务合并
var allMonth = [];
//取出来所有相同的月份+服务批次
for(var i = 0; i < needAddShouhouDD.length; i++){
  var item = needAddShouhouDD[i];
  var mergeKey = item._RowModel.YujiSHSJ + '||' + (item._ServiceGroupKey || defaultServiceGroup.Key);
  if(!(allMonth.indexOf(mergeKey) > -1)){
    allMonth.push(mergeKey);
  }
}

var realNeedAddShouhouDD = [];
for(var i = 0; i < allMonth.length; i++){
  var mergeKeyArr = allMonth[i].split('||');
  var yujiSHSJ = mergeKeyArr[0];
  var serviceGroupKey = mergeKeyArr[1] || defaultServiceGroup.Key;
  //只有保养和换芯才进行合并
  var yujiSHSJList = needAddShouhouDD.filter(d => d._RowModel.YujiSHSJ == yujiSHSJ && (d._ServiceGroupKey || defaultServiceGroup.Key) == serviceGroupKey && (d._RowModel.Leixing == '换芯' || d._RowModel.Leixing == '保养'));
  var needPushModel = {};
  for(var j = 0; j < yujiSHSJList.length; j++){
    if(j == 0){//|| Leixing = '换芯'
      needPushModel = yujiSHSJList[j];
    }else{
      //如果售后类型不为空
      if(!needPushModel._RowModel.ShouhouLX){
        if(needPushModel._RowModel.Leixing != yujiSHSJList[j]._RowModel.Leixing){
          needPushModel._RowModel.ShouhouLX = needPushModel._RowModel.Leixing + '+' + yujiSHSJList[j]._RowModel.Leixing;
        }
      }else{
        if(
          !(needPushModel._RowModel.ShouhouLX.indexOf(yujiSHSJList[j]._RowModel.Leixing + '+') > -1
          || needPushModel._RowModel.ShouhouLX.indexOf('+' + yujiSHSJList[j]._RowModel.Leixing) > -1)
          ){
            needPushModel._RowModel.ShouhouLX += '+' + yujiSHSJList[j]._RowModel.Leixing;
          }
      }
      if(yujiSHSJList[j]._RowModel.Neirong){
        if(!needPushModel._RowModel.Neirong){
          needPushModel._RowModel.Neirong = '';//kehuModel.BaoyangBZ;
        }
        needPushModel._RowModel.Neirong += (needPushModel._RowModel.Neirong ? '\n' : '') + yujiSHSJList[j]._RowModel.Neirong;
      }
    }
  }
  if(needPushModel._RowModel && needPushModel._RowModel.ShouhouLX){
    needPushModel._RowModel.Leixing = '换芯+保养';//'其它';
    needPushModel._RowModel.LeixingZ = 11;//9;
  }
  needPushModel.Id = System.Guid.NewGuid();
  //所属片区同步
  needPushModel.SuoshuPQ = kehuModel.SuoshuPQ;
  needPushModel.SuoshuPQID = kehuModel.SuoshuPQID;
  needPushModel.SuoshuPQPX = kehuModel.SuoshuPQPX;
  realNeedAddShouhouDD.push(needPushModel);

  //非保养和换芯，都不合并
  var yujiSHSJList2 = needAddShouhouDD.filter(d => d._RowModel.YujiSHSJ == yujiSHSJ && (d._ServiceGroupKey || defaultServiceGroup.Key) == serviceGroupKey && d._RowModel.Leixing != '换芯' && d._RowModel.Leixing != '保养'
  && d._RowModel.ShouhouLX != '换芯+保养'
  && d._RowModel.ShouhouLX != '保养+换芯');
  for(var j = 0; j < yujiSHSJList2.length; j++){
    var tempModel = yujiSHSJList2[j];
    tempModel.Id = System.Guid.NewGuid();
    tempModel.TenantId = kehuModel.TenantId;
    tempModel.TenantName = kehuModel.TenantName;
    tempModel.KehuGLZH = kehuModel.KehuGLZH;
    //所属片区同步
    tempModel.SuoshuPQ = kehuModel.SuoshuPQ;
    tempModel.SuoshuPQID = kehuModel.SuoshuPQID;
    tempModel.SuoshuPQPX = kehuModel.SuoshuPQPX;
    realNeedAddShouhouDD.push(tempModel);
  }
}
//2023-11-03 保养和换芯，取所有设备插入到 diy_shouhousp 售后商品列表
var needAddShouhouSP = [];
//特别注意：循环内部在realNeedAddShouhouDD.push，下面不能使用 j < realNeedAddShouhouDD.length，否则会死循环。
var realNeedAddShouhouDDLength = realNeedAddShouhouDD.length;
//return realNeedAddShouhouDD;
for(var j = 0; j < realNeedAddShouhouDDLength; j++){
  var newShouHouDDModel = realNeedAddShouhouDD[j];
  if(newShouHouDDModel._RowModel &&
    (newShouHouDDModel._RowModel.Leixing == '换芯'
    || newShouHouDDModel._RowModel.Leixing == '保养'
    || newShouHouDDModel._RowModel.ShouhouLX == '换芯+保养'
    || newShouHouDDModel._RowModel.ShouhouLX == '保养+换芯'
    || newShouHouDDModel._RowModel.Leixing == '水质检测')
    ){
    var shouhouShebeiList = (newShouHouDDModel._ServiceGroup && newShouHouDDModel._ServiceGroup.Devices) ? newShouHouDDModel._ServiceGroup.Devices : allSheBeiResult.Data;
    for(var i = 0; i < shouhouShebeiList.length; i++){
      var shebeiModel = shouhouShebeiList[i];
      // 通过DingdanID查询内容列表里面所有设备的换芯Name
      var neirong = neirongList.filter(d => d.DingdanID == shebeiModel.DingdanID && (d._ServiceGroupKey || defaultServiceGroup.Key) == (newShouHouDDModel._ServiceGroupKey || defaultServiceGroup.Key)).map(item => item.Name).join('\n');
      //realNeedAddShouhouDD.push({
      needAddShouhouSP.push({
        FormEngineKey : 'diy_shouhousp',
        _RowModel : {
          KehuSBID : shebeiModel.Id,
          ShebeiMC : shebeiModel.ShangpinMC,
          ShebeiXH : shebeiModel.ShebeiXH,
          ShebeiBH : shebeiModel.ShebeiBH,
          AnzhuangWZ : shebeiModel.AnzhuangWZ,
          ShouhouDDID : newShouHouDDModel.Id,
          DingdanSPID : shebeiModel.DingdanSPID,
          TenantId : kehuModel.TenantId,
          TenantName : kehuModel.TenantName,
          KehuGLZH : kehuModel.KehuGLZH,
          ShebeiHCNR : neirong,
          DingdanID : shebeiModel.DingdanID,
          DingdanBH : shebeiModel.DingdanBH,
          XianchangZP : shebeiModel.XianchangZP,//初始照片
          // ZhengmianZP : '',//初始照片
          // farZP : '',//初始照片
          // LvxinZP : '',//初始照片
          // GuanluZP : '',//初始照片
          // MingpaiCSZP : '',//初始照片
          // TiaoxingMZP : '',//初始照片
          // JixieBHZP : '',//初始照片
          ShebeiPX : shebeiModel.Paixu, //设备排序  --by anderson 2025-07-07
        }
      });
    }
  }
}
if(scopedRenewalOrder){
  realNeedAddShouhouDD=realNeedAddShouhouDD.filter(function(t){return !t._RowModel || Number(t._RowModel.LeixingZ)!==10;});
  var amount=Number(order.DingdanJE||0),cents=Math.round(amount*100),cycle=Number(kehuModel.ShoukuanZQ||0);
  if(amount>0&&cycle>0){
    if(!isFinite(amount)||!Number.isSafeInteger(cents)||cycle%1!==0||cycle>120)return {Code:0,Msg:'续签收款金额或周期超出有效范围'};
    var dates=[],cursor=String(FuwuKSSJ).slice(0,10),until=String(FuwuJSSJ).slice(0,10);
    for(var bill=0;cursor<=until&&bill<121;bill++){
      dates.push(cursor);var cd=new Date(cursor+'T00:00:00Z'),dd=cd.getUTCDate();cd.setUTCDate(1);cd.setUTCMonth(cd.getUTCMonth()+cycle);var last=new Date(Date.UTC(cd.getUTCFullYear(),cd.getUTCMonth()+1,0)).getUTCDate();cd.setUTCDate(Math.min(dd,last));cursor=cd.toISOString().slice(0,10);
    }
    for(var bill=0;bill<dates.length;bill++){
      var part=bill===dates.length-1?cents-Math.floor(cents/dates.length)*(dates.length-1):Math.floor(cents/dates.length);
      var model=Object.assign({},defaultModel,{DingdanID:scopedRenewalOrder.Id,DingdanBH:scopedRenewalOrder.DingdanBH,Leixing:'收款',LeixingZ:10,YujiSHSJ:dates[bill]+' 23:59',ShouhouFY:part/100});
      realNeedAddShouhouDD.push({FormEngineKey:'Diy_ShouhouDD',Id:System.Guid.NewGuid(),_RowModel:model});
    }
  }
}

// 计划开始时间为第一个月的时候不需要保养和档案呈现
var arr = realNeedAddShouhouDD.filter(item => {
  var itemFuwuKSSJ = (item._ServiceGroup && item._ServiceGroup.FuwuKSSJ) || FuwuKSSJ;
  if ((item._RowModel && item._RowModel.YujiSHSJ == (itemFuwuKSSJ + ' 23:59')) || item.YujiSHSJ == (itemFuwuKSSJ + ' 23:59')) {
    return (item._RowModel.Leixing != '保养' && item._RowModel.Leixing != '档案呈现')
  }
  return item
})
arr=arr.filter(function(t){return t.FormEngineKey&&t._RowModel;}).map(getNeedAddRowForBatch);
var taskIds={};arr.forEach(function(t){taskIds[String(t.Id)]=true;});
needAddShouhouSP=needAddShouhouSP.filter(function(t){return taskIds[String(t._RowModel.ShouhouDDID)];});
return {Code:1,Data:{Tasks:arr,Filters:needAddHuanxinlb,Children:needAddShouhouSP}};



}
