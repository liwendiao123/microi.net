// 客服选择器与保存校验使用同一资格 SQL；只维护当前租户的业务元数据，不修改通用选择器或分页。
// 角色、按钮与阶段规则同时满足才可指派，避免选中后没有验收权限。
export const supportEligibilitySql = `u.IsDeleted = 0 AND u.State = 1
AND EXISTS (
  SELECT 1 FROM sys_role r
  JOIN sys_rolelimit p ON p.RoleId = r.Id AND p.IsDeleted = 0
  WHERE r.IsDeleted = 0
    AND r.Id IN ('e757d4f5-e204-4039-9624-960bc3c60cbf','1c4283aa-68c4-4680-a066-f931f593435e')
    AND LOCATE(CONCAT('"',r.Id,'"'),u.RoleIds) > 0
    AND p.FkId = 'aab7df97-4009-4d9f-89f7-ed30e5eba3fb' AND p.Type = 'Menu'
    AND LOCATE('"Read"',p.Permission) > 0
    AND LOCATE('"56b9d9f5-667d-45d4-a4d4-17d9bf541172"',p.Permission) > 0
    AND LOCATE('"7e9589d9-e7b3-4870-a4d9-a614a48bfee9"',p.Permission) > 0
    AND EXISTS (SELECT 1 FROM Diy_ShouhouFlowRule f WHERE f.IsDeleted = 0 AND f.Enabled = 1
      AND f.FlowKey = 'AfterSaleTask' AND f.StateValue = 11 AND f.ActionKey = 'merchantPass'
      AND f.RoleId = r.Id AND f.ScopeMode IN ('AssignedPostServiceUser','TaskTenant','Any'))
    AND EXISTS (SELECT 1 FROM Diy_ShouhouFlowRule f WHERE f.IsDeleted = 0 AND f.Enabled = 1
      AND f.FlowKey = 'AfterSaleTask' AND f.StateValue = 11 AND f.ActionKey = 'merchantReject'
      AND f.RoleId = r.Id AND f.ScopeMode IN ('AssignedPostServiceUser','TaskTenant','Any'))
)`

export const supportCandidateSql = `SELECT u.Id,u.Name,u.Phone
FROM sys_user u
WHERE u.TenantId = '$CurrentUser.TenantId$'
AND u.Name LIKE '%$Keyword$%'
AND ${supportEligibilitySql}
ORDER BY u.Name,u.Id
LIMIT 0,20`

export const supportSelectionV8 = `// 与服务人员一致：姓名字段负责显示，选择后同步隐藏 ID 与电话，不改写触发事件的字段。
if (V8.LoadMode === 'Design' || V8.FormMode !== 'Add') return;
var person = V8.ThisValue && typeof V8.ThisValue === 'object' ? V8.ThisValue : {};
V8.FormSet('HouxuFZRID', person.Id || '');
V8.FormSet('HouxuFZRDH', person.Id ? (person.Phone || '') : '');`

export const supportInFormV8 = `// 只显示姓名字段，ID 始终隐藏；已有任务只读，负责人变更仍走客服转交。
if (V8.LoadMode !== 'Design') {
  var supportAdding = V8.FormMode === 'Add';
  V8.FieldSet('HouxuFZRID', 'Visible', false);
  V8.FieldSet('HouxuFZRID', 'Readonly', true);
  V8.FieldSet('HouxuFZR', 'Visible', true);
  V8.FieldSet('HouxuFZR', 'Readonly', !supportAdding);
  V8.FieldSet('HouxuFZRDH', 'Readonly', true);
}`

// 部署时基础属性可批量更新；字段 V8Code 用 microi_update_field 单独保存并回读，批量工具不保存它。
export function supportFieldPatches(fields) {
  const idField = fields.find(field => field.Name === 'HouxuFZRID')
  const nameField = fields.find(field => field.Name === 'HouxuFZR')
  const phoneField = fields.find(field => field.Name === 'HouxuFZRDH')
  if (!idField || !nameField || !phoneField) throw new Error('客服快照字段缺失，停止更新')
  return [
    { Id: idField.Id, Label: '客服Id', Component: 'Text',
      Visible: 0, AppVisible: 0, Readonly: 1, V8Code: '', Description: '客服账号关联 ID，由负责人选择框同步保存。',
      Config: JSON.stringify({ ...JSON.parse(idField.Config || '{}'), DataSource: '', Sql: '',
        DataSourceSqlRemote: false, SelectLabel: '', SelectSaveField: '', V8Code: '' }) },
    { Id: nameField.Id, Component: 'Select',
      Visible: 1, AppVisible: 1, Readonly: 0, NotEmpty: 0, DefaultValue: '',
      Description: '可搜索本商家有验收权限的客服；不选或清空时，保存按订单、客户默认客服分配，无合格人员则待分配。',
      Config: JSON.stringify({ ...JSON.parse(nameField.Config || '{}'), DataSource: 'Sql',
        Sql: supportCandidateSql, DataSourceSqlRemote: true, SelectLabel: 'Name',
        SelectSaveField: 'Name', SelectSaveFormat: 'Text', EnableSearch: true, V8Code: supportSelectionV8 }), V8Code: supportSelectionV8 },
    { Id: phoneField.Id, Readonly: 1, DefaultValue: '', Description: '选择客服后自动带出，保存以人员档案为准。' }
  ]
}
