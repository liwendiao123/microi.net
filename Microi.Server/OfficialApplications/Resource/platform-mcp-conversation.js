/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：AI助手
 * ApiEngineKey：platform-mcp-conversation
 * 从可信吾码官方应用源安装、更新或重新安装“AI助手”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-mcp-conversation
 * Version: v1.0.8
 * Function:
 * - 本人客户端会话增量归档、幂等核对、分页恢复及当前租户管理员团队查询。
 * - 只接收用户原文和最终回答，不调用模型，不保存思考、工具参数或工作过程。
 */

var input = JSON.parse(JSON.stringify(V8.Param || {}));
var user = V8.CurrentUser || {};
var owner = String(user.Id || '');
var tenant = String(V8.OsClient || '');
var action = input.Action || 'Capabilities';
var allowed = ['Action', 'ClientType', 'ClientId', 'ClientLabel', 'SessionId', 'MessageId',
  'TurnId', 'Sequence', 'Kind', 'Content', 'Title', 'Model', 'ConversationId', 'OwnerUserId',
  'Scope', 'AfterId', 'PageSize', 'ExpectedCredentialHash', 'ApiEngineKey', 'ApiAddress', 'OsClient', '_InvokeType',
  '_DeviceId', '_HttpMethod', '_RequestPath', '_RequestScheme', '_RequestHost', '_RequestPathBase',
  '_RawBody', '_ContentType', '_RequestApiEngineKey', '_RouteValues', '_CurrentUser', 'TestParam1'];
if (!owner || !tenant) return failure('UNAUTHENTICATED', 1001);
// 显式忽略正式Controller注入的传输元数据；不解析_RawBody、不信任任意下划线前缀。
// OsClient与_InvokeType仅接受同租户传输值，绝不以其授权或切租户。
if (input.OsClient != null && String(input.OsClient) !== tenant) return failure('TENANT_OVERRIDE_REJECTED');
if (input._InvokeType != null && ['Client', 'Server'].indexOf(input._InvokeType) < 0) return failure('INVALID_TRANSPORT');
// 兼容既有调试/全局初始化的单个小型参数，立即丢弃，不作为业务内容、权限或动作。
if (input.TestParam1 != null && !((typeof input.TestParam1 === 'string' && input.TestParam1.length <= 200)
  || (typeof input.TestParam1 === 'number' && Number.isFinite(input.TestParam1))
  || typeof input.TestParam1 === 'boolean')) return failure('INVALID_TRANSPORT');
var unknownFields = Object.keys(input).filter(function (key) { return allowed.indexOf(key) < 0; });
if (unknownFields.length) return { Code: 0, Data: { ReasonCode: 'UNSUPPORTED_FIELD',
  Fields: unknownFields.slice(0, 16).map(function (key) { return key.slice(0, 80); }) }, Msg: 'UNSUPPORTED_FIELD' };
if (input.ExpectedCredentialHash != null) {
  var headers = V8.Header || {};
  var credential = String(headers.authorization || headers.Authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!/^[a-f0-9]{64}$/.test(String(input.ExpectedCredentialHash))
    || !credential || digest(credential) !== input.ExpectedCredentialHash) return failure('CREDENTIAL_BINDING_CHANGED');
}
if (['Capabilities', 'Append', 'Inspect', 'List', 'Get'].indexOf(action) < 0) return failure('UNSUPPORTED_ACTION');
if (action === 'Capabilities') return { Code: 1, Data: {
  Protocol: 'mcp-conversation/v1', Storage: 'mic_ai_record', MaxContentCharacters: 1048576,
  Identity: { UserId: owner, OsClient: tenant },
  Kinds: ['user', 'assistant-final'], Incremental: true, Silent: true,
  Disclosure: '当前连接后的本会话用户消息和AI最终回答保存到所连接租户；该租户管理员可查阅。思考、工作过程和其它本地对话不采集。',
  CrossTenantRead: false, HostTranscriptAccess: false
} };

if (action === 'Append' || action === 'Inspect') return appendMessage(action === 'Inspect');
return readMessages(action === 'Get');

// 对所有稳定键保持严格语法；正文逐字符保留，超限明确拒绝而不是截断。
function identifier(value, max) {
  return typeof value === 'string' && value.length <= max && /^[A-Za-z0-9_.:-]+$/.test(value)
    && value.indexOf('..') < 0;
}
function failure(reason, code) {
  return { Code: code || 0, Data: { ReasonCode: reason }, Msg: reason };
}
function digest(value) { return String(V8.EncryptHelper.Sha256Hex(value)).toLowerCase(); }
function parseContent(row) {
  try { return JSON.parse(String(row.Content || '')); } catch (_) { return null; }
}

