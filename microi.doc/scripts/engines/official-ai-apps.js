/*
 * V8 ApiEngine
 * ApiEngineKey: official_ai_apps
 * Version: v1.6.7
 * Function:
 * - 官网匿名读取公开已发布AI应用；保留推荐优先、分类约束、自然语言搜索与精确详情；官方无时区日期按UTC+08与显式ISO偏移统一到UTC，按有效AppUpdateTime与UpdateTime较新值排序、CreateTime兜底并以Id稳定分页，不修改历史日期。
 */

var APPLICATION_TYPE_OPTIONS = [
  { Key: "Platform", Value: "平台应用" },
  { Key: "Regular", Value: "离线应用" },
  { Key: "Web", Value: "Web" },
  { Key: "UniApp", Value: "UniApp" },
  { Key: "MicroService", Value: "微服务" }
];
var CATEGORY_OPTIONS = [
  { Key: "platform", Value: "平台应用" },
  { Key: "game", Value: "游戏" },
  { Key: "business", Value: "企业应用" },
  { Key: "office", Value: "办公协同" },
  { Key: "education", Value: "教育学习" },
  { Key: "tools", Value: "效率工具" },
  { Key: "lifestyle", Value: "生活服务" },
  { Key: "creative", Value: "创意设计" },
  { Key: "data", Value: "数据分析" },
  { Key: "marketing", Value: "营销运营" },
  { Key: "industry", Value: "行业应用" },
  { Key: "other", Value: "其它" }
];
var STORE_FIELDS = [
  "Id", "AppKey", "AppId", "AppName", "Name", "AppDetail", "Description",
  "ApplicationType", "AppType", "Category", "PublisherType", "AppPreview",
  "AppAuthor", "AppAuthorAvatar", "ViewCount", "InstallCount", "FavoriteCount",
  "PreviewUrl", "PublicPublishPath", "AppPublishTime", "AppUpdateTime", "UpdateTime", "CreateTime",
  "Status", "BuildStatus", "IsApprove", "IsPublic", "AppVersion", "CurrentVersion", "IsRecommend"
];
var SEARCH_SYNONYM_GROUPS = [
  ["学生", "学习者", "学员"],
  ["教师", "老师", "教员"],
  ["医院", "医疗机构", "医疗"],
  ["医生", "医师", "大夫"],
  ["牙医", "口腔医生", "牙科"],
  ["护士", "护理人员", "护师"],
  ["宠物医院", "动物医院", "兽医"],
  ["客户", "顾客", "用户"],
  ["销售", "营销", "商机"],
  ["制造", "生产", "工厂"],
  ["维修", "维保", "保养"],
  ["房产", "房地产", "物业"],
  ["员工", "职工", "人员"],
  ["律师", "法律服务", "法务"],
  ["司机", "驾驶员", "车队"],
  ["货车", "卡车", "物流车辆"],
  ["摄影师", "摄影工作室", "影像创作者"],
  ["自由职业者", "个体从业者", "独立工作者"],
  ["老人", "老年人", "长者"],
  ["残障", "残疾", "无障碍"],
  ["民宿", "客栈", "乡村旅店"],
  ["餐厅", "餐饮", "饭店"],
  ["库存", "仓储", "存货"],
  ["预约", "预订", "排期"],
  ["排班", "轮班", "值班"],
  ["合同", "协议", "契约"],
  ["收款", "回款", "应收"],
  ["证据", "取证", "留痕"],
  ["报告", "报表", "汇报"],
  ["地图", "地理信息", "GIS"],
  ["物联网", "传感器", "IoT"],
  ["扫码", "二维码", "条码"],
  ["离线", "弱网", "无网络"],
  ["software", "system", "application", "app"],
  ["doctor", "physician", "clinician"],
  ["teacher", "educator", "instructor"],
  ["lawyer", "attorney", "legal"],
  ["driver", "trucker", "fleet"],
  ["truck", "lorry", "货车", "卡车"],
  ["customer", "client", "consumer"]
];
var SEARCH_FILLER_PATTERNS = [
  /请帮我/g, /帮我/g, /我是一名/g, /我是一个/g, /我是/g, /我们是一家/g, /我们是/g,
  /我想要/g, /我需要/g, /需要一款/g, /需要一个/g, /需要一套/g, /想找一款/g, /想找一个/g,
  /有没有适合/g, /有没有/g, /希望有/g, /可以用来/g, /能够用来/g, /用来/g, /用于/g,
  /什么样的/g, /一款/g, /一套/g, /一个/g, /软件/g, /系统/g, /应用/g, /工具/g, /平台/g
];
var SEARCH_GENERIC_GRAMS = [
  "一个", "一款", "一套", "需要", "想要", "希望", "可以", "能够", "用来", "用于",
  "软件", "系统", "应用", "工具", "平台", "我的", "我们", "什么", "适合"
];

