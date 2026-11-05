/*
 * V8 ApiEngine
 * ApiEngineKey: official_marketplace_app_open
 * Version: v1.1.0
 * Function:
 * - 匿名登记应用浏览次数并返回已保存的预览入口；固定计数列原子增加与同事务回读，不改变应用更新时间和版本。
 */

function text(value) { return value === null || value === undefined ? "" : String(value); }

function publicUrl(publishPath, previewUrl) {
  var storedPreview = text(previewUrl).trim();
  if (/^https?:\/\//i.test(storedPreview)) return storedPreview;

  var value = text(publishPath).trim() || storedPreview;
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;

  var server = text(V8.SysConfig && V8.SysConfig.FileServer).replace(/\/+$/, "");
  if (!server) return value;

  var normalized = value.replace(/^\/+/, "");
  var tenant = text(V8.OsClient).trim().toLowerCase();
  if (tenant && normalized.toLowerCase().indexOf(tenant + "/") !== 0) {
    normalized = tenant + "/" + normalized;
  }
  return server + "/" + normalized;
}

var appId = text(V8.Param.Id || V8.Param.AppId);
var appKey = text(V8.Param.AppKey);
var where = appId ? [["Id", "=", appId]] : [["AppKey", "=", appKey]];
var result = V8.FormEngine.GetFormData("sys_microistore", { _Where: where });
if (!result || result.Code !== 1 || !result.Data) return { Code: 2, Data: null, Msg: "应用不存在" };

var app = result.Data;
// FormEngine 更新会无条件推进审计 UpdateTime，不能把浏览当作应用内容修改。
// 固定表/列的参数化原子计数同时避免并发浏览的读后覆盖，仍使用当前事务。
var changed = V8.DbTrans.FromSql("UPDATE sys_microistore SET ViewCount=COALESCE(ViewCount,0)+1 WHERE Id=@p0")
  .AddInParameter("@p0", app.Id).ExecuteNonQuery();
if (Number(changed) !== 1) return { Code: 0, Msg: "浏览统计写入失败" };
var counted = V8.DbTrans.FromSql("SELECT ViewCount, InstallCount FROM sys_microistore WHERE Id=@p0")
  .AddInParameter("@p0", app.Id).First();
if (!counted) return { Code: 0, Msg: "浏览统计回读失败" };
var count = parseInt(counted.ViewCount || 0);

return {
  Code: 1,
  Data: {
    Id: app.Id,
    AppKey: text(app.AppKey || app.AppId),
    Name: text(app.AppName || app.Name),
    PreviewUrl: publicUrl(app.PublicPublishPath, app.PreviewUrl),
    ViewCount: count,
    InstallCount: parseInt(counted.InstallCount || 0)
  },
  Msg: "成功"
};