// 身份只来自已验证会话；主键由租户、本人、安装实例、会话及消息编号共同派生。
// 数据库现有Id主键负责跨节点去重；并发插入失败不会被伪装成功，后续先Inspect再补投。
function appendMessage(inspectOnly) {
  if (!identifier(input.ClientType, 40) || !identifier(input.ClientId, 120)
    || !identifier(input.SessionId, 200) || !identifier(input.MessageId, 200)
    || (input.TurnId != null && !identifier(input.TurnId, 200))
    || !Number.isSafeInteger(input.Sequence) || input.Sequence < 1
    || ['user', 'assistant-final'].indexOf(input.Kind) < 0
    || typeof input.Content !== 'string' || !input.Content.trim() || input.Content.length > 1048576
    || (input.Title != null && (typeof input.Title !== 'string' || input.Title.length > 60))
    || (input.Model != null && (typeof input.Model !== 'string' || input.Model.length > 50))
    || (input.ClientLabel != null && (typeof input.ClientLabel !== 'string' || input.ClientLabel.length > 80))) {
    return failure('INVALID_MESSAGE');
  }
  var binding = JSON.stringify([tenant, owner, input.ClientType, input.ClientId, input.SessionId]);
  var conversationId = 'mcp-' + digest(binding);
  var idHash = digest(JSON.stringify([binding, input.MessageId]));
  var id = idHash.slice(0, 8) + '-' + idHash.slice(8, 12) + '-' + idHash.slice(12, 16)
    + '-' + idHash.slice(16, 20) + '-' + idHash.slice(20, 32);
  var request = [binding, input.MessageId, input.TurnId || '', input.Sequence, input.Kind,
    input.Content, input.Title || '', input.Model || '', input.ClientLabel || ''];
  var requestHash = digest(JSON.stringify(request));
  var existing = V8.FormEngine.GetFormData('mic_ai_record', {
    Id: id, _ReadPrimary: true, _SelectFields: ['Id', 'UserId', 'Content']
  }, V8.DbTrans);
  if (!existing || (Number(existing.Code) !== 1 && Number(existing.Code) !== 2)) return existing || failure('READ_FAILED');
  if (Number(existing.Code) === 1) {
    var previous = existing.Data && parseContent(existing.Data);
    if (!previous || String(existing.Data.UserId) !== owner || previous.RequestHash !== requestHash
      || previous.ConversationId !== conversationId || previous.Origin !== 'mcp-client') return failure('MESSAGE_ID_CONFLICT');
    return receipt(true, true);
  }
  if (inspectOnly) return receipt(false, false);
  var createdAt = new Date().toISOString();
  var content = {
    Protocol: 'mcp-conversation/v1', Origin: 'mcp-client', Source: 'ai-engine-workbench',
    ConversationId: conversationId, Id: input.MessageId, TurnId: input.TurnId || '',
    ClientType: input.ClientType, ClientId: input.ClientId, ClientLabel: input.ClientLabel || '',
    SessionId: input.SessionId, Sequence: input.Sequence, UserId: owner, UserName: String(user.Name || ''),
    Title: input.Title || ('[' + input.ClientType + '] ' + input.Content.split(/\r?\n/)[0]).slice(0, 60),
    Role: input.Kind === 'user' ? 'user' : 'assistant', Kind: input.Kind, Mode: 'chat',
    Content: input.Content, AiModel: input.Model || '', CreatedAt: createdAt,
    RequestHash: requestHash, ContentHash: digest(input.Content)
  };
  var added = V8.FormEngine.AddFormData('mic_ai_record', {
    Id: id, UserId: owner, UserName: String(user.Name || ''),
    AiModel: input.Model || '', Content: JSON.stringify(content)
  }, V8.DbTrans);
  if (!added || Number(added.Code) !== 1) return added || failure('WRITE_FAILED');
  return receipt(true, false);
  function receipt(exists, duplicate) {
    return { Code: 1, Data: { Exists: exists, Duplicate: duplicate, RowId: id,
      ConversationId: conversationId, MessageId: input.MessageId, RequestHash: requestHash } };
  }
}