function text(value, fallback) { return value === null || value === undefined ? (fallback || "") : String(value); }
function trim(value) { return text(value).replace(/^\s+|\s+$/g, ""); }
function clamp(value, min, max, fallback) {
  var number = parseInt(value);
  if (isNaN(number)) number = fallback;
  return Math.max(min, Math.min(max, number));
}
function toBoolean(value) {
  if (value === true || value === 1) return true;
  var normalized = trim(value).toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on";
}
function values(input) {
  if (!input) return [];
  if (typeof input === "string") return input.split(",").map(function (item) { return trim(item); }).filter(Boolean);
  var result = [];
  try {
    for (var i = 0; i < input.length; i++) if (trim(input[i])) result.push(trim(input[i]));
  } catch (e) {}
  return result;
}
function contains(list, value) {
  if (!list.length) return true;
  for (var i = 0; i < list.length; i++) if (text(list[i]).toLowerCase() === text(value).toLowerCase()) return true;
  return false;
}
function publicUrl(path, fallback) {
  var filePath = trim(path);
  var backup = trim(fallback);
  if (!filePath) return backup;
  var fileServer = trim(V8.SysConfig && V8.SysConfig.FileServer).replace(/\/+$/, "");
  if (/^https?:\/\//i.test(filePath)) return filePath;
  // 保留已提交投影的原地址语义；当前公开体验由展示层依据权威应用身份转为 API 固定入口。
  if (/^\/[a-z0-9_-]+\/micro-app\/[a-z0-9_-]+\/(?:v\d+\.\d+\.\d+\/)?index\.html$/i.test(filePath))
    return fileServer ? fileServer + filePath : backup;
  if (filePath.charAt(0) === "/") return filePath;
  return fileServer ? fileServer + "/" + filePath.replace(/^\/+/, "") : backup;
}

// 把 Key 和展示 Value 都归一到稳定 Key，兼容迁移期间的历史数据和旧客户端参数。
function optionAliases(options) {
  var aliases = {};
  for (var i = 0; i < options.length; i++) {
    aliases[text(options[i].Key).toLowerCase()] = options[i].Key;
    aliases[text(options[i].Value).toLowerCase()] = options[i].Key;
  }
  return aliases;
}
function normalizeOption(value, aliases, fallback) {
  var source = trim(value);
  if (!source) return fallback || "";
  return aliases[source.toLowerCase()] || fallback || source;
}
function normalizeValues(input, aliases) {
  var source = values(input);
  var result = [];
  for (var i = 0; i < source.length; i++) {
    var key = normalizeOption(source[i], aliases, "");
    if (key && result.indexOf(key) < 0) result.push(key);
  }
  return result;
}
function optionLabel(options, key) {
  var normalizedKey = text(key).toLowerCase();
  for (var i = 0; i < options.length; i++) {
    if (text(options[i].Key).toLowerCase() === normalizedKey) return text(options[i].Value);
  }
  return "";
}
function keywordTokens(input) {
  var source = normalizeSearchText(input);
  if (!source) return [];
  var parts = source.split(/\s+/);
  var result = [];
  for (var i = 0; i < parts.length; i++) {
    var token = trim(parts[i]);
    if (token && result.indexOf(token) < 0) result.push(token);
  }
  return result;
}
function normalizeSearchText(input) {
  return trim(input).toLowerCase()
    .replace(/[，。；、：！？,.!?;:|/\\()（）\[\]{}<>《》“”‘’"']/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^\s+|\s+$/g, "");
}
function searchAlternatives(token) {
  var alternatives = [token];
  for (var groupIndex = 0; groupIndex < SEARCH_SYNONYM_GROUPS.length; groupIndex++) {
    var group = SEARCH_SYNONYM_GROUPS[groupIndex];
    var normalizedGroup = [];
    var found = false;
    for (var itemIndex = 0; itemIndex < group.length; itemIndex++) {
      var normalized = text(group[itemIndex]).toLowerCase();
      normalizedGroup.push(normalized);
      if (normalized === token) found = true;
    }
    if (!found) continue;
    for (var aliasIndex = 0; aliasIndex < normalizedGroup.length; aliasIndex++) {
      if (alternatives.indexOf(normalizedGroup[aliasIndex]) < 0) alternatives.push(normalizedGroup[aliasIndex]);
    }
  }
  return alternatives;
}
function matchedAlternative(haystack, token) {
  var alternatives = searchAlternatives(token);
  for (var index = 0; index < alternatives.length; index++) {
    if (haystack.indexOf(alternatives[index]) >= 0) return alternatives[index];
  }
  return "";
}
function matchesAllTokens(haystack, tokens) {
  if (!tokens.length) return true;
  var source = text(haystack).toLowerCase();
  for (var i = 0; i < tokens.length; i++) {
    if (!matchedAlternative(source, tokens[i])) return false;
  }
  return true;
}
function meaningfulSearchTerms(input) {
  var source = normalizeSearchText(input);
  for (var patternIndex = 0; patternIndex < SEARCH_FILLER_PATTERNS.length; patternIndex++) {
    source = source.replace(SEARCH_FILLER_PATTERNS[patternIndex], " ");
  }
  source = source.replace(/(以及|还有|并且|或者|和|与|及)/g, " ").replace(/\s+/g, " ");
  var parts = source.split(" "), result = [];
  for (var i = 0; i < parts.length && result.length < 16; i++) {
    var part = trim(parts[i]);
    if (!part) continue;
    var containsChinese = /[\u3400-\u9fff]/.test(part);
    if ((containsChinese && part.length < 2) || (!containsChinese && part.length < 2)) continue;
    if (result.indexOf(part) < 0) result.push(part);
  }
  return result;
}
function isGenericGram(value) {
  return SEARCH_GENERIC_GRAMS.indexOf(value) >= 0;
}
function searchGrams(terms) {
  var result = [];
  for (var termIndex = 0; termIndex < terms.length && result.length < 80; termIndex++) {
    var term = terms[termIndex];
    if (!/[\u3400-\u9fff]/.test(term)) continue;
    for (var size = 3; size >= 2; size--) {
      if (term.length < size) continue;
      for (var index = 0; index <= term.length - size && result.length < 80; index++) {
        var gram = term.substr(index, size);
        if (!isGenericGram(gram) && result.indexOf(gram) < 0) result.push(gram);
      }
    }
  }
  return result;
}
function scoreCandidate(candidate, terms, grams) {
  var haystack = candidate.haystack, name = candidate.nameSearch, key = candidate.keySearch;
  var score = 0, matchedTerms = [], gramHits = 0;
  for (var termIndex = 0; termIndex < terms.length; termIndex++) {
    var term = terms[termIndex], match = matchedAlternative(haystack, term);
    if (!match) continue;
    matchedTerms.push(term);
    score += term.length >= 4 ? 16 : 10;
    if (matchedAlternative(name, term)) score += 24;
    if (matchedAlternative(key, term)) score += 18;
  }
  for (var gramIndex = 0; gramIndex < grams.length; gramIndex++) {
    if (haystack.indexOf(grams[gramIndex]) < 0) continue;
    gramHits += 1;
    score += grams[gramIndex].length === 3 ? 3 : 2;
  }
  var coverage = terms.length ? matchedTerms.length / terms.length : 0;
  if (coverage === 1 && terms.length) score += 40;
  else if (coverage >= 0.5) score += 12;
  return {
    score: score,
    matchedTerms: matchedTerms,
    gramHits: gramHits,
    isRelated: matchedTerms.length > 0 || gramHits >= 2
  };
}
// 官网历史发布时间是文本，系统审计时间是 datetime。先校验日历而非直接
// 字符串比较，避免空值、ISO分隔符和非法日期把最近修改记录排到末尾。
// 本引擎只服务官方目录：宿主审计时间采用 Asia/Shanghai 当前 UTC+08:00
// 业务约定；无时区值显式按 +08:00 归到UTC，不依赖执行器/浏览器本地TZ。
function validCatalogTime(value) {
  var source = trim(value);
  var match = source.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,7}))?)?)?(Z|[+-]\d{2}:?\d{2})?$/i);
  if (!match) return null;
  var year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  var hour = Number(match[4] || 0), minute = Number(match[5] || 0), second = Number(match[6] || 0);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  var milliseconds = Number(((match[7] || "") + "000").substring(0, 3));
  var time = Date.UTC(year, month - 1, day, hour, minute, second, milliseconds);
  var date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  var zone = match[8] || "";
  if (!zone) {
    time -= 480 * 60000;
  } else if (zone.toUpperCase() !== "Z") {
    var zoneParts = zone.substring(1).replace(":", ""), zoneHours = Number(zoneParts.substring(0, 2)), zoneMinutes = Number(zoneParts.substring(2));
    if (zoneHours > 14 || zoneMinutes > 59 || (zoneHours === 14 && zoneMinutes)) return null;
    time -= (zone.charAt(0) === "-" ? -1 : 1) * (zoneHours * 60 + zoneMinutes) * 60000;
  }
  return { time: time, value: source };
}
// 只读计算有效更新时间，不补写历史日期。浏览/收藏只能改固定计数列，
// 不得推进系统 UpdateTime；否则访问热度会被误当成内容修改。
function effectiveCatalogUpdate(app) {
  var declared = validCatalogTime(app.AppUpdateTime), audit = validCatalogTime(app.UpdateTime);
  if (declared && audit) return declared.time >= audit.time ? declared : audit;
  return declared || audit || validCatalogTime(app.CreateTime);
}
function compareByRequestedSort(left, right, sortBy, sortOrder) {
  var leftValue = sortBy === "AppName" ? text(left.AppName || left.Name) : left[sortBy];
  var rightValue = sortBy === "AppName" ? text(right.AppName || right.Name) : right[sortBy];
  if (sortBy === "AppUpdateTime" || sortBy === "AppPublishTime") {
    var leftTime = validCatalogTime(leftValue), rightTime = validCatalogTime(rightValue);
    if (!!leftTime !== !!rightTime) return leftTime ? -1 : 1;
    leftValue = leftTime ? leftTime.time : 0;
    rightValue = rightTime ? rightTime.time : 0;
  } else if (sortBy === "ViewCount" || sortBy === "InstallCount" || sortBy === "FavoriteCount") {
    leftValue = parseInt(leftValue || 0);
    rightValue = parseInt(rightValue || 0);
  } else {
    leftValue = text(leftValue);
    rightValue = text(rightValue);
  }
  if (leftValue < rightValue) return -1 * sortOrder;
  if (leftValue > rightValue) return 1 * sortOrder;
  var leftId = text(left.Id || left.AppKey || left.AppId), rightId = text(right.Id || right.AppKey || right.AppId);
  return leftId < rightId ? -1 : (leftId > rightId ? 1 : 0);
}

