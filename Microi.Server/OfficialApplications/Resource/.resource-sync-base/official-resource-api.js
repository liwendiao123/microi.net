/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：应用商城
 * ApiEngineKey：get-microi-upgrade-resource
 * 从可信吾码官方应用源安装、更新或重新安装“应用商城”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: get-microi-upgrade-resource
 * Version: v1.6.7
 * Function:
 * - 官方固定资源发布控制面。发布前用安装器相同的 DDL 语法核对索引依赖。
 */

var PARAM = V8.Param || {};
var resourceName = PARAM.Name || PARAM.ResourceName || PARAM.FileName || "";
resourceName = (resourceName || "").toString().trim();

function result(code, data, msg) {
  return { Code: code, Data: data || null, Msg: msg || "" };
}

function text(value) {
  if (value === null || value === undefined) {
    return "";
  }
  return value.toString();
}

function sha256(value) {
  return text(V8.EncryptHelper.Sha256Hex(text(value))).toLowerCase();
}

function getEngineKey(name) {
  if (name === "export-package.js") return "export-microi-store-package";
  if (name === "import-package.js") return "import-microi-store-package";
  if (name === "ai-app-publish-store.js") return "ai_app_publish_store";
  if (name === "official-resource-api.js") return "get-microi-upgrade-resource";
  return "";
}

function getStoreAppId(name) {
  if (name === "app.microi.store.json") return "app.microi.store";
  if (name === "app.microi.form-engine.json") return "app.microi.form-engine";
  if (name === "app.microi.module-engine.json") return "app.microi.module-engine";
  if (name === "app.microi.saas-engine.json") return "app.microi.saas-engine";
  if (name === "app.microi.sso.json") return "app.microi.sso";
  if (name === "app.microi.sys_user.json") return "app.microi.sys_user";
  if (name === "app.microi.sys-config.json") return "app.microi.sys-config";
  if (name === "app.microi.message-notification.json") return "app.microi.message-notification";
  if (name === "app.microi.ai-engine.json") return "app.microi.ai-engine";
  if (name === "app.microi.sys-log.json") return "app.microi.sys-log";
  return "";
}

var officialApplicationResourceNames = [
  "app.microi.form-engine.json",
  "app.microi.module-engine.json",
  "app.microi.saas-engine.json",
  "app.microi.sso.json",
  "app.microi.store.json",
  "app.microi.sys_user.json",
  "app.microi.sys-config.json",
  "app.microi.message-notification.json",
  "app.microi.ai-engine.json"
];

var standaloneControlPlaneResources = {
  "export-microi-store-package": "export-package.js",
  "import-microi-store-package": "import-package.js",
  "ai_app_publish_store": "ai-app-publish-store.js",
  "get-microi-upgrade-resource": "official-resource-api.js"
};

function readRawResource(name) {
  var engineKey = getEngineKey(name);
  if (engineKey) {
    var apiResult = V8.FormEngine.GetFormData("sys_apiengine", {
      _Where: [["ApiEngineKey", "=", engineKey]],
      _SelectFields: ["Id", "Name", "ApiEngineKey", "ApiV8Code", "IsEnable", "UpdateTime"]
    });
    if (!apiResult || apiResult.Code !== 1 || !apiResult.Data) {
      return result(0, null, "未找到接口引擎 " + engineKey);
    }
    var apiCode = text(apiResult.Data.ApiV8Code);
    if (!apiCode) {
      return result(0, null, "接口引擎 " + engineKey + " 的 ApiV8Code 为空");
    }
    return result(1, {
      ResourceName: name,
      Content: apiCode,
      Sha256: sha256(apiCode),
      Source: "sys_apiengine.ApiV8Code",
      EngineKey: engineKey,
      RowId: apiResult.Data.Id,
      UpdateTime: apiResult.Data.UpdateTime || ""
    });
  }

  var appId = getStoreAppId(name);
  if (!appId) {
    return result(0, null, "不支持的升级资源：" + name);
  }
  var storeResult = V8.FormEngine.GetFormData("sys_microistore", {
    _Where: [["AppId", "=", appId]],
    _SelectFields: ["Id", "AppId", "AppName", "AppVersion", "AppType", "AppDetail", "IsPublic", "AppPakcet",
      "PackageId", "PackageStorageMode", "PackageHdfsPath", "PackageSha256", "PackageSize",
      "PackageContentType", "PackageFormatVersion", "PackageUploadedAt", "SelectTable",
      "SelectApiEngine", "ServerMinVersion", "ClientMinVersion", "UpdateTime"]
  });
  if (!storeResult || storeResult.Code !== 1 || !storeResult.Data) {
    return result(0, null, "读取应用商城数据失败：" + (storeResult && storeResult.Msg ? storeResult.Msg : ""));
  }
  var row = storeResult.Data;
  var packet = text(row.AppPakcet);
  if (!packet && row.PackageHdfsPath && row.PackageSha256 && Number(row.PackageSize || 0) > 0) {
    var stored = V8.Method.GetPrivateFileText({
      OsClient: V8.OsClient,
      FilePathName: row.PackageHdfsPath,
      Limit: text(row.PackageStorageMode).toLowerCase() === "hdfsprivate",
      MaxBytes: Math.min(Math.max(Number(row.PackageSize) + 1024, 1024 * 1024), 256 * 1024 * 1024)
    });
    if (!stored || stored.Code !== 1) {
      return result(0, null, "应用商城资源[" + text(row.AppName || row.AppId) + "]的 HDFS 包回读失败");
    }
    packet = text(stored.Data);
    var storedBytes = Number(System.Text.Encoding.UTF8.GetByteCount(packet));
    if (storedBytes !== Number(row.PackageSize) || sha256(packet) !== text(row.PackageSha256).toLowerCase()) {
      return result(0, null, "应用商城资源[" + text(row.AppName || row.AppId) + "]的 HDFS 包大小或哈希不一致");
    }
  }
  if (!packet) {
    return result(0, null, "应用商城资源[" + text(row.AppName || row.AppId) + "]的数据包为空");
  }
  return result(1, {
    ResourceName: name,
    Content: packet,
    Sha256: sha256(packet),
    Source: row.PackageHdfsPath ? "sys_microistore.PackageHdfsPath" : "sys_microistore.AppPakcet",
    StoreId: row.Id,
    AppId: row.AppId || "",
    AppName: row.AppName || "",
    AppVersion: row.AppVersion || "",
    ServerMinVersion: row.ServerMinVersion || "",
    ClientMinVersion: row.ClientMinVersion || "",
    SelectTable: row.SelectTable || "[]",
    SelectApiEngine: row.SelectApiEngine || "[]",
    RowId: row.Id,
    UpdateTime: row.UpdateTime || ""
  });
}

function parseVersionFromCode(content) {
  var match = text(content).match(/Version\s*:\s*(v?\d+\.\d+\.\d+)/i);
  return match ? (match[1].indexOf("v") === 0 ? match[1] : "v" + match[1]) : "";
}

function compareVersions(left, right) {
  var leftParts = text(left).replace(/^v/i, "").split(".");
  var rightParts = text(right).replace(/^v/i, "").split(".");
  for (var index = 0; index < 3; index++) {
    var leftValue = Number(leftParts[index] || 0);
    var rightValue = Number(rightParts[index] || 0);
    if (leftValue !== rightValue) return leftValue > rightValue ? 1 : -1;
  }
  return 0;
}

function asArray(value) {
  return value && typeof value.length === "number" ? value : [];
}

function exactPackageSelections(packageModel, packageName) {
  function uniqueRows(rows, fields, label) {
    var resultRows = [];
    var seen = {};
    rows = asArray(rows);
    for (var index = 0; index < rows.length; index++) {
      var source = rows[index] || {};
      var row = {};
      for (var fieldIndex = 0; fieldIndex < fields.length; fieldIndex++) {
        var fieldName = fields[fieldIndex];
        row[fieldName] = text(source[fieldName]).trim();
        if (!row[fieldName]) {
          throw new Error("升级资源[" + packageName + "]" + label + "缺少 " + fieldName);
        }
      }
      var identity = text(row[fields[fields.length - 1]]).toLowerCase();
      if (seen[identity]) {
        throw new Error("升级资源[" + packageName + "]" + label + "存在重复选择标识：" + identity);
      }
      seen[identity] = true;
      resultRows.push(row);
    }
    return resultRows;
  }

  return {
    SelectApiEngine: uniqueRows(
      asArray(packageModel.SysApiEngines).map(function (source) {
        source = source || {};
        return {
          Id: source.Id,
          // 历史应用包使用 Name，新包也可直接提供 ApiName；商城选择元数据
          // 始终原子归一为稳定的 ApiName 合同。
          ApiName: source.ApiName || source.Name,
          ApiEngineKey: source.ApiEngineKey
        };
      }),
      ["Id", "ApiName", "ApiEngineKey"],
      "接口引擎"),
    SelectTable: uniqueRows(packageModel.DiyTables, ["Id", "Name"], "表单")
  };
}

function selectionJson(value) {
  return JSON.stringify(asArray(value));
}

function storedSelectionEquals(actual, expected) {
  var parsed = actual;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed || "[]");
    } catch (error) {
      return false;
    }
  }
  return selectionJson(parsed) === selectionJson(expected);
}

function stripLeadingBlockComments(value) {
  var body = text(value).trim();
  while (body.indexOf("/*") === 0) {
    var end = body.indexOf("*/");
    if (end < 0) break;
    body = body.substring(end + 2).trim();
  }
  return body;
}

function rowName(row, fieldName) {
  return text(row && row[fieldName]).toLowerCase();
}

function countRows(rows, fieldName, expected) {
  var count = 0;
  var normalized = text(expected).toLowerCase();
  rows = asArray(rows);
  for (var index = 0; index < rows.length; index++) {
    if (rowName(rows[index], fieldName) === normalized) count++;
  }
  return count;
}

function findEngine(packageModel, key) {
  var engines = asArray(packageModel.SysApiEngines);
  for (var index = 0; index < engines.length; index++) {
    if (text(engines[index].ApiEngineKey) === key) return engines[index];
  }
  return null;
}

function assertExactEngineKeys(packageModel, expectedKeys, packageName) {
  var engines = asArray(packageModel.SysApiEngines);
  if (engines.length !== expectedKeys.length) {
    throw new Error("升级资源[" + packageName + "]接口引擎数量不符合唯一所有权闭包");
  }
  for (var index = 0; index < expectedKeys.length; index++) {
    if (!findEngine(packageModel, expectedKeys[index])) {
      throw new Error("升级资源[" + packageName + "]缺少接口引擎 " + expectedKeys[index]);
    }
  }
}

function validateOfficialApiEnginePolicies(packageModel, packageName) {
  var engines = asArray(packageModel.SysApiEngines);
  var policies = packageModel.ResourcePolicies && packageModel.ResourcePolicies.ApiEngines;
  if (!policies || typeof policies !== "object") {
    throw new Error("升级资源[" + packageName + "]缺少 ResourcePolicies.ApiEngines");
  }
  var seen = {};
  for (var index = 0; index < engines.length; index++) {
    var engine = engines[index] || {};
    var key = text(engine.ApiEngineKey);
    var lowerKey = key.toLowerCase();
    if (!key || seen[lowerKey]) {
      throw new Error("升级资源[" + packageName + "]接口引擎 Key 为空或重复：" + key);
    }
    seen[lowerKey] = true;
    var policy = policies[key];
    var code = text(engine.ApiV8Code).trim();
    var apiAddress = text(engine.ApiAddress);
    // Official packages may deliberately retain a legacy custom route (for example
    // /api/FormEngine/copy-table) while the package-owned engine remains the single
    // implementation.  Require a safe site-relative route here; package-specific
    // gates below still pin the exact migrated engine keys and ownership policies.
    if (!policy || Number(engine.IsEnable) !== 1
        || apiAddress.indexOf("/") !== 0
        || apiAddress.indexOf("//") === 0
        || apiAddress.indexOf("\\") >= 0
        || apiAddress.indexOf("..") >= 0) {
      throw new Error("升级资源[" + packageName + "]接口引擎元数据或策略不完整：" + key);
    }
    if (text(policy.UpgradePolicy) === "CreateIfMissing") {
      if (Number(engine.StopHttp) !== 1
          || text(policy.Ownership) !== "Tenant"
          || code.indexOf("/* OFFICIAL_CREATE_IF_MISSING_API_ENGINE_NOTICE_V1") !== 0
          || stripLeadingBlockComments(code) !== "return { Code : 1 };"
            && !(packageName === "app.microi.sys-config.json" && key === "platform-framework-status-custom-hook"
              && validateFrameworkStatusPackageContract(packageName, packageModel).indexOf(key) >= 0)) {
        throw new Error("升级资源[" + packageName + "]租户 Hook 默认模板不安全：" + key);
      }
    } else if (text(policy.UpgradePolicy) !== "Managed"
        || (text(policy.Ownership) !== "Platform" && text(policy.Ownership) !== "Application")
        || code.indexOf("/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1") !== 0) {
      throw new Error("升级资源[" + packageName + "]Managed 接口缺少醒目恢复提示：" + key);
    }
  }
}

function validateTableClosure(packageModel, packageName, requiredNames, forbiddenNames) {
  var tables = asArray(packageModel.DiyTables);
  var fields = asArray(packageModel.DiyFields);
  var ddls = asArray(packageModel.DDLStatements);
  var columns = asArray(packageModel.PhysicalColumns);
  for (var index = 0; index < requiredNames.length; index++) {
    var name = requiredNames[index];
    if (countRows(tables, "Name", name) !== 1
        || countRows(ddls, "TableName", name) !== 1
        || countRows(fields, "TableName", name) < 1
        || countRows(columns, "TABLE_NAME", name) < 1) {
      throw new Error("升级资源[" + packageName + "]表资源闭包不完整：" + name);
    }
  }
  for (var forbiddenIndex = 0; forbiddenIndex < forbiddenNames.length; forbiddenIndex++) {
    var forbidden = forbiddenNames[forbiddenIndex];
    if (countRows(tables, "Name", forbidden)
        || countRows(ddls, "TableName", forbidden)
        || countRows(fields, "TableName", forbidden)
        || countRows(columns, "TABLE_NAME", forbidden)) {
      throw new Error("升级资源[" + packageName + "]重复声明其它应用拥有的表：" + forbidden);
    }
  }
}

