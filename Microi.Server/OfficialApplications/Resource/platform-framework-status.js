/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 所属官方应用：系统设置。租户扩展只改独立 CreateIfMissing Hook；本文件归官方 Managed。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-framework-status
 * Version: v1.0.3
 * Function:
 * - 可信状态布局与受限provider快照；主租户管理员读取统一后台Mongo最新值和有界历史，目录128项兼容多设备与租户扩展，快照48项与CAS不变。
 */

var actorResult=V8.Method.ManageFrameworkStatus({Action:'Actor'});
if(!actorResult||actorResult.Code!==1)return actorResult||{Code:0,Msg:'状态身份校验不可用'};
var actor=actorResult.Data,p=V8.Param||{},action=String(p.Action||'Bootstrap');
if(['Bootstrap','Snapshot','Latest','History','Catalog','GetConfig','SaveConfig'].indexOf(action)<0)return {Code:0,Msg:'状态动作不受支持'};
// 身份、服务器路径与provider执行键从不由前端选择。
if(p.OwnerId!==undefined||p.Tenant!==undefined||p.NodeId!==undefined||p.nodeId!==undefined||p.ProviderApiEngine!==undefined||p.Sql!==undefined||p.Url!==undefined)return {Code:0,Msg:'状态参数不受支持'};
function fail(reason){return {Code:0,Msg:'运行状态暂不可用，请稍后重试',Data:{Reason:reason}};}
function native(args){return V8.Method.ManageFrameworkStatus(args);}
// 最新原始值/历史只读Mongo已提交样本；不经布局/租户Hook、不触发现场采集。原子再次验证主租户管理员及时间/条数上限。
if(action==='History'||action==='Latest'){
 if(actor.Administrator!==true)return {Code:0,Msg:'只有当前主租户管理员可读取资源采样'};
 if(action==='Latest')return native({Action:'TelemetryLatest'});
 return native({Action:'TelemetryHistory',FromUtc:p.FromUtc,ToUtc:p.ToUtc,Take:p.Take});
}
var nodeCatalog=native({Action:'Catalog'});
nodeCatalog=nodeCatalog?JSON.parse(JSON.stringify(nodeCatalog)):null;
if(!nodeCatalog||nodeCatalog.Code!==1||!nodeCatalog.Data||!Array.isArray(nodeCatalog.Data.MetricIds))return fail('StatusCollectorRegistryUnavailable');
var catalog=V8.ApiEngine.Run('platform-framework-status-custom-hook',{Stage:'Catalog'});
catalog=catalog?JSON.parse(JSON.stringify(catalog)):null;
if(!catalog||catalog.Code!==1||!catalog.Data||!Array.isArray(catalog.Data.Providers))return fail('StatusProviderRegistryUnavailable');
var providerIds=['platform.node','platform.native','platform.comfy'],metricIds=nodeCatalog.Data.MetricIds.slice(),providers=[],providerMetricIds={
 'platform.node':metricIds.filter(function(id){return id.indexOf('native.')!==0&&id.indexOf('comfy.')!==0;}),
 'platform.native':['native.pending','native.running'],'platform.comfy':['comfy.running','comfy.pending']};