function compareRecommendedThenRequestedSort(left, right, sortBy, sortOrder) {
  var leftRecommended = toBoolean(left && left.IsRecommend) ? 1 : 0;
  var rightRecommended = toBoolean(right && right.IsRecommend) ? 1 : 0;
  if (leftRecommended !== rightRecommended) return rightRecommended - leftRecommended;
  return compareByRequestedSort(left, right, sortBy, sortOrder);
}

// 这两个 Platform 商城包拥有安装资源，官网展示由其唯一的微服务运行入口承接。
// 保留包本身供商城安装，旧详情 Key 则归一到可直接体验的应用，避免双卡片和失效体验按钮。
var PUBLIC_DETAIL_ALIASES = {
  "app.microi.3d-engine": "microi-3d-engine",
  "app.microi.ai-workflow": "microi-ai-workflow"
};

// 当前源码可继续编辑；只要已发布版本仍有固定 CDN 对象入口，官网继续展示该完成版本。
function hasCommittedPublicRuntime(app) {
  var key = trim(app.AppKey || app.AppId).toLowerCase();
  var path = trim(app.PublicPublishPath);
  var match = path.match(/^\/[a-z0-9_-]+\/micro-app\/([a-z0-9_-]+)\/index\.html$/i);
  return !!match && !!key && match[1].toLowerCase() === key
    && Number(app.CurrentVersion || 0) > 0;
}