function validatePlatform905ManagedPackageContract(name, packageModel, digest) {
  // PLATFORM905_MANAGED_PACKAGE_CONTRACT_V1: exact approved source-contract identities, never arbitrary extra engines.
  var contracts = {
  "app.microi.sys_user.json": {
    "key": "platform-first-password-change",
    "packageMin": "v8.7.17",
    "id": "d8237f5e-08be-59cc-8ca6-953253ddc6f9",
    "sha": "d40c727fc8bddc652ae30646810bacf3a41711d991a558dfec401c35e15b45cd",
    "anonymous": 1,
    "capability": "V8.Method.ManageFirstPasswordChange",
    "name": "首次登录可信改密"
  },
  "app.microi.module-engine.json": {
    "key": "platform-left-tree-scope",
    "packageMin": "v8.4.12",
    "id": "64da8e72-f402-508a-b5a4-72641d1c1896",
    "sha": "54b336f899f401c2df61cbe44c4ea769fbd3436af37792452d8189b14634dcad",
    "anonymous": 0,
    "capability": "V8.Method.ResolveLeftTreeScope",
    "name": "当前菜单授权树范围"
  }
};
  var contract = contracts[name];
  if (!contract) return '';
  var info = packageModel.PackageInfo || {};
  var engines = Array.isArray(packageModel.SysApiEngines) ? packageModel.SysApiEngines : [];
  var capabilities = Array.isArray(info.RequiredPlatformCapabilities) ? info.RequiredPlatformCapabilities : [];
  function versionAtLeast(left, right) {
    if (typeof left !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(left)) return false;
    var a=left.replace(/^v/,'').split('.').map(Number),b=right.replace(/^v/,'').split('.').map(Number);
    for(var n=0;n<3;n++)if(a[n]!==b[n])return a[n]>b[n];
    return true;
  }
  var matches=engines.filter(function(e){return String(e.ApiEngineKey||'').toLowerCase()===contract.key;});
  var engineCapability='ApiEngine:'+contract.key+'@v1.0.0';
  if(!versionAtLeast(info.Version,contract.packageMin)) {
    if(matches.length || capabilities.indexOf(engineCapability)>=0 || capabilities.indexOf(contract.capability)>=0)
      throw new Error('Platform905ManagedPackageContract: premature owner/version declaration '+name);
    return '';
  }
  var engine=matches[0],policy=packageModel.ResourcePolicies && packageModel.ResourcePolicies.ApiEngines && packageModel.ResourcePolicies.ApiEngines[contract.key];
  if(matches.length!==1 || !versionAtLeast(info.ServerMinVersion,'9.0.5') || !engine
      || engine.Id!==contract.id || engine.ApiEngineKey!==contract.key || engine.Version!=='v1.0.0'
      || engine.ApiName!==contract.name || engine.ApiAddress!=='/apiengine/'+contract.key || engine.ApiRoutes!==null
      || engine.IsEnable!==1 || engine.IsDeleted!==0 || engine.AllowAnonymous!==contract.anonymous
      || engine.EnableLog!==0 || engine.StopHttp!==0 || engine.ApiRole!=='[]'
      || engine.Timeout!==30 || engine.LimitMemory!==128 || engine.LimitRecursion!==5000 || engine.MaxStatements!==100000
      || engine.Lock!==0 || engine.ResponseFile!==0 || engine.V8Unlimited!==0
      || engine.LogParam!=null && engine.LogParam!==0 || engine.LogResult!=null && engine.LogResult!==0
      || !policy || policy.Ownership!=='Platform' || policy.UpgradePolicy!=='Managed'
      || typeof engine.ApiV8Code!=='string' || digest(engine.ApiV8Code)!==contract.sha
      || capabilities.indexOf(engineCapability)<0 || capabilities.indexOf(contract.capability)<0)
    throw new Error('Platform905ManagedPackageContract: exact source/identity/policy/minimum mismatch '+name);
  if(name==='app.microi.module-engine.json') {
    var actual=engines.map(function(e){return e.ApiEngineKey;}).sort();
    var expected=['mci-tree-drag-sort',contract.key];
    // 新版本必须包含完整的按钮授权能力。历史包继续按原两项所有权校验。
    if (versionAtLeast(info.Version,'v8.4.16')) {
      var actionKey='platform-module-actions';
      var action=engines.filter(function(item){return item.ApiEngineKey===actionKey;})[0];
      var actionPolicy=packageModel.ResourcePolicies.ApiEngines[actionKey];
      if (!action || action.Id!=='69997af0-a33a-4064-a6df-55b6e5fbc178' || action.Version!=='v1.0.0'
          || action.ApiAddress!=='/apiengine/'+actionKey || action.ApiRoutes!==null || action.AllowAnonymous!==0
          || action.StopHttp!==0 || action.IsEnable!==1 || action.ApiRole!=='["$authenticated"]' || action.EnableLog!==0
          || !actionPolicy || actionPolicy.Ownership!=='Platform' || actionPolicy.UpgradePolicy!=='Managed'
          || !versionAtLeast(info.ServerMinVersion,'9.6.1') || capabilities.indexOf('V8.Method.ResolveModuleActions')<0
          || capabilities.indexOf('ApiEngine:'+actionKey+'@v1.0.0')<0 || digest(action.ApiV8Code)!=='ac3783f2056c7e0a42936b704765e06713f2144ff505f3120c74e8f3292769a9')
        throw new Error('Platform905ManagedPackageContract: module action ownership mismatch');
      expected.push(actionKey);
    }
    if(JSON.stringify(actual)!==JSON.stringify(expected.sort()))
      throw new Error('Platform905ManagedPackageContract: module exact owner closure mismatch');
  }
  return contract.key;
}

function validateAccountDirectoryTreeOptions(packageModel) {
  // ACCOUNT_DIRECTORY_TREE_OPTIONS_CONTRACT_V1：只追加这两个审核过的接口，不能放开任意Key。
  var definitions = [
    { Key: 'platform-account-directory-tree-options', Id: '01M79SHBZ5VMK7K162QSF4Z0KS', Sha: '9d3282ba4b21635f35fc6ead9f9c045f767f208d63b8e5cd20b5e43611ff5fe6', Hook: false },
    { Key: 'platform-account-directory-tree-hook', Id: '01M79SHEHJ5GXQNMQFM16SMQ4W', Sha: '687be3b0958a94cc08c0be1db51b041fb0573e419be5f75074df1562069865f6', Hook: true }
  ];
  var present = definitions.filter(function (item) { return !!findEngine(packageModel, item.Key); });
  if (!present.length) return [];
  if (present.length !== definitions.length) throw new Error('AccountDirectoryTreeOptionsContract: 接口闭包不完整');
  return definitions.map(function (item) {
    var engine = findEngine(packageModel, item.Key);
    var policy = packageModel.ResourcePolicies && packageModel.ResourcePolicies.ApiEngines && packageModel.ResourcePolicies.ApiEngines[item.Key];
    if (engine.Id !== item.Id || engine.Version !== 'v1.0.2' || sha256(engine.ApiV8Code) !== item.Sha
        || engine.ApiAddress !== '/apiengine/' + item.Key || engine.AllowAnonymous !== 0
        || engine.StopHttp !== (item.Hook ? 1 : 0) || engine.IsEnable !== 1 || engine.IsDeleted !== 0 || engine.EnableLog !== 0
        || !policy || policy.Ownership !== (item.Hook ? 'Tenant' : 'Platform')
        || policy.UpgradePolicy !== (item.Hook ? 'CreateIfMissing' : 'Managed'))
      throw new Error('AccountDirectoryTreeOptionsContract: 源码、身份或所有权策略漂移');
    return item.Key;
  });
}

function validateFrameworkStatusPackageContract(name, packageModel) {
  // WIDGETS_EXACT_OFFICIAL_PACKAGE_CONTRACT_V1：仅这次真实导出的固定字段/三接口；旧闭包和其它Hook不放宽。
  var owner = name === 'app.microi.sys-config.json';
  if (!owner && name !== 'app.microi.saas-engine.json') return [];
  var info = packageModel.PackageInfo || {}, engines = asArray(packageModel.SysApiEngines);
  var capabilities = asArray(info.RequiredPlatformCapabilities), fieldName = 'FrameworkStatusWidgets';
  var tableId = 'c8570fa6-c10f-4014-8cb4-4b046e7ba69c', fieldId = '01M79GW09MXP91ZHQFPRNZ4PS8';
  var definitions = [
    {Key:'platform-framework-status',Id:'01M79H8MV3T5GSB1QXQZ63KW6W',Sha:'11be6035bece16664efcada98bb47e597b3c41e49a869188e95339373a4c3e7e',Name:'框架运行状态',Stop:0,Response:'JSON'},
    {Key:'platform-framework-status-live',Id:'01M79HQ6K5R9H475R2HYMPZBHC',Sha:'4d16128b0e2901db595cb83c4ef1b6f870e548ac786fc68632134ce53a1092d5',Name:'框架状态实时通道',Stop:0,Response:'SignalR'},
    {Key:'platform-framework-status-custom-hook',Id:'01M79JBG86K4K2R93F846VMMJR',Sha:'46f4a3bd6df305435fd0a6837d54163c00a55d8d71601f8f2ea582a9c7722f6d',Name:'框架状态租户扩展',Stop:1,Response:'JSON'}
  ];
  // 新包只接纳本轮真实MCP导出并已验证的修复正文；旧版不可变包仍按原摘要校验，不放宽为任意源码。
  if (owner && compareVersions(info.Version, 'v8.6.19') >= 0) {
    definitions[1].Version = 'v1.0.2';
    definitions[1].Sha = '8861a212d6e4588427d4c4aef54a72f64d6f505b766e986f24afcc5c4170ab71';
  }
  if (owner && compareVersions(info.Version, 'v8.6.20') >= 0) {
    definitions[0].Version = 'v1.0.2';
    definitions[0].Sha = 'bbf1c38c9aa8d0a0e67edd339506e03cc38923db32a10e8ab006e7bd3916642a';
  }
  // 多设备目录与Mongo读入口只接受本次标准MCP完整导出的正文；旧版本保持原不可变摘要。
  if (owner && compareVersions(info.Version, 'v8.6.21') >= 0) {
    definitions[0].Version = 'v1.0.3';
    definitions[0].Sha = 'bc7de02b767453dfc4479c83461a7567710dbbed85cfa3addae3e2e03d9ce33c';
  }
  var fields = asArray(packageModel.DiyFields).filter(function(f) {return rowName(f,'Name') === fieldName.toLowerCase();});
  var columns = asArray(packageModel.PhysicalColumns).filter(function(c) {return rowName(c,'TABLE_NAME') === 'sys_config' && rowName(c,'COLUMN_NAME') === fieldName.toLowerCase();});
  var selected = engines.filter(function(e) {return definitions.some(function(d) {return rowName(e,'ApiEngineKey') === d.Key;});});
  var minimum = owner ? 'v8.6.18' : 'v8.8.28';
  var declared = compareVersions(info.Version,minimum) >= 0 || fields.length || columns.length || selected.length
    || capabilities.some(function(c) {return /FrameworkStatus|platform-framework-status/.test(text(c));});
  if (!declared) return [];
  if (compareVersions(info.Version,minimum) < 0 || text(info.AppId) !== name.replace(/\.json$/,''))
    throw new Error('FrameworkStatusPackageContract: premature version or wrong owner');
  var tables = asArray(packageModel.DiyTables).filter(function(t) {return rowName(t,'Name') === 'sys_config' || text(t.Id) === tableId;});
  if (tables.length !== 1 || tables[0].Id !== tableId || rowName(tables[0],'Name') !== 'sys_config'
      || fields.length !== 1 || fields[0].Id !== fieldId || fields[0].TableId !== tableId
      || fields[0].Name !== fieldName || fields[0].Type !== 'longtext'
      || fields[0].Readonly !== 1 || fields[0].Visible !== 0 || fields[0].AppVisible !== 0
      || fields[0].DefaultValue != null && fields[0].DefaultValue !== ''
      || columns.length !== 1 || columns[0].COLUMN_NAME !== fieldName || columns[0].DATA_TYPE !== 'longtext'
      || columns[0].COLUMN_TYPE !== 'longtext' || columns[0].IS_NULLABLE !== 'YES' || columns[0].COLUMN_DEFAULT !== null
      || !/^v?\d+\.\d+\.\d+(?:\.\d+)?$/.test(text(info.ServerMinVersion)) || compareVersions(info.ServerMinVersion,'9.0.6') < 0)
    throw new Error('FrameworkStatusPackageContract: exact hidden field, physical column or native minimum mismatch');
  var required = ['ServerField:sys_config.FrameworkStatusWidgets'];
  if (owner) required = required.concat(['V8.Method.ManageFrameworkStatus'].concat(definitions.map(function(d) {return 'ApiEngine:'+d.Key+'@'+(d.Version||'v1.0.1');})));
  required.forEach(function(c) {if (capabilities.indexOf(c) < 0 || capabilities.indexOf(c) !== capabilities.lastIndexOf(c)) throw new Error('FrameworkStatusPackageContract: missing or duplicate capability');});
  asArray(packageModel.DataSets).forEach(function(s) {
    if (rowName(s,'TableName') !== 'sys_config') return;
    asArray(s.Rows).forEach(function(r) {if (Object.keys(r || {}).some(function(k) {return k.toLowerCase() === fieldName.toLowerCase();})) throw new Error('FrameworkStatusPackageContract: tenant runtime value is not distributable');});
  });
  if (!owner) {if (selected.length) throw new Error('FrameworkStatusPackageContract: duplicate managed owner in SaaS');return [];}
  if (selected.length !== 3) throw new Error('FrameworkStatusPackageContract: incomplete or duplicate interface closure');
  return definitions.map(function(d) {
    var rows = selected.filter(function(e) {return rowName(e,'ApiEngineKey') === d.Key;}), e = rows[0];
    var policy = packageModel.ResourcePolicies && packageModel.ResourcePolicies.ApiEngines && packageModel.ResourcePolicies.ApiEngines[d.Key];
    if (rows.length !== 1 || e.ApiEngineKey !== d.Key || e.Id !== d.Id || e.Version !== (d.Version||'v1.0.1') || e.ApiName !== d.Name
        || typeof e.ApiV8Code !== 'string' || sha256(e.ApiV8Code) !== d.Sha || e.ApiAddress !== '/apiengine/'+d.Key
        || e.ApiRoutes != null && e.ApiRoutes !== '' || e.IsEnable !== 1 || e.IsDeleted !== 0
        || e.AllowAnonymous !== 0 || e.EnableLog !== 0 || e.StopHttp !== d.Stop || e.ResponseType !== d.Response
        || e.ApiRole !== '["$authenticated"]' || e.V8Limit !== 1 || e.V8Unlimited !== 0 || e.Lock !== 0
        || e.Timeout !== 600 || e.MaxStatements !== 50000000 || e.LimitMemory !== 2048 || e.LimitRecursion !== 2000
        || e.LockKey != null && e.LockKey !== '' || e.ResponseFile != null && e.ResponseFile !== 0
        || e.LogParam != null && e.LogParam !== 0 || e.LogResult != null && e.LogResult !== 0
        || e.DataSourceType != null && e.DataSourceType !== ''
        || !policy || policy.Ownership !== (d.Stop ? 'Tenant' : 'Platform') || policy.UpgradePolicy !== (d.Stop ? 'CreateIfMissing' : 'Managed'))
      throw new Error('FrameworkStatusPackageContract: exact source, identity, execution metadata or ownership mismatch');
    return d.Key;
  });
}