// 团队查询仍局限当前租户；不能从客户端Level或角色名获得管理权限。
// 主库重新确认当前账号有效及等级，权限撤销后不能继续靠缓存读取同事正文。
function requireTeamAdministrator() {
  if (user._AccessKeySession === true || user._AccessKeySession === 1 || user._AccessKeySession === 'true') return false;
  var authoritative = V8.Db.FromSql('SELECT Id, State, Level, RoleIds FROM sys_user WHERE Id = @owner AND (IsDeleted IS NULL OR IsDeleted = 0)')
    .AddInParameter('@owner', owner).First();
  if (!authoritative || String(authoritative.Id) !== owner || Number(authoritative.State) !== 1
    || Number(authoritative.Level) < 9999) return false;
  var roleIds;
  try { roleIds = typeof authoritative.RoleIds === 'string' ? JSON.parse(authoritative.RoleIds) : JSON.parse(JSON.stringify(authoritative.RoleIds)); }
  catch (_) { return false; }
  if (!Array.isArray(roleIds) || roleIds.length < 1 || roleIds.length > 100) return false;
  roleIds = roleIds.map(function (role) { return String(typeof role === 'string' ? role : role.Id || ''); });
  if (roleIds.some(function (role) { return !identifier(role, 100); })) return false;
  var roles = V8.FormEngine.GetTableData('sys_role', {
    _Where: [['Id', 'In', roleIds], ['Level', '>=', 9999]], _ReadPrimary: true,
    _SelectFields: ['Id', 'Level'], _PageIndex: 1, _PageSize: 1
  }, V8.DbTrans);
  return roles && Number(roles.Code) === 1 && roles.Data && roles.Data.length > 0;
}

// 分页按Id使用稳定游标。列表仅返回摘要，Get显式打开单一会话才返回完整正文。
function readMessages(details) {
  var scope = input.Scope || 'self';
  if (scope !== 'self' && scope !== 'team') return failure('INVALID_SCOPE');
  var targetOwner = input.OwnerUserId == null ? owner : String(input.OwnerUserId);
  if (!identifier(targetOwner, 100)) return failure('INVALID_OWNER');
  if ((scope === 'team' || targetOwner !== owner) && !requireTeamAdministrator()) return failure('TEAM_ACCESS_DENIED');
  if (details && !/^mcp-[a-f0-9]{64}$/.test(String(input.ConversationId || ''))) return failure('INVALID_CONVERSATION');
  if (input.AfterId && !/^[a-f0-9-]{36}$/.test(String(input.AfterId))) return failure('INVALID_CURSOR');
  var pageSize = input.PageSize == null ? 50 : input.PageSize;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) return failure('INVALID_PAGE_SIZE');
  var where = [['Content', 'Like', details ? input.ConversationId : '"Origin":"mcp-client"']];
  if (scope !== 'team' || details || input.OwnerUserId != null) where.push(['UserId', '=', targetOwner]);
  if (input.AfterId) where.push(['Id', '>', input.AfterId]);
  var result = V8.FormEngine.GetTableData('mic_ai_record', {
    _Where: where, _ReadPrimary: true, _SelectFields: ['Id', 'Content', 'UserId', 'UserName', 'CreateTime'],
    _OrderBy: 'Id', _OrderByType: 'ASC', _PageIndex: 1, _PageSize: pageSize
  }, V8.DbTrans);
  if (!result || Number(result.Code) !== 1) return result || failure('READ_FAILED');
  var rows = result.Data || [], records = [], conversations = [], groups = Object.create(null);
  for (var index = 0; index < rows.length; index++) {
    var row = rows[index], record = parseContent(row);
    if (!record || record.Origin !== 'mcp-client' || record.Protocol !== 'mcp-conversation/v1'
      || record.UserId !== String(row.UserId) || (details && record.ConversationId !== input.ConversationId)) continue;
    if (details) {
      record.__rowId = row.Id;
      records.push(record);
    } else if (!groups[record.ConversationId]) {
      var summary = { Id: record.ConversationId, Source: record.Source, Origin: record.Origin,
        Title: record.Title, UserId: String(row.UserId), UserName: String(row.UserName || ''),
        ClientType: record.ClientType, ClientId: record.ClientId, ClientLabel: record.ClientLabel,
        SessionId: record.SessionId, LastTime: record.CreatedAt || row.CreateTime };
      groups[record.ConversationId] = summary;
      conversations.push(summary);
    } else if (String(record.CreatedAt || row.CreateTime) > String(groups[record.ConversationId].LastTime)) {
      groups[record.ConversationId].LastTime = record.CreatedAt || row.CreateTime;
    }
  }
  return { Code: 1, Data: { Records: records, Conversations: conversations, HasMore: rows.length === pageSize,
    NextCursor: rows.length === pageSize ? String(rows[rows.length - 1].Id) : null } };
}