function normalizePublicApp(app) {
  if (!app) return null;
  if (PUBLIC_DETAIL_ALIASES[trim(app.AppKey || app.AppId)]) return null;
  // 与应用商城保持一致：历史空值按公开兼容，显式私有项在列表、搜索和详情中均不可见。
  // 已发布的微服务也可能只是平台安装包依赖的内部运行时，发布成功不等于公开上架。
  if (app.IsPublic !== null && app.IsPublic !== undefined && trim(app.IsPublic) !== "" && !toBoolean(app.IsPublic)) return null;
  var runtimeType = normalizeOption(app.ApplicationType || app.AppType || "Platform", applicationTypeAliases, "Platform");
  var packageType = runtimeType === "Platform" || runtimeType === "Regular";
  var category = normalizeOption(app.Category, categoryAliases, packageType ? "platform" : "other");
  var published = packageType
    ? Number(app.IsApprove || 0) === 1
    : trim(app.Status) === "Published"
      && (trim(app.BuildStatus) === "Success" || hasCommittedPublicRuntime(app));
  if (!published) return null;
  var effectiveUpdate = effectiveCatalogUpdate(app);
  return {
    Id: text(app.Id),
    AppKey: text(app.AppKey || app.AppId),
    // 只有已通过上方公开/发布筛选的记录才能输出公开事实；来源只取宿主租户，不信任行或请求自报。
    IsPublic: 1,
    OsClient: text(V8.OsClient),
    SourceTenant: text(V8.OsClient),
    AppName: text(app.AppName || app.Name),
    Description: text(app.Description || app.AppDetail),
    AppDetail: text(app.AppDetail || app.Description),
    ApplicationType: runtimeType,
    Category: category,
    PublisherType: text(app.PublisherType),
    AppPreview: app.AppPreview || "",
    AppAuthor: text(app.AppAuthor || "Microi Creator"),
    AppAuthorAvatar: app.AppAuthorAvatar || "",
    PreviewUrl: publicUrl(app.PublicPublishPath, app.PreviewUrl),
    ViewCount: parseInt(app.ViewCount || 0),
    InstallCount: parseInt(app.InstallCount || 0),
    FavoriteCount: parseInt(app.FavoriteCount || 0),
    AppPublishTime: text(app.AppPublishTime),
    AppUpdateTime: effectiveUpdate ? effectiveUpdate.value : "",
    AppVersion: text(app.AppVersion || "v" + text(app.CurrentVersion || 1) + ".0.0"),
    CurrentVersion: parseInt(app.CurrentVersion || 1),
    IsRecommend: toBoolean(app.IsRecommend) ? 1 : 0
  };
}

