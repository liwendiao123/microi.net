// MICROI_APIENGINE_CACHE_MULTI_ROUTE_V2
/*
 * V8 Event
 * TableKey: sys_apiengine
 * EventType: SubmitAfterServerV8
 * Version: v2.0.0
 * Function:
 * - 保存后刷新接口引擎 Id、Key、主路由和全部“多路由”缓存。
 * - 多路由使用英文分号分隔；变更或删除时清理全部旧别名。
 * - v3/v6共享Redis时统一写JSON文本，禁止写入System.Dynamic.ExpandoObject。
 */

var formModel = V8.Form || {};
var apiEngineKey = formModel.ApiEngineKey;
var apiEngineId = formModel.Id;
var apiAddress = formModel.ApiAddress;
var apiRoutes = formModel.ApiRoutes;

if((!apiEngineKey || !apiEngineId || typeof apiRoutes === 'undefined') && formModel.Id){
  var latestResult = V8.FormEngine.GetFormData('sys_apiengine', {
    Id: formModel.Id,
    _SelectFields: ['Id', 'ApiEngineKey', 'ApiAddress', 'ApiRoutes', 'IsDeleted']
  });
  if(latestResult && latestResult.Code == 1 && latestResult.Data){
    apiEngineKey = apiEngineKey || latestResult.Data.ApiEngineKey;
    apiEngineId = apiEngineId || latestResult.Data.Id;
    apiAddress = apiAddress || latestResult.Data.ApiAddress;
    if(typeof apiRoutes === 'undefined') apiRoutes = latestResult.Data.ApiRoutes;
    formModel.ApiEngineKey = apiEngineKey;
    formModel.ApiAddress = apiAddress;
    formModel.ApiRoutes = apiRoutes || '';
  }
}

function splitRoutes(value){
  if(!value) return [];
  var seen = {};
  return String(value).split(';').map(function(item){ return item.trim(); }).filter(function(item){
    var lower = item.toLowerCase();
    if(!item || seen[lower]) return false;
    seen[lower] = true;
    return true;
  });
}
function cacheKey(alias){
  return `Microi:${V8.OsClient}:FormData:sys_apiengine:${String(alias).trim().toLowerCase()}`;
}
function aliases(model){
  if(!model) return [];
  return [model.Id, model.ApiEngineKey, model.ApiAddress].concat(splitRoutes(model.ApiRoutes)).filter(function(item){ return !!item; });
}
aliases(V8.OldForm).forEach(function(alias){ V8.Cache.Remove(cacheKey(alias)); });
aliases(formModel).forEach(function(alias){ V8.Cache.Remove(cacheKey(alias)); });

if(!formModel.IsDeleted){
  var cacheJson = JSON.stringify(formModel);
  aliases(formModel).forEach(function(alias){ V8.Cache.Set(cacheKey(alias), cacheJson); });
}
