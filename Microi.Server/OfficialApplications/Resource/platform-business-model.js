/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 官方应用托管接口。首次安装、更新或重新安装业务本体工程时恢复此源码。
 * 租户业务指标和动作由各自独立授权的接口引擎实现。
 */

var parameters = V8.Param || {};
var actor = V8.CurrentUser || {};
var tenant = String(V8.OsClient || '').trim().toLowerCase();
var admin = Number(actor.Level) >= 9999;
var maxDocumentLength = 240000;

function ok(data) { return { Code: 1, Data: data }; }
function reject(code, message) { return { Code: 0, ErrorCode: code, Msg: message }; }
function text(value) { return String(value == null ? '' : value).trim(); }
function fail(message) { throw new Error(message); }
function has(record, name) { return Object.prototype.hasOwnProperty.call(record, name); }
function digest(value) { return String(V8.EncryptHelper.Sha256Hex(value)).toLowerCase(); }
function symbol(value, label) {
  var normalized = text(value).toLowerCase();
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(normalized)) fail(label + '须使用字母开头的稳定标识');
  return normalized;
}
function title(value, label, maximum) {
  var normalized = text(value);
  if (!normalized || normalized.length > maximum) fail(label + '不能为空且最多 ' + maximum + ' 字符');
  return normalized;
}
function list(value, limit, label) {
  if (!Array.isArray(value) || value.length > limit) fail(label + '最多 ' + limit + ' 项');
  return value;
}
function sql(statement, values) {
  var query = V8.DbTrans.FromSql(statement);
  for (var key in values) if (has(values, key)) query = query.AddInParameter('@' + key, values[key]);
  return query;
}
function tableRows(name, where, fields, limit, page) {
  var result = V8.FormEngine.GetTableData(name, {
    _Where: where, _SelectFields: fields, _PageIndex: page || 1, _PageSize: limit,
    _OrderBy: 'Id', _OrderByType: 'ASC'
  }, V8.DbTrans);
  if (!result || (Number(result.Code) !== 1 && Number(result.Code) !== 2)) fail('无法读取授权范围内的资源元数据');
  var output = [];
  var rows = result.Data || [];
  for (var index = 0; index < rows.length; index++) output.push(rows[index]);
  return output;
}
function schema(tableId) {
  var table = tableRows('diy_table', [['Id', '=', tableId]], ['Id', 'Name', 'Description'], 1)[0];
  if (!table) fail('绑定的数据表已失效');
  var fields = tableRows('diy_field', [['TableId', '=', tableId]], ['Id', 'Name', 'Label', 'Type'], 1001);
  if (fields.length > 1000) fail('数据表字段超过一次校验上限');
  var byName = Object.create(null);
  fields.forEach(function (field) { byName[text(field.Name).toLowerCase()] = field; });
  return { Table: table, Fields: fields, ByName: byName };
}
function routeBinding(entry, mode, entities, verifyResources) {
  var hasAnalysis = mode === 'metric' && entry.analysis != null;
  var engineKey = hasAnalysis && !text(entry.engineKey) ? '' : symbol(entry.engineKey, '接口标识');
  if (engineKey && engineKey.indexOf('biz-') !== 0) fail('业务接口标识必须以 biz- 开头');
  var entity = symbol(entry.entity, '对象标识');
  if (!has(entities, entity)) fail('指标或动作的业务对象不存在');
  var roles = list(entry.roles || [], 40, '授权角色').map(function (role) { return title(role, '角色标识', 64); });
  var revision = '';
  if (verifyResources && engineKey) {
    var engine = tableRows('sys_apiengine', [['ApiEngineKey', '=', engineKey]],
      ['Id', 'ApiEngineKey', 'ApiV8Code', 'IsEnable', 'AllowAnonymous', 'StopHttp'], 2);
    if (engine.length !== 1 || Number(engine[0].IsEnable) !== 1 ||
      Number(engine[0].AllowAnonymous || 0) !== 0 || Number(engine[0].StopHttp || 0) !== 0 ||
      !text(engine[0].ApiV8Code)) fail('请绑定唯一、已启用、要求登录的业务接口 ' + engineKey);
    revision = digest(text(engine[0].Id) + '\n' + String(engine[0].ApiV8Code));
  }
  var binding = {
    key: symbol(entry.key, '业务标识'), name: title(entry.name, '业务名称', 100), entity: entity,
    description: title(entry.description, '口径或操作说明', 1000), engineKey: engineKey,
    roles: Array.from(new Set(roles)).sort(), engineRevision: revision
  };
  if (mode === 'metric') binding.aliases = Array.from(new Set(list(entry.aliases || [], 16, '业务别名').map(function (alias) {
    return title(alias, '业务别名', 120);
  }))).sort();
  if (hasAnalysis) {
    var analysis = entry.analysis;
    var domain = title(analysis.domainKey, '分析业务域', 64);
    var operation = text(analysis.operation);
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(domain) || ['count', 'sum', 'status'].indexOf(operation) < 0) fail('分析业务域或聚合方式无效');
    var statusValues = list(analysis.statusValues || [], 12, '分析状态条件').map(function (value) {
      return title(value, '状态值', 80);
    });
    binding.analysis = { domainKey: domain, operation: operation, statusValues: Array.from(new Set(statusValues)).sort() };
    if (verifyResources) {
      var domains = tableRows('mci_ai_data_domain', [['DomainKey', '=', domain], ['AND', 'Enabled', '=', 1]],
        ['DomainKey', 'SourceTable', 'DateField', 'MetricField', 'StatusField'], 2);
      var source = entities[entity];
      if (domains.length !== 1 || text(domains[0].SourceTable).toLowerCase() !== source.tableName.toLowerCase()) {
        fail('分析业务域须对应指标对象绑定的数据表');
      }
      function mapped(field) {
        return field && source.attributes.some(function (attribute) { return attribute.field.toLowerCase() === text(field).toLowerCase(); });
      }
      var dateField = text(domains[0].DateField) || 'CreateTime';
      if (!mapped(dateField) || (operation === 'sum' && !mapped(domains[0].MetricField)) ||
        ((operation === 'status' || statusValues.length) && !mapped(domains[0].StatusField))) {
        fail('分析使用的日期、数值或状态字段须映射到对象属性');
      }
      binding.analysis.dateField = dateField;
      binding.analysis.valueField = operation === 'sum' ? text(domains[0].MetricField) : '';
      binding.analysis.statusField = operation === 'status' || statusValues.length ? text(domains[0].StatusField) : '';
    }
  }
  return binding;
}
function unique(records, label) {
  var mapping = Object.create(null);
  records.forEach(function (record) {
    if (has(mapping, record.key)) fail(label + '标识重复 ' + record.key);
    mapping[record.key] = record;
  });
  return mapping;
}
function normalize(raw, verifyResources) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('模型正文应为对象');
  var metadata = Object.create(null);
  var objects = list(raw.objects, 120, '业务对象').map(function (entry) {
    var tableId = title(entry.tableId, '数据表标识', 64);
    var physical = verifyResources ? (metadata[tableId] || (metadata[tableId] = schema(tableId))) : null;
    var attributes = list(entry.attributes || [], 100, '对象属性').map(function (attribute) {
      var fieldName = title(attribute.field, '映射字段', 128);
      var field = physical && physical.ByName[fieldName.toLowerCase()];
      if (physical && !field) fail('映射字段已失效 ' + fieldName);
      return {
        key: symbol(attribute.key, '属性标识'), name: title(attribute.name, '属性名称', 100),
        field: fieldName, fieldId: field ? text(field.Id) : '', fieldType: field ? text(field.Type) : ''
      };
    });
    var primaryKey = symbol(entry.primaryKey, '主键属性');
    if (!has(unique(attributes, '属性'), primaryKey)) fail('对象主键必须指向已映射属性');
    return {
      key: symbol(entry.key, '对象标识'), name: title(entry.name, '对象名称', 100),
      tableId: tableId, tableName: physical ? text(physical.Table.Name) : '',
      primaryKey: primaryKey, attributes: attributes
    };
  });
  var entities = unique(objects, '对象');
  var relations = list(raw.relations || [], 160, '业务关系').map(function (entry) {
    var source = symbol(entry.source, '起点对象');
    var target = symbol(entry.target, '终点对象');
    var sourceField = symbol(entry.sourceField, '起点属性');
    var targetField = symbol(entry.targetField, '终点属性');
    if (!entities[source] || !entities[target] ||
      !entities[source].attributes.some(function (field) { return field.key === sourceField; }) ||
      !entities[target].attributes.some(function (field) { return field.key === targetField; })) fail('关系引用了未映射的对象或属性');
    var cardinality = text(entry.cardinality);
    if (['1:1', '1:N', 'N:1', 'N:N'].indexOf(cardinality) < 0) fail('请选择关系基数');
    return { key: symbol(entry.key, '关系标识'), name: title(entry.name, '关系名称', 100),
      source: source, sourceField: sourceField, target: target, targetField: targetField, cardinality: cardinality };
  });
  var metrics = list(raw.metrics || [], 80, '指标').map(function (entry) { return routeBinding(entry, 'metric', entities, verifyResources); });
  var actions = list(raw.actions || [], 80, '动作').map(function (entry) { return routeBinding(entry, 'action', entities, verifyResources); });
  unique(relations, '关系');
  unique(metrics, '指标');
  unique(actions, '动作');
  if (verifyResources && !objects.length) fail('至少定义一个业务对象后才能发布');
  return { schemaVersion: 1, name: title(raw.name, '模型名称', 100), objects: objects,
    relations: relations, metrics: metrics, actions: actions };
}
function modelBody(value, verifyResources) {
  if (text(value).length > maxDocumentLength || typeof value !== 'string') fail('模型正文过大或格式错误');
  var body = JSON.stringify(normalize(JSON.parse(value), verifyResources));
  if (body.length > maxDocumentLength) fail('模型正文超出存储上限');
  return body;
}
function modelId(modelKey) { return digest('business-model\n' + tenant + '\n' + modelKey).substring(0, 32); }
function head(modelKey) {
  return sql('SELECT Id,ModelKey,Title,HeadToken,PublishedId,DraftBody FROM mic_business_model WHERE Id=@id AND TenantKey=@tenant AND IsDeleted=0',
    { id: modelId(modelKey), tenant: tenant }).First();
}
function snapshot(id, versionId) {
  return sql('SELECT Id,VersionBody,ContentHash,CreateTime,UserName,ParentVersionId,RestoredFromId FROM mic_business_model_version WHERE Id=@version AND ModelId=@id AND TenantKey=@tenant AND IsDeleted=0',
    { version: versionId, id: id, tenant: tenant }).First();
}
function projected(headRow) {
  return { ModelKey: text(headRow.ModelKey), Title: text(headRow.Title),
    HeadToken: text(headRow.HeadToken), PublishedId: text(headRow.PublishedId), DraftBody: text(headRow.DraftBody) };
}
function blueprintDraft(blueprintId) {
  var source = sql('SELECT Name,BlueprintData FROM sys_business_blueprint WHERE Id=@id AND LOWER(OsClient)=@tenant AND IsDeleted=0',
    { id: blueprintId, tenant: tenant }).First();
  if (!source || !source.BlueprintData) fail('当前租户下未找到业务蓝图');
  if (text(source.BlueprintData).length > 1000000) fail('蓝图正文超过校验上限');
  var blueprint = JSON.parse(String(source.BlueprintData));
  var byTable = Object.create(null);
  var objects = [];
  var relations = [];
  var warnings = [];
  var entities = (blueprint.domainModel || {}).entities || [];
  list(entities, 120, '蓝图实体').forEach(function (entry, index) {
    var candidates = tableRows('diy_table', [['Name', '=', text(entry.table)]], ['Id', 'Name', 'Description'], 2);
    if (candidates.length !== 1) { warnings.push('无法定位实体 ' + text(entry.table)); return; }
    var table = candidates[0];
    var physical = schema(text(table.Id));
    if (!physical.ByName.id) { warnings.push('未登记主键 ' + text(table.Name)); return; }
    var object = {
      key: 'entity-' + (index + 1), name: text(table.Description).slice(0, 100) || text(table.Name),
      tableId: text(table.Id), primaryKey: 'id', attributes: [{ key: 'id', name: '主键', field: 'Id' }]
    };
    objects.push(object);
    byTable[text(entry.table).toLowerCase()] = { Object: object, Metadata: physical.ByName };
  });
  function addField(target, name) {
    var canonical = text(name).toLowerCase();
    if (!has(target.Metadata, canonical)) return '';
    var prior = target.Object.attributes.filter(function (field) { return field.field.toLowerCase() === canonical; })[0];
    if (prior) return prior.key;
    var field = target.Metadata[canonical];
    var key = 'field-' + (target.Object.attributes.length + 1);
    target.Object.attributes.push({ key: key, name: text(field.Label || field.Name), field: text(field.Name) });
    return key;
  }
  entities.forEach(function (entry) {
    var from = byTable[text(entry.table).toLowerCase()];
    if (!from) return;
    list(entry.relations || [], 100, '蓝图关系').forEach(function (relation) {
      var to = byTable[text(relation.to).toLowerCase()];
      var cardinality = text(relation.type);
      if (relations.length >= 160 || !to || ['1:N', 'N:1'].indexOf(cardinality) < 0) {
        if (warnings.length < 200) warnings.push('需要手动确认关系 ' + text(entry.table) + ' → ' + text(relation.to));
        return;
      }
      var foreign = addField(cardinality === '1:N' ? to : from, relation.via);
      if (!foreign) { if (warnings.length < 200) warnings.push('未找到关联字段 ' + text(relation.via)); return; }
      relations.push({ key: 'relation-' + (relations.length + 1), name: from.Object.name + ' → ' + to.Object.name,
        source: from.Object.key, target: to.Object.key, cardinality: cardinality,
        sourceField: cardinality === '1:N' ? 'id' : foreign, targetField: cardinality === '1:N' ? foreign : 'id' });
    });
  });
  return { Body: JSON.stringify({ name: text(source.Name).slice(0, 100), objects: objects, relations: relations,
    metrics: [], actions: [] }), Warnings: warnings };
}
function lineage(sourceRow) {
  var code = String(sourceRow.ApiV8Code || '');
  var isTruncated = code.length > 200000;
  var hash = digest(code);
  code = code.slice(0, 200000);
  // 静态词法识别只提取确定的常量调用；捕获不到的表达式保留候选，源码正文不会离开服务器。
  var tokenizer = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`|\/(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^/\\[\r\n])+\/[gimsuvyd]*|[a-z_$][a-z0-9_$]*|[.(),;+]|[^\s]/gi;
  var tokens = [];
  var token;
  var line = 1;
  var last = 0;
  while ((token = tokenizer.exec(code))) {
    line += (code.slice(last, token.index).match(/\n/g) || []).length;
    var value = token[0];
    if (value.slice(0, 2) !== '//' && value.slice(0, 2) !== '/*') tokens.push({ Value: value, Line: line });
    line += (value.match(/\n/g) || []).length;
    last = tokenizer.lastIndex;
  }
  var evidence = [];
  var operations = { GetTableData: '读取', GetFormData: '读取', GetTableDataCount: '读取',
    GetTableDataTree: '读取', AddFormData: '写入', UptFormData: '写入', DelFormData: '写入',
    UptTableData: '写入', DelTableData: '写入', UptFormDataByWhere: '写入', DelFormDataByWhere: '写入' };
  for (var index = 0; index + 6 < tokens.length; index++) {
    if (evidence.length >= 180) { isTruncated = true; break; }
    if (tokens[index].Value !== 'V8' || tokens[index + 1].Value !== '.' ||
      tokens[index + 3].Value !== '.' || tokens[index + 5].Value !== '(' ||
      (index > 0 && tokens[index - 1].Value === '.')) continue;
    var area = tokens[index + 2].Value;
    var method = tokens[index + 4].Value;
    var kind = area === 'FormEngine' && has(operations, method) ? operations[method] :
      area === 'ApiEngine' && method === 'Run' ? '调用' :
      area === 'DataSourceEngine' && ['Run', 'RunAsync'].indexOf(method) >= 0 ? '调用数据源' :
      ['Db', 'DbRead', 'DbTrans'].indexOf(area) >= 0 && method === 'FromSql' ? 'SQL 引用' : '';
    if (!kind) continue;
    var argument = tokens[index + 6].Value;
    var next = tokens[index + 7] && tokens[index + 7].Value;
    var literal = /^['"]([A-Za-z_][A-Za-z0-9_./-]{0,100})['"]$/.exec(argument);
    var direct = kind !== 'SQL 引用' && literal && [',', ')'].indexOf(next) >= 0;
    var methodName = 'V8.' + area + '.' + method;
    if (kind === 'SQL 引用' && [',', ')'].indexOf(next) >= 0) {
      var references = literalSqlReferences(argument);
      if (references.length && evidence.length + references.length <= 180) {
        references.forEach(function (reference) {
          evidence.push({ Kind: reference.Kind, Method: methodName, Target: reference.Target,
            Evidence: '静态 SQL 引用', Line: tokens[index].Line });
        });
        continue;
      }
    }
    evidence.push({ Kind: kind, Method: methodName, Target: direct ? literal[1] : '',
      Evidence: direct ? '静态常量' : '候选待核实', Line: tokens[index].Line });
  }
  return { EngineKey: text(sourceRow.ApiEngineKey), ResourceId: text(sourceRow.Id), SourceHash: hash,
    UpdatedAt: text(sourceRow.UpdateTime), Coverage: '接口引擎 V8 静态分析', Truncated: isTruncated,
    Edges: evidence.map(function (edge) { edge.SourceField = 'ApiV8Code'; return edge; }) };
}
function literalSqlReferences(argument) {
  if (!/^(['"])[\s\S]*\1$/.test(argument) || argument.length > 8000 || argument.indexOf('\\') >= 0) return [];
  var literal = argument.slice(1, -1).trim();
  var tableName = '((?:[a-z_][a-z0-9_]*|`[a-z_][a-z0-9_]*`|\\[[a-z_][a-z0-9_]*\\])(?:\\.(?:[a-z_][a-z0-9_]*|`[a-z_][a-z0-9_]*`|\\[[a-z_][a-z0-9_]*\\]))?)';
  // 只识别简单单表静态模板。JOIN、子查询、注释、字符串字面量与动态片段留下待核实记录。
  if (/[;'"#$]|--|\/\*|\b(?:join|union|with)\b|\(\s*select\b/i.test(literal)) return [];
  var read = new RegExp('^select\\s+[^;]+?\\s+from\\s+' + tableName + '(?=\\s|$)', 'i').exec(literal);
  if (read && !/^\s*,/.test(literal.slice(read[0].length))) return [{ Kind: '读取', Target: read[1].replace(/[`[\]]/g, '') }];
  var write = new RegExp('^(?:update\\s+|insert\\s+into\\s+|delete\\s+from\\s+)' + tableName + '(?=\\s|\\(|$)', 'i').exec(literal);
  if (write && !/\bselect\b/i.test(literal)) return [{ Kind: '写入', Target: write[1].replace(/[`[\]]/g, '') }];
  return [];
}
function lineageImpact(target, page) {
  var matches = tableRows('sys_apiengine', [['ApiV8Code', 'Like', target]],
    lineageFields(sourceContract('engine')), 15, page);
  var results = [];
  matches.forEach(function (record) {
    var scan = resourceLineage('engine', text(record.Id), record);
    var edges = scan.Edges.filter(function (item) { return item.Target.toLowerCase() === target.toLowerCase(); });
    if (edges.length) {
      scan.Edges = edges;
      results.push(scan);
    }
  });
  return { Results: results, Page: page, HasMore: matches.length === 15, Scanned: matches.length };
}
function getLineage(engineKey) {
  var sources = tableRows('sys_apiengine', [['ApiEngineKey', '=', engineKey]],
    lineageFields(sourceContract('engine')), 2);
  if (sources.length !== 1) fail('未找到唯一的接口引擎');
  return resourceLineage('engine', text(sources[0].Id), sources[0]);
}
var lineageSources = {
  engine: { Table: 'sys_apiengine', Name: 'ApiEngineKey', Label: '接口引擎',
    CodeFields: ['ApiV8Code'], ExtraFields: ['ApiName', 'Category'] },
  datasource: { Table: 'sys_datasource', Name: 'DataSourceKey', Label: '数据源',
    CodeFields: ['V8DataSource'], ExtraFields: ['SqlDataSource'] },
  form: { Table: 'diy_table', Name: 'Name', Label: '表单事件',
    CodeFields: ['InFormV8', 'SubmitFormV8', 'OutFormV8', 'SubmitBeforeServerV8', 'SubmitAfterServerV8', 'DataFilterV8'],
    ExtraFields: [] },
  field: { Table: 'diy_field', Name: 'Name', Label: '字段事件与数据源配置',
    CodeFields: ['V8Code', 'KeyupV8Code'], ExtraFields: ['Config', 'Label', 'TableName'] },
  workflow: { Table: 'wf_node', Name: 'NodeName', Label: '流程节点',
    CodeFields: ['StartV8', 'EndV8', 'StartV8Server', 'EndV8Server', 'LineValueV8'],
    ExtraFields: [] }
};
function sourceContract(kind) {
  if (!has(lineageSources, kind)) fail('未知的血缘来源类型');
  return lineageSources[kind];
}
function findLineageSources(kind, keyword) {
  var source = sourceContract(kind);
  if (!keyword) return [];
  var fields = ['Id', source.Name];
  if (kind === 'field') fields = fields.concat(['Label', 'TableName']);
  return tableRows(source.Table, [[source.Name, 'Like', keyword]], fields, 35).map(function (record) {
    var label = kind === 'field' ? [text(record.TableName), text(record.Label) || text(record.Name)].filter(Boolean).join(' / ') : text(record[source.Name]);
    return { Id: text(record.Id), Name: label };
  });
}
function lineageFields(source) {
  return ['Id', source.Name, 'UpdateTime'].concat(source.CodeFields, source.ExtraFields);
}
function resourceLineage(kind, resourceId, record) {
  var source = sourceContract(kind);
  var resource = record || tableRows(source.Table, [['Id', '=', resourceId]], lineageFields(source), 1)[0];
  if (!resource) fail('当前租户下未找到血缘来源');
  if (kind === 'engine') {
    var engineScan = lineage(resource);
    engineScan.SourceType = 'engine';
    engineScan.SourceName = text(resource.ApiName) || engineScan.EngineKey;
    engineScan.SourceCategory = text(resource.Category);
    return engineScan;
  }
  var evidence = [];
  var fingerprint = [];
  var truncated = false;
  function append(edge, field) {
    if (evidence.length >= 180) { truncated = true; return; }
    edge.SourceField = field;
    evidence.push(edge);
  }
  function scanSql(sqlText, field) {
    if (!sqlText) return;
    var reads = literalSqlReferences(JSON.stringify(sqlText));
    if (!reads.length) {
      append({ Kind: 'SQL 引用', Target: '', Method: field, Evidence: '候选待核实', Line: 1 }, field);
      return;
    }
    reads.forEach(function (reference) {
      append({ Kind: reference.Kind, Target: reference.Target, Method: field, Evidence: '静态 SQL 引用', Line: 1 }, field);
    });
  }
  source.CodeFields.forEach(function (field) {
    var code = String(resource[field] || '');
    if (!code) return;
    var result = lineage({ Id: resourceId, ApiV8Code: code });
    fingerprint.push([field, result.SourceHash]);
    truncated = truncated || result.Truncated;
    result.Edges.forEach(function (edge) { append(edge, field); });
  });
  if (kind === 'datasource' && resource.SqlDataSource) {
    var sqlText = text(resource.SqlDataSource);
    fingerprint.push(['SqlDataSource', digest(sqlText)]);
    scanSql(sqlText, 'SqlDataSource');
  }
  if (kind === 'field' && resource.Config) {
    var configText = typeof resource.Config === 'string' ? resource.Config : JSON.stringify(resource.Config);
    fingerprint.push(['Config', digest(configText)]);
    if (configText.length <= 80000) {
      var config;
      try { config = JSON.parse(configText); } catch (error) { config = {}; }
      if (config && text(config.DataSource).toLowerCase() === 'sql') scanSql(text(config.Sql), 'Config.Sql');
      if (config && text(config.DataSource).toLowerCase() === 'datasource' && text(config.DataSourceId)) {
        var binding = text(config.DataSourceId);
        var resolved = /^[a-z0-9_-]{1,128}$/i.test(binding);
        append({ Kind: '配置数据源', Target: resolved ? binding : '', Method: 'Config.DataSourceId',
          Evidence: resolved ? '配置声明' : '候选待核实', Line: 1 }, 'Config.DataSourceId');
      }
    } else truncated = true;
  }
  return { EngineKey: text(resource[source.Name]), ResourceId: resourceId, SourceType: kind,
    SourceName: kind === 'field' ? [text(resource.TableName), text(resource.Label) || text(resource.Name)].filter(Boolean).join(' / ') : text(resource[source.Name]),
    SourceHash: digest(JSON.stringify(fingerprint)), UpdatedAt: text(resource.UpdateTime),
    Coverage: source.Label + '静态分析', Truncated: truncated, Edges: evidence };
}
function lineageOverview(kind, cursor) {
  var source = sourceContract(kind);
  var batchSize = 24;
  var conditions = cursor ? [['Id', '>', cursor]] : [];
  var rows = tableRows(source.Table, conditions, lineageFields(source), batchSize + 1);
  var results = [];
  var processed = 0;
  var totalCharacters = 0;
  for (var index = 0; index < Math.min(rows.length, batchSize); index++) {
    var row = rows[index];
    var resourceId = text(row.Id);
    if (!resourceId) fail('血缘资源缺少稳定标识');
    var characters = source.CodeFields.concat(source.ExtraFields).reduce(function (count, field) {
      return count + Math.min(String(row[field] || '').length, 200000);
    }, 0);
    if (processed > 0 && totalCharacters + characters > 320000) break;
    totalCharacters += characters;
    var scan = resourceLineage(kind, resourceId, row);
    if (scan.Edges.length) results.push(scan);
    processed++;
  }
  var last = processed ? text(rows[processed - 1].Id) : '';
  if (last && last === cursor) fail('资源游标未推进');
  var keys = Object.create(null);
  results.forEach(function (scan) {
    scan.Edges.forEach(function (edge) {
      if (edge.Target && ['读取', '写入'].indexOf(edge.Kind) >= 0) keys[edge.Target] = true;
    });
  });
  var tableKeys = Object.keys(keys).slice(0, 80);
  var tables = tableKeys.length ? tableRows('diy_table', [['Name', 'In', tableKeys]], ['Name', 'Description'], 80) : [];
  return { Results: results, Tables: tables, Scanned: processed, Cursor: last, HasMore: processed < rows.length };
}
function readLineageSnapshot(snapshotId) {
  var record = sql('SELECT Id,EngineKey,SnapshotBody,ContentHash,CreateTime FROM mic_business_lineage_snapshot WHERE Id=@id AND TenantKey=@tenant AND IsDeleted=0',
    { id: snapshotId, tenant: tenant }).First();
  if (!record) return null;
  var body = String(record.SnapshotBody);
  if (digest(body) !== text(record.ContentHash)) fail('血缘快照校验失败');
  return { Id: text(record.Id), CapturedAt: text(record.CreateTime), Lineage: JSON.parse(body) };
}
function lineageTarget() {
  var kind = text(parameters.SourceType) || 'engine';
  if (kind === 'engine') {
    var engineKey = title(parameters.EngineKey, '接口标识', 128);
    return { Key: engineKey, Scan: function () { return getLineage(engineKey); } };
  }
  sourceContract(kind);
  var resourceId = title(parameters.ResourceId, '来源资源标识', 64);
  return { Key: kind + ':' + resourceId, Scan: function () { return resourceLineage(kind, resourceId); } };
}
function captureLineage(target) {
  var graph = target.Scan();
  var body = JSON.stringify(graph);
  var hash = digest(body);
  var id = digest('business-model-lineage\n' + tenant + '\n' + hash).substring(0, 32);
  var prior = readLineageSnapshot(id);
  if (prior) return ok(prior);
  // 确定性主键将跨节点重试收敛到同一个快照。冲突调用重新读取历史。
  var added = V8.FormEngine.AddFormData('mic_business_lineage_snapshot', {
    Id: id, TenantKey: tenant, EngineKey: target.Key, SnapshotBody: body, ContentHash: hash
  }, V8.DbTrans);
  if (!added || Number(added.Code) !== 1) return reject('SAVE_FAILED', '快照保存结果需通过历史回读核实');
  var receipt = readLineageSnapshot(id);
  if (!receipt) return reject('SAVE_FAILED', '快照保存回读失败');
  return ok(receipt);
}
function publishedDefinition(current, mode) {
  var version = current && current.PublishedId && snapshot(text(current.Id), text(current.PublishedId));
  if (!version) return reject('NOT_PUBLISHED', '当前业务模型尚未发布');
  var body = String(version.VersionBody);
  if (digest(body) !== text(version.ContentHash)) return reject('INVALID_VERSION', '当前版本校验失败');
  var definition = JSON.parse(body);
  var roleIds = actor.RoleIds || [];
  if (typeof roleIds === 'string') {
    try { roleIds = JSON.parse(roleIds); } catch (error) { roleIds = []; }
  }
  var roles = [];
  for (var index = 0; index < roleIds.length; index++) roles.push(text(roleIds[index]));
  var candidates = (mode === 'metric' ? definition.metrics : definition.actions).filter(function (entry) {
    return admin || entry.roles.some(function (role) { return roles.indexOf(role) >= 0; });
  });
  return ok({ Version: version, Definition: definition, Candidates: candidates });
}
function analysisCatalog() {
  // 仅投影当前角色可见的已发布定义，执行层还要按实际模型和业务域重新授权。
  var models = tableRows('mic_business_model', [['TenantKey', '=', tenant], ['AND', 'PublishedId', '<>', null]],
    ['Id', 'ModelKey', 'PublishedId'], 41);
  var catalog = [];
  for (var modelIndex = 0; modelIndex < Math.min(40, models.length) && catalog.length < 120; modelIndex++) {
    var model = models[modelIndex];
    var resolved = publishedDefinition(model, 'metric');
    if (resolved.Code !== 1) continue;
    var definition = resolved.Data.Definition;
    resolved.Data.Candidates.forEach(function (metric) {
      if (!metric.analysis || catalog.length >= 120) return;
      var object = definition.objects.filter(function (entry) { return entry.key === metric.entity; })[0];
      if (!object || !object.tableName) return;
      var usedFields = object.attributes.map(function (attribute) { return { name: attribute.field, id: attribute.fieldId, type: attribute.fieldType }; });
      catalog.push({ ModelKey: text(model.ModelKey), Key: metric.key, Name: metric.name, Aliases: metric.aliases,
        Description: metric.description, DomainKey: metric.analysis.domainKey, Operation: metric.analysis.operation,
        StatusValues: metric.analysis.statusValues, DateField: metric.analysis.dateField, ValueField: metric.analysis.valueField,
        StatusField: metric.analysis.statusField, TableId: object.tableId, TableName: object.tableName, Fields: usedFields,
        VersionId: text(resolved.Data.Version.Id), VersionHash: text(resolved.Data.Version.ContentHash) });
    });
  }
  return ok({ Items: catalog, Truncated: models.length > 40 || catalog.length >= 120 });
}
function publishedBinding(current, mode) {
  var resolved = publishedDefinition(current, mode);
  if (resolved.Code !== 1) return resolved;
  var version = resolved.Data.Version;
  var definition = resolved.Data.Definition;
  var candidates = resolved.Data.Candidates;
  var bindingKey = text(parameters.BindingKey);
  var question = text(parameters.Question).slice(0, 500).toLowerCase();
  var matches = candidates.filter(function (entry) {
    if (bindingKey) return entry.key === bindingKey;
    return mode === 'metric' && question && [entry.name].concat(entry.aliases || []).some(function (alias) {
      return question.indexOf(alias.toLowerCase()) >= 0;
    });
  });
  if (matches.length !== 1) return reject('NEED_SELECTION', '请明确选择当前权限范围内的指标或动作');
  var entry = matches[0];
  if (!entry.engineKey) return reject('USE_DATA_ANALYSIS', '此指标可在业务数据分析中按发布口径查询');
  var dependent = definition.objects.filter(function (item) { return item.key === entry.entity; });
  var refreshed = normalize({ name: definition.name, objects: dependent,
    metrics: mode === 'metric' ? [entry] : [], actions: mode === 'action' ? [entry] : [] }, true);
  var currentBinding = (mode === 'metric' ? refreshed.metrics : refreshed.actions).filter(function (item) {
    return item.key === entry.key;
  })[0];
  if (JSON.stringify(refreshed.objects) !== JSON.stringify(dependent) ||
    !currentBinding || currentBinding.engineRevision !== entry.engineRevision) {
    return reject('MAPPING_DRIFT', '来源结构或业务接口已有变更，请复核并重新发布');
  }
  // 只解析已发布绑定。业务接口由正常 HTTP 入口独立执行授权、行级过滤和审计。
  return ok({ Key: entry.key, Name: entry.name, Description: entry.description,
    ApiEngineKey: entry.engineKey, VersionId: text(version.Id), VersionHash: text(version.ContentHash) });
}

if (!tenant || !text(actor.Id)) return reject('AUTH_REQUIRED', '请先登录当前租户');
var action = text(parameters.Action);
if (!admin && ['ResolveMetric', 'ResolveAction', 'MetricCatalog', 'AnalysisCatalog'].indexOf(action) < 0) return reject('FORBIDDEN', '业务本体管理需要租户管理员权限');
try {
  if (action === 'AnalysisCatalog') return analysisCatalog();
  if (action === 'Schema') {
    var metadata = schema(title(parameters.TableId, '数据表标识', 64));
    return ok({ Table: metadata.Table, Fields: metadata.Fields });
  }
  if (action === 'BlueprintDraft') return ok(blueprintDraft(title(parameters.BlueprintId, '蓝图标识', 64)));
  if (action === 'FindLineageSources') return ok(findLineageSources(text(parameters.SourceType), text(parameters.Keyword).slice(0, 80)));
  if (action === 'LineageOverview') return ok(lineageOverview(text(parameters.SourceType) || 'engine', text(parameters.Cursor).slice(0, 64)));
  if (action === 'Lineage') return ok(lineageTarget().Scan());
  if (action === 'CaptureLineage') return captureLineage(lineageTarget());
  if (action === 'LineageHistory') {
    return ok(tableRows('mic_business_lineage_snapshot',
      [['TenantKey', '=', tenant], ['EngineKey', '=', lineageTarget().Key]],
      ['Id', 'EngineKey', 'CreateTime'], 30, Math.max(1, Math.min(1000, Math.floor(Number(parameters.Page) || 1)))));
  }
  if (action === 'ReadLineageSnapshot') {
    var captured = readLineageSnapshot(title(parameters.SnapshotId, '快照标识', 64));
    return captured ? ok(captured) : reject('NOT_FOUND', '当前租户下未找到该快照');
  }
  if (action === 'Impact') {
    var target = title(parameters.Target, '表名或接口键', 110);
    if (!/^[a-z_][a-z0-9_./-]+$/i.test(target)) return reject('INVALID_TARGET', '请输入具体表名或接口键');
    return ok(lineageImpact(target, Math.max(1, Math.min(500, Math.floor(Number(parameters.Page) || 1)))));
  }
  if (action === 'Engines') {
    var engineKeyword = text(parameters.Keyword).slice(0, 80);
    if (!engineKeyword) return ok([]);
    return ok(tableRows('sys_apiengine', [['ApiEngineKey', 'Like', engineKeyword]],
      ['Id', 'ApiEngineKey'], 35));
  }
  if (action === 'Tables') {
    var keyword = text(parameters.Keyword).slice(0, 80);
    if (!keyword) return ok([]);
    return ok(tableRows('diy_table', [['Name', 'Like', keyword], ['OR', 'Description', 'Like', keyword]],
      ['Id', 'Name', 'Description'], 35));
  }
  if (action === 'List') {
    var page = Math.max(1, Math.min(1000, Math.floor(Number(parameters.Page) || 1)));
    return ok(tableRows('mic_business_model', [['TenantKey', '=', tenant]],
      ['ModelKey', 'Title', 'PublishedId', 'UpdateTime'], 30, page));
  }
  var modelKey = symbol(parameters.ModelKey, '模型标识');
  var current = head(modelKey);
  if (action === 'ResolveMetric' || action === 'ResolveAction') return publishedBinding(current, action === 'ResolveMetric' ? 'metric' : 'action');
  if (action === 'MetricCatalog') {
    var catalog = publishedDefinition(current, 'metric');
    if (catalog.Code !== 1) return catalog;
    return ok(catalog.Data.Candidates.map(function (entry) {
      return { Key: entry.key, Name: entry.name, Aliases: entry.aliases };
    }));
  }
  if (action === 'Get') return ok(current ? projected(current) : null);
  if (action === 'Validate') return ok({ Body: modelBody(parameters.Body, true) });
  var id = modelId(modelKey);
  if (action === 'History') return ok(tableRows('mic_business_model_version',
    [['TenantKey', '=', tenant], ['ModelId', '=', id]], ['Id', 'ContentHash', 'CreateTime', 'UserName', 'ParentVersionId', 'RestoredFromId'], 30,
    Math.max(1, Math.min(1000, Math.floor(Number(parameters.Page) || 1)))));
  if (action === 'ReadVersion') {
    var version = snapshot(id, title(parameters.VersionId, '版本标识', 64));
    if (version && digest(String(version.VersionBody)) !== text(version.ContentHash)) return reject('INVALID_VERSION', '历史版本校验失败');
    return ok(version ? { Body: text(version.VersionBody), ContentHash: text(version.ContentHash) } : null);
  }
  if (['SaveDraft', 'Publish', 'Rollback'].indexOf(action) < 0) return reject('UNKNOWN_ACTION', '未知的业务本体操作');
  var expected = text(parameters.ExpectedHeadToken);
  if (expected !== (current ? text(current.HeadToken) : '')) return reject('CONFLICT', '模型版本已变化，请重新读取后再保存');
  var nextToken = String(V8.Method.NewGuid());
  if (action === 'SaveDraft') {
    var draft = modelBody(parameters.Body, false);
    var name = JSON.parse(draft).name;
    if (!current) {
      var created = V8.FormEngine.AddFormData('mic_business_model', {
        Id: id, TenantKey: tenant, ModelKey: modelKey, Title: name, DraftBody: draft, HeadToken: nextToken
      }, V8.DbTrans);
      if (!created || Number(created.Code) !== 1) return reject('CONFLICT', '模型已存在或保存冲突，请重新读取');
    } else if (sql('UPDATE mic_business_model SET Title=@title,DraftBody=@draft,HeadToken=@token,UpdateTime=@now WHERE Id=@id AND TenantKey=@tenant AND HeadToken=@expected AND IsDeleted=0',
      { title: name, draft: draft, token: nextToken, now: DateNow('yyyy-MM-dd HH:mm:ss'), id: id, tenant: tenant, expected: expected }).ExecuteNonQuery() !== 1) {
      return reject('CONFLICT', '模型版本已变化，请重新读取后再保存');
    }
    return ok({ HeadToken: nextToken, PublishedId: current ? text(current.PublishedId) : '', DraftBody: draft });
  }
  if (!current) return reject('NOT_FOUND', '请先保存模型草稿');
  var previous = action === 'Rollback' ? snapshot(id, title(parameters.VersionId, '版本标识', 64)) : null;
  if (action === 'Rollback' && !previous) return reject('NOT_FOUND', '所选历史版本不存在');
  var published = modelBody(previous ? text(previous.VersionBody) : text(current.DraftBody), true);
  if (previous && digest(published) !== text(previous.ContentHash)) return reject('MAPPING_DRIFT', '历史版本的依赖已变化，无法直接回退');
  var contentHash = digest(published);
  var parentId = text(current.PublishedId);
  var activeVersion = parentId && snapshot(id, parentId);
  if (activeVersion && text(activeVersion.ContentHash) === contentHash && digest(String(activeVersion.VersionBody)) === contentHash) {
    return ok({ HeadToken: expected, PublishedId: parentId, ContentHash: contentHash });
  }
  var revisionId = digest(id + '\n' + expected + '\n' + contentHash).substring(0, 32);
  // 不可变版本和当前指针在同一事务。条件更新阻止其他节点覆盖新的草稿或发布指针。
  var changed = sql('UPDATE mic_business_model SET PublishedId=@version,HeadToken=@token,UpdateTime=@now WHERE Id=@id AND TenantKey=@tenant AND HeadToken=@expected AND IsDeleted=0',
    { version: revisionId, token: nextToken, now: DateNow('yyyy-MM-dd HH:mm:ss'), id: id, tenant: tenant, expected: expected }).ExecuteNonQuery();
  if (changed !== 1) return reject('CONFLICT', '模型版本已变化，请重新读取后再发布');
  if (!snapshot(id, revisionId)) {
    var saved = V8.FormEngine.AddFormData('mic_business_model_version', {
      Id: revisionId, TenantKey: tenant, ModelId: id, VersionBody: published, ContentHash: contentHash,
      ParentVersionId: parentId, RestoredFromId: previous ? text(previous.Id) : ''
    }, V8.DbTrans);
    if (!saved || Number(saved.Code) !== 1) return reject('SAVE_FAILED', '版本保存失败，发布指针保持原值');
  }
  return ok({ HeadToken: nextToken, PublishedId: revisionId, ContentHash: contentHash });
} catch (error) {
  // 资源结构和底层数据库异常统一收口，避免未经授权的会话收到受保护资源名称或源码。
  if (!admin) return reject('RESOLUTION_FAILED', '绑定校验失败，请联系模型管理员');
  return reject('VALIDATION_FAILED', text(error && error.message).slice(0, 350) || '业务模型处理失败');
}