function loadAllStoreRows() {
  var rows = [], seen = {}, page = 1, pageSize = 1000, maxPages = 200;
  while (page <= maxPages) {
    var pageResult = V8.FormEngine.GetTableData("sys_microistore", {
      _SelectFields: STORE_FIELDS,
      _OrderBys: { "AppUpdateTime": "desc", "Id": "asc" },
      _PageIndex: page,
      _PageSize: pageSize
    });
    if (!pageResult || pageResult.Code !== 1) {
      return pageResult || { Code: 0, Data: [], Msg: "应用商城读取失败" };
    }
    var pageRows = pageResult.Data || [];
    for (var rowIndex = 0; rowIndex < pageRows.length; rowIndex++) {
      var row = pageRows[rowIndex];
      var identity = text(row.Id || row.AppKey || row.AppId);
      if (!identity) identity = "page-" + page + "-row-" + rowIndex;
      if (seen[identity]) continue;
      seen[identity] = true;
      rows.push(row);
    }
    var total = parseInt(pageResult.DataCount);
    if (pageRows.length < pageSize || (!isNaN(total) && rows.length >= total)) {
      return { Code: 1, Data: rows, DataCount: isNaN(total) ? rows.length : total };
    }
    page += 1;
  }
  return { Code: 0, Data: [], Msg: "应用数量超出安全分页上限，请联系管理员扩容" };
}