if(catalog.Data.Providers.length>8)return fail('StatusProviderRegistryInvalid');
for(var i=0;i<catalog.Data.Providers.length;i++){
 var provider=catalog.Data.Providers[i];
 if(!provider||typeof provider.Id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(provider.Id)||providerIds.indexOf(provider.Id)>=0||typeof provider.EngineKey!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(provider.EngineKey)||!Array.isArray(provider.Metrics)||provider.Metrics.length>24)return fail('StatusProviderRegistryInvalid');
 providerIds.push(provider.Id);providers.push(provider);providerMetricIds[provider.Id]=[];
 for(var j=0;j<provider.Metrics.length;j++){
  var descriptor=provider.Metrics[j],id=descriptor&&descriptor.id;
  if(typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(id)||metricIds.indexOf(id)>=0||typeof descriptor.label!=='string'||descriptor.label.length<1||descriptor.label.length>48||['percent','bytes','count','celsius'].indexOf(descriptor.unit)<0||['host','container','service'].indexOf(descriptor.sourceScope)<0)return fail('StatusProviderRegistryInvalid');metricIds.push(id);providerMetricIds[provider.Id].push(id);
 }
}
// 目录同时登记内置可选设备和租户业务指标；实际快照仍由原子严格限制48项，不能因未选设备挤掉扩展目录。
if(metricIds.length>128)return fail('StatusProviderRegistryInvalid');
if(action==='Catalog'){
 if(actor.Administrator!==true)return {Code:0,Msg:'只有当前租户管理员可读取状态布局目录'};
 return {Code:1,Data:{Key:'Framework.StatusWidgets.v1',Providers:providerIds.map(function(id){return {Id:id,MetricIds:providerMetricIds[id].slice()};}),ClientSchemaExecutable:false,PersonalPreferencesSupported:false}};
}
// 沿用平台已选定的有效系统配置记录；多条启用配置是合法旧场景，不另造唯一约束。
var configId=V8.SysConfig&&String(V8.SysConfig.Id||'');
if(!configId||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(configId))return fail('TrustedStatusConfigRecordRequired');
var settings=V8.Db.FromSql('SELECT Id,FrameworkStatusWidgets FROM sys_config WHERE Id=@configId AND IsEnable=1 AND (IsDeleted IS NULL OR IsDeleted=0)').AddInParameter('@configId',configId).ToArray();
if(!settings||settings.length!==1)return fail('EffectiveStatusConfigurationUnavailable');
var record=settings[0],raw=record.FrameworkStatusWidgets===null?null:String(record.FrameworkStatusWidgets);
var parsed=native({Action:'ReadEnvelope',Raw:raw,ProviderIds:providerIds,MetricIds:metricIds});
if(!parsed||parsed.Code!==1)return fail('StoredStatusConfigurationInvalid');
var envelope=JSON.parse(JSON.stringify(parsed.Data)),config=envelope.config;
var boundHash=native({Action:'ConfigHash',RecordId:String(record.Id),Raw:raw});if(!boundHash||boundHash.Code!==1)return fail('StatusConfigHashUnavailable');envelope.hash=boundHash.Data;
function bindingsValid(c){
 if(!c||!Array.isArray(c.widgets))return false;
 for(var a=0;a<c.widgets.length;a++){var widget=c.widgets[a],allowed=providerMetricIds[widget.providerId];if(!allowed)return false;for(var b=0;b<widget.metricIds.length;b++)if(allowed.indexOf(widget.metricIds[b])<0)return false;}
 return true;
}
if(!bindingsValid(config))return fail('StoredStatusProviderBindingInvalid');
function configResponse(){return {Key:'Framework.StatusWidgets.v1',Revision:envelope.revision,Hash:envelope.hash,Source:envelope.source,Config:config,CanConfigure:actor.Administrator===true,PersonalPreferencesSupported:false};}
if(action==='GetConfig')return {Code:1,Data:configResponse()};
if(action==='SaveConfig'){
 if(actor.Administrator!==true)return {Code:0,Msg:'只有当前租户管理员可修改状态布局'};
 // 真实HTTP上下文防止GET被写动作参数升级；MCP需走正常POST调用，不信_Param方法标记。
 if(!V8.HttpContext||!V8.HttpContext.Request||String(V8.HttpContext.Request.Method)!=='POST')return fail('StatusConfigPostRequired');
 if(p.Key!=='Framework.StatusWidgets.v1'||!Number.isSafeInteger(p.ExpectedRevision)||p.ExpectedRevision<0||typeof p.ExpectedHash!=='string'||!/^[a-f0-9]{64}$/.test(p.ExpectedHash))return fail('StatusConfigCasRequired');
 if(p.ExpectedRevision!==Number(envelope.revision)||p.ExpectedHash!==String(envelope.hash))return fail('StatusConfigConflict');
 if(Number(envelope.revision)>=9007199254740990)return fail('StatusConfigRevisionExhausted');
 var validated=native({Action:'ValidateConfig',Config:p.Config,ProviderIds:providerIds,MetricIds:metricIds});
 if(!validated||validated.Code!==1)return fail('StatusConfigInvalid');
 validated=JSON.parse(JSON.stringify(validated));if(!bindingsValid(validated.Data.Config))return fail('StatusConfigProviderBindingInvalid');
 var next=JSON.stringify({revision:Number(envelope.revision)+1,config:validated.Data.Config});
 // 原子条件写只更新拥有的这一字段。revision每次+1，使两个并发合法保存只能一个成功。
 var changed=V8.DbTrans.FromSql('UPDATE sys_config SET FrameworkStatusWidgets=@next WHERE Id=@id AND IsEnable=1 AND (IsDeleted IS NULL OR IsDeleted=0) AND ((FrameworkStatusWidgets IS NULL AND @before IS NULL) OR FrameworkStatusWidgets=@before)')
  .AddInParameter('@next',next).AddInParameter('@id',String(record.Id)).AddInParameter('@before',raw).ExecuteNonQuery();
 if(Number(changed)!==1)return fail('StatusConfigConflict');
 var after=V8.DbTrans.FromSql('SELECT FrameworkStatusWidgets FROM sys_config WHERE Id=@id').AddInParameter('@id',String(record.Id)).First();
 if(!after||String(after.FrameworkStatusWidgets)!==next)return fail('StatusConfigWriteUnconfirmed');
 var nextHash=native({Action:'ConfigHash',RecordId:String(record.Id),Raw:next});if(!nextHash||nextHash.Code!==1)return fail('StatusConfigWriteUnconfirmed');
 return {Code:1,Data:{Key:'Framework.StatusWidgets.v1',Saved:true,Revision:Number(envelope.revision)+1,Hash:nextHash.Data,Config:validated.Data.Config}};
}
if(action==='Bootstrap')return {Code:1,Data:{Protocol:'FrameworkStatusBootstrap/1',Config:configResponse(),Transport:{Preferred:'ws',HubPath:'/api-engine-socket',ApiEngineKey:'platform-framework-status-live',Method:'Invoke',SnapshotIntervalMs:15000,HttpFallbackIntervalMs:15000,Mode:'PeriodicSnapshot'},Supported:true}};
if(config.enabled!==true||config.widgets.length===0)return {Code:1,Data:{Disabled:true,ConfigRevision:envelope.revision,ConfigHash:envelope.hash}};
var node=native({Action:'Node'});if(!node||node.Code!==1)return fail('StatusCollectorUnavailable');
// CLR JObject/JArray 在Jint中不是原生Array；只对32KiB安全节点DTO脱离宿主对象后再重排。
var snapshot=JSON.parse(JSON.stringify(node.Data));snapshot.transport='http';
function selectedProvider(id){return config.widgets.some(function(widget){return widget.providerId===id;});}
// 固定原生观察面分别采集：调度Pending不能替代Comfy运行数，更不能替代GPU利用率。
for(var built=0;built<2;built++){
 var builtinId=built===0?'platform.native':'platform.comfy';if(!selectedProvider(builtinId))continue;
 var builtin=native({Action:built===0?'NativeTasks':'Comfy'});builtin=builtin?JSON.parse(JSON.stringify(builtin)):null;
 if(builtin&&builtin.Code===1&&builtin.Data&&Array.isArray(builtin.Data.metrics)){
  for(var bm=0;bm<builtin.Data.metrics.length;bm++){var value=builtin.Data.metrics[bm];if(providerMetricIds[builtinId].indexOf(String(value&&value.id))<0)return fail('StatusProviderProjectionInvalid');snapshot.metrics.push(value);}
 }else{
  var names=built===0?['原生调度待执行','原生调度执行中']:['Comfy实际执行','Comfy内部等待'];
  for(var bi=0;bi<2;bi++)snapshot.metrics.push({id:providerMetricIds[builtinId][bi],label:names[bi],unit:'count',value:null,total:null,status:'unavailable',sourceScope:'service',resourceId:'tenant:'+actor.Tenant,mountPoint:null,observedAtUtc:null});
 }
}
// 扩展只来自服务端Hook目录。固定Snapshot动作与本人scope，前端无法指定任意执行接口。
for(var k=0;k<providers.length;k++){
 var selected=false;for(var z=0;z<config.widgets.length;z++)if(config.widgets[z].providerId===providers[k].Id)selected=true;
 if(!selected)continue;
 var extension=V8.ApiEngine.Run(providers[k].EngineKey,{Action:'Snapshot'});
 extension=extension?JSON.parse(JSON.stringify(extension)):null;
 if(!extension||extension.Code!==1||!extension.Data||!Array.isArray(extension.Data.Metrics)){
  for(var missing=0;missing<providers[k].Metrics.length;missing++){
   var unknown=providers[k].Metrics[missing];snapshot.metrics.push({id:unknown.id,label:unknown.label,unit:unknown.unit,value:null,total:null,status:'unavailable',sourceScope:unknown.sourceScope,resourceId:'tenant:'+actor.Tenant,mountPoint:null,observedAtUtc:null});
  }
  continue;
 }
 if(extension.Data.Metrics.length!==providers[k].Metrics.length)return fail('StatusProviderProjectionInvalid');
 // 扩展字段再经native严格schema验证；失败部分不填0、不降为成功。
 for(var q=0;q<extension.Data.Metrics.length;q++){
  var metric=extension.Data.Metrics[q],definition=null;
  for(var match=0;match<providers[k].Metrics.length;match++)if(providers[k].Metrics[match].id===String(metric&&metric.id))definition=providers[k].Metrics[match];
  if(!definition||metric.label!==definition.label||metric.unit!==definition.unit||metric.sourceScope!==definition.sourceScope)return fail('StatusProviderProjectionInvalid');snapshot.metrics.push(metric);
 }
}
// 最终投影只保留声明可见的指标；空widgets明确隐藏整个状态区域。
var visibleIds=[];for(var w=0;w<config.widgets.length;w++)for(var v=0;v<config.widgets[w].metricIds.length;v++)if(visibleIds.indexOf(config.widgets[w].metricIds[v])<0)visibleIds.push(config.widgets[w].metricIds[v]);
snapshot.metrics=snapshot.metrics.filter(function(m){return visibleIds.indexOf(m.id)>=0;});
snapshot.sections=config.sections.map(function(s){return {id:s.id,label:s.label,metricIds:s.metricIds.filter(function(id){return visibleIds.indexOf(id)>=0&&snapshot.metrics.some(function(m){return m.id===id;});})};});
var safe=native({Action:'ValidateSnapshot',Snapshot:snapshot});if(!safe||safe.Code!==1)return fail('StatusProviderProjectionInvalid');
return {Code:1,Data:{Snapshot:safe.Data,ConfigRevision:envelope.revision,ConfigHash:envelope.hash}};
