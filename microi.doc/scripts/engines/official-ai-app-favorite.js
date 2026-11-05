/*
 * V8 ApiEngine
 * ApiEngineKey: official_ai_app_favorite
 * Version: v1.0.3
 * Function:
 * - 官网已登录用户幂等收藏或取消收藏；固定应用行锁下在同一事务更新收藏与数量；计数不改变应用更新时间或版本，保留状态查询协议。
 */

var CLIENT_KEY = "microi-official-web";

function text(value, fallback) { return value === null || value === undefined ? (fallback || "") : String(value); }
function trim(value) { return text(value).replace(/^\s+|\s+$/g, ""); }
function fail(message) { return { Code: 0, Data: null, Msg: message }; }
function ok(data, message) { return { Code: 1, Data: data || {}, Msg: message || "成功" }; }
function values(input) {
  if (!input) return [];
  if (typeof input === "string") return input.split(",").map(trim).filter(Boolean);
  var result = [];
  try {
    for (var i = 0; i < input.length; i++) {
      var value = trim(input[i]);
      if (value && result.indexOf(value) < 0) result.push(value);
    }
  } catch (error) {}
  return result;
}
function isTrue(value) { return value === true || value === 1 || text(value).toLowerCase() === "true" || text(value) === "1"; }

var currentUserId = trim(V8.CurrentUser && V8.CurrentUser.Id);
if (!currentUserId) return fail("请先登录");

var action = trim(V8.Param.Action || "Status").toLowerCase();
if (action === "status") {
  var appIds = values(V8.Param.AppIds || V8.Param.AppId);
  if (appIds.length > 100) return fail("一次最多查询100个应用");
  if (!appIds.length) return ok({ FavoriteIds: [] });
  var favoriteKeys = [];
  for (var keyIndex = 0; keyIndex < appIds.length; keyIndex++) {
    favoriteKeys.push("OfficialWeb:" + currentUserId + ":" + appIds[keyIndex]);
  }
  var statusResult = V8.FormEngine.GetTableData("app_mic_favorite", {
    _Where: [
      ["ClientKey", "=", CLIENT_KEY],
      ["AND", "ActorKey", "=", currentUserId],
      ["AND", "TargetType", "=", "AiApp"],
      // TargetId 在当前表的 FormEngine count SQL 中会被错误重写为
      // COUNT(A.Id)，从而产生“Invalid use of group function”。唯一幂等键
      // 同时包含当前用户和 AppId，用它筛选既规避错误，也保持租户隔离。
      ["AND", "FavoriteKey", "In", favoriteKeys],
      ["AND", "Status", "=", "Active"]
    ],
    _SelectFields: ["TargetId"],
    _PageIndex: 1,
    _PageSize: 100
  });
  if (!statusResult || statusResult.Code !== 1) return statusResult || fail("收藏状态读取失败");
  var favoriteIds = [];
  var statusRows = statusResult.Data || [];
  for (var s = 0; s < statusRows.length; s++) favoriteIds.push(text(statusRows[s].TargetId));
  return ok({ FavoriteIds: favoriteIds });
}

if (action !== "set") return fail("不支持的操作");
var appId = trim(V8.Param.AppId);
if (!appId || appId.length > 60) return fail("AppId格式不正确");
var desired = isTrue(V8.Param.IsFavorite);
var appResult = V8.FormEngine.GetFormData("sys_microistore", {
  _Where: [["Id", "=", appId]],
  _SelectFields: ["Id", "AppKey", "AppId", "AppName", "Name", "AppDetail", "Description", "ApplicationType", "AppType", "Status", "BuildStatus", "IsApprove"]
});
if (!appResult || appResult.Code !== 1 || !appResult.Data) return fail("应用不存在或已下线");
var app = appResult.Data;
var runtimeType = trim(app.ApplicationType || app.AppType || "Platform");
var packageType = runtimeType === "Platform" || runtimeType === "Regular";
var published = packageType ? Number(app.IsApprove || 0) === 1 : trim(app.Status) === "Published" && trim(app.BuildStatus) === "Success";
if (!published) return fail("应用不存在或已下线");