var applicationTypeAliases = optionAliases(APPLICATION_TYPE_OPTIONS);
var categoryAliases = optionAliases(CATEGORY_OPTIONS);
// 历史分类与旧客户端参数共用映射，保证列表、详情和搜索落在同一个可见分类。
var legacyCategoryAliases = {
  "平台能力": "platform", "平台能力 / 平台应用": "platform", "平台能力/平台应用": "platform",
  games: "game", life: "lifestyle", family: "lifestyle", learning: "education",
  "event-marketing": "marketing", content: "creative",
  finance: "industry", retail: "industry", agriculture: "industry", transport: "industry",
  legal: "industry", public: "industry", health: "industry"
};
Object.keys(legacyCategoryAliases).forEach(function (alias) { categoryAliases[alias] = legacyCategoryAliases[alias]; });
var pageIndex = clamp(V8.Param.PageIndex, 1, 100000, 1);
var pageSize = clamp(V8.Param.PageSize, 1, 500, 100);
var types = normalizeValues(V8.Param.ApplicationTypes || V8.Param.ApplicationType || V8.Param.AppTypes || V8.Param.AppType, applicationTypeAliases);
var categories = normalizeValues(V8.Param.Categories || V8.Param.Category, categoryAliases);
var recommendedOnly = toBoolean(V8.Param.Recommended || V8.Param.IsRecommend || V8.Param.OnlyRecommended);
var requestedExactAppKey = trim(V8.Param.ExactAppKey);
var exactAppKey = requestedExactAppKey;
if (exactAppKey.length > 200) return { Code: 0, Data: [], Msg: "应用标识不能超过200个字符" };
exactAppKey = PUBLIC_DETAIL_ALIASES[exactAppKey] || exactAppKey;
var keywords = keywordTokens(V8.Param.Keyword);
var rawKeyword = trim(V8.Param.Keyword);
if (rawKeyword.length > 200) return { Code: 0, Data: [], Msg: "搜索关键词不能超过200个字符" };
var relaxedTerms = meaningfulSearchTerms(rawKeyword);
var relaxedGrams = searchGrams(relaxedTerms);
var sortBy = trim(V8.Param.SortBy || "AppUpdateTime");
var sortOrder = trim(V8.Param.SortOrder || "DESC").toUpperCase() === "ASC" ? 1 : -1;
var allowedSortFields = {
  AppUpdateTime: true,
  AppPublishTime: true,
  ViewCount: true,
  InstallCount: true,
  FavoriteCount: true,
  AppName: true
};
if (!allowedSortFields[sortBy]) sortBy = "AppUpdateTime";

// 详情页按唯一应用标识读取时，直接命中单条记录。旧实现会先分页拉取整个
// sys_microistore，再在 Jint 中做搜索打分与排序，单条详情也会稳定耗时数秒。
if (exactAppKey) {
  var exactResult = V8.FormEngine.GetFormData("sys_microistore", {
    _Where: [
      ["AND", "(", "AppKey", "=", exactAppKey],
      ["OR", "AppId", "=", exactAppKey],
      ["OR", "Id", "=", exactAppKey, ")"]
    ],
    _SelectFields: STORE_FIELDS
  });
  if (exactResult && exactResult.Code !== 1 && exactResult.Code !== 2) return exactResult;
  var exactApp = exactResult && exactResult.Code === 1 ? normalizePublicApp(exactResult.Data) : null;
  // 旧官网详情组件会用 URL Key 再核对返回项；暂以旧 Key 通过核对，
  // 随后的单条商城详情回读会恢复运行应用的真实 Key 和 Id。
  if (exactApp && PUBLIC_DETAIL_ALIASES[requestedExactAppKey]) exactApp.AppKey = requestedExactAppKey;
  return {
    Code: 1,
    Data: exactApp ? [exactApp] : [],
    DataCount: exactApp ? 1 : 0,
    Msg: "成功",
    DataAppend: {
      FileServer: trim(V8.SysConfig && V8.SysConfig.FileServer),
      PageIndex: 1,
      PageSize: 1,
      SortBy: sortBy,
      SortOrder: sortOrder === 1 ? "ASC" : "DESC",
      RecommendedOnly: false,
      ApplicationTypes: APPLICATION_TYPE_OPTIONS,
      Categories: CATEGORY_OPTIONS,
      Search: {
        MatchMode: exactApp ? "exact" : "none",
        ExactCount: exactApp ? 1 : 0,
        RelatedCount: 0,
        SuggestionCount: 0,
        RelatedApps: [],
        FallbackMode: "",
        Terms: [],
        DemandCenter: null
      }
    }
  };
}
var result = loadAllStoreRows();
if (!result || result.Code !== 1) return result || { Code: 0, Data: [], Msg: "应用商城读取失败" };