function validateEnterpriseDirectoryContract(name, model, digest) {
  if (name !== 'app.microi.sys_user.json') return [];
  var info = model.PackageInfo || {}, engines = model.SysApiEngines || [], capabilities = info.RequiredPlatformCapabilities || [];
  function version(value) { var s = String(value || '').replace(/^v/i, '').split('.'); return Number(s[0] || 0)*1000000+Number(s[1] || 0)*1000+Number(s[2] || 0); }
  var domainSwitch = capabilities.indexOf('EnterpriseDirectory/DomainSwitch') >= 0;
  var packageVersion = version(info.Version);
  var lifecycle = capabilities.indexOf('EnterpriseDirectory/Lifecycle2') >= 0;
  var localCredentialFallback = packageVersion >= 8007023;
  var directAdoption = packageVersion >= 8007022;
  var definitions = [
    {key:'platform-enterprise-directory',id:'01M7JZVY16T2TBWWNB27VVR1XB',
      version:packageVersion>=8007029?'v1.0.9':lifecycle?'v1.0.8':localCredentialFallback?'v1.0.7':directAdoption?'v1.0.6':domainSwitch?'v1.0.5':'v1.0.4',
      sha:packageVersion>=8007029?'ae685d391d151f88c38e062738813786a595beea9d07f7332fcae51766d81ff1':lifecycle?'dba933718ac6d78885323a419784cead76afee51ae171aeb60e1706fde8c313a'
        :localCredentialFallback?'4133b68aeaf5433e7a74a93099c65e877848a1b288436ce9730fda2987a6612d'
        :directAdoption?'d806dc433585b4a148de3c596f0528408c6e7a4730f8b51e9783c0edfc59e2af'
        :domainSwitch?'74119fe9f60b08e2b42077d7511ad0fb05dbf7ed46b8f2042e2f7764bdbc887f'
        :'a576b5a148580c801c73c4781b832a9b93fe883c12f697276ac13207e9c9c324',name:'企业统一目录管理',stop:0},
    {key:'platform-enterprise-directory-worker',id:'01M7JZWPQ5Y53TWECTA3DAQZKS',version:'v1.0.3',sha:'486dd331fd9306a15b24b519dffdbff12d67c773a57eaf71637737a16bbe9d94',name:'企业目录持久同步工作器',stop:1},
    {key:'platform-enterprise-session',id:'01M7JZWAEKBZAA4EPMQKKDHC12',version:domainSwitch?'v1.0.4':'v1.0.3',sha:domainSwitch?'554d06871bff9aa8fa515ce273ae3767eb4e1561253e9c82437624caf6b69d21':'e761eaacc9e182dace4db880be308acd3ed776d488014f57e43a5d00dd7e6a13',name:'企业系统会话切换',stop:0,anonymous:domainSwitch?1:0}
  ];
  var present = engines.filter(function(e) {return definitions.some(function(d) {return String(e.ApiEngineKey || '').toLowerCase()===d.key;});});
  var declared = version(info.Version)>=8007019;
  if (!declared && !present.length) return [];
  if (!declared || present.length!==3 || version(info.ServerMinVersion)<9001010 || version(info.ClientMinVersion)<9001010)
    throw new Error('EnterpriseDirectoryPackageContract: premature owner, incomplete closure, or minimum version mismatch');
  if (domainSwitch && (version(info.Version)<8007020 || version(info.ServerMinVersion)<9001018 || version(info.ClientMinVersion)<9001018))
    throw new Error('EnterpriseDirectoryPackageContract: domain switch requires the matching platform version');
  if (packageVersion >= 8007029 && (!lifecycle || version(info.ServerMinVersion)<9005009))
    throw new Error('EnterpriseDirectoryPackageContract: paging requires lifecycle and server 9.5.9');
  if (lifecycle && (packageVersion <= 8007024 || !domainSwitch))
    throw new Error('EnterpriseDirectoryPackageContract: lifecycle requires a new system account package');
  ['EnterpriseDirectory/1','V8.Method.EnterpriseDirectoryAtom','V8.Method.EnterpriseDirectorySessionAtom'].forEach(function(c) {
    if (capabilities.filter(function(x){return x===c;}).length!==1) throw new Error('EnterpriseDirectoryPackageContract: capability missing or duplicate');
  });
  var tableNames=['audit','job_grant','change','membership','link','plan','tenant'].map(function(x){return 'mci_enterprise_directory_'+x;});
  var tables=(model.DiyTables || []).filter(function(t){return String(t.Name || '').toLowerCase().indexOf('mci_enterprise_directory_')===0;});
  if (tables.length!==7 || tableNames.some(function(n){return tables.filter(function(t){return t.Name===n;}).length!==1;}))
    throw new Error('EnterpriseDirectoryPackageContract: incomplete protocol tables');
  (model.DataSets || []).forEach(function(set){ if(tableNames.indexOf(String(set.TableName || '').toLowerCase())>=0 && (set.Rows || set.Data || []).length) throw new Error('EnterpriseDirectoryPackageContract: tenant data prohibited'); });
  return definitions.map(function(d){
    var rows=present.filter(function(e){return e.ApiEngineKey===d.key;}), e=rows[0];
    var policy=model.ResourcePolicies && model.ResourcePolicies.ApiEngines && model.ResourcePolicies.ApiEngines[d.key];
    if(rows.length!==1 || e.Id!==d.id || e.Version!==d.version || e.ApiName!==d.name || e.ApiAddress!=='/apiengine/'+d.key || e.ApiRoutes!==''
      || e.IsEnable!==1 || e.IsDeleted!==0 || e.AllowAnonymous!==(d.anonymous||0) || e.StopHttp!==d.stop || e.EnableLog!==0
      || e.ApiRole!==(d.anonymous?'[]':'[{"Id":"$authenticated","Name":"已登录用户"}]') || e.V8Limit!==0 || e.V8Unlimited!==1 || e.ResponseType!=='JSON'
      || e.ResponseFile!==0 || e.Lock!==0 || e.LimitRecursion!==5000 || e.LimitMemory!==2048 || e.MaxStatements!==100000000 || e.Timeout!==600
      || !policy || policy.Ownership!=='Platform' || policy.UpgradePolicy!=='Managed' || typeof e.ApiV8Code!=='string' || digest(e.ApiV8Code)!==d.sha)
      throw new Error('EnterpriseDirectoryPackageContract: exact source/identity/execution/policy mismatch '+d.key);
    return d.key;
  });
}

// OFFICIAL_AI_TRIAL_PACKAGE_CONTRACT_V1：仅接受已声明的新赠额协议；历史包闭包保持原样。
function validateOfficialAiTrialPackage(model) {
  var info = model.PackageInfo || {}, key = 'platform-ai-trial-apply';
  var capabilities = asArray(info.RequiredPlatformCapabilities);
  var declared = capabilities.indexOf('ServerFeature:OfficialAiTrialGrantV1') >= 0;
  var present = findEngine(model, key);
  if (!declared && !present) {
    if (compareVersions(info.Version, 'v9.0.10') === 0) throw new Error('AiTrialPackageContractMissing');
    return [];
  }
  if (!declared || !present || compareVersions(info.Version, 'v9.0.10') < 0
      || compareVersions(info.ServerMinVersion, '9.1.11') < 0
      || capabilities.indexOf('V8.Method.GetTrustedClientIP') < 0
      || capabilities.indexOf('ApiEngine:' + key + '@v1.0.2') < 0)
    throw new Error('AiTrialPackageContractIncomplete');
  var policy = model.ResourcePolicies && model.ResourcePolicies.ApiEngines && model.ResourcePolicies.ApiEngines[key];
  if (text(present.Id) !== '01M7KVT5VWPEV480WH3N18JH2R' || text(present.Version) !== 'v1.0.2'
      || text(present.ApiAddress) !== '/apiengine/' + key || Number(present.AllowAnonymous) !== 1
      || Number(present.IsEnable) !== 1 || Number(present.IsDeleted) !== 0
      || Number(present.StopHttp) !== 0 || Number(present.EnableLog) !== 0
      || text(present.ResponseType) !== 'HTTP'
      || !policy || policy.Ownership !== 'Platform' || policy.UpgradePolicy !== 'Managed'
      || sha256(present.ApiV8Code) !== '49e3d443bb2bf19a16be069cadfd2d1fae5370adec0afbb026b4b1cbb24b6b33')
    throw new Error('AiTrialPackageSourceOrIdentityMismatch');
  var tables = asArray(model.DiyTables).filter(function(row) { return row.Name === 'mci_ai_trial_application'; });
  var indexes = asArray(model.DDLStatements).filter(function(row) { return row.TableName === 'mci_ai_trial_application' && row.IndexName; });
  if (tables.length !== 1 || ['uk_ai_trial_request','uk_ai_trial_ip_day','uk_ai_trial_key'].some(function(name) {
    return indexes.filter(function(row) { return row.IndexName === name; }).length !== 1;
  })) throw new Error('AiTrialPackageSchemaIncomplete');
  asArray(model.DataSets).forEach(function(set) {
    if (set.TableName === 'mci_ai_trial_application' && (set.Rows || set.Data || []).length)
      throw new Error('AiTrialPackageBusinessDataProhibited');
  });
  return [key];
}