var favoriteKey = "OfficialWeb:" + currentUserId + ":" + appId;
// 同一应用的收藏增减按应用行锁串行，随后在同一事务中读取自己的收藏写入。
// 计数专用 SQL 不触碰审计时间，避免一次收藏把旧应用推到最近更新首位。
var lockedApp = V8.DbTrans.FromSql("SELECT Id FROM sys_microistore WHERE Id=@p0 FOR UPDATE")
  .AddInParameter("@p0", appId).First();
if (!lockedApp) return fail("应用不存在或已下线");
var existingResult = V8.FormEngine.GetFormData("app_mic_favorite", {
  _Where: [["FavoriteKey", "=", favoriteKey]],
  _SelectFields: ["Id", "Status"]
}, V8.DbTrans);
var existing = existingResult && existingResult.Code === 1 ? existingResult.Data : null;
var saveResult;
if (existing) {
  if (trim(existing.Status) !== (desired ? "Active" : "Removed")) {
    saveResult = V8.FormEngine.UptFormData("app_mic_favorite", {
      Id: existing.Id,
      Status: desired ? "Active" : "Removed",
      FavoriteTime: DateNow("yyyy-MM-dd HH:mm:ss")
    }, V8.DbTrans);
  }
} else if (desired) {
  saveResult = V8.FormEngine.AddFormData("app_mic_favorite", {
    ClientKey: CLIENT_KEY,
    ActorKey: currentUserId,
    TargetType: "AiApp",
    TargetId: appId,
    TargetKey: text(app.AppKey || app.AppId),
    TargetTitle: text(app.AppName || app.Name),
    TargetSummary: text(app.AppDetail || app.Description).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").substring(0, 500),
    TargetAccent: runtimeType,
    FavoriteTime: DateNow("yyyy-MM-dd HH:mm:ss"),
    Status: "Active",
    FavoriteKey: favoriteKey
  }, V8.DbTrans);
  if (!saveResult || saveResult.Code !== 1) {
    var retryResult = V8.FormEngine.GetFormData("app_mic_favorite", { _Where: [["FavoriteKey", "=", favoriteKey]], _SelectFields: ["Id"] }, V8.DbTrans);
    if (!retryResult || retryResult.Code !== 1 || !retryResult.Data) return saveResult || fail("收藏失败");
  }
}
if (saveResult && saveResult.Code !== 1) return saveResult;

var favoriteCount = Number(V8.DbTrans.FromSql(
  "SELECT COUNT(1) FROM app_mic_favorite WHERE ClientKey = @p0 AND TargetType = @p1 AND TargetId = @p2 AND Status = @p3"
).AddInParameter("@p0", CLIENT_KEY)
  .AddInParameter("@p1", "AiApp")
  .AddInParameter("@p2", appId)
  .AddInParameter("@p3", "Active")
  .ToScalar() || 0);
V8.DbTrans.FromSql("UPDATE sys_microistore SET FavoriteCount=@p0 WHERE Id=@p1")
  .AddInParameter("@p0", favoriteCount).AddInParameter("@p1", appId).ExecuteNonQuery();
// 相同状态重放可能是零 changed rows，回读精确值判断成功而非误报失败。
var countedApp = V8.FormEngine.GetFormData("sys_microistore", { Id: appId, _SelectFields: ["Id", "FavoriteCount"] }, V8.DbTrans);
if (!countedApp || countedApp.Code !== 1 || !countedApp.Data || Number(countedApp.Data.FavoriteCount) !== favoriteCount) return fail("收藏数量回读失败");
return ok({ AppId: appId, IsFavorite: desired, FavoriteCount: favoriteCount }, desired ? "收藏成功" : "已取消收藏");