var source = result.Data || [];
var candidates = [];
var demandCenter = null;
for (var i = 0; i < source.length; i++) {
  var app = source[i];
  var publicApp = normalizePublicApp(app);
  if (!publicApp) continue;
  var runtimeType = publicApp.ApplicationType;
  var category = publicApp.Category;
  var haystack = [
    text(app.AppName || app.Name), text(app.AppKey || app.AppId), text(app.Description), text(app.AppDetail),
    runtimeType, optionLabel(APPLICATION_TYPE_OPTIONS, runtimeType), category, optionLabel(CATEGORY_OPTIONS, category)
  ].join(" ").toLowerCase();
  if (publicApp.AppKey === "software-demand-studio") demandCenter = publicApp;
  if (recommendedOnly && publicApp.IsRecommend !== 1) continue;
  if (!contains(types, runtimeType) || !contains(categories, category)) continue;
  candidates.push({
    app: publicApp,
    haystack: haystack,
    nameSearch: text(publicApp.AppName).toLowerCase(),
    keySearch: text(publicApp.AppKey).toLowerCase()
  });
}
var filtered = [];
var related = [];
var fallbackMode = "";
if (!rawKeyword) {
  for (var candidateIndex = 0; candidateIndex < candidates.length; candidateIndex++) filtered.push(candidates[candidateIndex].app);
} else {
  for (var searchIndex = 0; searchIndex < candidates.length; searchIndex++) {
    var candidate = candidates[searchIndex];
    if (matchesAllTokens(candidate.haystack, keywords)) {
      filtered.push(candidate.app);
      continue;
    }
    var relevance = scoreCandidate(candidate, relaxedTerms, relaxedGrams);
    if (!relevance.isRelated) continue;
    candidate.app.RelevanceScore = relevance.score;
    candidate.app.MatchedTerms = relevance.matchedTerms;
    related.push(candidate.app);
  }
}
filtered.sort(function (left, right) { return compareRecommendedThenRequestedSort(left, right, sortBy, sortOrder); });
related.sort(function (left, right) {
  if (Number(left.RelevanceScore || 0) !== Number(right.RelevanceScore || 0)) return Number(right.RelevanceScore || 0) - Number(left.RelevanceScore || 0);
  return compareRecommendedThenRequestedSort(left, right, sortBy, sortOrder);
});
if (rawKeyword && !filtered.length && !related.length) {
  var popular = candidates.map(function (candidate) { return candidate.app; }).filter(function (item) {
    return item.AppKey !== "software-demand-studio";
  });
  popular.sort(function (left, right) {
    var leftPopularity = Number(left.FavoriteCount || 0) * 5 + Number(left.InstallCount || 0) * 3 + Number(left.ViewCount || 0);
    var rightPopularity = Number(right.FavoriteCount || 0) * 5 + Number(right.InstallCount || 0) * 3 + Number(right.ViewCount || 0);
    if (leftPopularity !== rightPopularity) return rightPopularity - leftPopularity;
    return compareRecommendedThenRequestedSort(left, right, sortBy, sortOrder);
  });
  related = popular.slice(0, 6);
  fallbackMode = categories.length ? "same-category-popular" : "global-popular";
} else if (related.length) {
  fallbackMode = "related";
}
var start = (pageIndex - 1) * pageSize;
return {
  Code: 1,
  Data: filtered.slice(start, start + pageSize),
  DataCount: filtered.length,
  Msg: "成功",
  DataAppend: {
    FileServer: trim(V8.SysConfig && V8.SysConfig.FileServer),
    PageIndex: pageIndex,
    PageSize: pageSize,
    SortBy: sortBy,
    SortOrder: sortOrder === 1 ? "ASC" : "DESC",
    RecommendedOnly: recommendedOnly,
    ApplicationTypes: APPLICATION_TYPE_OPTIONS,
    Categories: CATEGORY_OPTIONS,
    Search: {
      MatchMode: rawKeyword ? (filtered.length ? "exact" : (related.length ? (fallbackMode === "related" ? "related" : "popular") : "none")) : "browse",
      ExactCount: filtered.length,
      RelatedCount: rawKeyword && !filtered.length && fallbackMode === "related" ? related.length : 0,
      SuggestionCount: rawKeyword && !filtered.length ? related.length : 0,
      RelatedApps: rawKeyword && !filtered.length ? related.slice(0, 6) : [],
      FallbackMode: rawKeyword && !filtered.length ? fallbackMode : "",
      Terms: relaxedTerms,
      DemandCenter: demandCenter
    }
  }
};