function validateV8FirstPackage(name, packageModel) {
  var frameworkStatusKeys = validateFrameworkStatusPackageContract(name, packageModel);
  var managed905Key=validatePlatform905ManagedPackageContract(name,packageModel,sha256);
  validateOfficialApiEnginePolicies(packageModel, name);
  var info = packageModel.PackageInfo || {};
  if (Number(info.ApiEngineCount || 0) !== asArray(packageModel.SysApiEngines).length
      || Number(info.TableCount || 0) !== asArray(packageModel.DiyTables).length
      || Number(info.FieldCount || 0) !== asArray(packageModel.DiyFields).length
      || Number(info.DDLCount || 0) !== asArray(packageModel.DDLStatements).length
      || Number(info.PhysicalColumnCount || 0) !== asArray(packageModel.PhysicalColumns).length) {
    throw new Error("升级资源[" + name + "]PackageInfo 计数与实际资源不一致");
  }

  if (name === "app.microi.sys_user.json") {
    var sysUserEngineKeys = [
      "platform-user-update-preferences", "user-module-table-preference", "sys-user-security-action",
      "platform-user-update-profile", "platform-sys-user-admin", "platform-user-custom-hook",
      "platform-user-access-key", "platform-home-overview", "official_account_invitations"
    ];
    if (compareVersions(info.Version, 'v8.7.13') >= 0) {
      sysUserEngineKeys.push('platform-directory-batch-delete');
      var batchDeleteCode = text(findEngine(packageModel, 'platform-directory-batch-delete').ApiV8Code);
      if (batchDeleteCode.indexOf('AuthorizeMcpRoleManagement') < 0
          || batchDeleteCode.indexOf('input.Ids.length > 50') < 0
          || batchDeleteCode.indexOf('FailedCount') < 0) {
        throw new Error('系统目录批量删除缺少可信管理员、选择上限或逐项回执。');
      }
    }
    if(managed905Key)sysUserEngineKeys.push(managed905Key);
    sysUserEngineKeys = sysUserEngineKeys.concat(validateAccountDirectoryTreeOptions(packageModel));
    sysUserEngineKeys = sysUserEngineKeys.concat(validateEnterpriseDirectoryContract(name, packageModel, sha256));
    assertExactEngineKeys(packageModel, sysUserEngineKeys, name);
    var sysUserAdmin = findEngine(packageModel, "platform-sys-user-admin");
    var sysUserAdminCode = text(sysUserAdmin && sysUserAdmin.ApiV8Code);
    var sysUserCapabilities = asArray(info.RequiredPlatformCapabilities);
    if (compareVersions(info.Version, "v6.3.2") < 0
        || !sysUserAdmin
        || compareVersions(sysUserAdmin.Version, "v1.0.2") < 0
        || sysUserAdminCode.indexOf("V8.Method.ManageSysUserAdmin") < 0
        || sysUserAdminCode.indexOf("platform-user-custom-hook") < 0
        || sysUserAdminCode.indexOf("authorization.DataAppend.ChangesPassword === true") < 0
        || sysUserCapabilities.indexOf("ApiEngine:platform-sys-user-admin@v1.0.2") < 0) {
      throw new Error("升级资源[" + name + "]缺少 v6.3.2 系统账号 Managed v1.0.2 改密安全契约");
    }
    var accessKeyEngine = findEngine(packageModel, "platform-user-access-key");
    var accessKeyCode = text(accessKeyEngine && accessKeyEngine.ApiV8Code);
    var accessKeyRoutes = text(accessKeyEngine && accessKeyEngine.ApiRoutes).toLowerCase();
    if (compareVersions(info.Version, "v7.6.1") < 0
        || !accessKeyEngine
        || accessKeyCode.indexOf("V8.Method.ManageUserAccessKey") < 0
        || accessKeyRoutes.indexOf("/api/sysuseraccesskey/create") < 0
        || accessKeyRoutes.indexOf("/api/sysuseraccesskey/exchange") < 0
        || sysUserCapabilities.indexOf("ApiEngine:platform-user-access-key@v1.0.0") < 0
        || sysUserCapabilities.indexOf("ServerField:sys_apiengine.ApiRoutes") < 0) {
      throw new Error("升级资源[" + name + "]缺少用户访问密钥 Managed 多路由契约");
    }
    if (countRows(packageModel.PhysicalColumns, "COLUMN_NAME", "AiApiKey") !== 1) {
      throw new Error("升级资源[" + name + "]缺少唯一 Sys_User.AiApiKey 物理列");
    }
    var aiKeyFields = asArray(packageModel.DiyFields);
    var validAiKeyField = false;
    for (var fieldIndex = 0; fieldIndex < aiKeyFields.length; fieldIndex++) {
      var field = aiKeyFields[fieldIndex] || {};
      if (rowName(field, "TableName") === "sys_user" && rowName(field, "Name") === "aiapikey"
          && Number(field.Visible) === 0 && Number(field.AppVisible) === 0 && Number(field.Readonly) === 1) {
        validAiKeyField = true;
      }
    }
    if (!validAiKeyField) throw new Error("升级资源[" + name + "]缺少隐藏只读 AiApiKey 字段元数据");

    var homeOverviewEngine = findEngine(packageModel, "platform-home-overview");
    var homeOverviewCode = text(homeOverviewEngine && homeOverviewEngine.ApiV8Code);
    if (compareVersions(info.Version, "v7.6.5") < 0
        || !homeOverviewEngine
        || compareVersions(homeOverviewEngine.Version, "v1.0.0") < 0
        || Number(homeOverviewEngine.StopHttp) !== 0
        || Number(homeOverviewEngine.AllowAnonymous) !== 0
        || homeOverviewCode.indexOf("HomeUsageStats") < 0
        || homeOverviewCode.indexOf("recordMenuOpen") < 0
        || homeOverviewCode.indexOf("V8.CurrentUser") < 0
        || sysUserCapabilities.indexOf("ApiEngine:platform-home-overview@v1.0.0") < 0
        || sysUserCapabilities.indexOf("ServerField:sys_user.HomeUsageStats") < 0) {
      throw new Error("升级资源[" + name + "]缺少 v7.6.5 当前用户首页统计 Managed 契约");
    }
    if (countRows(packageModel.PhysicalColumns, "COLUMN_NAME", "HomeUsageStats") !== 1) {
      throw new Error("升级资源[" + name + "]缺少唯一 Sys_User.HomeUsageStats 物理列");
    }
    var validHomeUsageField = false;
    for (var homeFieldIndex = 0; homeFieldIndex < aiKeyFields.length; homeFieldIndex++) {
      var homeField = aiKeyFields[homeFieldIndex] || {};
      if (rowName(homeField, "TableName") === "sys_user" && rowName(homeField, "Name") === "homeusagestats"
          && rowName(homeField, "Type") === "mediumtext"
          && Number(homeField.Visible) === 0 && Number(homeField.AppVisible) === 0
          && Number(homeField.Readonly) === 1) {
        validHomeUsageField = true;
      }
    }
    if (!validHomeUsageField) {
      throw new Error("升级资源[" + name + "]缺少隐藏只读 HomeUsageStats 字段元数据");
    }
  }

  if (name === "app.microi.sys-config.json") {
    var settingsKeys = [
      "platform-tenant-system-settings", "platform-system-settings-custom-hook"
    ];
    var uploadEngine = findEngine(packageModel, "platform-hdfs-upload");
    var hasUploadField = countRows(packageModel.DiyFields, "Name", "CompatiblePlatformOldVersion") === 1;
    if (hasUploadField || uploadEngine || findEngine(packageModel, "platform-hdfs-upload-hook")) {
      settingsKeys.push("platform-hdfs-upload", "platform-hdfs-upload-hook");
      if (!hasUploadField || compareVersions(info.Version, "v6.4.5") < 0
          || text(uploadEngine && uploadEngine.ApiV8Code).indexOf("V8.Method.UploadCurrentRequestAsync") < 0
          || text(uploadEngine && uploadEngine.ApiV8Code).indexOf("V8.Method.IsLegacyUploadCompatibilityEnabled") < 0) {
        throw new Error("升级资源[" + name + "]缺少完整旧版上传兼容契约");
      }
    }
    // 原设置包继续走原闭包；支付元数据是版本化的新能力，任何局部声明都必须成套满足，不能冒充旧包。
    var paymentMetadataKey = "platform-payment-channel-metadata";
    var paymentMetadata = findEngine(packageModel, paymentMetadataKey);
    var paymentCapabilities = asArray(info.RequiredPlatformCapabilities);
    var declaresPaymentMetadata = compareVersions(info.Version, "v8.6.16") >= 0 || !!paymentMetadata;
    for (var paymentCapabilityIndex = 0; paymentCapabilityIndex < paymentCapabilities.length; paymentCapabilityIndex++) {
      if (/PaymentChannelMetadata|NativePaymentGateway/.test(text(paymentCapabilities[paymentCapabilityIndex]))) declaresPaymentMetadata = true;
    }
    if (declaresPaymentMetadata) {
      settingsKeys.push(paymentMetadataKey);
      var paymentPolicy = packageModel.ResourcePolicies && packageModel.ResourcePolicies.ApiEngines && packageModel.ResourcePolicies.ApiEngines[paymentMetadataKey];
      var paymentCode = text(paymentMetadata && paymentMetadata.ApiV8Code);
      var paymentRequired = ["ApiEngine:platform-payment-channel-metadata@v1.0.0", "V8.Method.RunPlatformApiRuntime:PaymentChannelMetadata", "V8.Method.RequirePaymentGatewayContext", "ServerFeature:NativePaymentGatewayV1"];
      if (text(info.AppId) !== "app.microi.sys-config" || compareVersions(info.Version, "v8.6.16") < 0
          || !/^v?\d+\.\d+\.\d+$/i.test(text(info.ServerMinVersion)) || compareVersions(info.ServerMinVersion, "9.0.2") < 0
          || !paymentMetadata || text(paymentMetadata.Id) !== "019e2df0-9012-7a12-9802-000000000001"
          || text(paymentMetadata.Version) !== "v1.0.0" || text(paymentMetadata.ApiAddress) !== "/apiengine/" + paymentMetadataKey
          || text(paymentMetadata.ApiRoutes) !== "" || text(paymentMetadata.RequestType).toUpperCase() !== "POST"
          || Number(paymentMetadata.IsEnable) !== 1 || Number(paymentMetadata.IsDeleted) !== 0
          || Number(paymentMetadata.AllowAnonymous) !== 0 || Number(paymentMetadata.StopHttp) !== 0
          || Number(paymentMetadata.EnableLog) !== 0 || Number(paymentMetadata.LogParam) !== 0 || Number(paymentMetadata.LogResult) !== 0
          || text(paymentMetadata.ApiRole) !== "[]" || !paymentPolicy || paymentPolicy.Ownership !== "Platform" || paymentPolicy.UpgradePolicy !== "Managed"
          || paymentCode.indexOf("/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1") !== 0 || paymentCode.indexOf("Version: v1.0.0") < 0
          || paymentCode.indexOf("MetadataFieldsOnly") < 0 || paymentCode.indexOf("RuntimeKey: 'PaymentChannelMetadata'") < 0) {
        throw new Error("升级资源[" + name + "]缺少完整版本化支付元数据契约");
      }
      for (var paymentRequiredIndex = 0; paymentRequiredIndex < paymentRequired.length; paymentRequiredIndex++) {
        if (paymentCapabilities.indexOf(paymentRequired[paymentRequiredIndex]) < 0) throw new Error("升级资源[" + name + "]缺少支付宿主能力声明");
      }
    }
    settingsKeys = settingsKeys.concat(frameworkStatusKeys);
    assertExactEngineKeys(packageModel, settingsKeys, name);
  }
  if (name === "app.microi.message-notification.json") {
    var notificationKeys = [
      "msg_event", "msg_internal_list", "msg_internal_mark_read",
      "platform-chat-system-message", "platform-chat-runtime",
      "platform-message-notification-custom-hook", "wechat_send_tpl_msg"
    ];
    // 历史提醒包保留原三个接口闭包；合并中心的新版本必须同时包含原表配置接口。
    var reminderKeys = ["platform-reminder-runtime", "platform-reminder-official-feed", "platform-reminder-tick"];
    var declaresUnifiedNotification = compareVersions(info.Version, "v1.0.19") >= 0 || !!findEngine(packageModel, "platform-message-notification-config");
    if (declaresUnifiedNotification) {
      reminderKeys.push("platform-message-notification-config");
    }
    var declaresReminders = declaresUnifiedNotification || countRows(packageModel.DiyTables, "Name", "mci_platform_reminder") > 0;
    for (var reminderIndex = 0; reminderIndex < reminderKeys.length; reminderIndex++) {
      if (findEngine(packageModel, reminderKeys[reminderIndex])) declaresReminders = true;
    }
    if (declaresReminders) notificationKeys = notificationKeys.concat(reminderKeys);
    // 与离线发布契约保持同一精确闭包；维护入口不得在新版本中丢失，也不能被替换成匿名或租户 Hook。
    var maintenanceKey = "platform-chat-maintenance";
    var maintenanceEngine = findEngine(packageModel, maintenanceKey);
    var declaresMaintenance = compareVersions(info.Version, "v8.3.25") >= 0 || !!maintenanceEngine;
    var maintenanceCapabilities = asArray(info.RequiredPlatformCapabilities);
    for (var maintenanceIndex = 0; maintenanceIndex < maintenanceCapabilities.length; maintenanceIndex++) {
      if (text(maintenanceCapabilities[maintenanceIndex]).indexOf("ApiEngine:" + maintenanceKey + "@") === 0) declaresMaintenance = true;
    }
    if (declaresMaintenance) notificationKeys.push(maintenanceKey);
    assertExactEngineKeys(packageModel, notificationKeys, name);
    if (declaresMaintenance) {
      if (!/^v?\d+\.\d+\.\d+$/i.test(text(info.ServerMinVersion)) || compareVersions(info.ServerMinVersion, "8.6.5") < 0) {
        throw new Error("升级资源[" + name + "]聊天维护最低后端版本必须为 8.6.5 或更高");
      }
      var maintenancePolicy = packageModel.ResourcePolicies.ApiEngines[maintenanceKey];
      if (!maintenanceEngine || text(maintenanceEngine.Id) !== "019e29b3-2400-7b91-9801-000000000001"
          || text(maintenanceEngine.Version) !== "v1.0.0"
          || text(maintenanceEngine.ApiAddress) !== "/apiengine/platform-chat-maintenance"
          || Number(maintenanceEngine.AllowAnonymous) !== 0 || Number(maintenanceEngine.StopHttp) !== 0
          || text(maintenanceEngine.ApiRole) !== '["$authenticated"]'
          || text(maintenancePolicy.Ownership) !== "Platform" || text(maintenancePolicy.UpgradePolicy) !== "Managed"
          || maintenanceCapabilities.indexOf("ApiEngine:platform-chat-maintenance@v1.0.0") < 0
          || text(maintenanceEngine.ApiV8Code).indexOf("V8.Method.ManageManagedStorageMaintenance") < 0) {
        throw new Error("升级资源[" + name + "]聊天维护接口身份、权限或宿主准入能力契约不完整");
      }
    }
  }
  if (name === "app.microi.ai-engine.json") {
    if (compareVersions(info.Version, "v7.8.2") >= 0
        && (!/^v?\d+\.\d+\.\d+$/i.test(text(info.ServerMinVersion)) || compareVersions(info.ServerMinVersion, "9.0.2") < 0
          || asArray(info.RequiredPlatformCapabilities).indexOf("ServerFeature:AiLocalMediaAdmissionManagedProtocolV1") < 0)) {
      throw new Error("升级资源[" + name + "]缺少9.0.2本机媒体可信准入宿主依赖");
    }
    // 保留旧AI包的精确四接口契约；新增会话归档只随9.0.6及以后完整包接受。
    var expectedAiEngineKeys = [
      "mci_ai_data_assistant", "platform-ai-account", "platform-ai-runtime",
      "platform-ai-custom-hook"
    ];
    if (compareVersions(info.Version, "v9.0.6") >= 0) expectedAiEngineKeys.push("platform-mcp-conversation");
    // 新能力有独立的受管接口；保持历史包的精确闭包，不给旧版本静默追加权限。
    if (compareVersions(info.Version, "v9.0.8") >= 0) expectedAiEngineKeys.push("platform-local-media-limits");
    expectedAiEngineKeys = expectedAiEngineKeys.concat(validateOfficialAiTrialPackage(packageModel));
    assertExactEngineKeys(packageModel, expectedAiEngineKeys, name);
    if (compareVersions(info.Version, "v9.0.8") >= 0) {
      var mediaLimits = findEngine(packageModel, "platform-local-media-limits");
      var mediaLimitsPolicy = packageModel.ResourcePolicies && packageModel.ResourcePolicies.ApiEngines
        && packageModel.ResourcePolicies.ApiEngines["platform-local-media-limits"];
      var mediaLimitsCapabilities = asArray(info.RequiredPlatformCapabilities);
      // 每个已发布能力边界绑定独立正文；新测量能力不得改写9.0.8/9.0.9历史合同。
      var mediaLimitsCompat = compareVersions(info.Version, "v9.0.9") >= 0;
      var mediaLimitsMeasurement = compareVersions(info.Version, "v9.1.0") >= 0;
      var mediaLimitsTimeout = compareVersions(info.Version, "v9.1.3") >= 0;
      var mediaLimitsVersion = mediaLimitsTimeout ? 'v1.2.0' : mediaLimitsMeasurement ? "v1.1.0" : mediaLimitsCompat ? "v1.0.1" : "v1.0.0";
      var mediaLimitsSha = mediaLimitsTimeout ? '6cd74c0bc43b9c7de9b153d04401a5908444e9b9ae2e45d070d111aac532dd6a' : mediaLimitsMeasurement
        ? "1c21adc4de3e62220f60c8db6fd583da1a2c4aa209ed757cb0aa00db4dab771c"
        : mediaLimitsCompat
        ? "d184f26a827232bb3f434a2cafe1742ff9753a4c9ede109673f078199322ef96"
        : "5852feec09175bc7a919e7a9e45b6dd220d2df58712d9e47ce3a8f4b5f010c39";
      if (mediaLimitsTimeout && (compareVersions(info.ServerMinVersion, "9.2.2") < 0 || mediaLimitsCapabilities.indexOf("AiLocalMediaTimeouts/1") < 0)
          || compareVersions(info.ServerMinVersion, mediaLimitsMeasurement ? "9.1.11" : "9.1.10") < 0
          || mediaLimitsMeasurement && ["ServerFeature:AiLocalMediaMeasurementV1",
            "AiLocalMediaMeasurement/1", "LocalMediaMeasurementControl/1"].some(function(capability) {
              return mediaLimitsCapabilities.indexOf(capability) < 0;
            })
          || !mediaLimits || text(mediaLimits.Version) !== mediaLimitsVersion
          || text(mediaLimits.Id) !== "01M7HV60AZ5W2YG8P3Q2BM5PX0"
          || text(mediaLimits.ApiName) !== "本地媒体并发上限配置"
          || Number(mediaLimits.IsEnable) !== 1 || Number(mediaLimits.IsDeleted) !== 0
          || text(mediaLimits.ApiAddress) !== "/apiengine/platform-local-media-limits"
          || Number(mediaLimits.AllowAnonymous) !== 0 || Number(mediaLimits.StopHttp) !== 0
          || text(mediaLimits.ApiRole) !== '[{"Id":"$authenticated","Name":"已登录用户"}]'
          || !mediaLimitsPolicy || text(mediaLimitsPolicy.Ownership) !== "Platform"
          || text(mediaLimitsPolicy.UpgradePolicy) !== "Managed"
          || mediaLimitsCapabilities.indexOf("ApiEngine:platform-local-media-limits@" + mediaLimitsVersion) < 0
          || mediaLimitsCapabilities.indexOf("V8.Method.RunPlatformApiRuntime:LocalMediaLimits") < 0
          || sha256(mediaLimits.ApiV8Code) !== mediaLimitsSha) {
        throw new Error("升级资源[" + name + "]缺少9.1.10媒体并发窄接口身份、权限或宿主依赖");
      }
    }
    var aiAccount = findEngine(packageModel, "platform-ai-account");
    var aiRuntime = findEngine(packageModel, "platform-ai-runtime");
    var aiAccountCode = text(aiAccount && aiAccount.ApiV8Code);
    var aiRuntimeCode = text(aiRuntime && aiRuntime.ApiV8Code);
    if (compareVersions(info.Version, "v6.3.6") < 0
        || !aiAccount || compareVersions(aiAccount.Version, "v1.1.0") < 0
        || aiAccountCode.indexOf("PAYMENT_COMPLETE_MANAGED_V1") < 0
        || aiAccountCode.indexOf("RequireManagedProtocolContext") < 0
        || !aiRuntime || compareVersions(aiRuntime.Version, "v1.0.0") < 0
        || aiRuntimeCode.indexOf("AI_RUNTIME_MANAGED_NON_STREAM_V1") < 0
        || aiRuntimeCode.indexOf("V8.AI.Chat") < 0
        || aiRuntimeCode.indexOf("V8.AI.NL2SQL") < 0
        || aiRuntimeCode.indexOf("V8.AI.NL2V8") < 0
        || aiRuntimeCode.indexOf("platform-ai-custom-hook") < 0) {
      throw new Error("升级资源[" + name + "]缺少 v6.3.6 AI 支付或非流式 Managed 运行时契约");
    }
    var aiCapabilities = asArray(info.RequiredPlatformCapabilities);
    var requiredAiCapabilities = [
      "ApiEngine:platform-ai-account@v1.1.0",
      "ApiEngine:platform-ai-runtime@v1.0.0",
      "V8.Method.RequireManagedProtocolContext",
      "V8.AI.UpdateConversationTitle",
      "V8.AI.Chat",
      "V8.AI.RecognizeIntent",
      "V8.AI.NL2SQL",
      "V8.AI.NL2V8"
    ];
    for (var capabilityIndex = 0; capabilityIndex < requiredAiCapabilities.length; capabilityIndex++) {
      if (aiCapabilities.indexOf(requiredAiCapabilities[capabilityIndex]) < 0) {
        throw new Error("升级资源[" + name + "]缺少能力 " + requiredAiCapabilities[capabilityIndex]);
      }
    }
    validateTableClosure(packageModel, name, [
      "mic_sub_provider", "mic_sub_model", "mic_sub_plan", "mic_sub_order", "mic_sub_user",
      "mic_sub_usage", "mic_sub_alipay_config", "mic_sub_apikey", "mic_sub_apikey_binduser",
      "mci_ai_token_account", "mci_ai_token_log"
    ], ["mci_ai_app_version", "mci_ai_app_file", "sys_microistore", "sys_user"]);
    var promptPreviewCount = 0;
    var aiColumns = asArray(packageModel.PhysicalColumns);
    for (var columnIndex = 0; columnIndex < aiColumns.length; columnIndex++) {
      if (rowName(aiColumns[columnIndex], "TABLE_NAME") === "mci_ai_token_log"
          && rowName(aiColumns[columnIndex], "COLUMN_NAME") === "promptpreview") promptPreviewCount++;
    }
    if (promptPreviewCount !== 1) {
      throw new Error("升级资源[" + name + "]缺少唯一 mci_ai_token_log.PromptPreview");
    }
  }
  if (name === "app.microi.saas-engine.json") {
    var microiInit = findEngine(packageModel, "microi-init");
    var microiInitCode = text(microiInit && microiInit.ApiV8Code);
    if (compareVersions(info.Version, "v7.5.46") < 0
        || !microiInit
        || compareVersions(microiInit.Version, "v2.0.2") < 0
        || microiInitCode.indexOf("GetCurrentToken(rawToken, osClient)") < 0
        || microiInitCode.indexOf("RefreshLoginUser(") < 0
        || microiInitCode.indexOf("GetLegacyInitMenuTree(rawToken, osClient)") < 0
        || microiInitCode.indexOf("safeCurrentUserProjection") < 0
        || microiInitCode.indexOf("DataAppend: { OsClient: osClient }") < 0
        || microiInitCode.indexOf("GetFormData({") >= 0
        || microiInitCode.indexOf("GetTableDataTree") >= 0) {
      throw new Error("升级资源[" + name + "]缺少 v7.5.46 安全 microi-init v2.0.2 契约");
    }
    if (!findEngine(packageModel, "platform-create-tenant")
        || !findEngine(packageModel, "platform-external-login-binding")
        || !findEngine(packageModel, "platform-wechat-user-binding")
        || findEngine(packageModel, "platform-user-update-preferences")
        || findEngine(packageModel, "platform-sys-user-admin")
        || findEngine(packageModel, "platform-sys-menu")) {
      throw new Error("升级资源[" + name + "]平台接口所有权闭包不正确");
    }
  }
  if (name === "app.microi.store.json") {
    var officialResourceEngine = findEngine(packageModel, "get-microi-upgrade-resource");
    var officialResourceCode = text(officialResourceEngine && officialResourceEngine.ApiV8Code);
    var storeCapabilities = asArray(info.RequiredPlatformCapabilities);
    var deliveredCapabilities = asArray(info.Capabilities);
    var packageStorageEngine = findEngine(packageModel, "microi-store-package-storage");
    var packageStorageCode = text(packageStorageEngine && packageStorageEngine.ApiV8Code);
    if (compareVersions(info.Version, "v7.5.57") < 0
        || !officialResourceEngine
        || compareVersions(officialResourceEngine.Version, "v1.3.5") < 0
        || Number(officialResourceEngine.AllowAnonymous) !== 1
        || officialResourceCode.indexOf("V8.Method.AuthorizeOfficialResourcePublish") < 0
        || storeCapabilities.indexOf("V8.Method.AuthorizeOfficialResourcePublish") < 0
        || storeCapabilities.indexOf("ApiEngine:get-microi-upgrade-resource@v1.3.5") < 0
        || !packageStorageEngine
        || compareVersions(packageStorageEngine.Version, "v1.2.1") < 0
        || Number(packageStorageEngine.StopHttp) !== 1
        || packageStorageCode.indexOf("MARKETPLACE_PACKAGE_UPLOAD_BASE64_SINGLE_ATTEMPT_V1") < 0
        || deliveredCapabilities.indexOf("ApiEngine:microi-store-package-storage@v1.2.1") < 0
        || !findEngine(packageModel, "platform-marketplace-source")
        || !findEngine(packageModel, "platform-marketplace-source-hook")
        || findEngine(packageModel, "platform-user-update-preferences")
        || findEngine(packageModel, "platform-sys-user-admin")) {
      throw new Error("升级资源[" + name + "]缺少 v1.3.5 首页资源闭包验证、官方 live 接口投影、缓存自更新、物理表兼容、单次 HDFS 写入、发布授权或商城接口所有权闭包不正确");
    }
  }
}

