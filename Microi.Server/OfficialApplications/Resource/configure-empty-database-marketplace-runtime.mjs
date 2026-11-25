export function buildEmptyDatabaseMarketplaceSql(packageModel, compress, sha256) {
  var key = "microi-platform-service";
  var matches = (packageModel.ApplicationBundles || []).filter(function (bundle) {
    return bundle.Application && bundle.Application.AppKey === key;
  });
  if (matches.length !== 1) throw new Error("官方商城包缺少唯一的平台运行时。");
  var bundle = matches[0];
  var service = bundle.MicroService || {};
  var version = String(bundle.VersionNo || "");
  var applicationVersion = Number(bundle.Application.CurrentVersion);
  if (!/^v\d+\.\d+\.\d+$/.test(version) || !Number.isInteger(applicationVersion) || applicationVersion < 1
      || !bundle.AssetStoragePolicy || bundle.AssetStoragePolicy.Build !== "DatabaseOnly"
      || service.Runtime !== "micro-app" || service.StorageMode !== "db" || service.MsUrl !== "db"
      || service.EntryPath !== "index.html" || service.BuildVersion !== version) {
    throw new Error("官方商城包缺少可离线运行的内联商城版本。");
  }
  var paths = {};
  var bytes = 0;
  var assets = (bundle.BuildAssets || []).map(function (asset) {
    var filePath = String(asset.Path || "");
    var id = filePath.toLowerCase();
    var body = String(asset.FileByteBase64 || "");
    var length = Number(asset.Size);
    var sha = String(asset.Sha256 || "");
    var padding = body.slice(-2) === "==" ? 2 : body.slice(-1) === "=" ? 1 : 0;
    if (!/^[A-Za-z0-9_-][A-Za-z0-9_./-]*$/.test(filePath) || filePath.indexOf("..") >= 0
        || paths[id] || !/^[a-f0-9]{64}$/.test(sha)
        || !Number.isSafeInteger(length) || length < 1 || body.length % 4 !== 0
        || body.length / 4 * 3 - padding !== length) {
      throw new Error("官方商城包运行资产清单无效。");
    }
    paths[id] = true;
    bytes += length;
    return { Path: filePath, FileName: filePath.split("/").pop(), ContentType: asset.ContentType || "",
      ContentBase64: body, Size: length, Hash: sha, IsEntry: id === "index.html" };
  });
  var fingerprint = assets.map(function (asset) { return asset.Path + "\t" + asset.Hash + "\t" + asset.Size; }).join("\n");
  var manifest = JSON.parse(service.AssetManifestJson || "{}");
  if (!paths["index.html"] || assets.length > 256 || bytes > 5 * 1024 * 1024 || sha256(fingerprint) !== manifest.RuntimeManifestHash) {
    throw new Error("官方商城包缺少可校验的内联入口。");
  }
  var literal = function (value) { return "'" + String(value).replace(/\\/g, "\\\\").replace(/'/g, "''") + "'"; };
  if (manifest.BuildVersion !== version || manifest.StorageMode !== "db"
      || manifest.RuntimeManifestHash !== service.DistHash
      || !/^[a-f0-9]{64}$/.test(String(manifest.SourceManifestHash))) throw new Error("官方商城包运行清单版本无效。");
  var routePaths = {};
  var routes = (bundle.Routes || []).map(function (route) {
    var routePath = String(route.RoutePath || "");
    if (!/^\/[A-Za-z0-9/_-]+$/.test(routePath) || Object.prototype.hasOwnProperty.call(routePaths, routePath) || route.BuildVersion !== version
        || route.EntryPath !== "index.html") throw new Error("官方商城包页面身份无效。");
    routePaths[routePath] = Number(route.IsEnable) === 1;
    var metadata = JSON.parse(route.RouteMetaJson || "{}");
    delete metadata._MicroiV3;
    return { RoutePath: routePath, Meta: JSON.stringify(metadata), Enabled: routePaths[routePath] ? 1 : 0 };
  });
  if (!routePaths["/marketplace"]) throw new Error("官方商城包缺少启用的商城页面。");
  var inline = String(compress(JSON.stringify(assets)) || "").replace(/\s+/g, "");
  if (!inline || inline.length > 1500000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(inline)) throw new Error("商城内联资产超过空库脱敏预算。");
  var routeSwitch = function (project, fallback) {
    return "CASE p.RoutePath " + routes.map(function (route) {
      return "WHEN " + literal(route.RoutePath) + " THEN " + project(route);
    }).join(" ") + " ELSE " + fallback + " END";
  };
  return [
    "UPDATE sys_microiservice SET Runtime='micro-app',StorageMode='db',MsUrl='db',EntryPath='index.html',"
      + "BuildVersion=" + literal(version) + ",AssetCount=" + assets.length + ",TotalSize=" + bytes
      + ",DistHash=" + literal(manifest.RuntimeManifestHash) + ",AssetManifestJson=" + literal(JSON.stringify(manifest))
      + ",AssetsJson=CONVERT(UNCOMPRESS(FROM_BASE64(" + literal(inline) + ")) USING utf8mb4)"
      + " WHERE MsKey='microi-platform-service' AND COALESCE(IsDeleted,0)=0;",
    "UPDATE sys_microiservice_page p JOIN sys_microiservice s ON s.Id=p.MicroServiceId"
      + " SET p.BuildVersion=" + literal(version) + ",p.EntryPath='index.html',p.IsEnable="
      + routeSwitch(function (route) { return route.Enabled; }, "0") + ",p.RouteMetaJson="
      + routeSwitch(function (route) { return literal(route.Meta); }, "'{}'")
      + " WHERE s.MsKey='microi-platform-service' AND COALESCE(s.IsDeleted,0)=0 AND COALESCE(p.IsDeleted,0)=0;",
    "UPDATE sys_microistore SET AppVersion=" + literal(version)
      + ",CurrentVersion=" + applicationVersion + " WHERE AppKey='microi-platform-service' AND COALESCE(IsDeleted,0)=0;",
    routePaths["/physical-table-import"] ? "" :
      "UPDATE sys_menu SET PageBtns=JSON_REMOVE(PageBtns,REPLACE(JSON_UNQUOTE(JSON_SEARCH(PageBtns,'one','5c2facd3-6d3f-4b51-b495-d9c60f7c81ab',NULL,'$[*].Id')),'.Id',''))"
      + " WHERE Url='/mic-form-engine' AND JSON_VALID(PageBtns) AND JSON_SEARCH(PageBtns,'one','5c2facd3-6d3f-4b51-b495-d9c60f7c81ab',NULL,'$[*].Id') IS NOT NULL;"
  ].filter(Boolean).join("\n");
}

export function configureEmptyDatabaseMarketplaceRuntime(source) {
  const marker = 'EMPTY_DATABASE_MARKETPLACE_INLINE_RUNTIME_V1';
  if (source.includes(marker)) return source;
  const patches = [
    ['Version: v1.6.17', 'Version: v1.7.0'],
    ['function buildInstalledVersionBaselineSql(', `// ${marker}\n${buildEmptyDatabaseMarketplaceSql.toString()}\n\nfunction buildInstalledVersionBaselineSql(`],
    ['  var platformSeedStatements = [];', '  var platformSeedStatements = [];\n  var marketplaceRuntimeSql = "";'],
    ['    // 先验证实际母版闭包', `    if (text(store.AppKey).toLowerCase() === "app.microi.store") {
      if (marketplaceRuntimeSql) throw new Error("官方商城应用包重复。");
      marketplaceRuntimeSql = buildEmptyDatabaseMarketplaceSql(packageModel, function (assets) {
        return V8.Db.FromSql("SELECT TO_BASE64(COMPRESS(@p0))").AddInParameter("@p0", assets).ToScalar();
      }, function (value) { return text(V8.EncryptHelper.Sha256Hex(value)).toLowerCase(); });
    }
    // 先验证实际母版闭包`],
    ['  return { Sql: statements.join("\\n"), Baselines:', '  return { MarketplaceRuntimeSql: marketplaceRuntimeSql, Sql: statements.join("\\n"), Baselines:'],
    ['  installedVersionBaseline = buildInstalledVersionBaselineSql(storeRows, installedRows);',
      '  installedVersionBaseline = buildInstalledVersionBaselineSql(storeRows, installedRows);\n  if (!installedVersionBaseline.MarketplaceRuntimeSql) throw new Error("未找到可验证的官方商城内联运行时。");'],
    ['${installedVersionBaseline.Sql}\n', '${installedVersionBaseline.Sql}\n${installedVersionBaseline.MarketplaceRuntimeSql}\n'],
  ];
  return patches.reduce((current, [before, after]) => {
    if (!current.includes(before) || current.indexOf(before) !== current.lastIndexOf(before))
      throw new Error('空库脱敏母版的投影位置已变化');
    return current.replace(before, () => after);
  }, source);
}