// OFFICIAL_RESOURCE_RUNTIME_MINIMUMS_V1: 列表元数据必须与同一个已校验包一致，
// 未声明的最低版本清空旧值；不能把上一版的兼容性承诺带到新包。
function packageRuntimeMinimums(info) {
  var output = {};
  var fields = ["ServerMinVersion", "ClientMinVersion"];
  for (var index = 0; index < fields.length; index++) {
    var key = fields[index];
    var raw = info && info[key];
    var value = text(raw).trim();
    if (raw != null && typeof raw !== 'string'
        || value && (!/^v?\d+\.\d+\.\d+(?:\.\d+)?$/i.test(value) || value.length > 48
          || value.replace(/^v/i, '').split('.').some(function(part) {
            return !isFinite(Number(part)) || Number(part) > 2147483647;
          }))) {
      throw new Error("官方应用最低版本格式不正确：" + key);
    }
    output[key] = value;
  }
  return output;
}

function readDeclarativePackageDdl(sql, declaredTableName, normalizeInnoDbStorageSuffix) {
    sql=String(sql||'');if(!sql.trim()||sql.length>2097152)throw new Error('应用包DDL为空或超过有界长度');
    var tokens=[],i=0,ended=false;
    function token(kind,value){if(ended)throw new Error('应用包DDL禁止多语句');tokens.push({Kind:kind,Value:value,Upper:value.toUpperCase()});}
    while(i<sql.length){
        var c=sql.charAt(i),n=sql.charAt(i+1);
        if(/\s/.test(c)){i++;continue;}
        if(c==='-'&&n==='-'){i+=2;while(i<sql.length&&sql.charAt(i)!=='\n'&&sql.charAt(i)!=='\r')i++;continue;}
        if(c==='#'){while(i<sql.length&&sql.charAt(i)!=='\n'&&sql.charAt(i)!=='\r')i++;continue;}
        if(c==='/'&&n==='*'){
            if(sql.charAt(i+2)==='!'||sql.charAt(i+2)==='+'||(/^m!$/i).test(sql.substring(i+2,i+4)))throw new Error('应用包DDL禁止可执行注释和提示');
            var close=sql.indexOf('*/',i+2);if(close<0)throw new Error('应用包DDL注释未闭合');
            if(sql.substring(i+2,close).indexOf('/*')>=0)throw new Error('应用包DDL禁止歧义嵌套注释');i=close+2;continue;
        }
        if(c===';'){if(ended)throw new Error('应用包DDL禁止多语句');ended=true;i++;continue;}
        if(c==="'"||c==='"'||c==='`'||c==='['){
            var quote=c==='['?']':c,kind=c==="'"?'string':'identifier',value='',closed=false;i++;
            while(i<sql.length){var q=sql.charAt(i++);
                if(q==='\\')throw new Error('应用包DDL拒绝反斜杠引号歧义；字符串请使用标准重复引号');
                if(q===quote){if(sql.charAt(i)===quote){value+=quote;i++;continue;}closed=true;break;}value+=q;
            }
            if(!closed)throw new Error('应用包DDL引号未闭合');token(kind,value);continue;
        }
        var word=/^[A-Za-z_][A-Za-z0-9_$]*/.exec(sql.substring(i));
        if(word){token('word',word[0]);i+=word[0].length;continue;}
        var number=/^\d+(?:\.\d+)?/.exec(sql.substring(i));
        if(number){token('number',number[0]);i+=number[0].length;continue;}
        if('(),.=+-'.indexOf(c)>=0){token('symbol',c);i++;continue;}
        throw new Error('应用包DDL包含不支持的语法字符');
    }
    var at=0;
    function wordIs(pos,value){return tokens[pos]&&tokens[pos].Kind==='word'&&tokens[pos].Upper===value;}
    function take(value){if(!wordIs(at,value))throw new Error('应用包DDL仅支持声明式CREATE/ALTER列/INDEX');at++;}
    function identifier(){var t=tokens[at++];if(!t||(t.Kind!=='word'&&t.Kind!=='identifier')||!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(t.Value))throw new Error('应用包DDL目标标识符无效');return t.Value;}
    var kind='',table='',index='';
    if(wordIs(at,'CREATE')){
        at++;
        if(wordIs(at,'TABLE')){at++;if(wordIs(at,'IF')){take('IF');take('NOT');take('EXISTS');}table=identifier();kind='table';}
        else{if(wordIs(at,'UNIQUE'))at++;take('INDEX');index=identifier();take('ON');table=identifier();kind='index';}
    }else if(wordIs(at,'ALTER')){
        at++;take('TABLE');table=identifier();kind='alter';
        if(!['ADD','MODIFY','ALTER','DROP'].some(function(w){return wordIs(at,w);}))throw new Error('应用包ALTER仅支持列或索引声明');
        if(wordIs(at,'DROP')&&!wordIs(at+1,'COLUMN')&&!wordIs(at+1,'INDEX')&&!wordIs(at+1,'CONSTRAINT'))throw new Error('应用包ALTER DROP仅支持列或索引约束');
        if(wordIs(at,'ADD')){var a=at+1;if(wordIs(a,'UNIQUE'))a++;if(wordIs(a,'INDEX')||wordIs(a,'KEY')){at=a+1;index=identifier();kind='index';}}
    }else throw new Error('应用包DDL禁止DML、动态执行和未知声明');
    if(String(declaredTableName||'').toLowerCase()!==table.toLowerCase())throw new Error('应用包DDL真实目标与TableName不一致');
    if(!tokens[at]||(kind!=='alter'&&tokens[at].Value!=='('))throw new Error('应用包DDL必须包含结构定义，不能从查询创建数据');
    var depth=0,outerClosed=-1;
    for(var j=at;j<tokens.length;j++){
        var t=tokens[j];
        if(t.Kind==='symbol'&&t.Value==='(')depth++;
        if(t.Kind==='symbol'&&t.Value===')'){depth--;if(depth<0)throw new Error('应用包DDL括号无效');if(depth===0&&outerClosed<0)outerClosed=j;}
        if(t.Kind!=='word')continue;
        if(['SELECT','INSERT','REPLACE','MERGE','TRUNCATE','EXEC','EXECUTE','CALL','GRANT','REVOKE','INTO','LOAD','DUMPFILE','OUTFILE','PREPARE','DEALLOCATE','DO','HANDLER','RENAME','AS','GO','BEGIN','END'].indexOf(t.Upper)>=0)throw new Error('应用包DDL禁止DML、动态执行和非声明式表达式');
        if((t.Upper==='UPDATE'||t.Upper==='DELETE')&&!(wordIs(j-1,'ON')&&['CURRENT_TIMESTAMP','CASCADE','RESTRICT','NO','SET'].some(function(w){return wordIs(j+1,w);})))throw new Error('应用包DDL禁止数据更新');
        if(t.Upper==='SET'&&!wordIs(j-1,'CHARACTER')&&!wordIs(j-1,'DELETE')&&!wordIs(j-1,'UPDATE'))throw new Error('应用包DDL禁止会话或动态赋值');
    }
    if(depth!==0||(kind!=='alter'&&outerClosed<0))throw new Error('应用包DDL结构括号未闭合');
    // CREATE TABLE尾部仅接受已发行的声明式存储/字符集/注释选项；拒绝AS SELECT/第二块。
    if(kind==='table')for(var tail=outerClosed+1;tail<tokens.length;tail++){
        var option=tokens[tail];if(option.Kind==='string'||option.Kind==='number'||option.Value==='=')continue;
        if(option.Kind!=='word'||!/^(ENGINE|INNODB|MYISAM|DEFAULT|CHARSET|CHARACTER|SET|COLLATE|ROW_FORMAT|DYNAMIC|COMPACT|COMPRESSED|REDUNDANT|COMMENT|AUTO_INCREMENT|UTF8[A-Z0-9_]*|LATIN1[A-Z0-9_]*)$/.test(option.Upper))throw new Error('应用包CREATE尾部包含未支持选项');
    }
    if(kind==='index'&&outerClosed!==tokens.length-1)throw new Error('应用包INDEX尾部包含未支持语法');
    // Use the already validated token model, never a global SQL replacement:
    // comments/default string literals may themselves contain ROW_FORMAT text.
    if (normalizeInnoDbStorageSuffix === true) {
        if (kind !== 'table') return null;
        var options = tokens.slice(outerClosed + 1), engine = '', formatFound = false;
        for (var optionIndex = 0; optionIndex < options.length; optionIndex++) {
            var currentOption = options[optionIndex];
            if (currentOption.Kind !== 'word') continue;
            var valueIndex = optionIndex + 1;
            if (options[valueIndex] && options[valueIndex].Value === '=') valueIndex++;
            var optionValue = options[valueIndex];
            if (currentOption.Upper === 'ENGINE' && optionValue) engine = optionValue.Upper;
            if (currentOption.Upper === 'ROW_FORMAT' && optionValue) {
                formatFound = true;
                if (/^(COMPACT|REDUNDANT|DEFAULT)$/.test(optionValue.Upper)) {
                    optionValue.Value = 'DYNAMIC'; optionValue.Upper = 'DYNAMIC';
                }
            }
        }
        if (engine !== 'INNODB') return null;
        if (!formatFound) options.push({Kind:'word',Value:'ROW_FORMAT'}, {Kind:'symbol',Value:'='}, {Kind:'word',Value:'DYNAMIC'});
        return options.map(function(option) {
            return option.Kind === 'string' ? "'" + option.Value.replace(/'/g, "''") + "'" : option.Value;
        }).join(' ');
    }
    return {Kind:kind,TableName:table,IndexName:index};
}

function validateOfficialIndexTableDependencies(name, model) {
    var statements = model.DDLStatements || [];
    var tables = Object.create(null);
    var indexes = [];
    for (var i = 0; i < statements.length; i++) {
        var row = statements[i];
        var object = readDeclarativePackageDdl(row.DDL, row.TableName);
        var table = object.TableName.toLowerCase();
        if (object.Kind === 'table') {
            if (tables[table]) throw new Error(name + ' 中 ' + table + ' 的建表声明重复');
            tables[table] = true;
        } else if (object.Kind === 'index') {
            indexes.push(object);
        }
    }
    for (var j = 0; j < indexes.length; j++) {
        var index = indexes[j];
        if (!tables[index.TableName.toLowerCase()]) {
            throw new Error(name + ' 中 ' + index.TableName + ' 缺少建表声明，无法安装索引 ' + index.IndexName);
        }
    }
}

function validatePublishResource(name, content) {
  if (!content || content.length < 20) {
    throw new Error("升级资源[" + name + "]内容为空或过短");
  }
  var engineKey = getEngineKey(name);
  if (engineKey) {
    if (content.indexOf("ApiEngineKey: " + engineKey) < 0 || !parseVersionFromCode(content)) {
      throw new Error("升级资源[" + name + "]接口标识或版本头不正确");
    }
    return { Version: parseVersionFromCode(content) };
  }

  var packageModel;
  try {
    packageModel = JSON.parse(content);
  } catch (ex) {
    throw new Error("升级资源[" + name + "]不是合法 JSON：" + ex.message);
  }
  var expectedNames = {
    "app.microi.store.json": "应用商城",
    "app.microi.form-engine.json": "表单引擎",
    "app.microi.module-engine.json": "模块引擎",
    "app.microi.saas-engine.json": "SaaS引擎",
    "app.microi.sso.json": "SSO 身份联邦",
    "app.microi.sys_user.json": "系统账号",
    "app.microi.sys-config.json": "系统设置",
    "app.microi.message-notification.json": "消息通知",
    "app.microi.ai-engine.json": "AI助手",
    "app.microi.sys-log.json": "系统日志/监控"
  };
  if (!packageModel.PackageInfo
      || text(packageModel.PackageInfo.Name) !== expectedNames[name]
      || !text(packageModel.PackageInfo.Version)) {
    throw new Error("升级资源[" + name + "]包名或版本不正确");
  }
  validateV8FirstPackage(name, packageModel);
  packageRuntimeMinimums(packageModel.PackageInfo);
  validatePackageChangeLog(packageModel);
  return {
    Version: text(packageModel.PackageInfo.Version),
    PackageModel: packageModel,
    ExactSelections: exactPackageSelections(packageModel, name)
  };
}

// OFFICIAL_RESOURCE_CHANGELOG_BEFORE_POINTER_V1：升级资源专用发布也必须先持久化
// 当前精确版本的更新日志，不能只在包正文携带 ChangeLog 而让商城详情缺少记录。
// 日志独立提交后再更新包指针，后续包写入失败也不丢失发布历史；同内容重试复用日志。
function validatePackageChangeLog(packageModel) {
  var info = packageModel && packageModel.PackageInfo || {};
  var changeLog = info.ChangeLog || {};
  if (!text(info.Version) || text(changeLog.Version) !== text(info.Version)) {
    throw new Error('官方应用更新日志版本必须精确匹配包版本');
  }
  for (var i = 0; i < 3; i++) {
    var field = ['Title', 'ChangeType', 'Content'][i];
    if (!text(changeLog[field]).trim()) throw new Error('官方应用更新日志缺少 ' + field);
  }
  return changeLog;
}

function ensurePackageChangeLog(storeId, packageModel) {
  var changeLog = validatePackageChangeLog(packageModel);
  function readRows() {
    return V8.Db.FromSql('SELECT Id,Version,Title,ChangeType,Content,IsDeleted FROM sys_microistore_changelog WHERE StoreId=@p0 AND Version=@p1')
      .AddInParameter('@p0', storeId).AddInParameter('@p1', changeLog.Version).ToArray();
  }
  var existing = readRows();
  if (existing && existing.length > 0) {
    for (var i = 0; i < existing.length; i++) {
      if (Number(existing[i].IsDeleted || 0) !== 1
          && text(existing[i].Title) === text(changeLog.Title)
          && text(existing[i].ChangeType) === text(changeLog.ChangeType)
          && text(existing[i].Content) === text(changeLog.Content)) return;
    }
    throw new Error('官方应用当前版本更新日志已存在且内容不一致，必须使用新版本发布：' + changeLog.Version);
  }
  var saved = V8.FormEngine.AddFormData('sys_microistore_changelog', {
    Id: String(V8.Method.NewGuid()), StoreId: storeId, Version: changeLog.Version,
    Title: changeLog.Title, ChangeType: changeLog.ChangeType, Content: changeLog.Content,
    ReleaseTime: text(changeLog.ReleaseTime) || DateNow('yyyy-MM-dd HH:mm:ss'),
    IsDeleted: 0, OsClient: V8.OsClient
  });
  if (!saved || saved.Code !== 1) throw new Error('官方应用更新日志保存失败：' + text(saved && saved.Msg));
  var verified = readRows();
  if (!verified || verified.length !== 1
      || text(verified[0].Content) !== text(changeLog.Content)
      || text(verified[0].Title) !== text(changeLog.Title)
      || text(verified[0].ChangeType) !== text(changeLog.ChangeType)
      || Number(verified[0].IsDeleted || 0) === 1) {
    throw new Error('官方应用更新日志写入后强回读不一致：' + changeLog.Version);
  }
}

var liveApiEngineFields = [
  "ApiName", "ApiEngineKey", "ApiAddress", "ApiRoutes", "IsEnable", "ApiV8Code", "ApiRole",
  "AllowAnonymous", "Files", "Category", "EnableLog", "StopHttp", "Timeout",
  "MaxStatements", "LimitMemory", "LimitRecursion", "Lock", "LockKey", "ResponseFile",
  "ResponseType", "TestParam", "ApiRemark", "V8Limit", "V8Unlimited", "Version",
  "ChangeHistory"
];

var liveApiEngineDefaults = {
  IsEnable: 1,
  ApiRole: "[]",
  ApiRoutes: "",
  AllowAnonymous: 0,
  Files: "[]",
  Category: "",
  EnableLog: 0,
  StopHttp: 0,
  Timeout: 600,
  MaxStatements: 100000000,
  LimitMemory: 2048,
  LimitRecursion: 5000,
  Lock: 0,
  LockKey: "",
  ResponseFile: 0,
  ResponseType: "",
  TestParam: "",
  ApiRemark: "",
  V8Limit: 0,
  V8Unlimited: 0,
  ChangeHistory: ""
};

var numericLiveApiEngineFields = {
  IsEnable: true,
  AllowAnonymous: true,
  EnableLog: true,
  StopHttp: true,
  Timeout: true,
  MaxStatements: true,
  LimitMemory: true,
  LimitRecursion: true,
  Lock: true,
  ResponseFile: true,
  V8Limit: true,
  V8Unlimited: true,
  IsDeleted: true
};

function comparableLiveApiEngineValue(name, value) {
  if (numericLiveApiEngineFields[name]) return Number(value || 0);
  if (value && typeof value === "object") return JSON.stringify(value);
  return text(value);
}

function buildLiveApiEngineModel(source, id) {
  var model = {
    Id: id,
    IsDeleted: 0
  };
  for (var fieldIndex = 0; fieldIndex < liveApiEngineFields.length; fieldIndex++) {
    var fieldName = liveApiEngineFields[fieldIndex];
    var fieldValue = source[fieldName];
    if (fieldName === "ApiName" && (fieldValue === undefined || fieldValue === null || text(fieldValue) === "")) {
      fieldValue = source.Name || source.ApiEngineKey;
    }
    if (fieldName === "Version" && (fieldValue === undefined || fieldValue === null || text(fieldValue) === "")) {
      fieldValue = parseVersionFromCode(source.ApiV8Code);
    }
    if ((fieldValue === undefined || fieldValue === null)
        && Object.prototype.hasOwnProperty.call(liveApiEngineDefaults, fieldName)) {
      fieldValue = liveApiEngineDefaults[fieldName];
    }
    if (fieldValue !== undefined && fieldValue !== null) model[fieldName] = fieldValue;
  }
  return model;
}

function liveManagedEngineEquals(current, expected) {
  if (!current || Number(current.IsDeleted || 0) !== 0) return false;
  if (text(current.Id) !== text(expected.Id)) return false;
  for (var fieldIndex = 0; fieldIndex < liveApiEngineFields.length; fieldIndex++) {
    var fieldName = liveApiEngineFields[fieldIndex];
    if (expected[fieldName] === undefined || expected[fieldName] === null) continue;
    if (comparableLiveApiEngineValue(fieldName, current[fieldName])
        !== comparableLiveApiEngineValue(fieldName, expected[fieldName])) {
      return false;
    }
  }
  return true;
}

function readLiveApiEngineRows(apiEngineKey, forUpdate) {
  // sys_apiengine 属于当前 V8 租户数据库，本表没有 OsClient 物理列；租户隔离
  // 由受权 iTdos 执行上下文选择数据库完成，不能虚构不存在的过滤字段。
  return V8.Db.FromSql(
    "SELECT * FROM sys_apiengine WHERE LOWER(ApiEngineKey)=LOWER(@p0)"
    + (forUpdate ? " FOR UPDATE" : "")
  ).AddInParameter("@p0", apiEngineKey)
    .ToArray() || [];
}

function readLiveApiEngineById(id) {
  if (!id) return null;
  return V8.Db.FromSql(
    "SELECT * FROM sys_apiengine WHERE Id=@p0"
  ).AddInParameter("@p0", id)
    .First();
}

function removeLiveApiEngineCacheValue(value) {
  if (value === undefined || value === null || text(value) === "") return;
  V8.Cache.Remove(
    "Microi:" + V8.OsClient + ":FormData:sys_apiengine:" + text(value).toLowerCase()
  );
}

function liveApiEngineRouteAliases(model) {
  model = model || {};
  var values = [model.Id, model.ApiEngineKey, model.ApiAddress]
    .concat(text(model.ApiRoutes).split(";"));
  var aliases = [];
  var seen = {};
  for (var aliasIndex = 0; aliasIndex < values.length; aliasIndex++) {
    var alias = text(values[aliasIndex]).trim();
    var lower = alias.toLowerCase();
    if (!alias || seen[lower]) continue;
    seen[lower] = true;
    aliases.push(alias);
  }
  return aliases;
}

function invalidateLiveApiEngineCache(previous, latest) {
  previous = previous || {};
  latest = latest || {};
  var aliases = liveApiEngineRouteAliases(previous)
    .concat(liveApiEngineRouteAliases(latest));
  for (var aliasIndex = 0; aliasIndex < aliases.length; aliasIndex++) {
    removeLiveApiEngineCacheValue(aliases[aliasIndex]);
  }
}

// OFFICIAL_SELECTED_PROJECTION_V1：显式选择已发布资源及其接口，避免覆盖并行开发的其它母版接口。
function readSelectedProjectionKeys() {
  if (text(PARAM.ProjectionScope).trim() !== 'Selected') return [];
  var input = asArray(PARAM.ApiEngineKeys), keys = [];
  if (!input.length || input.length > 32) throw new Error('SelectedProjectionKeysRequired');
  for (var index = 0; index < input.length; index++) {
    var key = text(input[index]).trim().toLowerCase();
    if (!/^[a-z0-9_.:-]{1,100}$/.test(key) || keys.indexOf(key) >= 0)
      throw new Error('SelectedProjectionKeyInvalid');
    keys.push(key);
  }
  return keys;
}
function requiredProjectionResources(scope) {
  if (scope === 'SystemLog') return ['app.microi.sys-log.json'];
  if (!scope) return officialApplicationResourceNames;
  if (scope !== 'Selected') throw new Error('升级资源接口投影作用范围无效：UnsupportedProjectionScope');
  var input = asArray(PARAM.Resources), names = [];
  if (!input.length || input.length > officialApplicationResourceNames.length)
    throw new Error('SelectedProjectionResourcesRequired');
  readSelectedProjectionKeys();
  for (var index = 0; index < input.length; index++) {
    var name = text(input[index].Name || input[index].ResourceName).trim();
    if (officialApplicationResourceNames.indexOf(name) < 0 || names.indexOf(name) >= 0)
      throw new Error('SelectedProjectionResourceInvalid');
    names.push(name);
  }
  return names.sort();
}
function selectPublishedProjections(projections) {
  var keys = readSelectedProjectionKeys();
  if (!keys.length) return projections;
  return keys.map(function(key) {
    var matches = projections.filter(function(row) { return text(row.Engine.ApiEngineKey).toLowerCase() === key; });
    if (matches.length !== 1) throw new Error('SelectedProjectionOwnerNotUnique:' + key);
    return matches[0];
  });
}

function parseReconcileItems() {
  var projectionScope = text(PARAM.ProjectionScope).trim();
  var requiredResourceNames = requiredProjectionResources(projectionScope);
  var items = PARAM.Resources;
  if (typeof items === "string") items = JSON.parse(items);
  if (!items || typeof items.length !== "number") {
    throw new Error("官方接口投影缺少 Resources 快照列表");
  }
  var byName = {};
  for (var itemIndex = 0; itemIndex < items.length; itemIndex++) {
    var item = items[itemIndex] || {};
    var name = text(item.Name || item.ResourceName).trim();
    var expectedSha = text(item.ExpectedSha256 || item.ExpectedRemoteSha256).toLowerCase();
    if (requiredResourceNames.indexOf(name) < 0) {
      throw new Error("官方接口投影包含非固定应用资源：" + name);
    }
    if (!/^[a-f0-9]{64}$/.test(expectedSha)) {
      throw new Error("官方接口投影缺少有效资源 SHA-256：" + name);
    }
    if (byName[name]) throw new Error("官方接口投影资源名称重复：" + name);
    byName[name] = { Name: name, ExpectedSha256: expectedSha };
  }
  if (items.length !== requiredResourceNames.length) {
    throw new Error("官方接口投影必须包含全部 " + requiredResourceNames.length + " 个应用资源");
  }
  var normalized = [];
  for (var nameIndex = 0; nameIndex < requiredResourceNames.length; nameIndex++) {
    var requiredName = requiredResourceNames[nameIndex];
    if (!byName[requiredName]) throw new Error("官方接口投影缺少应用资源：" + requiredName);
    normalized.push(byName[requiredName]);
  }
  return normalized;
}

function preparePublishedApiEngineProjection() {
  var items = parseReconcileItems();
  lockPublishRows();
  var projections = [];
  var seenKeys = {};
  var packageHashes = {};
  for (var itemIndex = 0; itemIndex < items.length; itemIndex++) {
    var item = items[itemIndex];
    var current = readRawResource(item.Name);
    if (!current || current.Code !== 1 || !current.Data) {
      throw new Error(current && current.Msg ? current.Msg : "读取官方应用资源失败：" + item.Name);
    }
    var actualSha = text(current.Data.Sha256).toLowerCase();
    if (actualSha !== item.ExpectedSha256) {
      throw new Error(
        "官方应用资源[" + item.Name + "]在回读后发生变化，拒绝投影。Expected="
        + item.ExpectedSha256 + "，Actual=" + actualSha
      );
    }
    packageHashes[item.Name] = actualSha;
    var validated = validatePublishResource(item.Name, text(current.Data.Content));
    var packageModel = validated.PackageModel || {};
    if (item.Name === "app.microi.sys-log.json"
        && text(packageModel.PackageInfo && packageModel.PackageInfo.AppId) !== "app.microi.sys-log") {
      throw new Error("系统日志投影文件与 PackageInfo.AppId 不匹配");
    }
    ensurePackageChangeLog(current.Data.RowId, packageModel);
    var policies = packageModel.ResourcePolicies && packageModel.ResourcePolicies.ApiEngines;
    var engines = asArray(packageModel.SysApiEngines);
    for (var engineIndex = 0; engineIndex < engines.length; engineIndex++) {
      var engine = engines[engineIndex] || {};
      var key = text(engine.ApiEngineKey).trim();
      var lowerKey = key.toLowerCase();
      if (!key || seenKeys[lowerKey]) {
        throw new Error("官方应用资源存在跨包重复或空接口 Key：" + key);
      }
      seenKeys[lowerKey] = item.Name;
      var policy = policies && policies[key];
      if (!policy || (text(policy.UpgradePolicy) !== "Managed"
          && text(policy.UpgradePolicy) !== "CreateIfMissing")) {
        throw new Error("官方接口资源策略不完整：" + key);
      }
      projections.push({
        PackageName: item.Name,
        Engine: engine,
        Policy: text(policy.UpgradePolicy)
      });
    }
  }

  projections = selectPublishedProjections(projections);

  // 三个发布控制面接口同时拥有独立资源副本。投影前必须确认商城包内嵌源码
  // 与已发布 live 独立资源完全一致，避免包内旧副本覆盖刚发布的新控制面。
  for (var projectionIndex = 0; projectionIndex < projections.length; projectionIndex++) {
    var projection = projections[projectionIndex];
    var projectionKey = text(projection.Engine.ApiEngineKey);
    var standaloneName = standaloneControlPlaneResources[projectionKey];
    if (!standaloneName) continue;
    var standalone = readRawResource(standaloneName);
    if (!standalone || standalone.Code !== 1 || !standalone.Data
        || text(standalone.Data.Sha256).toLowerCase() !== sha256(projection.Engine.ApiV8Code)) {
      throw new Error("应用商城包内嵌控制面与独立资源不一致：" + projectionKey);
    }
  }
  return { Items: items, Projections: projections, PackageHashes: packageHashes };
}

function reconcilePublishedApiEngines() {
  var prepared = preparePublishedApiEngineProjection();
  var plans = [];
  var stats = {
    PackageCount: prepared.Items.length,
    ManagedCount: 0,
    CreateIfMissingCount: 0,
    ManagedCreated: 0,
    ManagedUpdated: 0,
    ManagedUnchanged: 0,
    TenantHookCreated: 0,
    TenantHookPreserved: 0
  };

  // 所有冲突在第一次写入前完成预检；接口最终返回 Code!=1 时整笔事务回滚。
  for (var projectionIndex = 0; projectionIndex < prepared.Projections.length; projectionIndex++) {
    var projection = prepared.Projections[projectionIndex];
    var engine = projection.Engine;
    var key = text(engine.ApiEngineKey);
    var rows = readLiveApiEngineRows(key, true);
    if (rows.length > 1) throw new Error("官方源存在重复接口 Key，拒绝自动合并：" + key);
    var existing = rows.length === 1 ? rows[0] : null;
    if (engine.Id && (!existing || (projection.Policy === "Managed"
        && text(existing.Id) !== text(engine.Id)))) {
      var idOwner = readLiveApiEngineById(engine.Id);
      if (idOwner && text(idOwner.ApiEngineKey).toLowerCase() !== key.toLowerCase()) {
        throw new Error(
          "官方接口稳定 Id 已被其它 Key 占用：" + engine.Id + " -> " + text(idOwner.ApiEngineKey)
        );
      }
    }
    plans.push({ Projection: projection, Existing: existing });
    if (projection.Policy === "Managed") stats.ManagedCount++;
    else stats.CreateIfMissingCount++;
  }

  for (var planIndex = 0; planIndex < plans.length; planIndex++) {
    var plan = plans[planIndex];
    var source = plan.Projection.Engine;
    var sourceKey = text(source.ApiEngineKey);
    if (plan.Projection.Policy === "CreateIfMissing" && plan.Existing) {
      stats.TenantHookPreserved++;
      continue;
    }

    var idAligned = false;
    if (plan.Projection.Policy === "Managed" && plan.Existing
        && text(plan.Existing.Id) !== text(source.Id)) {
      var previousId = text(plan.Existing.Id);
      var aligned = V8.Db.FromSql(
        "UPDATE sys_apiengine SET Id=@p0 WHERE Id=@p1 "
        + "AND LOWER(ApiEngineKey)=LOWER(@p2)"
      ).AddInParameter("@p0", source.Id)
        .AddInParameter("@p1", previousId)
        .AddInParameter("@p2", sourceKey)
        .ExecuteNonQuery();
      if (Number(aligned) !== 1) {
        throw new Error("官方 Managed 接口稳定 Id 对齐失败：" + sourceKey);
      }
      invalidateLiveApiEngineCache(plan.Existing, {
        Id: source.Id,
        ApiEngineKey: sourceKey,
        ApiAddress: source.ApiAddress
      });
      plan.Existing.Id = source.Id;
      idAligned = true;
    }

    var targetId = plan.Projection.Policy === "Managed"
      ? text(source.Id)
      : (plan.Existing ? text(plan.Existing.Id) : text(source.Id));
    if (!targetId) throw new Error("官方接口缺少稳定 Id：" + sourceKey);
    var model = buildLiveApiEngineModel(source, targetId);
    if (plan.Projection.Policy === "Managed" && plan.Existing && !idAligned
        && liveManagedEngineEquals(plan.Existing, model)) {
      stats.ManagedUnchanged++;
      continue;
    }

    var saveResult = plan.Existing
      ? V8.FormEngine.UptFormData("sys_apiengine", model)
      : V8.FormEngine.AddFormData("sys_apiengine", model);
    if (!saveResult || saveResult.Code !== 1) {
      throw new Error(
        "官方接口投影写入失败[" + sourceKey + "]："
        + text(saveResult && saveResult.Msg ? saveResult.Msg : "无错误消息")
      );
    }
    invalidateLiveApiEngineCache(plan.Existing, model);
    if (plan.Projection.Policy === "Managed") {
      if (plan.Existing) stats.ManagedUpdated++;
      else stats.ManagedCreated++;
    } else {
      stats.TenantHookCreated++;
    }
  }

  var projectionRows = [];
  for (var verifyIndex = 0; verifyIndex < prepared.Projections.length; verifyIndex++) {
    var expectedProjection = prepared.Projections[verifyIndex];
    var expectedEngine = expectedProjection.Engine;
    var expectedKey = text(expectedEngine.ApiEngineKey);
    var verifiedRows = readLiveApiEngineRows(expectedKey);
    if (verifiedRows.length !== 1) {
      throw new Error("官方接口投影回读数量不正确：" + expectedKey);
    }
    var verified = verifiedRows[0];
    if (expectedProjection.Policy === "Managed"
        && !liveManagedEngineEquals(verified, buildLiveApiEngineModel(expectedEngine, expectedEngine.Id))) {
      throw new Error("官方 Managed 接口投影后回读不一致：" + expectedKey);
    }
    projectionRows.push(
      expectedKey + "|" + expectedProjection.Policy + "|"
      + (expectedProjection.Policy === "Managed"
        ? sha256(expectedEngine.ApiV8Code) + "|" + text(expectedEngine.Version)
          + "|" + text(expectedEngine.ApiAddress) + "|" + text(expectedEngine.ApiRoutes)
          + "|" + text(expectedEngine.Id)
        : "present")
    );
  }
  projectionRows.sort();
  stats.VerifiedApiEngineCount = projectionRows.length;
  stats.ProjectionSha256 = sha256(projectionRows.join("\n"));
  stats.ApiEngineKeys = projectionRows.map(function (row) { return row.split("|")[0]; });
  stats.PackageHashes = prepared.PackageHashes;
  return stats;
}

function applyPublishResource(item, current) {
  var name = text(item.Name || item.ResourceName).trim();
  var content = text(item.Content);
  var validated = validatePublishResource(name, content);
  var engineKey = getEngineKey(name);
  var saveResult;
  if (engineKey) {
    saveResult = V8.FormEngine.UptFormData("sys_apiengine", {
      Id: current.Data.RowId,
      ApiV8Code: content,
      Version: validated.Version
    });
  } else {
    var exactSelections = validated.ExactSelections;
    var minimums = packageRuntimeMinimums(validated.PackageModel.PackageInfo);
    ensurePackageChangeLog(current.Data.RowId, validated.PackageModel);
    var storageResult = V8.ApiEngine.Run("microi-store-package-storage", {
      Action: "Store",
      StoreId: current.Data.RowId,
      AppVersion: validated.Version,
      PackageByteBase64: String(System.Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(content)))
    });
    if (!storageResult) {
      throw new Error("发布升级资源[" + name + "]的 HDFS 包失败：存储接口未返回结果");
    }
    if (storageResult.Code !== 1) {
      throw new Error("发布升级资源[" + name + "]的 HDFS 包失败：Code="
        + text(storageResult.Code) + "，Msg=" + text(storageResult.Msg || "无错误消息"));
    }
    if (!storageResult.Data) {
      throw new Error("发布升级资源[" + name + "]的 HDFS 包失败：存储接口 Code=1 但缺少 Data");
    }
    var pointer = storageResult.Data;
    saveResult = V8.FormEngine.UptFormData("sys_microistore", {
      Id: current.Data.RowId,
      AppPakcet: "",
      AppVersion: validated.Version,
      ServerMinVersion: minimums.ServerMinVersion,
      ClientMinVersion: minimums.ClientMinVersion,
      PackageId: pointer.PackageId,
      PackageStorageMode: pointer.PackageStorageMode,
      PackageHdfsPath: pointer.PackageHdfsPath,
      PackageSha256: pointer.PackageSha256,
      PackageSize: pointer.PackageSize,
      PackageContentType: pointer.PackageContentType,
      PackageFormatVersion: pointer.PackageFormatVersion,
      PackageUploadedAt: pointer.PackageUploadedAt,
      // OFFICIAL_RESOURCE_EXACT_SELECTION_V1：选择元数据与同一已验证包在同一行
      // 更新中提交，精确覆盖旧 Key/旧表，且不触碰 SelectMenu/SelectWF 等不确定选择。
      SelectApiEngine: selectionJson(exactSelections.SelectApiEngine),
      SelectTable: selectionJson(exactSelections.SelectTable),
      AppUpdateTime: DateNow("yyyy-MM-dd HH:mm:ss")
    });
  }
  if (!saveResult || saveResult.Code !== 1) {
    throw new Error("发布升级资源[" + name + "]失败：" + (saveResult && saveResult.Msg ? saveResult.Msg : ""));
  }
  if (engineKey) {
    // 控制面可发布自己的下一版源码；写库成功后必须清除动态路由缓存，
    // 否则下一次独立 RPC 仍可能执行旧的已编译 Jint 脚本。
    invalidateLiveApiEngineCache(
      { Id: current.Data.RowId, ApiEngineKey: engineKey },
      { Id: current.Data.RowId, ApiEngineKey: engineKey }
    );
  }
  var verified = readRawResource(name);
  if (!verified || verified.Code !== 1 || !verified.Data
      || text(verified.Data.Sha256).toLowerCase() !== sha256(content)) {
    throw new Error("发布升级资源[" + name + "]后回读内容哈希不一致");
  }
  if (!engineKey && text(verified.Data.AppVersion) !== validated.Version) {
    throw new Error(
      "发布升级资源[" + name + "]后商城版本 "
      + text(verified.Data.AppVersion) + " 与包内版本 " + validated.Version + " 不一致"
    );
  }
  if (!engineKey && (text(verified.Data.ServerMinVersion) !== minimums.ServerMinVersion
      || text(verified.Data.ClientMinVersion) !== minimums.ClientMinVersion)) {
    throw new Error("发布升级资源[" + name + "]后最低版本元数据与包内声明不一致");
  }
  if (!engineKey
      && (!storedSelectionEquals(
          verified.Data.SelectApiEngine,
          validated.ExactSelections.SelectApiEngine)
        || !storedSelectionEquals(
          verified.Data.SelectTable,
          validated.ExactSelections.SelectTable))) {
    throw new Error("发布升级资源[" + name + "]后 SelectApiEngine/SelectTable 回读不一致");
  }
  return {
    ResourceName: name,
    Sha256: sha256(content),
    Version: validated.Version,
    ApiEngineSelectionCount: engineKey ? 0 : validated.ExactSelections.SelectApiEngine.length,
    TableSelectionCount: engineKey ? 0 : validated.ExactSelections.SelectTable.length,
    Updated: current.Data.Sha256 !== sha256(content)
  };
}

function parsePublishItems() {
  var items = PARAM.Resources;
  if (typeof items === "string") {
    items = JSON.parse(items);
  }
  if (!items || typeof items.length !== "number") {
    var singleName = text(PARAM.Name || PARAM.ResourceName).trim();
    if (!singleName) return [];
    items = [{
      Name: singleName,
      Content: PARAM.Content,
      ExpectedRemoteSha256: PARAM.ExpectedRemoteSha256
    }];
  }
  var normalized = [];
  for (var i = 0; i < items.length; i++) {
    normalized.push(items[i]);
  }
  return normalized;
}

function lockPublishRows() {
  // 多节点可能同时发布。固定顺序锁住全部白名单资源行，使
  // “校验 ExpectedRemoteSha256 + 写入”在同一数据库事务内保持原子。
  V8.Db.FromSql(
    "SELECT Id FROM sys_apiengine "
    + "WHERE ApiEngineKey IN ('ai_app_publish_store','export-microi-store-package','get-microi-upgrade-resource','import-microi-store-package') "
    + "ORDER BY Id FOR UPDATE"
  ).ToArray();
  V8.Db.FromSql(
    "SELECT Id FROM sys_microistore "
    + "WHERE AppId IN ('app.microi.ai-engine','app.microi.form-engine','app.microi.message-notification','app.microi.module-engine','app.microi.saas-engine','app.microi.sso','app.microi.store','app.microi.sys-config','app.microi.sys_user','app.microi.sys-log') "
    + "ORDER BY Id FOR UPDATE"
  ).ToArray();
}

var action = text(PARAM.Action).trim().toLowerCase();
// Canonical trusted action name: ReconcilePublishedApiEngines.
// Keep this exact marker so the release preflight can prove the second-phase
// live projection endpoint is present before publishing the control plane.
if (action === "reconcilepublishedapiengines") {
  // 首次发布新控制面时，当前 PublishBatch 仍由旧版已编译脚本执行。因此发布脚本
  // 必须在资源回读后发起独立第二次调用；该调用会命中新版源码并完成 live 投影。
  var reconcileAuthorization = V8.Method.AuthorizeOfficialResourcePublish();
  if (!reconcileAuthorization || reconcileAuthorization.Code !== 1) {
    return reconcileAuthorization || result(0, null, "官方接口投影授权未返回结果");
  }
  try {
    var reconcileResult = reconcilePublishedApiEngines();
    return result(1, reconcileResult, "官方应用接口已投影并完成 live 回读");
  } catch (reconcileError) {
    return result(0, null, reconcileError.message);
  }
}

if (action === "publish" || action === "publishbatch") {
  // 发布控制面不能只相信缓存投影里的 Level。可信原子同时固定调用接口和
  // iTdos 官方租户、拒绝访问密钥会话，并从主库复核管理员仍然有效。
  var publishAuthorization = V8.Method.AuthorizeOfficialResourcePublish();
  if (!publishAuthorization || publishAuthorization.Code !== 1) {
    return publishAuthorization || result(0, null, "官方升级资源发布授权未返回结果");
  }

  try {
    var publishItems = parsePublishItems();
    if (!publishItems.length) {
      return result(0, null, "缺少待发布资源 Resources");
    }
    lockPublishRows();

    var seen = {};
    var prepared = [];
    for (var p = 0; p < publishItems.length; p++) {
      var item = publishItems[p] || {};
      var itemName = text(item.Name || item.ResourceName).trim();
      if (!itemName || seen[itemName]) {
        throw new Error("资源名称为空或重复：" + itemName);
      }
      seen[itemName] = true;
      var candidate = validatePublishResource(itemName, text(item.Content));
      // 只校验本次提交的新正文。历史版本仍可读取，坏包也能作为 CAS 基线被新版修复。
      if (candidate.PackageModel) validateOfficialIndexTableDependencies(itemName, candidate.PackageModel);
      var current = readRawResource(itemName);
      if (!current || current.Code !== 1 || !current.Data) {
        throw new Error(current && current.Msg ? current.Msg : "读取远端资源失败：" + itemName);
      }
      var expectedSha = text(item.ExpectedRemoteSha256).toLowerCase();
      var contentUnchanged = sha256(text(item.Content)) === text(current.Data.Sha256).toLowerCase();
      // 同一冻结正文在首次成功后可安全重放旧CAS；它只回读既有结果，不重复写包、日志或升版。
      // 正文不同仍必须匹配当前摘要，绝不能用幂等分支覆盖并发发布。
      if (!/^[a-f0-9]{64}$/.test(expectedSha) || !contentUnchanged && expectedSha !== text(current.Data.Sha256).toLowerCase()) {
        throw new Error(
          "远端资源[" + itemName + "]已变化，拒绝覆盖。Expected="
          + expectedSha + "，Actual=" + current.Data.Sha256
        );
      }
      if (!getEngineKey(itemName)
          && current.Data.Sha256 !== sha256(text(item.Content))
          && compareVersions(candidate.Version, current.Data.AppVersion) <= 0) {
        throw new Error(
          "升级资源[" + itemName + "]内容已变化，但包版本 "
          + candidate.Version + " 未高于官网 " + text(current.Data.AppVersion)
        );
      }
      prepared.push({ Item: item, Current: current, Unchanged: contentUnchanged });
    }

    var published = [];
    for (var a = 0; a < prepared.length; a++) {
      if (prepared[a].Unchanged) {
        var unchanged = prepared[a].Current.Data;
        published.push({ ResourceName: prepared[a].Item.Name || prepared[a].Item.ResourceName, Sha256: unchanged.Sha256, AppVersion: unchanged.AppVersion, Unchanged: true });
      } else published.push(applyPublishResource(prepared[a].Item, prepared[a].Current));
    }
    return result(1, published, "升级资源发布成功");
  } catch (publishError) {
    return result(0, null, publishError.message);
  }
}

if (!resourceName) {
  return result(0, null, "缺少资源名称 Name");
}
return readRawResource(resourceName);
