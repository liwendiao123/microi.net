const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const WebSocketClient = globalThis.WebSocket || require('ws');
const { randomUUID } = require('node:crypto');
const { findWorkspaceRoot } = require('./lib/workspace-paths');
const proposalPdfVisual = require('./fixtures/proposal-pdf-visual.cjs');
const partyFollowupLayout = require('../resources/xjy/party-followup-detail/manifest.json');

const root = path.resolve(__dirname, '..');
const workspaceRoot = findWorkspaceRoot(root);
const h5Root = process.env.XJY_VISUAL_H5_ROOT || path.join(root, 'dist', 'build', 'h5');
const outputRoot = process.env.XJY_VISUAL_OUTPUT_ROOT || path.join(workspaceRoot, '.tmp', 'xjy-uniapp-visual');
// 可选使用当前租户经授权只读回读的快照；所有写操作仍由本地夹具拒绝，不连接硬件。
const iotReadFixture = process.env.XJY_VISUAL_IOT_READ_FIXTURE ? JSON.parse(fs.readFileSync(process.env.XJY_VISUAL_IOT_READ_FIXTURE, 'utf8')) : null;

const customers = [
  { Id: 'customer-001', KehuMC: '滨江区实验学校', Zhuangtai: '合作客户', KehuLX: '学校', KehuGJZT: '持续服务', FuzeR: '王经理', Chengshi: '["浙江省","杭州市","滨江区"]', XiaciGJRQ: '2026-07-18 09:30:00', YuqiJYJE: 168000, CreateTime: '2026-07-16 08:20:00' },
  { Id: 'customer-002', KehuMC: '钱塘科创中心', Zhuangtai: '目标客户', KehuLX: '园区', KehuGJZT: '方案确认', FuzeR: '陈顾问', Chengshi: '["浙江省","杭州市","钱塘区"]', XiaciGJRQ: '2026-07-19 14:00:00', YuqiJYJE: 92000, CreateTime: '2026-07-15 10:10:00' },
  { Id: 'customer-003', KehuMC: '星澜健康产业园', Zhuangtai: '跟进中', KehuLX: '企业', KehuGJZT: '商务洽谈', FuzeR: '林经理', Chengshi: '["浙江省","杭州市","余杭区"]', XiaciGJRQ: '2026-07-21 10:00:00', YuqiJYJE: 235000, CreateTime: '2026-07-14 16:40:00' },
  { Id: 'customer-004', KehuMC: '湖畔人才公寓', Zhuangtai: '待签约', KehuLX: '公寓', KehuGJZT: '合同拟定', FuzeR: '周顾问', Chengshi: '["浙江省","杭州市","西湖区"]', XiaciGJRQ: '2026-07-22 15:30:00', YuqiJYJE: 76000, CreateTime: '2026-07-13 11:25:00' }
];

for (let index = 5; index <= 45; index += 1) {
  customers.push({
    Id: `customer-${String(index).padStart(3, '0')}`,
    KehuMC: `集福鲤客户 ${String(index).padStart(2, '0')}`,
    Zhuangtai: index % 3 === 0 ? '跟进中' : '合作中',
    KehuLX: index % 2 === 0 ? '企业' : '学校',
    KehuGJZT: index % 3 === 0 ? '商务洽谈' : '持续服务',
    FuzeR: index % 2 === 0 ? '陈顾问' : '王经理',
    Chengshi: '["浙江省","杭州市","滨江区"]',
    XiaciGJRQ: '2026-07-25 09:30:00',
    YuqiJYJE: 50000 + index * 1000,
    CreateTime: `2026-07-${String(20 - (index % 10)).padStart(2, '0')} 09:20:00`
  });
}

const sysUserTable = {
  Id: 'table-sys-user', Name: 'Sys_User', Description: '员工信息',
  Tabs: JSON.stringify([
    { Id: '01TABACCOUNT', Name: '账号信息' },
    { Id: '01TABPROFILE', Name: '个人设置' }
  ])
};

const sysUserFields = [
  { Id: 'field-avatar', TableName: 'Sys_User', Name: 'Avatar', Label: '头像', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 10, Tab: '01TABACCOUNT', Config: '{}' },
  { Id: 'field-no', TableName: 'Sys_User', Name: 'No', Label: '编号', Component: 'Text', Visible: 1, AppVisible: 1, Readonly: 1, Sort: 20, Tab: '01TABACCOUNT', Config: '{}' },
  { Id: 'field-account', TableName: 'Sys_User', Name: 'Account', Label: '登录账号', Component: 'Text', Visible: 1, AppVisible: 1, Readonly: 1, NotEmpty: 1, Sort: 30, Tab: '01TABACCOUNT', Config: '{}' },
  { Id: 'field-name', TableName: 'Sys_User', Name: 'Name', Label: '姓名', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 40, Tab: '01TABACCOUNT', Config: '{}' },
  { Id: 'field-phone', TableName: 'Sys_User', Name: 'Phone', Label: '手机号', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 50, Tab: '01TABACCOUNT', Config: '{}' },
  { Id: 'field-user-type', TableName: 'Sys_User', Name: 'UserType', Label: '账号类型', Component: 'Radio', Visible: 1, AppVisible: 1, Sort: 60, Tab: '01TABPROFILE', Data: 'Tenant|租户账号,Employee|员工账号', Config: '{"SelectSaveFormat":"Text"}' },
  { Id: 'field-sex', TableName: 'Sys_User', Name: 'Sex', Label: '性别', Component: 'Radio', Visible: 1, AppVisible: 1, Sort: 70, Tab: '01TABPROFILE', Data: '男|男,女|女', Config: '{"SelectSaveFormat":"Text"}' },
  { Id: 'field-area', TableName: 'Sys_User', Name: 'ServiceArea', Label: '服务区域', Component: 'Address', Visible: 1, AppVisible: 1, Sort: 80, Tab: '01TABPROFILE', Config: '{}' },
  { Id: 'field-contacts', TableName: 'Sys_User', Name: 'ServiceContacts', Label: '服务联系人', Component: 'MultipleSelect', Visible: 1, AppVisible: 1, Sort: 90, Tab: '01TABPROFILE', Data: '[]', Config: '{"SelectLabel":"Xingming","SelectSaveField":"Id"}' },
  { Id: 'field-intro', TableName: 'Sys_User', Name: 'Biography', Label: '个人简介', Component: 'RichText', Visible: 1, AppVisible: 1, Sort: 100, Tab: '01TABPROFILE', Config: '{}' }
];

const sysUserRow = {
  Id: 'user-001', Avatar: '{"Id":"legacy_1776731501940","Name":"tmp_0336ec46d0fdfc7297bd2adebad14acaaf08ae96bfb54047.jpg","Size":"","CreateTime":"","Path":"/xjy/img/20240820/tmp_0336ec46d0fdfc7297bd2adebad14acaaf08ae96bfb54047.jpg","State":1}',
  No: 'JFL-001', Account: 'admin', Name: '张服务', Phone: '13900001234', UserType: 'Tenant', Sex: '男',
  ServiceArea: '["浙江省","宁波市","鄞州区"]',
  ServiceContacts: '[{"Id":"contact-001","CreateTime":"2026-07-20 11:02:12","UserName":"管理员","Xingming":"赵经理","ShoujiH":"13800000001"}]',
  Biography: '<p><strong>负责宁波片区售后服务</strong></p>'
};

let directoryCardRevision = 1;
const directoryFields = [...sysUserFields, ...['DeptName', 'RoleIds', 'DeptId', 'DeptIds'].map(Name => ({
  Id: `field-${Name}`, Name, Label: Name === 'RoleIds' ? '角色' : Name === 'DeptId' ? '所属组织机构' : Name === 'DeptIds' ? '兼职组织机构' : '部门名称',
  Component: Name.startsWith('DeptId') ? 'Department' : 'Text', AppVisible: 1, Visible: 1,
  Config: JSON.stringify(Name.startsWith('DeptId') ? { Department: { Multiple: Name === 'DeptIds', EmitPath: Name === 'DeptIds' } } : {})
})), { Id: 'field-State', Name: 'State', Label: '状态', Component: 'Radio', AppVisible: 1, Visible: 1,
  Config: '{"SelectSaveField":"Key","SelectLabel":"Value","DataSource":"Data"}', Data: '[{"Key":"1","Value":"启用"},{"Key":"0","Value":"禁用"}]' }];
function directoryCardDefinition() {
  if (directoryCardRevision === 3) return { Code: 0, Msg: '当前账号无权查看通讯录' };
  const names = directoryCardRevision === 1 ? ['Name', 'Account', 'Phone', 'Sex', 'DeptName', 'RoleIds', 'DeptId'] : ['Phone', 'Name', 'Sex'];
  return { Code: 1, Data: { Table: sysUserTable, Fields: directoryFields, Menu: {
    Id: 'directory-card-menu', Name: '通讯录', DiyTableId: sysUserTable.Id, DiyTableName: 'Sys_User', ModuleEngineKey: 'Sys_User',
    ViewConfigVersion: directoryCardRevision,
    SearchFieldIds: ['DeptId', 'DeptIds', 'State'],
    MobileListFields: names.map(Name => ({ Name, Label: directoryFields.find(f => f.Name === Name).Label })),
    CardTitleTagFields: directoryCardRevision === 2 ? ['RoleIds'] : [],
    CardBottomTagFields: directoryCardRevision === 2 ? ['DeptId'] : []
  } } };
}

const merchantDetail = {
  Id: 'merchant-001', TenantName: '新纪源测试商家', Zhuangtai: '通过', LianxiR: '12345', LianxiRDH: '12345',
  Chengshi: '["浙江省","宁波市","鄞州区"]', Dizhi: '111', ZhuyingCP: '净水设备与维保服务',
  SuoshuHY: '[{"Id":"industry-001","CreateTime":"2024-05-11 12:00:00","UserName":"管理员","HangyeMC":"水处理设备"}]',
  ShangjiaJS: '<p><strong>专业提供直饮水设备与售后服务。</strong></p>', Beizhu: '', CreateTime: '2024-05-21 11:41:00'
};

const customerDetail = {
  ...customers[0],
  LianxiR: '李老师',
  LianxiDH: '13800001234',
  FuzeRID: '',
  KehuGJZT: '公海',
  XiangxiDZ: '江南大道 88 号',
  SuoshuPQ: '滨江服务片区',
  BaoyangZQ: 3,
  ShuizhiJCZQ: 6,
  FuwuKSSJ: '2026-08-01',
  FuwuJSSJ: '2029-07-31',
  KehuGK: '校园饮水服务客户，覆盖教学楼与行政楼。',
  Beizhu: '暑期完成设备巡检后进入新学期保障。'
};

const privateCustomerDetail = {
  ...customerDetail,
  Id: 'customer-private-001',
  KehuMC: '私有客户按钮验证',
  KehuGJZT: null,
  KehuGJZTZ: null,
  FuzeR: '张服务',
  FuzeRID: 'user-001'
};

const otherOwnerPrivateCustomerDetail = {
  ...privateCustomerDetail,
  Id: 'customer-private-other-001',
  KehuMC: '其他负责人私有客户',
  FuzeR: '其他测试负责人',
  FuzeRID: 'user-other'
};

const periodicCustomerDetail = {
  ...privateCustomerDetail, Id: 'customer-periodic-001', KehuMC: '订单周期回归客户',
  BaoyangZQ: null, DanganCXZQ: null, HuifangZQ: null, ShuizhiJCZQ: null, ShoukuanZQ: null,
  FuwuKSSJ: null, FuwuJSSJ: null
};

const leadDetail = {
  Id: 'lead-001',
  XiansuoMC: '未来科技园直饮水项目',
  KehuMC: '未来科技园',
  LianxiR: '赵主任',
  ShoujiH: '13600001234',
  Bumen: '行政部',
  TenantName: '集福鲤杭州运营中心',
  FuzeR: '',
  FuzeRID: '',
  Zhuangtai: '待领取',
  ZhuangtaiZ: 1,
  XiansuoXQ: '园区三栋办公楼计划建设公共直饮水点位，需完成现场勘察和初步方案。',
  CreateTime: '2026-07-16 10:30:00'
};

const taskDetail = {
  Id: 'task-001', ShouhouFWBH: 'SH202607160018', Zhuangtai: '待服务', Leixing: '保养',
  KehuID: 'customer-001', KehuMC: '滨江区实验学校', KehuLXRR: '李老师', KehuDH: '13800001234',
  AnzhuangLXR: '陈师傅', AnzhuangLXRDH: '13900006688',
  Chengshi: '["浙江省","杭州市","滨江区"]', Dizhi: '江南大道 88 号', AnzhuangWZ: '教学楼一层饮水间',
  DingdanID: 'order-001', DingdanBH: 'DD202512080032', YujiSHSJ: '2026-07-16 14:00:00', YuyueSJ: '2026-07-16 13:30:00',
  JiedanSJ: '2026-07-16 08:45:00', ShouhouRYID: 'user-001', ShouhouRY: '张服务', ShouhouRYDH: '13900001234',
  SuoshuPQ: '滨江服务片区', ZhipaiR: '客服中心', ZhipaiSJ: '2026-07-15 17:20:00',
  Neirong: '例行检查净水主机运行状态，更换前置滤芯并完成出水水质检测。',
  ShouhouFY: 0, TenantName: '集福鲤杭州运营中心', CreateTime: '2026-07-15 17:18:00'
};

const orderDetail = {
  Id: 'order-001', DingdanBH: 'DD202512080032', HetongBH: 'HT202512080018', DingdanZT: '待审批', DingdanZTZ: 1,
  XinLDD: '新签订单', DingdanHZFS: '租赁服务', DingdanJE: 268000, XiadanRQ: '2026-07-15', YujiSKSJ: '2026-07-25',
  DingdanXJ: 268000, HuanxinJE: 0, YouhuiHHTZJ: 0, YouhuiFD: 0,
  ApprovalInformation: '非常好，同意',
  KehuID: 'customer-001', KehuMC: '滨江区实验学校', LianxiR: '李老师', LianxiDH: '13800001234',
  YewuY: '王经理', YewuYDH: '13700001234', TenantName: '集福鲤杭州运营中心',
  HetongKSSJ: '2026-08-01', HetongJSSJ: '2029-07-31', FuwuKSSJ: '2026-08-01', FuwuJSSJ: '2029-07-31',
  BaoyangZQ: 3, ShuizhiJCZQ: 6, ShouhouRY: '张服务', ShouhouRYDH: '13900001234', CreateTime: '2026-07-15 09:20:00'
};

// 独立本地续签夹具：合同与商品快照可变，真实设备身份和 IoT 绑定始终保留。
const renewalSourceOrder = { ...orderDetail, Id: 'visual-renewal-source-order-001', DingdanBH: 'HT-RENEW-001',
  DingdanZT: '已审批', DingdanZTZ: 2, XinLDD: '老客户新增订单',
  HetongKSSJ: '2026-08-01', HetongJSSJ: '2027-07-31', FuwuKSSJ: '2026-08-01', FuwuJSSJ: '2027-07-31' };
const renewalSourceProduct = { Id: 'visual-renewal-source-product-001', DingdanID: renewalSourceOrder.Id,
  KehuID: renewalSourceOrder.KehuID, ShangpinID: 'product-001', ShangpinMC: '校园直饮机续约服务',
  ShebeiBH: 'JFL-S600', HezuoFS: '买断+包年换芯', Shuliang: 1, ShebeiSJDJ: 1200, Xianjia: 1200,
  Zongjia: 1200, ShijiJG: 1200, LvxinSJDJ: 360, LvxinZJ: 360, LvxinYJ: 360 };
const renewalSourcePosition = { Id: 'visual-renewal-source-position-001', DingdanID: renewalSourceOrder.Id,
  DingdanSPID: renewalSourceProduct.Id, ShangpinID: 'product-001', ShangpinXH: 'JFL-S600',
  ShangpinBH: 'SB-HZ-2026-0068', AnzhuangWZ: '教学楼一层饮水间', Renshu: 30,
  IoTDeviceId: 'iot-001', IoTDeviceNames: '新纪源 / IOT-0068 / 校园直饮机',
  AnzhuangWZ_Lng: '120.18', AnzhuangWZ_Lat: '30.19' };
const visualOrderDrafts = new Map();
const renewalChildRows = { diy_dingdansp: new Map(), diy_shebeiwz: new Map(), diy_dingdansphc: new Map() };
const visualRenewalOrders = new Map();
const visualRenewalRelations = new Map();
let visualOrderAdd = false;

function resetRenewalFixture() {
  visualOrderDrafts.clear();
  visualRenewalOrders.clear();
  visualRenewalRelations.clear();
  Object.values(renewalChildRows).forEach(rows => rows.clear());
}

function visualEqualityConditions(where) {
  return (Array.isArray(where) ? where : []).map(condition => Array.isArray(condition)
    ? { Name: condition[0], Type: condition[1], Value: condition[2] } : condition)
    .filter(condition => condition && condition.Type === '=');
}

function saveVisualRenewalOrder(body) {
  const values = body._RowModel || {};
  const id = String(values.Id || body.Id || '');
  const draft = visualOrderDrafts.get(id);
  if (!draft || draft.Status !== 'Active' || draft.source !== renewalSourceOrder.Id ||
    values.XQDingdanID !== renewalSourceOrder.Id || Number(values.RenewalInitialized) !== 1) {
    return { Code: 0, Msg: '本地续签保存缺少有效草稿或来源' };
  }
  const order = { ...renewalDefaults(), ...values, Id: id, DingdanBH: 'HT-RENEW-SAVED-001' };
  visualRenewalOrders.set(id, order);
  // 模拟主订单事务同时提交关系快照；刷新验收只读取服务端查询结果，不向页面插入假行。
  const relation = { Id: id, ParentDingdanID: renewalSourceOrder.Id, XQDingdanID: id,
    DingdanBH: order.DingdanBH, KehuMC: order.KehuMC, XinLDD: order.XinLDD, DingdanZT: order.DingdanZT,
    DingdanJE: order.DingdanJE, HetongKSSJ: order.HetongKSSJ, HetongJSSJ: order.HetongJSSJ, XiadanRQ: order.XiadanRQ };
  visualRenewalRelations.set(relation.Id, relation);
  draft.Status = 'Committed';
  return { Code: 1, Data: order };
}

function renewalDefaults() {
  return { ...renewalSourceOrder, Id: undefined, DingdanBH: '', HetongBH: '', DingdanZT: '待审批', DingdanZTZ: 1,
    XinLDD: '老客户续签订单', XQDingdanID: renewalSourceOrder.Id, XQDingdanBH: renewalSourceOrder.DingdanBH,
    RenewalInitialized: 1, RenewalTermMonths: null, ShifouXYAZ: 0,
    HetongKSSJ: '2027-08-01', HetongJSSJ: '2028-07-31', FuwuKSSJ: '2027-08-01', FuwuJSSJ: '2028-07-31' };
}

function orderDraftMock(key, body) {
  const action = String(body.Action || '');
  if (key === 'xjy-order-draft') {
    const id = String(body.DingdanID || '');
    if (!id) return { Code: 0, Msg: '本地夹具缺少订单 Id' };
    let draft = visualOrderDrafts.get(id);
    if (action === 'Begin') {
      if (!draft) { draft = { Id: id, Status: 'Active', KehuID: body.KehuID || '', source: '' }; visualOrderDrafts.set(id, draft); }
    } else if (!draft) return { Code: 0, Msg: '本地订单草稿不存在' };
    if (action === 'Cancel') {
      draft.Status = 'Cancelled';
      Object.values(renewalChildRows).forEach(rows => rows.forEach((row, childId) => { if (row.DingdanID === id) rows.delete(childId); }));
    } else if (!['Begin', 'Touch'].includes(action)) return { Code: 0, Msg: `本地未声明的草稿动作：${action}` };
    return { Code: 1, Data: { Id: id, Status: draft.Status } };
  }
  if (key !== 'xjy-order-renewal') return null;
  if (action === 'Preview') {
    if (body.SourceOrderId !== renewalSourceOrder.Id) return { Code: 0, Msg: '本地续签来源不存在' };
    return { Code: 1, Data: { Defaults: renewalDefaults() } };
  }
  if (action === 'Initialize') {
    const draft = visualOrderDrafts.get(String(body.DingdanID || ''));
    if (!draft || draft.Status !== 'Active' || body.SourceOrderId !== renewalSourceOrder.Id) return { Code: 0, Msg: '本地续签草稿或来源无效' };
    const already = Boolean(draft.source);
    if (!already) {
      draft.source = renewalSourceOrder.Id;
      const productId = randomUUID();
      const positionId = randomUUID();
      renewalChildRows.diy_dingdansp.set(productId, { ...renewalSourceProduct, Id: productId, DingdanID: draft.Id,
        RenewalSourceSPID: renewalSourceProduct.Id, RenewalChargeMode: 'Service', ShebeiSJDJ: 0, Zongjia: 0, ShijiJG: 0 });
      renewalChildRows.diy_shebeiwz.set(positionId, { ...renewalSourcePosition, Id: positionId, DingdanID: draft.Id,
        DingdanSPID: productId, DeviceUseType: 'Reuse', ReuseKehuSBID: 'device-001', SourcePositionID: renewalSourcePosition.Id });
    }
    return { Code: 1, Data: { Defaults: renewalDefaults(), AlreadyInitialized: already, SkippedDevices: [] } };
  }
  const table = String(body.TableName || '').toLowerCase();
  const rows = renewalChildRows[table];
  if (!rows) return { Code: 0, Msg: '本地草稿子表未声明' };
  if (action === 'DraftRows') {
    const draft = visualOrderDrafts.get(String(body.DingdanID || ''));
    if (!draft) return { Code: 1, Data: [], DataCount: 0, DataAppend: { UseNativeQuery: true } };
    if (draft.Status === 'Committed') return { Code: 1, Data: [], DataCount: 0, DataAppend: { UseNativeQuery: true } };
    if (draft.Status !== 'Active') return { Code: 0, Msg: '本地订单草稿已关闭' };
    const matches = [...rows.values()].filter(row => row.DingdanID === draft.Id &&
      (!body.ParentId || (table === 'diy_dingdansp' ? row.DingdanID : row.DingdanSPID) === body.ParentId) &&
      (!body._Keyword || JSON.stringify(row).includes(body._Keyword)));
    const size = Number(body._PageSize || 15), start = (Number(body._PageIndex || 1) - 1) * size;
    return { Code: 1, Data: matches.slice(start, start + size), DataCount: matches.length };
  }
  const id = String(body.Id || body.Form?.Id || '');
  const existing = rows.get(id);
  const values = body.Form || {};
  const product = table === 'diy_dingdansp' ? null : renewalChildRows.diy_dingdansp.get(values.DingdanSPID || existing?.DingdanSPID);
  const orderId = existing?.DingdanID || product?.DingdanID || values.DingdanID;
  const draft = visualOrderDrafts.get(String(orderId || ''));
  if (!draft) return { Code: 1, DataAppend: { UseNativeQuery: true } };
  if (draft.Status === 'Committed') return { Code: 1, DataAppend: { UseNativeQuery: true } };
  if (draft.Status !== 'Active') return { Code: 0, Msg: '本地订单草稿已关闭' };
  if (action === 'DraftRecord') return existing ? { Code: 1, Data: existing } : { Code: 0, Msg: '本地明细不存在' };
  if (action === 'DraftSave') {
    if (!id) return { Code: 0, Msg: '本地新增明细缺少 Id' };
    const saved = { ...existing, ...values, Id: id, DingdanID: draft.Id };
    rows.set(id, saved);
    return { Code: 1, Data: saved };
  }
  if (action === 'DraftDelete') { rows.delete(id); return { Code: 1, Data: { Id: id } }; }
  return { Code: 0, Msg: `本地未声明的续签动作：${action}` };
}

const deviceDetail = {
  Id: 'device-001', ShebeiBH: 'SB-HZ-2026-0068', ShangpinMC: '集福鲤校园直饮机', ShebeiXH: 'JFL-S600',
  ShebeiZT: '正常使用', ShebeiGZZT: '在线', HezuoFS: '租赁', KehuID: 'customer-001', KehuMC: '滨江区实验学校',
  DingdanID: 'order-001', DingdanSPID: 'order-product-001', DingdanBH: 'DD202512080032', AnzhuangWZ: '教学楼一层饮水间', TenantName: '集福鲤杭州运营中心',
  FuwuKSSJ: '2026-08-01', FuwuJSSJ: '2029-07-31', ZuijinFWSJ: '2026-06-18', ZhibaoSJ: '2028-07-31',
  ShebeiEWM: 'iVBORw0KGgoAAAANSUhEUgAAAKAAAACgCAYAAACLz2ctAAAAAklEQVR4AewaftIAAANMSURBVO3BUW5jwREEwawG73/lsn4NaxbYwVs2ZWVE+gVpySAtGqRFg7RokBYN0qJBWvTiD5Lw07XlJAk32nKShJO23EjCT9eW7wzSokFaNEiLBmnRIC0apEUvLrXlUyTht2rLp0jC3xqkRYO0aJAWDdKiQVo0SIte/ANJeFpbPkUSTtryKZLwtLY8aZAWDdKiQVo0SIsGadEgLXrxi7XlJAknbTlJwklb9N8GadEgLRqkRYO0aJAWDdKiF79YEp7WlpMknLTlNxqkRYO0aJAWDdKiQVo0SIte/ANt+QnacpKEG0n4FG35dIO0aJAWDdKiQVo0SIsGadGLS0n46ZJw0paTJJy05SQJT0vCTzZIiwZp0SAtGqRFg7RokBalX9D/SMI7teU3GqRFg7RokBYN0qJBWjRIi178QRJO2nIjCf/P2nKShJMknLTlRhJO2nKShKe15TuDtGiQFg3SokFaNEiLBmnRiz9oy40knLTlRhJO2vJOSXhaW06S8LQk3GjLkwZp0SAtGqRFg7RokBYN0qL0CxeScNKWkyS8U1tuJOGkLe+UhBttuZGEp7XlO4O0aJAWDdKiQVo0SIsGaVH6hYcl4UZb3ikJ79SWpyXhRltOknDSlicN0qJBWjRIiwZp0SAtGqRF6RcuJOGd2nKShJO23EjCSVueloQbbfkUSThpy3cGadEgLRqkRYO0aJAWDdKi9Au/VBJO2nIjCTfa8rQkvFNb/tYgLRqkRYO0aJAWDdKiQVqUfuEgCT9dW06ScKMtN5Jwoy0nSbjRlk8wSIsGadEgLRqkRYO0aJAWvbjUlk+RhHdKwtPacpKEpyXhaW35W4O0aJAWDdKiQVo0SIsGadGLfyAJT2vLp2jLSRLeqS03knDSlpMknCThpC3fGaRFg7RokBYN0qJBWjRIi17oW235FG35FG150iAtGqRFg7RokBYN0qJBWvTiF2vLSRJO2nLSlqcl4aQtJ0k4actJEp7Wlu8M0qJBWjRIiwZp0SAtGqRFL/6BtujvJOFGEm4k4RMM0qJBWjRIiwZp0SAtGqRFLy4l4adLwo0k3GjLjbacJOFGWz7BIC0apEWDtGiQFg3SokFalH5BWjJIiwZp0SAtGqRFg7ToP+ea+ToAFk9hAAAAAElFTkSuQmCC',
  Beizhu: '设备运行正常，下次保养前检查滤芯余量。', CreateTime: '2026-01-08 11:30:00',
  IoTDeviceId: 'iot-001', IoTDeviceNames: '新纪源 / IOT-0068 / 校园直饮机'
};

const deviceIotTable = {
  Id: 'table-device-iot',
  Name: 'Diy_KehuSB',
  Description: '客户设备',
  Tabs: JSON.stringify([
    { Id: 'device-basic', Name: '基本信息', Sort: 10, Display: true },
    { Id: 'device-iot', Name: 'IoT物联网', Sort: 20, Display: true }
  ])
};

let visualIoTControlMode = '';
let visualIoTControlDeadline = 0;
let visualScheduleDraft = null;
let visualScheduleCalendar = null;
let visualScheduleReportUpdated = false;
let visualTaskTypeCounts = false;
let visualTaskOrderAccess = '';
const visualAuthorizedTaskTypeCounts = { '安装': 8, '维修': 2, '保养': 37, '换芯': 5, '换芯+保养': 96, '档案呈现': 20, '回访': 29, '水质检测': 2, '收款': 29 };
const deviceIotFields = [
  { Id: 'control-group', Name: 'LotAN', Label: 'loT按钮', Component: 'CollapseGroup', Visible: 1, AppVisible: 1, Sort: 0, Tab: 'device-iot', Config: '{"CollapseGroup":{"DefaultCollapsed":false,"ShowFieldCount":true}}' },
  { Id: 'control-feedback', Name: 'IoTControlFeedback', Label: '远程控制反馈', Component: 'StaticText', Visible: 1, AppVisible: 1, Sort: 1, Tab: 'device-iot', Config: '{}' },
  ...['PowerOn', 'PowerOff', 'Standby', 'CoolingOn', 'CoolingOff', 'HeatingOn', 'HeatingOff', 'FilterReset', 'Status', 'Schedule'].map((name, index) => ({
    Id: `control-${name}`, Name: `IoTControl${name}`, Label: ['设备开机', '设备关机', '设备待机', '开启制冷', '关闭制冷', '开启制热', '关闭制热', '滤芯复位', '控制状态/最近指令', '每周定时开关机'][index],
    Component: 'Button', Visible: 1, AppVisible: 1, Sort: 2 + index, Tab: 'device-iot', Config: '{}' })),
  { Id: 'iot-link-field', TableName: 'Diy_KehuSB', Name: 'XuanzeIoT', Label: '关联IoT物联网设备', Component: 'OpenTable', Visible: 1, AppVisible: 1, Sort: 31, Tab: 'device-basic', BindRole: '["role-iot"]', Config: '{"OpenTable":{"SysMenuId":"visual-menu-diy_iot_device","TableName":"diy_iot_device","TableId":"visual-table-diy_iot_device","MultipleSelect":false}}' },
  { Id: 'iot-unlink-field', TableName: 'Diy_KehuSB', Name: 'JiechuIoT', Label: '解除IoT关联', Component: 'Button', Visible: 1, AppVisible: 1, Sort: 32, Tab: 'device-basic', BindRole: '["role-iot"]', Config: '{}' },
  { Id: 'iot-create-field', TableName: 'Diy_KehuSB', Name: 'XinzengIoT', Label: '新增IoT物联网设备', Component: 'Button', Visible: 1, AppVisible: 1, Sort: 33, Tab: 'device-basic', BindRole: '["role-iot"]', Config: '{}' },
  { Id: 'device-no', TableName: 'Diy_KehuSB', Name: 'ShebeiBH', Label: '设备编号', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 10, Tab: 'device-basic', Config: '{}' },
  { Id: 'device-name', TableName: 'Diy_KehuSB', Name: 'ShangpinMC', Label: '设备名称', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 20, Tab: 'device-basic', Config: '{}' },
  { Id: 'device-qrcode', TableName: 'Diy_KehuSB', Name: 'ShebeiEWM', Label: '设备二维码', Component: 'Qrcode', Visible: 1, AppVisible: 1, Sort: 30, Tab: 'device-basic', Readonly: true, Config: '{}' },
  { Id: 'snapshot-group', Name: 'LotWLW', Label: 'loT物联网', Component: 'CollapseGroup', Visible: 1, AppVisible: 1, Sort: 99, Tab: 'device-iot', Config: '{"CollapseGroup":{"DefaultCollapsed":false,"ShowFieldCount":true}}' },
  { Id: 'device-iot-join', TableName: 'Diy_KehuSB', Name: 'JoinForm184', Label: 'IoT物联网', Component: 'JoinForm', Visible: 1, AppVisible: 1, Sort: 100, Tab: 'device-iot', Config: JSON.stringify({ JoinForm: { TableId: 'table-yuelong-device', TableName: 'diy_yuelong_device', TableLabel: '跃龙物联网设备', JoinFieldName: 'Id', FormMode: 'View', SnapshotApiEngineKey: 'xjy-device-iot-snapshot' } }) }
];

const recruitmentDetail = {
  Id: 'recruit-001', Xingming: '周明', ShoujiH: '13500001234', Xingbie: '男', Nianling: 29,
  YingpinGW: '售后服务工程师', Xueli: '本科', KexiZY: '环境工程', GongzuoNX: 6,
  Zhuangtai: '面试中', QiwangXZ: 9500, SuoshuPQ: '滨江服务片区', CreateTime: '2026-07-12 09:30:00'
};

const demandDetail = {
  Id: 'demand-001', Xuqiu: '园区饮水设备年度维保', XuqiuNR: '需要完成 18 台设备巡检、滤芯更换与水质检测。',
  FabuR: '赵主任', FabuRID: 'user-demand-001', Diqu: '杭州市滨江区', ZhidingHY: '企业园区',
  SuoshuPQ: '滨江服务片区', Zhuangtai: '响应中', CreateTime: '2026-07-13 14:20:00'
};

const casebookDetail = {
  Id: 'book-001', AnliCMC: '校园饮水标杆案例', UserName: '王经理', TenantName: '集福鲤杭州运营中心',
  CreateTime: '2026-07-08 10:00:00', UpdateTime: '2026-07-16 17:30:00'
};

const casebookChildren = [
  {
    Id: 'book-child-001', GuanlianID: 'book-001', AnliID: 'case-001', Biaoti: '滨江区实验学校直饮水升级',
    KehuMC: '滨江区实验学校', XiangmuGM: '覆盖 6 栋教学楼、32 个饮水点位',
    TuijianPY: '暑期集中改造，开学前完成验收', AnliTP: ''
  },
  {
    Id: 'book-child-002', GuanlianID: 'book-001', AnliID: 'case-002', Biaoti: '钱塘科创中心智慧饮水项目',
    KehuMC: '钱塘科创中心', XiangmuGM: '18 台联网设备统一运维',
    TuijianPY: '在线监测与周期维保协同落地', AnliTP: ''
  }
];

const sourceCases = [
  { Id: 'case-001', Biaoti: '滨江区实验学校直饮水升级', KehuMC: '滨江区实验学校' },
  { Id: 'case-002', Biaoti: '钱塘科创中心智慧饮水项目', KehuMC: '钱塘科创中心' },
  { Id: 'case-003', Biaoti: '湖畔人才公寓饮水保障', KehuMC: '湖畔人才公寓' }
];

const customerCaseTable = {
  Id: 'table-customer-case', Name: 'Diy_Anli', Description: '客户案例'
};

const casebookCaseTable = {
  Id: 'table-casebook-case', Name: 'diy_anlice_child', Description: '案例册子案例'
};

const customerCaseFields = [
  { Id: 'case-title', TableName: 'Diy_Anli', Name: 'Biaoti', Label: '标题', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 10, Config: '{}' },
  { Id: 'case-customer', TableName: 'Diy_Anli', Name: 'KehuMC', Label: '客户名称', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 20, Config: '{}' },
  { Id: 'case-type', TableName: 'Diy_Anli', Name: 'KehuLX', Label: '客户类型', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 30, Config: '{}' },
  { Id: 'case-model', TableName: 'Diy_Anli', Name: 'ShebeiXH', Label: '设备型号', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 40, Config: '{}' },
  { Id: 'case-summary', TableName: 'Diy_Anli', Name: 'KehuGK', Label: '客户概况', Component: 'Textarea', Visible: 1, AppVisible: 1, Sort: 50, Config: '{}' },
  { Id: 'case-time', TableName: 'Diy_Anli', Name: 'HezuoSJ', Label: '合作时间', Component: 'DateTime', Visible: 1, AppVisible: 1, Sort: 60, Config: '{}' },
  { Id: 'case-count', TableName: 'Diy_Anli', Name: 'ShebeiSL', Label: '设备数量', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 70, Config: '{}' },
  { Id: 'case-content', TableName: 'Diy_Anli', Name: 'HezuoNR', Label: '合作内容', Component: 'Textarea', Visible: 1, AppVisible: 1, Sort: 80, Config: '{}' },
  { Id: 'case-review', TableName: 'Diy_Anli', Name: 'KehuPJ', Label: '客户评价', Component: 'Textarea', Visible: 1, AppVisible: 1, Sort: 90, Config: '{}' },
  { Id: 'case-proof', TableName: 'Diy_Anli', Name: 'ShujuZM', Label: '数据证明', Component: 'Textarea', Visible: 1, AppVisible: 1, Sort: 100, Config: '{}' },
  { Id: 'case-photo', TableName: 'Diy_Anli', Name: 'Tupian', Label: '客户案例照片', Component: 'ImgUpload', Visible: 1, AppVisible: 1, Sort: 110, Config: '{"UploadLimit":9}' },
  { Id: 'case-picker', TableName: 'Diy_Anli', Name: 'XuanzeZP', Label: '选择照片', Component: 'OpenTable', Visible: 1, AppVisible: 1, Sort: 120, Config: '{"OpenTable":{"TableName":"diy_location","BtnName":"选择照片"}}' },
  { Id: 'case-merchant', TableName: 'Diy_Anli', Name: 'TenantName', Label: '商家名称', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 130, Config: '{}' }
];

const customerCaseDetail = {
  Id: 'case-001', Biaoti: '滨江区实验学校直饮水升级', KehuMC: '滨江区实验学校', KehuLX: '学校',
  ShebeiXH: 'JFL-S600 商用直饮机', ShebeiSL: '18 台', HezuoSJ: '2025-11-01',
  KehuGK: '覆盖教学楼、行政楼与体育馆饮水点位，为师生提供从设备建设到长期维保的全流程饮水保障。',
  HezuoNR: '合作 18 台商用直饮机，每三个月上门换芯保养，并提供水质检测与故障响应服务。',
  KehuPJ: '服务响应及时，工程师专业，设备运行稳定，师生饮水体验得到明显改善。',
  ShujuZM: '设备达到一级能效、一级水效；节省用电约 30%~50%，采用五级反渗透配置。',
  TenantName: '新纪源水科技有限公司',
  Tupian: JSON.stringify([
    { Path: 'https://static.jifulii.com/xjy/xjy/miniapp-assets/20260722/20260722/scan2.jpg' },
    { Path: 'https://static.jifulii.com/xjy/xjy/miniapp-assets/20260722/20260722/product-water-purifier.jpg' }
  ])
};

const casebookCaseFields = [
  { Id: 'book-case-title', TableName: 'diy_anlice_child', Name: 'Biaoti', Label: '标题', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 10, Config: '{}' },
  { Id: 'book-case-customer', TableName: 'diy_anlice_child', Name: 'KehuMC', Label: '客户名称', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 20, Config: '{}' },
  { Id: 'book-case-type', TableName: 'diy_anlice_child', Name: 'Select178', Label: '客户类型', Component: 'Select', Visible: 1, AppVisible: 1, Sort: 30, Config: '{}' },
  { Id: 'book-case-model', TableName: 'diy_anlice_child', Name: 'Select224', Label: '设备型号', Component: 'Select', Visible: 1, AppVisible: 1, Sort: 40, Config: '{}' },
  { Id: 'book-case-summary', TableName: 'diy_anlice_child', Name: 'KehuGK', Label: '客户概况', Component: 'Textarea', Visible: 1, AppVisible: 1, Sort: 50, Config: '{}' },
  { Id: 'book-case-time', TableName: 'diy_anlice_child', Name: 'DateTime340', Label: '合作时间', Component: 'DateTime', Visible: 1, AppVisible: 1, Sort: 60, Config: '{}' },
  { Id: 'book-case-count', TableName: 'diy_anlice_child', Name: 'Text727', Label: '设备数量', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 70, Config: '{}' },
  { Id: 'book-case-content', TableName: 'diy_anlice_child', Name: 'Textarea579', Label: '合作内容', Component: 'Textarea', Visible: 1, AppVisible: 1, Sort: 80, Config: '{}' },
  { Id: 'book-case-review', TableName: 'diy_anlice_child', Name: 'KehuPJ', Label: '客户评价', Component: 'Textarea', Visible: 1, AppVisible: 1, Sort: 90, Config: '{}' },
  { Id: 'book-case-proof', TableName: 'diy_anlice_child', Name: 'Textarea749', Label: '数据证明', Component: 'Textarea', Visible: 1, AppVisible: 1, Sort: 100, Config: '{}' },
  { Id: 'book-case-photo', TableName: 'diy_anlice_child', Name: 'KehuALZP', Label: '客户案例照片', Component: 'ImgUpload', Visible: 1, AppVisible: 1, Sort: 110, Config: '{"UploadLimit":9}' },
  { Id: 'book-case-picker', TableName: 'diy_anlice_child', Name: 'OpenTable113', Label: '选择照片', Component: 'OpenTable', Visible: 1, AppVisible: 1, Sort: 120, Config: '{"OpenTable":{"TableName":"diy_location","BtnName":"选择照片"}}' },
  { Id: 'book-case-merchant', TableName: 'diy_anlice_child', Name: 'TenantName', Label: '商家名称', Component: 'Text', Visible: 1, AppVisible: 1, Sort: 130, Config: '{}' }
];

const casebookCaseDetail = {
  Id: 'book-child-001', Biaoti: customerCaseDetail.Biaoti, KehuMC: customerCaseDetail.KehuMC,
  Select178: customerCaseDetail.KehuLX, Select224: customerCaseDetail.ShebeiXH,
  Text727: customerCaseDetail.ShebeiSL, KehuGK: customerCaseDetail.KehuGK,
  DateTime340: customerCaseDetail.HezuoSJ, Textarea579: customerCaseDetail.HezuoNR,
  KehuPJ: customerCaseDetail.KehuPJ, Textarea749: customerCaseDetail.ShujuZM,
  KehuALZP: customerCaseDetail.Tupian, TenantName: customerCaseDetail.TenantName
};

const taskDevices = [
  { Id: 'task-device-001', ShouhouDDID: 'task-001', ShebeiMC: '校园直饮机 A', ShebeiXH: 'JFL-S600', ShebeiBH: 'SB-HZ-2026-0068', AnzhuangWZ: '教学楼一层', FuwuZT: '已完成', ShebeiPX: 1 },
  { Id: 'task-device-002', ShouhouDDID: 'task-001', ShebeiMC: '校园直饮机 B', ShebeiXH: 'JFL-S600', ShebeiBH: 'SB-HZ-2026-0069', AnzhuangWZ: '教学楼三层', FuwuZT: '已完成', ShebeiPX: 2 }
];

const products = [
  { Id: 'product-001', ShangpinMC: '校园直饮水一体机', ShangpinBH: 'JFL-S600', ShangpinLX: '设备', Xianjia: 12800, ZulinXJ: 3980, TenantName: '集福鲤杭州运营中心', ShangpinZTZ: 1 },
  { Id: 'product-002', ShangpinMC: '商务净饮水机', ShangpinBH: 'JFL-B320', ShangpinLX: '设备', Xianjia: 8600, ZulinXJ: 2680, TenantName: '集福鲤企业服务中心', ShangpinZTZ: 1 },
  { Id: 'product-003', ShangpinMC: '复合净化滤芯套装', ShangpinBH: 'LX-4PRO', ShangpinLX: '耗材', Xianjia: 680, JifenDH: 680, TenantName: '集福鲤供应链', ShangpinZTZ: 1 }
];

const productCategories = [
  { Id: 'category-001', Mingcheng: '直饮设备', _Child: [{ Id: 'category-001-1', Mingcheng: '校园场景' }] },
  { Id: 'category-002', Mingcheng: '滤芯耗材', _Child: [] }
];

const news = [
  { Id: 'news-001', Biaoti: '集福鲤校园饮水服务完成暑期巡检升级', UpdateTime: '2026-07-16 09:20:00', BrowseNum: 326, Zhuangtai: '已发布' },
  { Id: 'news-002', Biaoti: '从设备在线率看夏季饮水保障重点', UpdateTime: '2026-07-15 15:40:00', BrowseNum: 218, Zhuangtai: '已发布' },
  { Id: 'news-003', Biaoti: '服务团队完成滨江片区水质抽检', UpdateTime: '2026-07-14 11:05:00', BrowseNum: 185, Zhuangtai: '已发布' }
];

const moduleRows = {
  Diy_Kehu: { rows: customers, count: customers.length, statistics: { YuqiJYJE: 571000 } },
  Diy_LianxiR: { rows: [{ Id: 'contact-001', KehuID: 'customer-001', Xingming: '李老师', ShoujiH: '13800001234' }], count: 1, statistics: {} },
  Diy_GenjinJL: { rows: [], count: 0, statistics: {} },
  Diy_kehufaxx: { rows: [], count: 0, statistics: {} },
  Diy_ShouhouDD: { rows: [taskDetail], count: 7, statistics: {} },
  Diy_Dingdan: { rows: [orderDetail, { ...orderDetail, Id: 'order-002', DingdanBH: 'DD202512080033', DingdanZT: '已审批' }], count: 28, statistics: { DingdanJE: 1268000 } },
  Diy_DingdanSP: { rows: [renewalSourceProduct], count: 1, statistics: {} },
  diy_shebeiwz: { rows: [renewalSourcePosition], count: 1, statistics: {} },
  diy_dingdansphc: { rows: [], count: 0, statistics: {} },
  diy_dingdanxq_relation: { rows: [], count: 0, statistics: {} },
  Diy_KehuSB: { rows: [], count: 143, statistics: {} },
  diy_iot_device: { rows: [{ Id: 'iot-001', Provider: 'xinjiyuan', DeviceCode: 'IOT-0068', DeviceName: '校园直饮机', Enabled: 1, TenantId: 'tenant-xjy', IoTControlMode: 'override', IoTControlActions: '["power-on","power-off","standby","cooling-on","cooling-off","heating-on","heating-off","filter-reset","week-schedule"]' }], count: 1, statistics: {} },
  Diy_Tenant: { rows: [merchantDetail], count: 1, statistics: {} },
  Diy_ShangjiaLXR: { rows: [{ Id: 'merchant-contact-001', ShangjiaID: 'merchant-001', Xingming: '周经理', ShoujiH: '13900000000', Zhiwu: '运营经理' }], count: 1, statistics: {} },
  diy_waibuxzr: { rows: [{ Id: 'partner-001', Xingming: '陈经理', Dianhua: '13800000000' }], count: 1, statistics: {} }
};

const customerDetailTable = {
  Id: 'visual-table-diy_kehu', Name: 'Diy_Kehu', Description: '我的客户',
  Tabs: JSON.stringify([
    { Id: 'customer-basic', Name: '基本信息', Sort: 10, Display: true },
    { Id: 'customer-contacts', Name: '联系人', Sort: 20, Display: true },
    { Id: 'customer-visits', Name: '跟进记录', Sort: 30, Display: true },
    { Id: 'customer-proposals', Name: '需求方案', Sort: 40, Display: true },
    { Id: 'customer-orders', Name: '订单列表', Sort: 50, Display: true },
    { Id: 'customer-devices', Name: '设备列表', Sort: 60, Display: true }
  ])
};

// 本地视觉替身显式声明授权菜单与表模型，不能把空菜单/统计对象当模块协议。
const visualMenus = Object.entries(moduleRows).map(([tableName]) => ({
  Id: `visual-menu-${tableName.toLowerCase()}`,
  Name: ({ Diy_Kehu: '我的客户', Diy_LianxiR: '联系人', Diy_GenjinJL: '跟进记录', Diy_kehufaxx: '需求方案', Diy_ShouhouDD: '售后任务', Diy_Dingdan: '合同订单', Diy_KehuSB: '设备列表', Diy_Tenant: '商家', diy_iot_device: 'IoT物联网设备',
    Diy_DingdanSP: '订单商品', diy_shebeiwz: '订单商品安装位置', diy_dingdansphc: '订单耗材', diy_dingdanxq_relation: '合同订单相关续签订单',
    Diy_ShangjiaLXR: '商家联系人', diy_waibuxzr: '项目合伙人' })[tableName],
  DiyTableId: `visual-table-${tableName.toLowerCase()}`, DiyTableName: tableName,
  ModuleEngineKey: tableName, Display: 1, AppDisplay: 1,
  MoreBtns: tableName === 'Diy_ShouhouDD' ? [{ Id: '3e66f489-6817-4a70-bf40-26a922fd3d51', Name: '完成', ShowRow: true }] : [],
  MobileListFields: ({ Diy_Kehu: ['KehuMC', 'Zhuangtai', 'KehuLX', 'FuzeR'], Diy_Tenant: ['TenantName', 'LianxiR', 'LianxiRDH', 'Chengshi'], Diy_ShangjiaLXR: ['Xingming', 'ShoujiH', 'Zhiwu'] })[tableName] || [],
  CardTitleTagFields: [], CardBottomTagFields: [], DefaultOrderBy: 'CreateTime'
}));
const statusListFixtures = {
  Diy_KehuSB: { key: 'devices', field: 'ShebeiZT', counts: { All: 9, 待安装: 3, 使用中: 6, 库存中: 0, 已退机: 0, 已报废: 0, 已报废换新: 0 }, row: deviceDetail },
  Diy_GenjinJL: { key: 'visits', field: 'ShenpiZT', counts: { All: 20, 已驳回: 6, 待审批: 12, 已审批: 2 },
    row: { Id: 'visit-001', KehuMC: '滨江区实验学校', ShenpiZT: '待审批', GenjinJL: '回访确认设备运行正常', GenjinSJ: '2026-11-10 09:30:00' } }
};
for (const [table, fixture] of Object.entries(statusListFixtures)) {
  visualMenus.find(menu => menu.DiyTableName === table).ViewSchema = JSON.stringify({ SchemaVersion: '1.0', Views: [{
    Key: `${fixture.key}:list`, Scene: 'List', Device: 'Mobile', Enabled: true,
    Layout: { Card: { TitleField: 'KehuMC', StatusFields: [{ Name: fixture.field }] },
      Search: { StatusOptions: Object.keys(fixture.counts).filter(key => key !== 'All'), PeriodField: 'CreateTime' } }
  }] });
}
// 客户列表视觉测试读取与平台配置同一份指标定义，验证真实协议而非前端硬编码指标。
const customerListMetrics = JSON.parse(fs.readFileSync(path.join(root, 'profiles/xjy/metadata/customer-list-statistics.json'), 'utf8')).metrics;
const customerVisualMenu = visualMenus.find(item => item.DiyTableName === 'Diy_Kehu');
customerVisualMenu.ViewSchema = JSON.stringify({ SchemaVersion: '1.0', Views: [{ Key: 'customer:list', Scene: 'List', Device: 'All', Enabled: true,
  Layout: { Hero: { Metrics: customerListMetrics }, Search: { StatusOptions: ['目标客户', '意向客户', '合作客户', '断约客户', '非目标客户'], PeriodField: 'CreateTime' } } }] });
const orderListMetrics = JSON.parse(fs.readFileSync(path.join(root, 'profiles/xjy/metadata/order-list-statistics.json'), 'utf8')).metrics;
const orderVisualMenu = visualMenus.find(item => item.DiyTableName === 'Diy_Dingdan');
orderVisualMenu.ViewSchema = JSON.stringify({ SchemaVersion: '1.0', Views: [{ Key: 'order:list', Scene: 'List', Device: 'All', Enabled: true,
  Layout: { Hero: { Metrics: orderListMetrics }, Search: { StatusOptions: ['待审批', '已审批', '已驳回', '待审批作废', '已作废', '已到期'], PeriodField: 'CreateTime' } } }] });
const visualRowsByTable = {
  diy_kehu: customerDetail, diy_shouhoudd: taskDetail, diy_dingdan: orderDetail,
  diy_kehusb: deviceDetail, diy_iot_device: moduleRows.diy_iot_device.rows[0], diy_tenant: merchantDetail, diy_xiansuo: leadDetail,
  diy_zhaopin: recruitmentDetail, diy_needrelease: demandDetail, diy_anlice: casebookDetail,
  diy_dingdansp: renewalSourceProduct, diy_shebeiwz: renewalSourcePosition
};
function visualTable(tableKey) {
  const normalized = String(tableKey || '').toLowerCase().replace(/^visual-table-/, '');
  if (normalized === 'diy_kehu') return customerDetailTable;
  if (normalized === 'diy_anli' || normalized === customerCaseTable.Id) return customerCaseTable;
  if (normalized === 'diy_anlice_child' || normalized === casebookCaseTable.Id) return casebookCaseTable;
  if (normalized === 'diy_kehusb' || normalized === deviceIotTable.Id) return deviceIotTable;
  if (normalized === 'sys_user' || normalized === sysUserTable.Id) return sysUserTable;
  const menu = visualMenus.find(item => item.DiyTableName.toLowerCase() === normalized);
  const parent = partyFollowupLayout.tables.find(item => item.tabs && item.name.toLowerCase() === normalized);
  return { Id: `visual-table-${normalized}`, Name: menu?.DiyTableName || tableKey, Description: menu?.Name || tableKey,
    ...(parent ? { Tabs: JSON.stringify(parent.tabs) } : {}) };
}
function visualFields(tableKey) {
  const table = visualTable(tableKey);
  const normalized = String(table.Name || '').toLowerCase();
  if (normalized === 'diy_shangjialxr') {
    const definition = partyFollowupLayout.tables.find(item => item.name.toLowerCase() === normalized);
    return definition.fields.map(field => ({
      Id: `visual-contact-field-${field.name}`, Name: field.name, Label: field.label, Component: field.component,
      Visible: field.visible ?? 1, AppVisible: field.appVisible ?? 1, Sort: field.sort, Config: JSON.stringify(field.config || {})
    }));
  }
  if (normalized === 'diy_genjinjl' || normalized === 'diy_lianxir') {
    const definitions = normalized === 'diy_genjinjl'
      ? [['BaifangDXLX', '拜访对象类型'], ['KehuMC', '拜访对象'], ['GenjinJL', '跟进记录'], ['GenjinFS', '跟进方式']]
      : [['Xingming', '姓名'], ['SuoshuKH', '所属客户']];
    return [...definitions.map(([Name, Label], index) => ({ Id: `visual-${Name}`, Name, Label, Component: 'Text', Visible: 1, AppVisible: 1, Sort: index + 1, Config: '{}' })),
      ...(normalized === 'diy_genjinjl' ? [
        { Id: 'visual-followup-contact', Name: 'BeibaiFR', Label: '联系人', Component: 'MultipleSelect', Visible: 1, AppVisible: 1, Sort: 10,
          Config: '{"DataSource":"Data","SelectLabel":"Xingming"}' },
        ...['XiangmuHHRID', 'ShangjiaID'].map(Name => ({
          Id: `visual-${Name}`, Name, Label: Name, Component: 'Guid', Visible: 0, AppVisible: 0, Config: '{}'
        }))
      ] : []),
      { Id: 'visual-customer-id', Name: 'KehuID', Label: '客户Id', Component: 'Text', Visible: 0, AppVisible: 0, Config: '{}' }];
  }
  if (normalized === 'diy_shouhousp') return ['JieguoTP', 'ZhengmianZP', 'farZP', 'LvxinZP', 'GuanluZP', 'MingpaiCSZP', 'TiaoxingMZP', 'JixieBHZP', 'XianchangZP', 'ShipinSC'].map(Name => ({
    Id: `visual-service-photo-${Name}`, Name, Label: Name, Component: 'ImgUpload', Visible: 1, AppVisible: 1, Config: '{}'
  }));
  if (normalized === 'sys_user') return sysUserFields;
  if (normalized === 'diy_anli') return customerCaseFields;
  if (normalized === 'diy_anlice_child') return casebookCaseFields;
  if (normalized === 'diy_kehufaxx') return proposalPdfVisual.fields;
  if (normalized === 'diy_kehusb') return deviceIotFields;
  if (normalized === 'diy_dingdanxq_relation') return [
    { Id: 'renewal-relation-id', Name: 'XQDingdanID', Label: '续签订单Id', Component: 'Text', Visible: 0, AppVisible: 0, Config: '{}' },
    ...['DingdanBH', 'KehuMC', 'DingdanZT', 'HetongKSSJ', 'HetongJSSJ'].map((Name, index) => ({
      Id: `renewal-relation-${Name}`, Name, Label: Name, Component: 'Text', Visible: 1, AppVisible: 1, Readonly: 1, Sort: index + 1, Config: '{}'
    }))
  ];
  if (normalized === 'diy_iot_device') return [
    { Id: 'iot-code', Name: 'DeviceCode', Label: 'IoT设备编号', Component: 'Text', Visible: 1, AppVisible: 1, Config: '{}' },
    { Id: 'iot-name', Name: 'DeviceName', Label: '设备名称', Component: 'Text', Visible: 1, AppVisible: 1, Config: '{}' },
    { Id: 'iot-provider', Name: 'Provider', Label: 'IoT厂商', Component: 'Radio', Visible: 1, AppVisible: 1, Config: '{}', Data: 'xinjiyuan|新纪源,yuelong|跃龙（万能板）,yunque|云雀（世虹）' }
  ];
  const row = visualRowsByTable[normalized] || Object.entries(moduleRows).find(([name]) => name.toLowerCase() === normalized)?.[1].rows[0];
  if (!row) return [];
  const labels = { KehuMC: '客户名称', TenantName: '商家名称', LianxiR: '联系人', LianxiRDH: '联系电话', LianxiDH: '联系电话', KehuLX: '客户类型', FuzeR: '负责人', Chengshi: '城市', Zhuangtai: '状态', DingdanBH: '订单编号', DingdanJE: '订单金额',
    HetongBH: '合同编号', DingdanZT: '订单状态', XinLDD: '订单类型', DingdanHZFS: '合作方式', XiadanRQ: '下单日期',
    YujiSKSJ: '预计收款时间', YewuY: '业务员', YewuYDH: '业务员电话', BaoyangZQ: '保养周期', ShuizhiJCZQ: '水质检测周期',
    ShouhouRY: '售后人员', ShouhouRYDH: '售后人员电话', ShangpinMC: '设备名称', ShangpinXH: '设备型号',
    ShebeiBH: '设备型号', HezuoFS: '合作方式', Shuliang: '设备数量', ShebeiSJDJ: '设备实际单价', LvxinSJDJ: '滤芯服务单价',
    LvxinZJ: '滤芯服务总价', LvxinYJ: '滤芯服务原价', Xianjia: '设备原单价', Zongjia: '设备总价', ShijiJG: '商品实际价格',
    Renshu: '人数', AnzhuangWZ_Lng: '安装位置经度', AnzhuangWZ_Lat: '安装位置纬度' };
  const fields = Object.keys(row).filter(name => name !== 'Id').map((Name, index) => ({
    Id: `visual-field-${normalized}-${Name}`, Name, TableName: table.Name,
    Label: labels[Name] || Name, Component: Name === 'Chengshi' ? 'Address' : typeof row[Name] === 'number' ? 'NumberText' : 'Text',
    Visible: 1, AppVisible: 1, Sort: index + 1, Config: '{}',
    ...(normalized === 'diy_kehu' ? { Tab: 'customer-basic' } : {})
  }));
  const parent = partyFollowupLayout.tables.find(item => item.tabs && item.name.toLowerCase() === normalized);
  for (const child of parent?.fields || []) {
    const field = visualChildField(child.name, child.label, child.relation.targetTable, child.relation.childForeignKey, child.sort);
    const config = JSON.parse(field.Config);
    fields.push({ ...field, Tab: child.tab, Config: JSON.stringify({ ...config,
      TableChild: { ...config.TableChild, ...child.config.TableChild } }) });
  }
  if (normalized === 'diy_shouhoudd') fields.push(
    visualChildField('TaskDevices', '售后订单设备列表', 'diy_shouhousp', 'ShouhouDDID', 100),
    { Id: 'visual-task-source-order', Name: 'ViewSourceOrder', Label: '查看订单', Component: 'Button',
      Visible: 1, AppVisible: 0, BindRole: visualTaskOrderAccess === 'excluded-role' ? '["other-role"]' : '["role-iot"]', Sort: 4600, Config: '{}' },
    ...['JieguoTP', 'ShipinSC'].map(Name => ({ Id: `visual-task-${Name}`, Name, Component: Name === 'JieguoTP' ? 'ImgUpload' : 'FileUpload', Visible: 1, AppVisible: 1, Config: '{}' }))
  );
  if (normalized === 'diy_shouhoudd') {
    // 复现平台的真实配置：收款日期默认隐藏，位于服务信息，由任务类型在客户端恢复。
    fields.push({ Id: 'visual-task-service-group', Name: 'TaskServiceGroup', Label: '服务信息', Component: 'CollapseGroup',
      Visible: 1, AppVisible: 1, Sort: 5000, Config: '{"CollapseGroup":{"ScopeMode":"UntilNextGroup","ShowFieldCount":false}}' });
    [['YujiSKSJ', '预计收款时间'], ['KaipiaoSJ', '开票时间'], ['ShoukuanDZSJ', '收款到账时间']].forEach(([Name, Label], index) => {
      const field = fields.find(item => item.Name === Name) || { Id: `visual-task-${Name}`, Name };
      Object.assign(field, { Label, Component: 'DateTime', Visible: 0, AppVisible: 0, Sort: 6400 + index * 50, Config: '{"DateTimeType":"date"}' });
      if (!fields.includes(field)) fields.push(field);
    });
    fields.push({Id:'visual-task-result-group',Name:'TaskResultGroup',Label:'处理结果',Component:'CollapseGroup',Visible:1,AppVisible:1,Sort:6500,Config:'{"CollapseGroup":{"ScopeMode":"UntilNextGroup","ShowFieldCount":false}}'},
      {Id:'visual-task-result',Name:'Jieguo',Label:'结果',Component:'Textarea',Visible:1,AppVisible:1,Sort:6550,Config:'{}'});
  }
  if (normalized === 'diy_kehu') fields.push({ Id: 'visual-periodic-button', Name: 'ShengchengZQRW', Label: '生成周期任务', Component: 'Button', Visible: 1, AppVisible: 1, Sort: 99, Tab: 'customer-basic', Config: '{}' });
  if (normalized === 'diy_kehu') fields.push({ Id: 'visual-customer-orders', Name: 'Orders', Label: '订单列表', Component: 'TableChild', Visible: 1, AppVisible: 1, Sort: 100, Tab: 'customer-orders', Config: JSON.stringify({
    TableChildTableId: 'visual-table-diy_dingdan', TableChildSysMenuId: 'visual-menu-diy_dingdan', TableChildSysMenuName: '合同订单', TableChildFkFieldName: 'KehuID', TableChild: { PrimaryTableFieldName: 'Id' }
  }) });
  // 与客户详情的实际配置一致：每个关联 Tab 都有子表，覆盖有数据和空列表两种状态。
  if (normalized === 'diy_kehu') fields.push(...[
    ['Contacts', '联系人', 'Diy_LianxiR', 'customer-contacts'],
    ['Visits', '跟进记录', 'Diy_GenjinJL', 'customer-visits'],
    ['Proposals', '需求方案', 'Diy_kehufaxx', 'customer-proposals'],
    ['Devices', '设备列表', 'Diy_KehuSB', 'customer-devices']
  ].map(([name, label, tableName, tab], index) => ({
    ...visualChildField(name, label, tableName, 'KehuID', 110 + index), Tab: tab
  })));
  if (normalized === 'diy_dingdan') {
    const dateLabels = { HetongKSSJ: '合同开始时间', HetongJSSJ: '合同结束时间', FuwuKSSJ: '服务开始时间', FuwuJSSJ: '服务结束时间' };
    fields.forEach(field => {
      if (dateLabels[field.Name]) Object.assign(field, { Label: dateLabels[field.Name], Component: 'DateTime', Readonly: 0, Config: '{"DateTimeType":"date"}' });
      if (['DingdanZTZ', 'KehuID'].includes(field.Name)) Object.assign(field, { Visible: 0, AppVisible: 0 });
    });
    fields.push(...[
      { Name: 'XQDingdanID', Label: '原订单Id', Visible: 0 },
      { Name: 'RenewalInitialized', Label: '已初始化', Visible: 0 },
      { Name: 'XQDingdanBH', Label: '原订单编号', Visible: 1, Readonly: 1 }
    ].map((field, index) => ({ Id: `visual-order-${field.Name}`, Component: 'Text', Sort: 70 + index,
      Config: '{}', AppVisible: field.Visible, ...field })));
    fields.push(visualChildField('ShangpinSZ', '商品列表', 'Diy_DingdanSP', 'DingdanID', 100));
    fields.push({ Id:'visual-order-approval-info', Name:'ApprovalInformation', Label:'审批意见', Component:'Textarea',
      Visible:1, AppVisible:1, Readonly:1, FormWidth:24, Sort:90,
      Config:JSON.stringify({Textarea:{DefaultRows:3}}) });
    fields.push(visualChildField('XiangguanDD', '相关订单', 'diy_dingdanxq_relation', 'ParentDingdanID', 110));
    // 新增入口回归使用七个折叠组，覆盖只有关联控件、没有普通字段的分组。
    if (visualOrderAdd) {
      const groups = [
        ['客户信息', [fields.find(field => field.Name === 'KehuMC')]],
        ['订单信息', [fields.find(field => field.Name === 'XinLDD')]],
        ['服务信息', [fields.find(field => field.Name === 'FuwuKSSJ')]],
        ['商品列表', [fields.find(field => field.Name === 'ShangpinSZ')]],
        ['订单合同信息', [fields.find(field => field.Name === 'HetongKSSJ')]],
        ['分佣配置', [visualChildField('DingdanFY', '订单分佣', 'Diy_DingdanFY', 'DingdanID', 1)]],
        ['断约申请', [visualChildField('DuanyueSQ', '断约申请', 'Diy_DuanyueSQ', 'DingdanID', 1)]]
      ];
      return groups.flatMap(([Label, children], index) => [
        { Id: `visual-order-group-${index}`, Name: `OrderGroup${index}`, Label, Component: 'CollapseGroup',
          Visible: 1, AppVisible: 1, Sort: index * 10, Config: '{"CollapseGroup":{"DefaultCollapsed":true}}' },
        ...children.map(field => ({ ...field, Sort: index * 10 + 1 }))
      ]);
    }
  }
  if (normalized === 'diy_dingdansp') {
    fields.forEach(field => { if (field.Name.endsWith('ID')) Object.assign(field, { Visible: 0, AppVisible: 0 }); });
    fields.push(...[
      { Name: 'RenewalSourceSPID', Label: '来源商品Id', Visible: 0 },
      { Name: 'RenewalChargeMode', Label: '本次收费范围', Visible: 1, Component: 'Select',
        Data: '[{"Key":"Service","Value":"仅服务或换芯"},{"Key":"Original","Value":"按商品合作方式"}]', Config: '{"SelectSaveField":"Key","SelectLabel":"Value"}' }
    ].map((field, index) => ({ Id: `visual-product-${field.Name}`, Component: 'Text', Sort: 50 + index,
      Config: '{}', AppVisible: field.Visible, ...field })));
    fields.push(visualChildField('AnzhuangWZ', '安装位置', 'diy_shebeiwz', 'DingdanSPID', 100));
  }
  if (normalized === 'diy_shebeiwz') {
    fields.forEach(field => {
      if (field.Name.endsWith('ID') || field.Name === 'IoTDeviceId') Object.assign(field, { Visible: 0, AppVisible: 0 });
      if (field.Name === 'AnzhuangWZ') field.Label = '安装位置';
      if (field.Name === 'ShangpinBH') { field.Label = '设备编号'; field.Readonly = 1; }
      if (field.Name === 'IoTDeviceNames') { field.Label = '已关联IoT设备'; field.Readonly = 1; }
    });
    fields.push(...['DeviceUseType', 'ReuseKehuSBID', 'SourcePositionID'].map(Name => ({ Id: `visual-position-${Name}`,
      Name, Component: 'Text', Visible: 0, AppVisible: 0, Config: '{}' })));
  }
  return fields;
}

function visualChildField(Name, Label, table, foreignKey, Sort) {
  return { Id: `visual-child-${Name}`, Name, Label, Component: 'TableChild', Visible: 1, AppVisible: 1, Sort,
    Config: JSON.stringify({ TableChildTableId: `visual-table-${table.toLowerCase()}`,
      TableChildSysMenuId: `visual-menu-${table.toLowerCase()}`, TableChildSysMenuName: Label,
      TableChildFkFieldName: foreignKey, TableChild: { PrimaryTableFieldName: 'Id', FieldRelations: [['DingdanID', 'DingdanID'], ['ShangpinID', 'ShangpinID']] } }) };
}
function visualCustomerContractTotals(ids) {
  // 固定测试金额，只证明五项显示和排版；真实金额核对由独立线上验收完成。
  return { Code: 1, Data: { Customers: Object.fromEntries(ids.map((id, index) => [id, {
    Rental: { Current: (128000 + index * 100).toFixed(2), All: (238000 + index * 100).toFixed(2) },
    Buyout: { All: (68000 + index * 100).toFixed(2) },
    AnnualFilter: { Current: (6800 + index * 10).toFixed(2), All: (16800 + index * 10).toFixed(2) }
  }])), AsOf: '2026-10-02', Scope: '本地视觉测试替身金额', CurrentDefinition: '测试有效合同期内 / 所有合同累计' } };
}

const mockRequestLog = [];
let relatedListFailureOnce = false;

function requestDateRange(body = {}) {
  const searchRange = body._SearchDateTime && Object.values(body._SearchDateTime)[0];
  if (Array.isArray(searchRange) && searchRange.length === 2) return searchRange;
  const where = Array.isArray(body._Where) ? body._Where : [];
  const start = where.find((item) => item && item.Type === '>=' && /^\d{4}-\d{2}-\d{2}/.test(String(item.Value || '')));
  const end = where.find((item) => item && item.Type === '<=' && /^\d{4}-\d{2}-\d{2}/.test(String(item.Value || '')));
  return start && end ? [start.Value, end.Value] : null;
}

function periodCount(body, fallback) {
  const range = requestDateRange(body);
  if (!range) return fallback;
  const start = new Date(String(range[0]).replace(' ', 'T'));
  const end = new Date(String(range[1]).replace(' ', 'T'));
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return fallback;
  if (start.getFullYear() < new Date().getFullYear()) return Math.min(fallback, 3);
  const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  if (days <= 2) return Math.min(fallback, 2);
  if (days <= 8) return Math.min(fallback, 5);
  if (days <= 32) return Math.min(fallback, 9);
  if (days <= 100) return Math.min(fallback, 14);
  return Math.min(fallback, 24);
}

const targets = [
  proposalPdfVisual.target,
  ...Object.values(statusListFixtures).map(fixture => ({
    name: `${fixture.key}-status-counts`, route: `/#/pages/business/list?key=${fixture.key}`,
    selector: '.status-item__badge', required: ['.status-item__badge', '.data-card'],
    forbiddenSelectors: ['.summary-strip'], statusList: fixture, listSpacing: true
  })),
  {
    name: 'proposals-spacing', route: '/#/pages/business/list?key=proposals', selector: '.data-card',
    required: ['.data-card', '.proposal-compare-tools', '.period-tabs'], forbiddenSelectors: ['.summary-strip'],
    expectedText: ['一键比价'], listSpacing: true
  },
  {
    name: 'order-product-overview', route: '/#/pages/business/detail?key=orders&id=order-001', selector: '.detail-page .order-overview__item',
    selectorAfterClick: '.detail-page', orderOverview: true,
    required: ['.hero-band', '.order-overview__total', '.order-overview__expand'],
    expectedText: ['商品概览', '设备合计 14 台', '展开全部（共 4 项）']
  },
  {
    name: 'order-product-overview-collapsed', route: '/#/pages/business/detail?key=orders&id=order-001', selector: '.detail-page .order-overview__item',
    clickSelector: '.order-overview__heading', afterSelector: '.order-overview__heading[aria-expanded="false"]',
    selectorAfterClick: '.detail-page', orderOverview: true,
    required: ['.hero-band', '.order-overview__total', '.order-overview__arrow'],
    forbiddenSelectors: ['.order-overview__body', '.order-overview__item'],
    expectedText: ['商品概览', '设备合计 14 台']
  },
  {
    name: 'order-product-overview-expanded', route: '/#/pages/business/detail?key=orders&id=order-001', selector: '.detail-page .order-overview__item',
    clickSelector: '.order-overview__expand', afterSelector: '.order-overview__item:nth-child(4)',
    selectorAfterClick: '.detail-page', orderOverview: true,
    required: ['.hero-band', '.order-overview__total', '.order-overview__expand'],
    expectedText: ['商品概览', '设备合计 14 台', '收起', '第 4 款商品']
  },
  ...['安装', '维修', '换芯保养'].map((type, index) => ({
    name: `task-device-service-${index}`, route: `/#/pages/task/device?id=service-device&taskId=task-001&taskType=${encodeURIComponent(type)}`,
    selector: '.device-page .device-summary', selectorAfterClick: '.device-page', taskDeviceForm: type,
    required: ['.device-remark', '.device-remark__input', '.bottom-bar', '.result-photos-title', '.point-contact .mci-detail-contact-phone__call'],
    expectedText: ['待安装', '重新定位', '备注', '结果照片', '点位联系人', '教学楼值班员', '0571-12345678'],
    forbiddenText: type === '安装' ? ['处理结果'] : ['安装验收照片']
  })),
  {
    name: 'home-header', route: '/#/pages/workspace/index', selector: '.home-page',
    required: ['.home-header', '.brand-logo', '.brand-name', '.topbar-actions'],
    requireCapsuleAvoidance: true
  },
  {
    name: 'directory', route: '/#/pages/business/list?key=directory', selector: '.list-page',
    required: ['.summary-strip', '.data-card', '.period-tabs'],
    expectedText: ['张服务', '登录账号', '手机号', '性别', '部门名称', '角色', '所属组织机构', '业务部', '销售'],
    forbiddenText: ['role-sales', 'dept-sales', '客户（用户）']
  },
  {
    name: 'home', route: '/#/pages/workspace/index', selector: '.home-page',
    required: ['.home-header', '.mci-water-motion__video', '.quick-grid', '.business-section'],
    requireHeroVideo: true
  },
  {
    name: 'home-ai', route: '/#/pages/workspace/index', selector: '.home-page',
    clickSelector: '.mci-ai-launcher', afterSelector: '.assistant-route-page .ai-assistant__panel',
    touchTap: true,
    selectorAfterClick: '.assistant-route-page',
    required: ['.ai-assistant__panel', '.ai-assistant__model', '.ai-assistant__prompts', '.ai-assistant__composer'],
    expectedText: ['集福鲤 · AI助手', '内容由人工智能生成，请注意甄别', '数据权限已校验', 'Microi.AI中转站', 'MiniMax-M3'],
    requireHiddenTabBar: true,
    requireVisibleComposer: true,
    requireFullscreenPanel: true,
    requireCapsuleAvoidance: true
  },
  {
    name: 'home-ai-history', route: '/#/pages/workspace/index', selector: '.home-page',
    clickSelector: '.mci-ai-launcher', afterSelector: '.assistant-route-page .ai-assistant__panel',
    touchTap: true,
    selectorAfterClick: '.assistant-route-page',
    secondClickSelector: '.ai-assistant__header-actions .ai-assistant__icon-button',
    afterSecondSelector: '.ai-assistant__drawer',
    required: ['.ai-assistant__drawer', '.ai-assistant__history-tabs', '.ai-assistant__history-item'],
    expectedText: ['对话记录', 'AI对话', '已归档', '本月服务质量概览'],
    requireHiddenTabBar: true,
    requireFullscreenPanel: true,
    requireCapsuleAvoidance: true
  },
  {
    name: 'ai-guest', route: '/#/pages/ai/index', selector: '.assistant-route-page',
    anonymous: true,
    required: ['.ai-assistant__panel', '.ai-assistant__auth-state'],
    expectedText: ['集福鲤 · AI助手', '登录后使用AI数据分析', '登录前不会读取、分析或展示任何业务数据'],
    requireHiddenTabBar: true,
    requireFullscreenPanel: true,
    requireCapsuleAvoidance: true
  },
  {
    name: 'catalog', route: '/#/pages/business/catalog', selector: '.catalog-page',
    required: ['.catalog-header', '.catalog-group', '.entry-row']
  },
  {
    name: 'customers', route: '/#/pages/business/list?key=customers', selector: '.list-page',
    required: ['.summary-strip', '.data-card', '.period-tabs'],
    forbiddenSelectors: ['.contract-totals__title']
  },
  {
    name: 'customer-detail', route: '/#/pages/business/detail?key=customers&id=customer-001', selector: '.detail-page',
    required: ['.hero-band', '.bottom-actions .action-button', '.contract-totals'],
    expectedText: ['领取客户'],
    forbiddenText: ['移入公海']
  },
  {
    name: 'customer-target-detail', route: '/#/pages/business/detail?key=customers&id=customer-002', selector: '.detail-page',
    required: ['.hero-band'], forbiddenSelectors: ['.contract-totals']
  },
  {
    name: 'customer-orders', route: '/#/pages/business/detail?key=customers&id=customer-001', selector: '.detail-page',
    clickSelector: '.related-tabs__item:nth-child(5)', afterSelector: '.related-status-scroll',
    required: ['.related-status-scroll', '.related-metrics--summary', '.related-valid-switch', '.related-list-body'],
    expectedText: ['租赁总价', '买断总价', '包年换芯总价', '订单金额合计', '仅有效期内']
  },
  {
    name: 'customer-private-detail', route: '/#/pages/business/detail?key=customers&id=customer-private-001', selector: '.detail-page',
    required: ['.hero-band', '.bottom-actions .action-button', '.contract-totals'],
    expectedText: ['移入公海'],
    forbiddenText: ['领取客户']
  },
  {
    name: 'customer-periodic-detail', route: '/#/pages/business/detail?key=customers&id=customer-periodic-001', selector: '.detail-page',
    required: ['.bottom-actions .action-button--secondary'], expectedText: ['生成任务'], forbiddenText: ['领取客户']
  },
  {
    name: 'customer-periodic-preview', route: '/#/pages/business/detail?key=customers&id=customer-periodic-001', selector: '.detail-page',
    clickSelector: '.bottom-actions .action-button--secondary', afterSelector: '.uni-modal',
    required: ['.uni-modal'], expectedText: ['生成3项任务', '订单待审批', '保留已执行任务'], forbiddenText: ['移入中']
  },
  {
    name: 'customer-private-other-owner', route: '/#/pages/business/detail?key=customers&id=customer-private-other-001', selector: '.detail-page',
    required: ['.hero-band', '.bottom-actions .action-button', '.contract-totals'],
    expectedText: ['生成任务'],
    forbiddenText: ['领取客户', '移入公海']
  },
  {
    name: 'merchant-list', route: '/#/pages/business/list?key=stores', selector: '.list-page',
    required: ['.summary-strip', '.data-card', '.period-tabs'],
    forbiddenText: ['["浙江省"', '"HangyeMC"', '<p>']
  },
  {
    name: 'merchant-detail', route: '/#/pages/business/detail?key=stores&id=merchant-001', selector: '.detail-page',
    required: ['.hero-band', '.info-band'], forbiddenSelectors: ['.related-tabs__icon'],
    forbiddenText: ['补充说明', '["浙江省"', '"HangyeMC"', '<p>']
  },
  {
    name: 'merchant-contacts', route: '/#/pages/business/detail?key=stores&id=merchant-001&menuId=visual-menu-diy_tenant',
    selector: '.related-tabs__item', clickSelector: '.related-tabs__item:nth-child(3)', afterSelector: '.related-tab-panel',
    selectorAfterClick: '.detail-page', required: ['.related-tab-panel .data-card', '.related-floating-add'],
    expectedText: ['周经理', '手机号', '职务'], forbiddenText: ['ShoujiH', 'Zhiwu', '确认合伙人回访安排']
  },
  {
    name: 'merchant-followup-add',
    route: '/#/pages/native-form/index?table=Diy_GenjinJL&mode=Add&menuId=visual-menu-diy_genjinjl&defaults=' +
      encodeURIComponent(JSON.stringify({ ShangjiaID: 'merchant-001', KehuMC: merchantDetail.TenantName, BaifangDXLX: '商家' })),
    selector: '.native-form-page .native-select__trigger', clickSelector: '.native-form-page .native-select__trigger',
    afterSelector: '.native-select__option', selectorAfterClick: '.native-form-page',
    required: ['.native-select__option', '.form-actions'], expectedText: ['周经理']
  },
  {
    name: 'partner-followup-add',
    route: '/#/pages/native-form/index?table=Diy_GenjinJL&mode=Add&menuId=visual-menu-diy_genjinjl&defaults=' +
      encodeURIComponent(JSON.stringify({ XiangmuHHRID: 'partner-001', KehuMC: '陈经理', BaifangDXLX: '项目合伙人' })),
    selector: '.native-form-page', required: ['.form-actions'], expectedText: ['陈经理'],
    forbiddenText: ['请选择联系人']
  },
  {
    name: 'merchant-followups', route: '/#/pages/business/detail?key=stores&id=merchant-001&menuId=visual-menu-diy_tenant',
    selector: '.related-tabs__item', clickSelector: '.related-tabs__item:nth-child(2)', afterSelector: '.related-tab-panel',
    selectorAfterClick: '.detail-page', required: ['.related-tab-panel .data-card'],
    expectedText: ['跟进记录', '确认商家合作时间'], forbiddenText: ['确认合伙人回访安排']
  },
  {
    name: 'partner-followups', route: '/#/pages/native-form/index?table=diy_waibuxzr&id=partner-001&mode=View&menuId=visual-menu-diy_waibuxzr',
    selector: '.related-tabs__item', clickSelector: '.related-tabs__item:last-child', afterSelector: '.related-tab-panel',
    selectorAfterClick: '.native-form-page', required: ['.related-tab-panel .data-card'],
    expectedText: ['跟进记录', '确认合伙人回访安排'], forbiddenText: ['确认商家合作时间']
  },
  {
    name: 'lead-detail', route: '/#/pages/business/detail?key=leads&id=lead-001', selector: '.detail-page',
    required: ['.hero-band', '.relation-panel', '.bottom-actions']
  },
  {
    name: 'task-detail', route: '/#/pages/business/detail?key=tasks&id=task-001', selector: '.detail-page',
    required: ['.hero-band', '.info-band', '.bottom-actions']
  },
  {
    name: 'task-detail-payment', route: '/#/pages/task/detail?id=task-payment', selector: '.detail-page .metadata-section', selectorAfterClick: '.detail-page',
    taskOrderAccess: 'configured-role',
    clickSelector: '.metadata-section + .metadata-section .metadata-section__heading', afterSelector: '.metadata-field',
    scrollSelector: '.metadata-section + .metadata-section',
    required: ['.metadata-section__body', '.metadata-field__value'],
    expectedText: ['查看订单', '服务信息', '预计收款时间', '开票时间', '收款到账时间', '2026-11-20', '2026-11-19', '2026-11-21'],
    forbiddenText: ['任务设备']
  },
  {
    name: 'task-detail-archive', route: '/#/pages/task/detail?id=task-archive', selector: '.detail-page .action-band',
    required: ['.action-band--four', '.quick-action:nth-child(4)'],
    expectedText: ['客户详情', '查看订单', '档案结果'], forbiddenText: ['任务设备']
  },
  {
    name: 'task-source-order', route: '/#/pages/task/detail?id=task-archive', selector: '.detail-page .action-band',
    taskOrderAccess: 'configured-role',
    clickSelector: '.action-band .quick-action:nth-child(2)', afterSelector: '.order-overview__item',
    selectorAfterClick: '.detail-page', required: ['.order-overview__item'], expectedText: ['合同订单详情', 'DD202512080032']
  },
  {
    name: 'task-source-order-maintenance', route: '/#/pages/task/detail?id=task-maintenance', selector: '.detail-page .action-band',
    clickSelector: '.action-band .quick-action:nth-child(2)', afterSelector: '.order-overview__item',
    selectorAfterClick: '.detail-page', required: ['.order-overview__item'], expectedText: ['合同订单详情', 'DD202512080032']
  },
  {
    name: 'task-source-order-without-menu', route: '/#/pages/task/detail?id=task-archive', selector: '.detail-page .action-band',
    taskOrderAccess: 'no-menu', clickSelector: '.action-band .quick-action:nth-child(2)', afterSelector: '.detail-page .hero-title',
    selectorAfterClick: '.detail-page', required: ['.hero-title'], expectedText: ['合同订单详情', 'DD202512080032']
  },
  {
    name: 'task-source-order-excluded-role', route: '/#/pages/task/detail?id=task-archive', selector: '.detail-page .action-band',
    taskOrderAccess: 'excluded-role', required: ['.quick-action:nth-child(3)'], expectedText: ['档案结果'], forbiddenText: ['查看订单']
  },
  {
    name: 'task-list', route: '/#/pages/task/list', selector: '.task-page',
    required: ['.mci-page-shell__title', '.state-card', '.period-chip', '.task-card', '.task-card__phone .icon-action', '.task-card__actions'],
    expectedText: ['售后任务', '去年', '安装联系人', '安装联系人电话', '陈师傅', '13900006688', '设备数量', '2 台', '更多'],
    forbiddenText: ['进入任务']
  },
  {
    name: 'task-list-all-types', route: '/#/pages/task/list?scope=all', selector: '.task-page .task-card', selectorAfterClick: '.task-page',
    taskTypeCounts: true,
    required: ['.type-chip', '.task-card'], expectedText: ['安装联系人', '安装联系人电话', '陈师傅', '13900006688'],
    forbiddenText: ['客户联系人', '客户电话']
  },
  {
    name: 'task-list-actions', route: '/#/pages/task/list', selector: '.task-page',
    clickSelector: '.task-card__actions', afterSelector: '.uni-actionsheet_toggle .uni-actionsheet__menu',
    required: ['.uni-actionsheet_toggle .uni-actionsheet__menu'], expectedText: ['完成', '编辑'], forbiddenText: ['删除']
  },
  {
    name: 'order-list', route: '/#/pages/business/list?key=orders', selector: '.list-page',
    required: ['.summary-strip', '.status-item__badge', '.customer-valid-switch'],
    expectedText: ['合同订单', '租赁总价', '买断总价', '包年换芯总价', '订单金额合计', '仅有效期内'],
    forbiddenText: ['本月合同订单', '合同订单相关续签订单']
  },
  {
    name: 'order-approval', route: '/#/pages/business/detail?key=orders&id=order-001', selector: '.detail-page',
    clickSelector: '.bottom-actions .action-button--primary', afterSelector: '.approval-opinion',
    required: ['.hero-band', '.dialog-panel', '.approval-opinion'], expectedText: ['审批通过', '资料完整']
  },
  {
    name:'order-approval-information', route:'/#/pages/business/detail?key=orders&id=order-001', selector:'.detail-page',
    required:['.field-row'], expectedText:['审批意见','非常好，同意'], forbiddenText:['暂无审批记录']
  },
  {
    name: 'order-add-empty', route: '/#/pages/business/list?key=orders', selector: '.list-page',
    clickSelector: '.floating-add', afterSelector: '.native-form-page .form-section', selectorAfterClick: '.native-form-page',
    secondClickSelector: '.native-form-page .form-section:nth-child(4) .form-section__header', afterSecondSelector: '.form-field__description',
    required: ['.native-form', '.form-actions'],
    expectedText: ['客户信息', '订单信息', '服务信息', '商品列表', '订单合同信息', '分佣配置', '断约申请', '请先在客户信息中选择客户'],
    forbiddenSelectors: ['.native-form-page .related-business-list']
  },
  {
    name: 'order-add-customer', route: '/#/pages/business/detail?key=customers&id=customer-001', selector: '.detail-page',
    clickSelector: '.related-tabs__item:nth-child(5)', afterSelector: '.related-floating-add',
    secondClickSelector: '.related-floating-add', afterSecondSelector: '.native-form-page .form-section', selectorAfterClick: '.native-form-page',
    required: ['.native-form', '.form-actions'],
    expectedText: ['客户信息', '订单信息', '服务信息', '商品列表', '订单合同信息', '分佣配置', '断约申请'],
    forbiddenText: ['请先在客户信息中选择客户']
  },
  {
    name: 'order-renewal-create', route: `/#/pages/business/detail?key=orders&id=${renewalSourceOrder.Id}`, selector: '.detail-page',
    selectorAfterClick: '.native-form-page', required: ['.native-form', '.form-section', '.form-actions'],
    expectedText: ['新增续签订单', '合同开始时间', '服务结束时间', '商品列表', '校园直饮机续约服务'],
    renewalFlow: true
  },
  {
    name: 'order-renewal-save', route: `/#/pages/business/detail?key=orders&id=${renewalSourceOrder.Id}`, selector: '.detail-page',
    required: ['.related-business-list', '.related-data-list .data-card'],
    expectedText: ['合同订单详情', '相关订单', 'HT-RENEW-SAVED-001'],
    forbiddenText: ['暂无合同订单相关续签订单'], renewalFlow: true, renewalSave: true
  },
  {
    name: 'device-detail', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    required: ['.hero-band', '.info-band', '.native-control__qrcode', '.device-section-actions', '.device-section-action--preview', '.device-section-action--qrcode', '.bottom-actions'],
    expectedText: ['预览商品详情', '生成设备二维码', '关联IoT设备', '解除IoT关联', '新增IoT设备'],
    requireDeviceIoTActions: true
  },
  {
    name: 'device-iot-select', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    clickSelector: '.device-iot-action--link', afterSelector: '.selector-panel',
    required: ['.selector-panel', '.selector-search', '.selector-row'], expectedText: ['IOT-0068', '校园直饮机']
  },
  {
    name: 'device-iot-create', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    clickSelector: '.device-iot-action--create', afterSelector: '.native-form-page', selectorAfterClick: '.native-form-page',
    required: ['.native-form-page', '.form-section'], expectedText: ['IoT设备编号', 'IoT厂商', '保存']
  },
  {
    name: 'device-iot-unlink-confirm', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    clickSelector: '.device-iot-action--unlink', afterSelector: '.uni-modal',
    required: ['.uni-modal'], expectedText: ['解除 IoT 关联', '确认解除']
  },
  {
    name: 'device-product-preview', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    invokeMethod: 'previewDeviceProduct', afterSelector: '.detail-container',
    selectorAfterClick: '.detail-container',
    ignoreSafeArea: true,
    required: ['.detail-container']
  },
  {
    name: 'device-qrcode-generation', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    invokeMethod: 'generateDeviceQrCode', autoConfirm: true, clearDeviceQr: true,
    afterSelector: '.native-control__qrcode',
    selectorAfterClick: '.detail-page',
    required: ['.native-control__qrcode', '.device-section-action--preview', '.device-section-action--qrcode']
  },
  {
    name: 'device-edit-actions', route: '/#/pages/native-form/index?table=Diy_KehuSB&id=device-001&mode=Edit&title=编辑设备', selector: '.native-form-page',
    required: ['.native-control__qrcode', '.tenant-field-actions', '.tenant-field-action--preview', '.tenant-field-action--qrcode'],
    expectedText: ['预览商品详情', '生成设备二维码', '取消', '保存']
  },
  {
    name: 'device-iot', route: '/#/pages/native-form/index?table=Diy_KehuSB&id=device-001&mode=View&title=设备详情', selector: '.native-form-page',
    clickSelector: '.related-tabs__item:nth-child(2)', afterSelector: '.join-form__snapshot',
    required: ['.related-tabs', '.join-form__snapshot', '.join-form__section', '.join-form__metric'],
    expectedText: ['IoT物联网', '设备已绑定，以下为最近一次物联网快照', '在线', '纯水 TDS', '滤芯 1 剩余']
  },
  {
    name: 'device-iot-empty', route: '/#/pages/native-form/index?table=diy_yuelong_device&id=device-001&mode=View&title=查看IoT物联网', selector: '.native-form-page',
    required: ['.form-state', '.form-state__button'],
    expectedText: ['暂无物联网快照', '该设备尚未收到物联网数据，请稍后再查看。', '重新加载'],
    forbiddenText: ['表单加载失败', 'NoExistData', '表名：', 'WHERE', '<br>']
  },
  ...['normal', 'expanded', 'offline', 'deadline'].map(mode => ({
    name: `device-iot-controls-${mode}`, route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    clickSelector: '.related-tabs__item:nth-child(2)', afterSelector: '.device-control-action',
    expandMaintenance: ['expanded', 'offline'].includes(mode),
    required: ['.device-controls', '.device-controls__feedback', '.join-form__snapshot'],
    forbiddenSelectors: ['.device-iot-actions', '.device-section-actions'],
    expectedText: ['loT按钮', '设备开机', '设备关机', '更多控制', ...(['expanded', 'offline'].includes(mode) ? ['滤芯复位', '定时开关机'] : []), ...(mode === 'offline' ? ['设备离线'] : [])],
    forbiddenText: ['预览商品详情', '生成设备二维码', '关联IoT设备', '解除IoT关联', '按当前设备已确认能力显示'], iotControlMode: mode
  })),
  {
    name: 'device-iot-controls-unlinked', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    clickSelector: '.related-tabs__item:nth-child(2)', afterSelector: '.device-control-action',
    required: ['.device-controls', '.device-controls__feedback', '.join-form__notice'],
    expectedText: ['loT按钮', 'loT物联网', '设备开机', '设备关机', '尚未关联物联网设备'], iotControlMode: 'unlinked'
  },
  {
    name: 'device-iot-groups-collapsed', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    clickSelector: '.related-tabs__item:nth-child(2)', afterSelector: '.device-control-action',
    secondClickSelector: '.info-band .section-heading', afterSecondSelector: '.join-form__snapshot',
    required: ['.section-heading', '.join-form__snapshot'], forbiddenSelectors: ['.device-controls'],
    expectedText: ['loT按钮', 'loT物联网'], iotControlMode: 'groups'
  },
  {
    name: 'device-iot-schedule', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    clickSelector: '.related-tabs__item:nth-child(2)', afterSelector: '.device-control-action', expandMaintenance: true,
    secondClickSelector: '.device-control-action--week-schedule', afterSecondSelector: '.mci-device-schedule__day',
    required: ['.mci-device-schedule', '.mci-device-schedule__day', '.mci-device-schedule__send'],
    expectedText: ['每周定时开关机', '周一', '周日', '确认下发计划'], iotControlMode: 'schedule'
  },
  {
    name: 'device-iot-schedule-calendar', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    clickSelector: '.related-tabs__item:nth-child(2)', afterSelector: '.device-control-action', expandMaintenance: true,
    secondClickSelector: '.device-control-action--week-schedule', afterSecondSelector: '.mci-device-schedule__calendar',
    required: ['.mci-device-schedule__day-summary', '.mci-device-schedule__calendar'],
    expectedText: ['本周', '节假日默认全天关机', '添加指定日期', '保存并同步计划'], iotControlMode: 'schedule-calendar'
  },
  {
    name: 'device-iot-snapshot', route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    clickSelector: '.related-tabs__item:nth-child(2)', afterSelector: '.join-form__metric', scrollSelector: '.join-form__snapshot',
    required: ['.join-form__metric--wide', '.join-form__notes-toggle'], expectedText: ['更多控制', '设备周计划'], iotControlMode: 'schedule'
  },
  ...['success', 'failure', 'pending', 'locked'].map(outcome => ({
    name: `device-iot-schedule-${outcome}`, route: '/#/pages/business/detail?key=devices&id=device-001', selector: '.detail-page',
    clickSelector: '.related-tabs__item:nth-child(2)', afterSelector: '.device-control-action', expandMaintenance: true,
    secondClickSelector: '.device-control-action--week-schedule', afterSecondSelector: '.mci-device-schedule__day',
    required: ['.mci-device-schedule', '.mci-device-schedule__send'], expectedText: ['确认下发计划'], iotControlMode: `schedule-${outcome}`
  })),
  {
    name: 'recruitment-detail', route: '/#/pages/business/detail?key=recruitment&id=recruit-001', selector: '.detail-page',
    required: ['.hero-band', '.relation-panel', '.info-band']
  },
  {
    name: 'demand-detail', route: '/#/pages/business/detail?key=demands&id=demand-001', selector: '.detail-page',
    required: ['.hero-band', '.relation-panel', '.info-band']
  },
  {
    name: 'service-record', route: '/#/pages/native/service-record?customerId=customer-001', selector: '.service-record-page',
    required: ['.form-panel', '.service-panel', '.bottom-bar']
  },
  {
    name: 'service-record-picker', route: '/#/pages/native/service-record?customerId=customer-001', selector: '.service-record-page',
    clickSelector: '.field-row--tap', afterSelector: '.picker-sheet',
    required: ['.form-panel', '.picker-sheet', '.customer-list']
  },
  {
    name: 'casebook', route: '/#/pages/native/casebook?id=book-001', selector: '.casebook-page',
    required: ['.book-panel', '.case-list', '.secondary-button'],
    expectedText: ['导出并分享 PDF']
  },
  {
    name: 'casebook-picker', route: '/#/pages/native/casebook?id=book-001', selector: '.casebook-page',
    clickSelector: '.add-case-button', afterSelector: '.picker-sheet',
    required: ['.book-panel', '.picker-sheet', '.source-list']
  },
  {
    name: 'customer-case-detail', route: '/#/pages/native-form/index?table=Diy_Anli&id=case-001&mode=View&title=客户案例详情', selector: '.native-form-page',
    required: ['.mci-poster-detail', '.mci-poster-detail__gallery', '.mci-poster-detail__facts', '.edit-command'],
    forbiddenSelectors: ['.selector-field'], forbiddenText: ['选择照片'],
    expectedText: ['滨江区实验学校直饮水升级', '合作时间', '合作内容', '客户评价', '数据证明', '一站式商用饮水解决方案服务商'],
    requireLoadedImages: true
  },
  {
    name: 'casebook-case-detail', route: '/#/pages/native-form/index?table=diy_anlice_child&id=book-child-001&mode=View&title=案例详情', selector: '.native-form-page',
    required: ['.mci-poster-detail', '.mci-poster-detail__gallery', '.mci-poster-detail__facts', '.edit-command'],
    forbiddenSelectors: ['.selector-field'], forbiddenText: ['选择照片'],
    expectedText: ['滨江区实验学校直饮水升级', '合作时间', '合作内容', '客户评价', '数据证明', '一站式商用饮水解决方案服务商'],
    requireLoadedImages: true
  },
  {
    name: 'task-follow-up', route: '/#/pages/native/task-follow-up?id=task-001', selector: '.follow-up-page',
    required: ['.task-band', '.upload-panel', '.bottom-bar']
  },
  {
    name: 'followup-customer-detail', route: '/#/pages/native-form/index?table=Diy_GenjinJL&id=visit-001&mode=View', selector: '.native-form-page .tenant-field-label-action',
    required: ['.visit-target-fields__heading--actions .tenant-field-label-action'], expectedText: ['查看客户详情', '拜访对象'], relatedCustomerDetail: true
  },
  {
    name: 'contact-customer-detail', route: '/#/pages/native-form/index?table=Diy_LianxiR&id=contact-001&mode=View', selector: '.native-form-page .tenant-field-label-action',
    required: ['.form-field__label .tenant-field-label-action'], expectedText: ['查看客户详情', '所属客户'], relatedCustomerDetail: true
  },
  {
    name: 'watermark-camera', route: '/#/pages/native/watermark-camera?customer=滨江区实验学校&address=江南大道88号', selector: '.camera-page',
    required: ['.camera-fallback', '.watermark-preview', '.camera-controls']
  },
  {
    name: 'task-feedback', route: '/#/pages/native/task-feedback?taskId=task-001&taskNo=SH202607160018&customer=滨江区实验学校&taskType=保养', selector: '.feedback-page',
    required: ['.summary-band', '.device-row', '.bottom-bar'], forbiddenSelectors: ['.amount-row', '.follow-up-section', '.bottom-button--save']
  },
  {
    name: 'task-feedback-visit', route: '/#/pages/native/task-feedback?taskId=task-visit&taskType=回访', selector: '.feedback-page .follow-type-radio', selectorAfterClick: '.feedback-page',
    required: ['.summary-band', '.follow-type-radio', '.follow-up-section .mci-service-date', '.next-followup-value', '.bottom-bar'], expectedText: ['回访信息', '电话', '2027-11-30 23:59:00', 'SH-NEXT'],
    forbiddenSelectors: ['.device-tasks-section', '.amount-row', '.bottom-button--save'], forbiddenText: ['设备任务', '服务费用'], feedbackVisit: true
  },
  {
    name: 'task-feedback-payment', route: '/#/pages/native/task-feedback?taskId=task-payment&taskType=收款', selector: '.feedback-page .amount-row', selectorAfterClick: '.feedback-page',
    required: ['.summary-band', '.amount-row', '.payment-dates .mci-service-date', '.payment-process-label', '.bottom-bar--payment .bottom-button--save'], expectedText: ['收款金额', '预计收款时间', '开票时间', '收款到账时间', '收款过程'],
    forbiddenSelectors: ['.device-tasks-section', '.follow-up-section', '.draft-action'], forbiddenText: ['设备任务', '回访信息']
  },
  {
    name: 'mall', route: '/#/pages/mall/index', selector: '.mall-container',
    required: ['.search-header', '.category-sidebar', '.product-card']
  },
  {
    name: 'mall-points', route: '/#/pages/mall/index', selector: '.mall-container',
    clickSelector: '.cat-item--points', afterSelector: '.points-price',
    required: ['.search-header', '.category-sidebar', '.cat-item--points', '.points-price'],
    expectedText: ['积分商城', '680', '积分兑换']
  },
  {
    name: 'news', route: '/#/pages/news/index', selector: '.news-container',
    required: ['.news-header', '.news-item-featured', '.news-item']
  },
  {
    name: 'message', route: '/#/pages/message/index', selector: '.message-container',
    required: ['.msg-header', '.msg-tabs', '.search-section'],
    allowedErrorPatterns: ['[SignalR] connect error: Error: No connectionToken from negotiate']
  },
  {
    name: 'profile', route: '/#/pages/profile/index', selector: '.profile-page',
    required: ['.profile-hero', '.mci-water-motion__video', '.summary-panel', '.menu-group'],
    requireHeroVideo: true
  },
  {
    name: 'login', route: '/#/pages/login/index', selector: '.login-container',
    required: ['.login-nav', '.login-water', '.logo-section', '.form-section', '.account-login-btn'],
    forbiddenSelectors: ['.mci-water-motion__video', 'video']
  },
  {
    name: 'native-user-form', route: '/#/pages/native-form/index?table=Sys_User&id=user-001&mode=Edit&title=个人资料', selector: '.native-form-page',
    required: ['.mci-media-uploader__item--circle', '.native-control__options', '.form-section__header'],
    forbiddenText: ['{"Id"', '01TABACCOUNT', '01TABPROFILE']
  },
  {
    name: 'native-user-view', route: '/#/pages/native-form/index?table=Sys_User&id=user-001&mode=View&title=个人资料', selector: '.native-form-page',
    required: ['.mci-media-uploader__item--circle', '.native-control__richtext', '.form-section__header'],
    forbiddenText: ['{"Id"', '"CreateTime"', '["浙江省"', '<p>', '01TABACCOUNT', '01TABPROFILE'],
    requireLoadedImages: true
  }
];

const viewports = [
  {
    name: 'iphone-390x844',
    width: 390,
    height: 844,
    scale: 2,
    safe: { top: 47, bottom: 34, left: 0, right: 0, capsuleRight: 96, capsuleTop: 51, capsuleHeight: 32 }
  },
  {
    name: 'android-412x915',
    width: 412,
    height: 915,
    scale: 2,
    safe: { top: 32, bottom: 24, left: 0, right: 0, capsuleRight: 96, capsuleTop: 36, capsuleHeight: 32 }
  },
  {
    name: 'large-430x932',
    width: 430,
    height: 932,
    scale: 2,
    safe: { top: 0, bottom: 0, left: 0, right: 0, capsuleRight: 0 }
  }
];

const activeViewports = process.env.XJY_VISUAL_VIEWPORT
  ? viewports.filter((item) => item.name === process.env.XJY_VISUAL_VIEWPORT)
  : viewports;
const requestedTargets = String(process.env.XJY_VISUAL_TARGET || '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);
const activeTargets = process.env.XJY_VISUAL_TARGET
  ? targets.filter((item) => requestedTargets.includes(item.name))
  : targets;

if (!activeViewports.length) throw new Error(`Unknown XJY_VISUAL_VIEWPORT: ${process.env.XJY_VISUAL_VIEWPORT}`);
if (!activeTargets.length) throw new Error(`Unknown XJY_VISUAL_TARGET: ${process.env.XJY_VISUAL_TARGET}`);

function fail(message) {
  throw new Error(message);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function contentType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
    '.woff': 'font/woff', '.woff2': 'font/woff2'
  }[extension] || 'application/octet-stream';
}

function createStaticServer() {
  return http.createServer((request, response) => {
    const requestUrl = new URL(request.url, 'http://127.0.0.1');
    let pathname = decodeURIComponent(requestUrl.pathname);
    if (pathname === '/') pathname = '/index.html';
    let filePath = path.normalize(path.join(h5Root, pathname));
    if (!filePath.startsWith(h5Root)) {
      response.writeHead(403);
      response.end('Forbidden');
      return;
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) filePath = path.join(h5Root, 'index.html');
    fs.readFile(filePath, (error, data) => {
      if (error) {
        response.writeHead(404);
        response.end('Not found');
        return;
      }
      response.writeHead(200, { 'Content-Type': contentType(filePath), 'Cache-Control': 'no-store' });
      response.end(data);
    });
  });
}

function httpJson(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
    });
    request.setTimeout(5000, () => request.destroy(new Error('Browser debugger HTTP request timed out')));
    request.once('error', reject);
  });
}

async function waitForDebugger(port, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const targets = await httpJson(`http://127.0.0.1:${port}/json/list`);
      const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch (error) {}
    await delay(250);
  }
  fail('Browser debugger did not start.');
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH, process.env.EDGE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
  for (const command of ['chrome', 'msedge', 'chromium']) {
    const result = spawnSync('where.exe', [command], { encoding: 'utf8' });
    if (result.status === 0) {
      const candidate = result.stdout.split(/\r?\n/).find(Boolean);
      if (candidate && fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocketClient(wsUrl);
    let id = 0;
    const pending = new Map();
    const listeners = new Map();
    socket.addEventListener('open', () => resolve({
      send(method, params = {}) {
        const messageId = ++id;
        return new Promise((sendResolve, sendReject) => {
          // 浏览器退出或调试协议失联必须结束测试，不能无限占用测试进程。
          const timer = setTimeout(() => { pending.delete(messageId); sendReject(new Error(`Browser command timed out: ${method}`)); }, 20000);
          pending.set(messageId, { resolve: value => { clearTimeout(timer); sendResolve(value); }, reject: error => { clearTimeout(timer); sendReject(error); } });
          socket.send(JSON.stringify({ id: messageId, method, params }));
        });
      },
      on(method, listener) {
        const items = listeners.get(method) || [];
        items.push(listener);
        listeners.set(method, items);
      },
      close() { socket.close(); }
    }));
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const waiter = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) waiter.reject(new Error(message.error.message));
        else waiter.resolve(message.result || {});
        return;
      }
      if (message.method && listeners.has(message.method)) {
        listeners.get(message.method).forEach((listener) => Promise.resolve(listener(message.params || {})).catch(() => {}));
      }
    });
    socket.addEventListener('error', reject);
  });
}

async function inspectCustomerListSummary(cdp) {
  await waitForExpression(cdp, `document.querySelector('.status-item__badge')?.innerText === '45' && document.querySelectorAll('.summary-metric').length === 4`);
  const evaluate = async expression => (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  const before = await evaluate(`({ checked: document.querySelector('.customer-valid-switch').getAttribute('aria-checked'),
    labels: [...document.querySelectorAll('.summary-metric__label')].map(node => node.innerText),
    values: [...document.querySelectorAll('.summary-metric__value')].map(node => node.innerText),
    badges: [...document.querySelectorAll('.status-item__badge')].map(node => node.innerText) })`);
  if (before.checked !== 'true' || JSON.stringify(before.labels) !== JSON.stringify(['租赁总价', '买断总价', '包年换芯总价', '预期交易金额']) || before.badges.some(value => !/^\d+$/.test(value))) fail(`客户统计默认状态不正确: ${JSON.stringify(before)}`);
  await evaluate(`document.querySelector('.customer-valid-switch').click()`);
  await waitForExpression(cdp, `document.querySelector('.customer-valid-switch').getAttribute('aria-checked') === 'false' && document.querySelector('.summary-metric__value').innerText.includes('23.8')`);
  const after = await evaluate(`[...document.querySelectorAll('.summary-metric__value')].map(node => node.innerText)`);
  if (before.values[0] === after[0] || before.values[2] === after[2] || before.values[1] !== after[1] || before.values[3] !== after[3]) fail(`客户有效期开关口径不正确: ${JSON.stringify({before, after})}`);
  const warning = await evaluate(`document.querySelector('.customer-statistics-hint').innerText`);
  if (!after[2].includes('1.68') || warning !== '换芯1项待核对，合计仅含已获取金额') fail(`历史换芯缺失不应覆盖已有合计: ${JSON.stringify({ after, warning })}`);
  await evaluate(`document.querySelector('.customer-valid-switch').click()`);
  await waitForExpression(cdp, `document.querySelector('.customer-valid-switch').getAttribute('aria-checked') === 'true' && document.querySelector('.summary-metric__value').innerText.includes('12.8')`);
  const restoredHint = await evaluate(`document.querySelector('.customer-statistics-hint').innerText`);
  if (restoredHint !== '买断按全部合同累计') fail(`切回有效期后残留历史金额提示: ${restoredHint}`);
}

async function inspectOrderListSummary(cdp, viewport) {
  await waitForExpression(cdp, `document.querySelector('.status-item__badge')?.innerText === '28' && document.querySelectorAll('.summary-metric').length === 4`);
  const evaluate = async expression => (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  const read = () => evaluate(`({checked:document.querySelector('.customer-valid-switch').getAttribute('aria-checked'),values:[...document.querySelectorAll('.summary-metric__value')].map(n=>n.innerText),badges:[...document.querySelectorAll('.status-item__badge')].map(n=>n.innerText)})`);
  const before = await read();
  if (before.checked !== 'true' || before.badges.length !== 7 || before.badges.some(value => !/^\d+$/.test(value))) fail(`订单角标或默认开关错误: ${JSON.stringify(before)}`);
  await evaluate(`document.querySelector('.customer-valid-switch').click()`);
  await waitForExpression(cdp, `document.querySelector('.customer-valid-switch').getAttribute('aria-checked') === 'false' && document.querySelector('.summary-metric__value').innerText.includes('23.8')`);
  const after = await read();
  if (before.values[0] === after.values[0] || before.values[2] === after.values[2] || before.values[3] !== after.values[3] || before.values[1] !== after.values[1]) fail(`订单有效期口径错误: ${JSON.stringify({before,after})}`);
  const shot = await cdp.send('Page.captureScreenshot', { format:'png', captureBeyondViewport:false });
  fs.writeFileSync(path.join(outputRoot, `order-list-all-${viewport.name}.png`),Buffer.from(shot.data,'base64'));
  await evaluate(`document.querySelectorAll('.status-item')[2].click()`);
  await waitForExpression(cdp, `document.querySelector('.status-item.active')?.innerText.includes('已审批') && !document.querySelector('.summary-metric__value').innerText.includes('--')`);
  const filtered = await read();
  if (JSON.stringify(filtered.badges) !== JSON.stringify(before.badges)) fail('订单状态切换丢失其它状态角标');
  await evaluate(`document.querySelectorAll('.status-item')[0].click();document.querySelector('.customer-valid-switch').click()`);
  await waitForExpression(cdp, `document.querySelector('.customer-valid-switch').getAttribute('aria-checked') === 'true' && document.querySelector('.summary-metric__value').innerText.includes('12.8')`);
}

async function inspectRelatedOrderSummary(cdp, viewport) {
  const evaluate = async expression => (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  try {
    await waitForExpression(cdp, `document.querySelector('.related-status-badge')?.innerText === '2' && document.querySelectorAll('.related-data-list .data-card').length === 2`);
  } catch (error) {
    const shot = await cdp.send('Page.captureScreenshot', { format:'png', captureBeyondViewport:false });
    fs.writeFileSync(path.join(outputRoot, `customer-orders-failed-${viewport.name}.png`), Buffer.from(shot.data,'base64'));
    const state = await evaluate(`({ text:document.querySelector('.related-business-list')?.innerText, badges:[...document.querySelectorAll('.related-status-badge')].map(n=>n.innerText), cards:document.querySelectorAll('.related-data-list .data-card').length })`);
    fail(`客户订单初始渲染失败: ${JSON.stringify({state,requests:mockRequestLog.filter(r=>r.body._TableChildAuth || r.url.includes('xjy-order-contract-totals')).slice(-5)})}`);
  }
  const read = () => evaluate(`({ checked:document.querySelector('.related-valid-switch').getAttribute('aria-checked'), labels:[...document.querySelectorAll('.related-metrics--summary .related-metric__label')].map(n=>n.innerText), values:[...document.querySelectorAll('.related-metrics--summary .related-metric__value')].map(n=>n.innerText), badges:[...document.querySelectorAll('.related-status-badge')].map(n=>n.innerText) })`);
  const before = await read();
  if (before.checked !== 'true' || before.badges.length !== 7 || JSON.stringify(before.labels) !== JSON.stringify(['租赁总价','买断总价','包年换芯总价','订单金额合计'])) fail(`客户订单统计默认状态错误: ${JSON.stringify(before)}`);
  // 状态保持单行，末尾终态可横向滑动到达；金额沿用独立浅色卡片。
  const presentation = await evaluate(`(() => {
    const strip = document.querySelector('.related-status-scroll').getBoundingClientRect();
    const statuses = [...document.querySelectorAll('.related-status-item')].map(node => {
      const rect = node.getBoundingClientRect();
      return { text: node.firstElementChild.innerText, top: rect.top, width: rect.width };
    });
    const last = document.querySelector('.related-status-item:last-child');
    last.scrollIntoView({ block: 'nearest', inline: 'end', behavior: 'instant' });
    const lastRect = last.getBoundingClientRect();
    const endReachable = lastRect.left >= strip.left - 1 && lastRect.right <= strip.right + 1;
    document.querySelector('.related-status-item').scrollIntoView({ block: 'nearest', inline: 'start', behavior: 'instant' });
    const metrics = document.querySelector('.related-metrics');
    return { statuses, endReachable, background: getComputedStyle(metrics).backgroundImage,
      cards: [...metrics.querySelectorAll('.related-metric')].map(node => getComputedStyle(node).backgroundColor) };
  })()`);
  if (presentation.statuses.length !== 7 || !presentation.endReachable ||
    presentation.statuses.some(item => item.width <= 0 || Math.abs(item.top - presentation.statuses[0].top) > 1) ||
    !['已作废', '已到期'].every(status => presentation.statuses.some(item => item.text === status))) fail(`客户订单状态须单行展示且可横向滑动到末项: ${JSON.stringify(presentation)}`);
  if (presentation.background !== 'none' || new Set(presentation.cards).size !== 4) fail(`客户订单统计未保留原浅色卡片: ${JSON.stringify(presentation)}`);
  const start = mockRequestLog.length;
  await evaluate(`document.querySelector('.related-valid-switch').click()`);
  await waitForExpression(cdp, `document.querySelector('.related-metrics--summary .related-metric__value').innerText.includes('23.80')`);
  const after = await read();
  if (before.values[1] !== after.values[1] || before.values[3] !== after.values[3]) fail('客户订单有效期开关改变买断或订单金额');
  const listRequests = mockRequestLog.slice(start).filter(request => request.body._TableChildAuth && (request.url.includes('platform-module-data') || request.url.includes('GetTableData')));
  if (listRequests.length) fail(`客户订单有效期开关重新加载列表: ${JSON.stringify(listRequests)}`);
  await evaluate(`document.querySelectorAll('.related-status-item')[1].click()`);
  try {
    await waitForExpression(cdp, `document.querySelectorAll('.related-data-list .data-card').length === 1 && document.querySelector('.related-metrics--summary .related-metric__value').innerText.trim() === '¥0'`);
  } catch (error) {
    fail(`客户订单状态筛选失败: ${JSON.stringify({view:await read(),requests:mockRequestLog.filter(r=>r.body._TableChildAuth).slice(-3)})}`);
  }
  if (JSON.stringify((await read()).badges) !== JSON.stringify(before.badges)) fail('客户订单切换状态丢失其它状态数量');
  await evaluate(`document.querySelector('.related-business-list .search-button').click()`);
  await waitForExpression(cdp, `document.querySelector('.related-valid-switch').getAttribute('aria-checked') === 'true' && document.querySelectorAll('.related-data-list .data-card').length === 2`);
  const shot = await cdp.send('Page.captureScreenshot', { format:'png', captureBeyondViewport:false });
  fs.writeFileSync(path.join(outputRoot, `customer-orders-verified-${viewport.name}.png`), Buffer.from(shot.data,'base64'));
}

function parsePostData(value) {
  if (!value) return {};
  try { return JSON.parse(value); } catch (error) {}
  try { return Object.fromEntries(new URLSearchParams(value)); } catch (error) { return {}; }
}

// 超过一页的独立历史，确保每个手机视口都验证展开、收起及已读完的边界。
const paymentProgressFixture = { revision: 7, values: { ShouhouFY:'258.50',YujiSKSJ:'2026-11-20',KaipiaoSJ:'2026-11-19',ShoukuanDZSJ:'',Jieguo:'',JieguoTP:'[]',ShipinSC:'[]' }, history: Array.from({length:7},(_,i)=>({Id:`history-${7-i}`,SavedAt:`2026-11-17 09:0${7-i}:00`,OperatorName:'服务工程师',Entry:{Text:`历史联系 ${7-i}`,Sequence:7-i}})) };
function buildMockResponse(request) {
  const url = String(request.url || '');
  const lowerUrl = url.toLowerCase();
  const body = parsePostData(request.postData);
  const table = body.ModuleEngineKey || body.FormEngineKey || body.TableName || body.Name || '';
  const apiEngineMatch = lowerUrl.match(/\/apiengine\/([^?/#]+)/);
  const apiEngineKey = String(body.ApiEngineKey || (apiEngineMatch && apiEngineMatch[1]) || '').toLowerCase();
  mockRequestLog.push({ url, body, table, time: Date.now() });
  const proposalPdfResponse = proposalPdfVisual.respond(apiEngineKey, lowerUrl, table);
  if (proposalPdfResponse) return proposalPdfResponse;

  // 通过真实列表请求返回失败，验证提示和按钮恢复；不直改组件的接口错误状态。
  if (relatedListFailureOnce && table === 'Diy_Dingdan' && body._TableChildAuth &&
    (lowerUrl.includes('gettabledata') || apiEngineKey === 'platform-module-data')) {
    relatedListFailureOnce = false;
    return { Code: 0, Msg: '订单列表暂时无法加载，请重试' };
  }

  if (request.method === 'OPTIONS') return { status: 204, body: '' };
  if(apiEngineKey==='shouhoudd_finish'&&body.Id==='task-payment'){
    // 前端完成链路必须先保存最后一条记录，再使用保存回执的新版本提交。
    if(body.PaymentProgressVersion!==`payment-${paymentProgressFixture.revision}`||body.Jieguo!==paymentProgressFixture.values.Jieguo)return {Code:0,Msg:'收款进度版本校验失败'};
    return {Code:1,Data:{Id:body.Id}};
  }
  if (apiEngineKey === 'shouhoudd_payment_save') {
    const fixture=paymentProgressFixture;
    if(body.Action==='Save') {
      if(body.ExpectedVersion!==`payment-${fixture.revision}`)return {Code:0,Msg:'收款进度已被修改，请刷新',Data:{Reason:'Conflict'}};
      const entry=body.Followup?.Text?.trim()?{...body.Followup,Sequence:fixture.revision+1}:null;
      const original=entry?.CorrectsId?fixture.history.find(row=>row.Id===entry.CorrectsId):null;
      if(entry?.CorrectsId&&!original?.Entry)return{Code:0,Msg:'原记录不存在'};
      const savedAt=`2026-11-18 09:${String(fixture.revision+1).padStart(2,'0')}:00`;
      const summaryEntries=fixture.history.slice().reverse().filter(row=>row.Entry)
        .map(row=>({time:row.SavedAt,text:row===original?entry.Text:row.Entry.Text}));
      if(entry&&!original)summaryEntries.push({time:savedAt,text:entry.Text});
      const next={...fixture.values,...body.Values,Jieguo:summaryEntries.map((row,index)=>`${index+1}. [${row.time}] ${row.text}`).join('\n')};
      if(entry||JSON.stringify(next)!==JSON.stringify(fixture.values)){
        fixture.values=next;fixture.revision++;
        if(original)original.Entry={Text:entry.Text,Sequence:original.Entry.Sequence,Corrected:true};
        else fixture.history.unshift({Id:`save-${fixture.revision}`,SavedAt:savedAt,OperatorName:'服务工程师',Values:{...fixture.values},Entry:entry});
      }
    }
    const page=body.Action==='History'?body.HistoryPage:1;
    return {Code:1,Data:{ProtocolVersion:2,Version:`payment-${fixture.revision}`,CanEdit:true,Values:fixture.values,History:fixture.history.slice((page-1)*5,page*5),HistoryPage:page,HistoryHasMore:page*5<fixture.history.length,SavedAt:fixture.history[0]?.SavedAt||''}};
  }
  if (apiEngineKey === 'shouhoudd_next_return_visit') return { Code: 1, Data: {
    Mode: 'auto', NextTime: '2027-11-30 23:59:00', NextTaskId: 'task-visit-next', NextTaskNo: 'SH-NEXT', Reason: '', PlanToken: 'visual-next-plan'
  } };
  if (apiEngineKey === 'platform-sys-base-data' && body.ParentKey === 'GenjinFS') return { Code: 1, Data: [
    { Key: '3', Value: '线下' }, { Key: '1', Value: '电话' }, { Key: '2', Value: '微信' }, { Key: '4', Value: '其它' }
  ] };
  if (apiEngineKey === 'shouhou_equipmentdetail') return { Code: 1, Data: {
    Id: 'service-device', ShouhouDDID: 'task-001', ShebeiMC: '校园直饮机', ShebeiXH: 'JFL-S600',
    ShebeiBH: deviceDetail.ShebeiBH, KehuSBID: deviceDetail.Id, AnzhuangWZ: '教学楼一层', FuwuZT: '未完成', FuwuZTZ: '0',
    ...(body.TaskMenuId ? { PointContact: { Name: '教学楼值班员', Phone: '0571-12345678' } } : {})
  } };
  if (apiEngineKey === 'xjy-order-draft' || apiEngineKey === 'xjy-order-renewal') return orderDraftMock(apiEngineKey, body);
  if (lowerUrl.includes('/formengine/addformdata') && String(table).toLowerCase() === 'diy_dingdan') return saveVisualRenewalOrder(body);
  if (apiEngineKey === 'xjy-order-product-overview') {
    if (!body.OrderId || !body.OrderSysMenuId) return { Code: 0, Msg: '缺少订单授权上下文' };
    return { Code: 1, Data: { OrderId: body.OrderId, Complete: true, RowCount: 4, TotalQuantity: 14, MissingQuantityCount: 0,
      Items: [2, 3, 4, 5].map((Quantity, index) => ({ Key: `overview-${index}`, ProductName: `第 ${index + 1} 款商品`,
        Model: index === 0 ? '光年SHRO1000-A01S(B)-长型号完整换行验收' : `设备型号 ${index + 1}`, Quantity, RowCount: 1 })) } };
  }
  if (apiEngineKey === 'xjy-order-contract-totals') {
    const valid = body.Filters?.ValidOnly !== false;
    if (body._TableChildAuth) {
      if (body._TableChildAuth.ParentRowId !== 'customer-001' || !body.Filters?._Where?.some(w => w.Name === 'KehuID' && w.Value === 'customer-001')) return { Code:0, Msg:'缺少当前客户授权和外键' };
      const pending = body.Filters.SelectedStatus === '待审批';
      return { Code:1, Data:{ Metrics:{rental:pending?'0':valid?'128000':'238000',buyout:pending?'0':'40000',annualFilter:pending?'0':valid?'6800':'16800',sum:pending?'268000':body.Filters.SelectedStatus?'268000':'536000'},
        StatusCounts:{All:2,'待审批':1,'已审批':1,'已驳回':0,'待审批作废':0,'已作废':0,'已到期':0},IncompleteMetrics:{} } };
    }
    return { Code:1, Data:{ Metrics:{rental:valid?'128000':'238000',buyout:'4700000',annualFilter:valid?'6800':'16800',sum:'1268000'},
      StatusCounts:{All:28,'待审批':6,'已审批':14,'已驳回':1,'待审批作废':0,'已作废':2,'已到期':5},IncompleteMetrics:{},ValidOnly:valid } };
  }
  if (apiEngineKey === 'xjy-module-presentation-stats' && Array.isArray(body.TaskCardIds)) {
    return { Code: 1, Data: { TaskDeviceCounts: Object.fromEntries(body.TaskCardIds.map(id => [id, 2])) } };
  }
  if (apiEngineKey === 'xjy-customer-contract-totals') {
    if (body.Summary === true) return { Code: 1, Data: { Metrics: { rental: body.Filters?.ValidOnly === false ? '238000.00' : '128000.00', buyout: '68000.00', annualFilter: body.Filters?.ValidOnly === false ? '16800.00' : '6800.00' },
      StatusCounts: { All: 45, 目标客户: 10, 意向客户: 5, 合作客户: 30 }, IncompleteMetrics: { annualFilter: body.Filters?.ValidOnly === false ? 1 : 0 } } };
    if (!body.CustomerSysMenuId || !Array.isArray(body.CustomerIds) || !body.CustomerIds.length) return { Code: 0, Msg: '测试合同金额请求缺少客户菜单或客户编号' };
    return visualCustomerContractTotals(body.CustomerIds);
  }
  if (apiEngineKey === 'platform-current-user') return { Code: 1, Data: { ...sysUserRow, TenantId: 'tenant-xjy', Level: visualIoTControlMode ? 9999 : 10,
    _Roles: [{ Id: 'role-iot' }],
    _RoleLimits: [{ Type: 'Menu', FkId: 'visual-menu-diy_shouhoudd', Permission: [{ Name: 'Edit' }, { Name: '3e66f489-6817-4a70-bf40-26a922fd3d51' }] },
      { Type: 'Menu', FkId: 'visual-menu-diy_kehufaxx', Permission: [{ Name: 'Edit' }] },
      { Type: 'Menu', FkId: 'visual-menu-diy_kehusb', Permission: [{ Name: 'Edit' }] },
      { Type: 'Menu', FkId: 'visual-menu-diy_iot_device', Permission: [{ Name: 'Add' }] },
      { Type: 'Menu', FkId: 'visual-menu-diy_genjinjl', Permission: ['Read', 'Add', 'Edit', 'Del'] },
      { Type: 'Menu', FkId: 'visual-menu-diy_shangjialxr', Permission: ['Read', 'Add', 'Edit', 'Del'] }]
  } };
  if (lowerUrl.includes('gettabledatatree') && String(table).toLowerCase() === 'sys_dept') return {
    Code: 1, Data: [{ Id: 'dept-sales', Name: '业务部' }, { Id: 'dept-service', Name: '服务部' }], DataCount: 2
  };
  if (apiEngineKey === 'get-sysuser-list') {
    if (body.Action === 'GetCardDefinition') return directoryCardDefinition();
    const status = (body._Where || []).find(item => item.Name === 'State')?.Value;
    return { Code: 1, Data: [{ ...sysUserRow, State: status == null ? 1 : Number(status), Name: String(status) === '0' ? '禁用测试人员' : sysUserRow.Name,
      DeptName: '业务部', DeptId: 'dept-sales', DeptIds: '[["dept-sales"]]', RoleIds: '["role-sales"]',
      _CardDisplay: { RoleIds: '销售', DeptId: '业务部' }, CreateTime: '2026-09-01 09:00:00', UpdateTime: '2026-09-02 09:00:00' }], DataCount: periodCount(body, 1) };
  }
  if (apiEngineKey === 'platform-sys-config' || lowerUrl.includes('getsysconfig') || lowerUrl.includes('microi-init')) {
    // 本图集验证模型选择开启场景，必须模拟服务端显式开启而非依赖缺省值。
    return { Code: 1, Data: { SysTitle: '集福鲤', SysShortTitle: '集福鲤', CompanyName: '新纪源水科技', DisableAiAssistant: 0, IsShowAiModel: 1 } };
  }
  if (apiEngineKey === 'kehu_dingqirw' || lowerUrl.includes('/kehu_dingqirw')) {
    if (body.Action !== 'Preview') throw new Error('视觉预览测试不应执行任务写入');
    return { Code: 1, Data: { CanGenerate: true, TaskCount: 3, ReplaceCount: 0, OrderIds: ['periodic-order'], PreviewToken: 'visual-plan',
      Skipped: [{ OrderNo: '待审批合同', Reason: '订单待审批' }] } };
  }
  if (lowerUrl.includes('formengine/getdiytablemodel')) {
    return { Code: 1, Data: visualTable(table) };
  }
  if (lowerUrl.includes('formengine/getdiyfieldlist')) {
    const fields = visualFields(table || body.TableId);
    return { Code: 1, Data: fields, DataCount: fields.length };
  }
  if (String(table).toLowerCase() === 'diy_waibuxzr' && lowerUrl.includes('getformdata')) {
    return { Code: 1, Data: moduleRows.diy_waibuxzr.rows[0] };
  }
  const followupAuth = body._TableChildAuth;
  if (String(table).toLowerCase() === 'diy_shangjialxr' &&
      (lowerUrl.includes('gettabledata') || apiEngineKey === 'platform-module-data')) {
    const scoped = followupAuth?.ParentFieldId === 'visual-child-ShangjiaLXR' && followupAuth?.ParentRowId === 'merchant-001';
    const matches = visualEqualityConditions(body._Where).some(condition => condition.Name === 'ShangjiaID' && condition.Value === 'merchant-001');
    if (!scoped || !matches) return { Code: 0, Msg: '商家联系人请求缺少父商家授权' };
    return { Code: 1, Data: moduleRows.Diy_ShangjiaLXR.rows, DataCount: 1 };
  }
  const followupParent = partyFollowupLayout.tables.find(item => item.tabs &&
    followupAuth?.ParentFieldId === `visual-child-${item.fields[0].name}`);
  if (followupParent && (lowerUrl.includes('gettabledata') || apiEngineKey === 'platform-module-data')) {
    const foreignKey = followupParent.fields[0].relation.childForeignKey;
    const isMerchant = foreignKey === 'ShangjiaID';
    const parentId = isMerchant ? 'merchant-001' : 'partner-001';
    const matches = visualEqualityConditions(body._Where).some(condition => condition.Name === foreignKey && condition.Value === parentId);
    if (!matches || followupAuth.ParentRowId !== parentId) return { Code: 0, Msg: '跟进记录请求缺少当前对象外键' };
    const row = { Id: `followup-${parentId}`, [foreignKey]: parentId, KehuMC: isMerchant ? merchantDetail.TenantName : '陈经理',
      GenjinJL: isMerchant ? '确认商家合作时间' : '确认合伙人回访安排', GenjinFS: '电话', GenjinSJ: '2026-12-16 10:00' };
    return { Code: 1, Data: [row], DataCount: 1 };
  }
  if (table === 'Diy_Dingdan' && body._TableChildAuth && (lowerUrl.includes('gettabledata') || apiEngineKey === 'platform-module-data')) {
      const result = moduleRows.Diy_Dingdan;
      const state = (body._Where || []).find(w => w.Name === 'DingdanZT' && w.Type === '=')?.Value;
      const pool = [...result.rows, ...visualRenewalOrders.values()];
      const rows = state ? pool.filter(row => row.DingdanZT === state) : pool;
      return { Code:1, Data:rows, DataCount:rows.length, DataAppend:{StatisticsFields:{}} };
  }
  if (String(table).toLowerCase() === 'diy_dingdanxq_relation' &&
    (lowerUrl.includes('gettabledata') || apiEngineKey === 'platform-module-data')) {
    const equalities = visualEqualityConditions(body._Where);
    const matches = [...visualRenewalRelations.values()].filter(row => equalities.every(condition =>
      String(row[condition.Name] ?? '') === String(condition.Value ?? '')));
    return { Code: 1, Data: matches, DataCount: matches.length };
  }
  if (Object.prototype.hasOwnProperty.call(renewalChildRows, String(table).toLowerCase()) &&
    (lowerUrl.includes('gettabledata') || apiEngineKey === 'platform-module-data')) {
    const source = moduleRows[table] || Object.entries(moduleRows).find(([name]) => name.toLowerCase() === String(table).toLowerCase())?.[1];
    const equalities = visualEqualityConditions(body._Where);
    const committed = [...renewalChildRows[String(table).toLowerCase()].values()]
      .filter(row => visualOrderDrafts.get(row.DingdanID)?.Status === 'Committed');
    const matches = [...(source?.rows || []), ...committed].filter(row => equalities.every(condition => String(row[condition.Name] ?? '') === String(condition.Value ?? '')));
    return { Code: 1, Data: matches, DataCount: matches.length };
  }
  if (lowerUrl.includes('moduleengine/gettabledata') || apiEngineKey === 'platform-module-data') {
    const moduleTable = moduleRows[table] ? table : visualMenus.find(menu => menu.Id === table)?.DiyTableName;
    const statusFixture = statusListFixtures[moduleTable];
    if (statusFixture && !body._TableChildAuth) {
      const state = (body._Where || []).find(item => item.Name === statusFixture.field)?.Value;
      const rows = [statusFixture.row, { ...statusFixture.row, Id: `${statusFixture.row.Id}-second` }];
      return { Code: 1, Data: rows.slice(0, Number(body._PageSize || 15)), DataCount: periodCount(body, statusFixture.counts[state || 'All'] || 0) };
    }
    if (moduleTable === 'Diy_kehufaxx' && !body._TableChildAuth) {
      const rows = Array.from({ length: 12 }, (_, index) => ({ Id: `proposal-list-${index + 1}`, FanganMC: `校园饮水需求方案 ${index + 1}`, KehuMC: '滨江区实验学校', CreateTime: '2026-11-10 10:00:00' }));
      return { Code: 1, Data: rows.slice(0, Number(body._PageSize || 15)), DataCount: periodCount(body, rows.length) };
    }
    if (visualTaskTypeCounts && table === 'Diy_ShouhouDD') {
      const selectedType = (body._Where || []).find(item => item.Name === 'Leixing')?.Value;
      const selectedState = (body._Where || []).find(item => item.Name === 'Zhuangtai')?.Value;
      const typeCount = (Array.isArray(selectedType) ? selectedType : [selectedType])
        .reduce((total, type) => total + (visualAuthorizedTaskTypeCounts[type] || 0), 0);
      const count = selectedType ? typeCount : selectedState ? ({ '待接单': 215, '待服务': 7, '待客服验收': 1 }[selectedState] || 0) : 228;
      return { Code: 1, Data: body._SelectFields?.length === 1 ? [] : [taskDetail], DataCount: count };
    }
    const result = moduleRows[table] || { rows: [], count: 0, statistics: {} };
    const effectiveCount = periodCount(body, result.count);
    const pageIndex = Math.max(1, Number(body._PageIndex || 1));
    const pageSize = Math.max(1, Number(body._PageSize || 20));
    const pageRows = result.rows.slice((pageIndex - 1) * pageSize, Math.min(pageIndex * pageSize, effectiveCount));
    return { Code: 1, Data: pageRows, DataCount: effectiveCount, DataAppend: { StatisticsFields: result.statistics } };
  }
  if (lowerUrl.includes('gettabledatatreeanonymous') && table === 'Diy_Fenlei') {
    return { Code: 1, Data: productCategories, DataCount: productCategories.length };
  }
  if (lowerUrl.includes('gettabledataanonymous') && table === 'Diy_Shangpin') {
    const pointsOnly = (Array.isArray(body._Where) ? body._Where : [])
      .some((item) => item && item.Name === 'JifenDH' && item.Type === '>');
    const rows = pointsOnly ? products.filter((item) => Number(item.JifenDH || 0) > 0) : products;
    return { Code: 1, Data: rows, DataCount: rows.length };
  }
  if (lowerUrl.includes('gettabledataanonymous') && table === 'Diy_Zixun') {
    return { Code: 1, Data: news, DataCount: news.length };
  }
  if (lowerUrl.includes('gettabledataanonymous') && table === 'Diy_Lunbotu') {
    return { Code: 1, Data: [], DataCount: 0 };
  }
  if (lowerUrl.includes('getgoodstype')) {
    return { Code: 1, Data: [{ Key: 'device', Value: '设备' }, { Key: 'filter', Value: '耗材' }] };
  }
  if (lowerUrl.includes('getsysbasedata')) {
    return {
      Code: 1,
      Data: [
        { Id: 'service-type-001', Key: '保养', Value: '设备保养', Name: '设备保养' },
        { Id: 'service-type-002', Key: '滤芯', Value: '滤芯更换', Name: '滤芯更换' },
        { Id: 'service-type-003', Key: '水质', Value: '水质检测', Name: '水质检测' },
        { Id: 'service-type-004', Key: '巡检', Value: '设备巡检', Name: '设备巡检' }
      ]
    };
  }
  if (lowerUrl.includes('gettabledata') && (table === 'diy_shouhousp' || lowerUrl.includes('diy_shouhousp'))) {
    return { Code: 1, Data: taskDevices, DataCount: taskDevices.length };
  }
  if (lowerUrl.includes('gettabledata') && String(table).toLowerCase() === 'diy_anlice_child') {
    return { Code: 1, Data: casebookChildren, DataCount: casebookChildren.length };
  }
  if (lowerUrl.includes('gettabledata') && String(table).toLowerCase() === 'diy_anli') {
    return { Code: 1, Data: sourceCases, DataCount: sourceCases.length };
  }
  if (lowerUrl.includes('gettabledata') && String(table).toLowerCase() === 'diy_kehu') {
    const pageIndex = Math.max(1, Number(body._PageIndex || 1));
    const pageSize = Math.max(1, Number(body._PageSize || 20));
    return { Code: 1, Data: customers.slice((pageIndex - 1) * pageSize, pageIndex * pageSize), DataCount: customers.length };
  }
  if (lowerUrl.includes('gettabledata') && String(table).toLowerCase() === 'diy_iot_device') {
    return { Code: 1, Data: moduleRows.diy_iot_device.rows, DataCount: 1 };
  }
  if (lowerUrl.includes('gettabledata') && String(table).toLowerCase() === 'diy_field') {
    return { Code: 1, Data: sysUserFields, DataCount: sysUserFields.length };
  }
  if (lowerUrl.includes('gettabledata') && String(table).toLowerCase() === 'diy_sjyijian') {
    return { Code: 1, Data: [{ Id: 'opinion-1', YijianNR: '审批通过' }, { Id: 'opinion-2', YijianNR: '资料完整' }], DataCount: 2 };
  }
  if (lowerUrl.includes('gettabledata') && String(table).toLowerCase() === 'diy_dingdan') {
    return { Code: 1, Data: [orderDetail], DataCount: 1 };
  }
  if (lowerUrl.includes('gettabledata') && String(table).toLowerCase() === 'diy_lianxir') {
    return { Code: 1, Data: moduleRows.Diy_LianxiR.rows, DataCount: moduleRows.Diy_LianxiR.count };
  }
  if (lowerUrl.includes('getformdata') && (table === 'Diy_ShouhouDD' || lowerUrl.includes('diy_shouhoudd'))) {
    if (body.Id === 'task-archive') return { Code: 1, Data: {
      ...taskDetail, Id: body.Id, Leixing: '档案呈现', LeixingZ: 6, DingdanBH: null, ServiceRecordId: 'archive-001'
    } };
    if (body.Id === 'task-maintenance') return { Code: 1, Data: {
      ...taskDetail, Id: body.Id, Leixing: '保养', LeixingZ: 2, DingdanID: null, DingdanBH: null,
      TaskSourceOrders: JSON.stringify([{ Id: 'order-001', OrderNo: 'DD202512080032' }])
    } };
    if (body.Id === 'task-visit' || body.Id === 'task-payment') return { Code: 1, Data: {
      ...taskDetail, Id: body.Id, Leixing: body.Id === 'task-visit' ? '回访' : '收款', GenjinFS: '电话', GenjinFSZ: '1', ShouhouFY: 258.50,
      YujiSKSJ: '2026-11-20', KaipiaoSJ: '2026-11-19', ShoukuanDZSJ: '2026-11-21',
      ...(body.Id==='task-payment'?{Jieguo:paymentProgressFixture.values.Jieguo}:{})
    } };
    return { Code: 1, Data: taskDetail };
  }
  if (lowerUrl.includes('getformdata') && ['diy_genjinjl', 'diy_lianxir'].includes(String(table).toLowerCase())) {
    return { Code: 1, Data: { Id: body.Id, KehuID: 'customer-001', SuoshuKH: customerDetail.KehuMC, Xingming: '李老师',
      BaifangDXLX: '客户', KehuMC: customerDetail.KehuMC, BaifangDX: customerDetail.KehuMC, GenjinJL: '确认客户设备使用情况与后续服务计划。', GenjinFS: '电话' } };
  }
  if (lowerUrl.includes('getformdata') && String(table).toLowerCase() === 'diy_dingdansp') {
    return { Code: 1, Data: { Id: 'order-product-001', ShangpinID: 'product-001' } };
  }
  if (lowerUrl.includes('getformdata') && (table === 'Diy_Dingdan' || lowerUrl.includes('diy_dingdan'))) {
    if (body.Id === renewalSourceOrder.Id) return { Code: 1, Data: renewalSourceOrder };
    if (visualRenewalOrders.has(body.Id)) return { Code: 1, Data: visualRenewalOrders.get(body.Id) };
    return { Code: 1, Data: orderDetail };
  }
  if (lowerUrl.includes('getformdataanonymous') && String(table).toLowerCase() === 'diy_shangpin') {
    return { Code: 1, Data: products.find((item) => item.Id === body.Id) || products[0] };
  }
  if (lowerUrl.includes('getformdata') && (table === 'Diy_KehuSB' || lowerUrl.includes('diy_kehusb'))) {
    // 任务详情夹具按真实投影返回，防止漏取状态/备注却被全量模拟响应掩盖。
    if (body._SelectFields?.includes('KehuSB_Lat')) {
      const row = { ...deviceDetail, ShebeiZT: '待安装', Beizhu: '完工后检查进水阀与管路' };
      return { Code: 1, Data: Object.fromEntries(body._SelectFields.map(key => [key, row[key]])) };
    }
    return { Code: 1, Data: visualIoTControlMode === 'unlinked' ? { ...deviceDetail, IoTDeviceId: '', IoTDeviceNames: '' } : deviceDetail };
  }
  if (lowerUrl.includes('getformdata') && String(table).toLowerCase() === 'diy_yuelong_device') {
    // 重现线上暂无快照响应，验证页面不会把查询条件当作业务文案显示。
    return { Code: 2, Data: null, Msg: "NoExistData <br>表名：diy_yuelong_device<br>条件： WHERE A.Id='device-001' AND A.IsDeleted <> 1" };
  }
  if (lowerUrl.includes('getformdata') && (table === 'Diy_Kehu' || lowerUrl.includes('diy_kehu'))) {
    if (body.Id === periodicCustomerDetail.Id) return { Code: 1, Data: periodicCustomerDetail };
    if (body.Id === privateCustomerDetail.Id) return { Code: 1, Data: privateCustomerDetail };
    if (body.Id === otherOwnerPrivateCustomerDetail.Id) return { Code: 1, Data: otherOwnerPrivateCustomerDetail };
    if (body.Id === customers[1].Id) return { Code: 1, Data: { ...customerDetail, ...customers[1] } };
    return { Code: 1, Data: customerDetail };
  }
  if (lowerUrl.includes('getformdata') && (table === 'Diy_Tenant' || lowerUrl.includes('diy_tenant'))) {
    return { Code: 1, Data: merchantDetail };
  }
  if (lowerUrl.includes('getformdata') && (table === 'Diy_Xiansuo' || lowerUrl.includes('diy_xiansuo'))) {
    return { Code: 1, Data: leadDetail };
  }
  if (lowerUrl.includes('getformdata') && String(table).toLowerCase() === 'diy_zhaopin') {
    return { Code: 1, Data: recruitmentDetail };
  }
  if (lowerUrl.includes('getformdata') && String(table).toLowerCase() === 'diy_needrelease') {
    return { Code: 1, Data: demandDetail };
  }
  if (lowerUrl.includes('getformdata') && String(table).toLowerCase() === 'diy_anlice_child') {
    return { Code: 1, Data: casebookCaseDetail };
  }
  if (lowerUrl.includes('getformdata') && String(table).toLowerCase() === 'diy_anlice') {
    return { Code: 1, Data: casebookDetail };
  }
  if (lowerUrl.includes('getformdata') && String(table).toLowerCase() === 'diy_anli') {
    return { Code: 1, Data: customerCaseDetail };
  }
  if (lowerUrl.includes('getformdata') && table === 'diy_table') {
    return { Code: 1, Data: sysUserTable };
  }
  if (lowerUrl.includes('getformdata') && String(table).toLowerCase() === 'sys_user') {
    return { Code: 1, Data: sysUserRow };
  }
  if (lowerUrl.includes('getsysmenustep')) {
    // 复现生产的主菜单无表名、隐藏续签子表排前；首页必须仍按精确业务别名进入主订单。
    const menus = visualMenus.filter(menu => visualTaskOrderAccess !== 'no-menu' || menu.DiyTableName !== 'Diy_Dingdan').map(menu => menu.DiyTableName === 'Diy_Dingdan'
      ? { ...menu, DiyTableName: '' }
      : menu.DiyTableName === 'diy_dingdanxq_relation'
        ? { ...menu, Name: '合同订单相关续签订单', Display: 0, AppDisplay: 0 } : menu);
    const related = menus.filter(menu => menu.DiyTableName === 'diy_dingdanxq_relation');
    return { Code: 1, Data: [...related, ...menus.filter(menu => menu.DiyTableName !== 'diy_dingdanxq_relation')] };
  }
  if (apiEngineKey === 'type-tongji') {
    // 故意保留旧统计全零，只有前端真正复用授权列表计数才能通过截图断言。
    if (visualTaskTypeCounts) return { Code: 1, Data: Object.keys(visualAuthorizedTaskTypeCounts).map(Value => ({ Value, count: 0 })), DataAppend: { PeriodCounts: { month: 228 } } };
    return {
      Code: 1,
      Data: [{ Value: '安装', count: 1 }, { Value: '维修', count: 2 }, { Value: '保养', count: 3 }, { Value: '换芯+保养', count: 1 }, { Value: '投诉', count: 0 }],
      DataAppend: { PeriodCounts: { all: 7, today: 1, week: 3, month: 7, quarter: 7, year: 7, lastYear: 4 } }
    };
  }
  if (apiEngineKey === 'service_statusstatistics') {
    return { Code: 1, Data: { pending: 1, TodoCount: 2, acceptance: 1, cacceptance: 1, evaluated: 1, FinishCount: 1, cancel: 0, suspend: 0 } };
  }
  if (apiEngineKey === 'addsbcode') {
    return { Code: 1, Data: deviceDetail.ShebeiEWM };
  }
  if (apiEngineKey === 'goods_detail') {
    return { Code: 1, Data: products[0], DataAppend: { FieldList: [] } };
  }
  if (apiEngineKey === 'xjy-device-iot-control') {
    const ControlConfiguration = { IoTControlMode: 'override', IoTControlActions: '["power-on","power-off","standby","cooling-on","cooling-off","heating-on","heating-off","filter-reset","week-schedule"]' };
    const Authorization = { Fields: deviceIotFields.filter(field => field.Component === 'Button').map(field => field.Name) };
    if (['schedule-locked', 'schedule-recovered'].includes(visualIoTControlMode)) {
      const terminal = visualIoTControlMode === 'schedule-recovered';
      const command = { CommandId: 'visual-pending-plan', Operation: 'week-schedule', OperationName: '每周定时开关机', State: terminal ? 'Reported' : 'Queued', Terminal: terminal, Success: terminal ? true : null, Message: '原计划结果待确认' };
      return { Code: 1, Data: body.Action === 'Status' ? { Command: command } : { Online: true, Ready: terminal, ControlConfiguration, Authorization, PendingCommand: terminal ? null : command, LatestCommand: command, Capabilities: { Operations: ['power-on', 'power-off'] } } };
    }
    if (body.Action !== 'Inspect') return { Code: 0, Msg: '视觉验收只允许读取控制能力' };
    if (iotReadFixture && visualIoTControlMode === 'schedule') return iotReadFixture.control;
    const online = visualIoTControlMode !== 'offline';
    let command = null;
    if (visualIoTControlMode === 'deadline') {
      if (!visualIoTControlDeadline) visualIoTControlDeadline = Date.now() + 3000;
      const WaitSeconds = Math.max(0, Math.ceil((visualIoTControlDeadline - Date.now()) / 1000));
      command = { CommandId: 'visual-command-deadline', Operation: 'power-off', OperationName: '设备关机',
        WaitSeconds, Terminal: WaitSeconds === 0, State: WaitSeconds ? 'Queued' : 'TimedOut',
        StateLabel: WaitSeconds ? '等待设备确认' : '等待回执超时', Message: WaitSeconds ? '等待设备回执' : '等待设备回执超时，无法确认设备是否执行。' };
    }
    const pending = command && !command.Terminal ? command : null;
    return { Code: 1, Data: { Online: online, Ready: online && !pending, ControlConfiguration, Authorization, Message: online ? '' : '设备离线，请等待有效心跳',
      PendingCommand: pending, LatestCommand: command,
      Capabilities: { Operations: ['power-on', 'power-off', 'standby', 'cooling-on', 'cooling-off', 'heating-on', 'heating-off', 'filter-reset'], Message: '设备能力已确认' },
      FilterReset: { Ready: true, Filters: [{ Level: 1, Used: 0, Threshold: 360, Basis: 'visual-only' }] } } };
  }
  if (apiEngineKey === 'xjy-device-iot-schedule') {
    if (visualIoTControlMode === 'schedule-calendar') {
      if (!visualScheduleCalendar) {
        const days = Array.from({ length: 7 }, (_, index) => ({ Day: index + 1, Mode: 2, On: '00:00', Off: '00:00' }));
        const week = days.map((day, index) => ({ ...day, Date: `2027-02-${String(8 + index).padStart(2, '0')}`,
          Mode: index === 6 ? 2 : 0, Source: index === 6 ? 'Weekly' : 'Holiday', Holiday: index === 6 ? '' : '春节' }));
        visualScheduleCalendar = { Ready: true, Managed: true, Revision: 'calendar-visual', Today: '2027-02-09',
          WeekStart: '2027-02-08', WeekEnd: '2027-02-14', Days: days, Week: week,
          HolidayOff: true, Exceptions: [], CalendarCovered: true, SyncState: 'Pending', WorkerTaskId: 'visual-calendar-task', Target: week };
      }
      if (body.Action === 'Inspect') return { Code: 1, Data: { Capability: { CanSend: true }, Connection: { Online: true } } };
      if (body.Action === 'CalendarSave' && body.ExpectedRevision === visualScheduleCalendar.Revision) {
        const week = visualScheduleCalendar.Week.map(day => {
          const entry = body.Exceptions.find(exception => exception.Date === day.Date);
          return entry ? { ...day, ...entry, Source: 'Exception' } : day;
        });
        visualScheduleCalendar = { ...visualScheduleCalendar, Days: body.Days, HolidayOff: body.HolidayOff,
          Exceptions: body.Exceptions, Week: week, Target: week, Revision: 'calendar-visual-saved' };
      } else if (!['CalendarInspect', 'CalendarStart'].includes(body.Action)) return { Code: 0, Msg: '视觉夹具禁止其他设备下发' };
      return { Code: 1, Data: visualScheduleCalendar };
    }
    if (body.Action === 'CalendarInspect') return { Code: 0, Msg: '设备或操作参数无效。' };
    if (['schedule-locked', 'schedule-recovered'].includes(visualIoTControlMode)) {
      const plan = { CommandId: 'visual-pending-plan', State: visualIoTControlMode === 'schedule-recovered' ? 'Reported' : 'Queued', PlanVerified: visualIoTControlMode === 'schedule-recovered', Days: Array.from({ length: 7 }, (_, index) => ({ Day: index + 1, Mode: 2, On: '00:00', Off: '00:00' })) };
      if (!['Inspect', 'Status'].includes(body.Action)) return { Code: 0, Msg: '待确认夹具不允许下发' };
      return { Code: 1, Data: body.Action === 'Inspect' ? { Capability: { CanSend: true }, Connection: { Online: true }, Latest: plan } : plan };
    }
    if (body.Action === 'Status' && body.CommandId === 'visual-weekly-plan' && !visualScheduleDraft) return { Code: 1, Data: { CommandId: body.CommandId, State: 'Reported', PlanVerified: true } };
    // 下发分支只在本地响应夹具中运行，不连接真实设备。
    if (visualIoTControlMode.startsWith('schedule-') && body.Action !== 'Inspect') {
      if (body.Action === 'SaveDraft') visualScheduleDraft = { CommandId: body.CommandId, Days: body.Days, Revision: 'visual-revision', State: 'Draft' };
      if (!visualScheduleDraft || visualScheduleDraft.CommandId !== body.CommandId) return { Code: 0, Msg: '模拟计划编号不匹配' };
      if (body.Action === 'Prepare') visualScheduleDraft.State = 'Prepared';
      if (body.Action === 'Dispatch') visualScheduleDraft.State = 'Written';
      if (body.Action === 'Status') Object.assign(visualScheduleDraft, visualIoTControlMode === 'schedule-success'
        ? { State: 'Reported', StateLabel: '设备计划已回读一致', PlanVerified: true }
        : visualIoTControlMode === 'schedule-failure' ? { State: 'Rejected', StateLabel: '设备拒绝计划', Message: '设备返回计划参数错误' }
        : { State: 'Confirmed', StateLabel: '设备已确认计划，待回读', ReceiptConfirmed: true, PlanVerified: false });
      return { Code: 1, Data: { ...visualScheduleDraft } };
    }
    if (body.Action !== 'Inspect') return { Code: 0, Msg: '视觉夹具禁止真实设备下发' };
    if (iotReadFixture) return iotReadFixture.schedule;
    return { Code: 1, Data: { Capability: { CanSend: true, Message: '协议已确认' }, Connection: { Online: true },
      Latest: { CommandId: 'visual-weekly-plan', State: 'Reported', StateLabel: '设备计划已上报一致',
        Days: Array.from({ length: 7 }, (_, index) => ({ Day: index + 1, Mode: 0, On: '00:00', Off: '00:00' })) } } };
  }
  if (apiEngineKey === 'xjy-device-iot-snapshot') {
    if (visualIoTControlMode === 'unlinked') return { Code: 1, Data: { Bound: false, DataStatus: 'empty', Message: '设备尚未关联物联网设备。', Sections: [] } };
    if (iotReadFixture && visualIoTControlMode === 'schedule') return iotReadFixture.snapshot;
    return {
      Code: 1,
      Data: {
        DataStatus: 'bound',
        Message: '设备已绑定，以下为最近一次物联网快照',
        Sections: [
          { Name: '连接与状态', Fields: [
            { Label: '在线状态', Value: '在线', Tone: 'success' },
            { Label: '设备状态', Value: '正常制水', Tone: 'success' },
            { Label: '最后推送', Value: '2026-09-04 10:42' },
            { Label: '信号强度', Value: '26', Unit: ' dBm' }
          ] },
          { Name: '水质与用量', Fields: [
            { Label: '纯水 TDS', Value: '8', Unit: ' ppm', Tone: 'success' },
            { Label: '原水 TDS', Value: '126', Unit: ' ppm' },
            { Label: '累计用水', Value: '3580', Unit: ' L' },
            { Label: '剩余流量', Value: '6420', Unit: ' L' }
          ] },
          { Name: '长字段完整性', Fields: [
            { Label: '指令编号', Value: '01m5y7xan3c64bdgdtr3f6xxdtx' },
            { Label: '安装位置', Value: '浙江省宁波市鄞州区某某大学教学楼东侧一层饮水区' },
            { Label: '设备周计划', Value: visualScheduleReportUpdated && visualScheduleDraft?.PlanVerified
              ? visualScheduleDraft.Days.map(day => `周${'一二三四五六日'[day.Day - 1]} ${day.Mode === 1 ? `${day.On}–${day.Off}` : day.Mode === 2 ? '全天开' : '全天关'}`).join('；')
              : '周一 08:00–18:00；周二 08:00–18:00；周三 08:00–18:00；周四 08:00–18:00；周五 08:00–18:00；周六 全天关；周日 全天关' }
          ] },
          { Name: '滤芯寿命', Fields: [
            { Label: '滤芯 1 剩余', Value: '82', Unit: '%', Tone: 'success' },
            { Label: '滤芯 2 剩余', Value: '64', Unit: '%' }
          ] }
        ]
      }
    };
  }
  if (apiEngineKey === 'mci_ai_data_assistant') {
    const action = String(body.Action || '').toLowerCase();
    if (action === 'bootstrap') {
      return {
        Code: 1,
        Data: {
          Enabled: true,
          ScopeLabel: '本人负责数据',
          RoleText: '售后服务工程师',
          AllowedDomains: ['customers', 'tasks', 'devices'],
          Models: [{
            Id: 'model-001',
            Name: 'Microi.AI中转站',
            AiModel: 'Microi.AI中转站',
            IsRelayStation: true
          }],
          RelayModels: [{ Id: 'MiniMax-M3', Name: 'MiniMax', DisplayName: 'MiniMax' }],
          Prompts: ['我的待办服务分析', '本月服务质量概览', '客户设备异常情况']
        }
      };
    }
    if (action === 'history') {
      return {
        Code: 1,
        Data: {
          Conversations: [
            { Id: 'conversation-current', Title: '本月服务质量概览', Archived: false, LastTime: '2026-07-22 21:18:00', MessageCount: 4 },
            { Id: 'conversation-archived', Title: '上季度客户增长复盘', Archived: true, LastTime: '2026-07-18 09:20:00', MessageCount: 6 }
          ]
        }
      };
    }
    if (action === 'conversation') {
      return {
        Code: 1,
        Data: {
          ConversationId: body.ConversationId,
          Messages: [
            { Id: 'history-user-1', Role: 'user', Content: '请分析本月服务质量', Thinking: [] },
            { Id: 'history-ai-1', Role: 'assistant', Content: '本月服务完成率稳定，建议优先处理临期任务。', Thinking: ['已校验数据权限', '已汇总服务指标'] }
          ]
        }
      };
    }
    if (['rename', 'archive', 'restore'].includes(action)) {
      return { Code: 1, Data: { ConversationId: body.ConversationId, Title: body.Title || '', Archived: action === 'archive' } };
    }
    return {
      Code: 1,
      Data: {
        Answer: '本月本人负责的售后任务整体运行平稳，建议优先处理临近计划时间的任务。',
        Thinking: ['已验证当前角色权限', '已限定本人负责数据', '已完成服务指标汇总'],
        ConversationId: body.ConversationId || 'conversation-new',
        RequestId: body.RequestId || 'request-new',
        Title: body.Title || '新对话',
        ModelId: 'model-001',
        ModelName: 'Microi.AI中转站',
        RuntimeModel: body.RelayModel || 'MiniMax-M3'
      }
    };
  }
  if (lowerUrl.includes('my_some_count') || lowerUrl.includes('apiengine')) {
    return { Code: 1, Data: { orderCount: 28, ShebeiCount: 143, FuwuCount: 56 } };
  }
  return { Code: 1, Data: [], DataCount: 0 };
}

async function installApiMock(cdp, responder = null) {
  cdp.on('Fetch.requestPaused', async (event) => {
    const response = responder ? responder(event.request || {}) : buildMockResponse(event.request || {});
    const gate = customerListGate;
    const body = parsePostData((event.request || {}).postData);
    const table = body.ModuleEngineKey || body.FormEngineKey || body.TableName || '';
    // 只在首屏骨架验收中暂停客户列表响应；元数据和金额协议继续使用各自明确替身。
    if (gate && String(table).toLowerCase() === 'diy_kehu' && /platform-module-data|moduleengine\/gettabledata/i.test(event.request.url)) {
      gate.started = true;
      if (Number(body._PageSize) > 1) gate.expectedRows = Math.min(Number(body._PageSize), customers.length);
      await gate.promise;
    }
    const status = response && response.status ? response.status : 200;
    const payload = typeof response === 'object' && Object.prototype.hasOwnProperty.call(response, 'body') ? response.body : response;
    await cdp.send('Fetch.fulfillRequest', {
      requestId: event.requestId,
      responseCode: status,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json; charset=utf-8' },
        { name: 'Access-Control-Allow-Origin', value: '*' },
        { name: 'Access-Control-Allow-Headers', value: '*' },
        { name: 'Access-Control-Allow-Methods', value: 'GET,POST,OPTIONS' }
      ],
      body: Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)).toString('base64')
    });
  });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'https://api.jifulii.com/*', requestStage: 'Request' }] });
}

let customerListGate = null;

async function testCustomerFirstLoading(cdp, viewport) {
  // 首次进入必须是冷缓存：只清此隔离浏览器的列表派生缓存，保留登录和菜单测试上下文。
  await cdp.send('Runtime.evaluate', {
    expression: `Object.keys(localStorage).filter(key => key.startsWith('microi_uniapp_cache_v3:module:')).forEach(key => localStorage.removeItem(key))`, returnByValue: true
  });
  let release;
  const gate = { promise: new Promise(resolve => { release = resolve; }), started: false };
  customerListGate = gate;
  try {
    const navigation = await cdp.send('Runtime.evaluate', {
      expression: `location.origin + location.pathname + location.search + '&firstLoading=' + Date.now() + '#/pages/business/list?key=customers'`, returnByValue: true
    });
    await cdp.send('Page.navigate', { url: navigation.result.value });
    await waitForSelector(cdp, '.list-page .mci-skeleton');
    for (let index = 0; index < 300 && !gate.started; index += 1) await delay(50);
    if (!gate.started || !gate.expectedRows) fail(`Customer Loading fixture did not intercept the real module list request: ${JSON.stringify(mockRequestLog.slice(-12))}`);
    const target = { name: 'customers-loading', selector: '.list-page', required: ['.mci-skeleton'], forbiddenSelectors: ['.data-card', '.empty-state'], forbiddenText: ['暂无数据', '暂无记录', '加载失败'] };
    const layout = await inspectLayout(cdp, target, viewport);
    if (!layout || !layout.ok) fail(`First customer Loading rendered empty/error state: ${JSON.stringify(layout)}`);
    const screenshotPath = path.join(outputRoot, `customers-loading-${viewport.name}.png`);
    const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, 'base64'));
    release();
    customerListGate = null;
    await waitForSelector(cdp, '.list-page .data-card');
    await waitForExpression(cdp, `!document.querySelector('.list-page .mci-skeleton') && document.querySelectorAll('.data-card').length === ${gate.expectedRows}`);
    console.log(`PASS customers-loading ${viewport.name} -> pending request skeleton without empty state, then ${gate.expectedRows} data cards matching _PageSize.`);
    return { target: 'customers-loading', viewport: viewport.name, screenshotPath, layout, expectedRows: gate.expectedRows, source: 'local deferred module response fixture' };
  } finally {
    release();
    customerListGate = null;
  }
}

async function waitForSelector(cdp, selector, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const result = await cdp.send('Runtime.evaluate', {
      expression: `Boolean(document.querySelector(${JSON.stringify(selector)}))`, returnByValue: true
    });
    if (result.result && result.result.value) return;
    await delay(200);
  }
  const diagnostics = await cdp.send('Runtime.evaluate', {
    expression: `(() => ({
      url: location.href,
      text: String(document.body && document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 500),
      classes: [...document.querySelectorAll('body *')].slice(0, 40).map((item) => item.className).filter(Boolean)
    }))()`,
    returnByValue: true
  });
  const detail = diagnostics.result && diagnostics.result.value;
  fail(`Selector did not render: ${selector}; page=${JSON.stringify(detail || {})}; requests=${JSON.stringify(mockRequestLog.slice(-6))}`);
}

async function waitForExpression(cdp, expression, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.result && result.result.value) return result.result.value;
    await delay(180);
  }
  fail(`Expression did not become true: ${expression}`);
}

async function testBusinessListReturn(cdp, appPort) {
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${appPort}/?visual=${Date.now()}#/pages/business/catalog` });
  await waitForSelector(cdp, '.catalog-page .entry-row');
  await delay(350);
  await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.catalog-page .entry-row').click()` });
  await waitForSelector(cdp, '.list-page .data-card');

  const scrollToEnd = `(() => {
    const host = document.querySelector('.data-scroll');
    const candidates = host ? [host, ...host.querySelectorAll('*')].filter((item) => item.scrollHeight > item.clientHeight + 4) : [];
    const scroll = candidates[0] || (host && (host.querySelector('.uni-scroll-view') || host));
    if (!scroll) return 0;
    scroll.scrollTop = scroll.scrollHeight;
    scroll.dispatchEvent(new Event('scroll', { bubbles: true }));
    let component = document.querySelector('.list-page').__vueParentComponent;
    while (component && !(component.proxy && typeof component.proxy.loadMore === 'function')) component = component.parent;
    if (component && component.proxy) component.proxy.loadMore();
    return document.querySelectorAll('.data-card').length;
  })()`;
  for (let index = 0; index < 4; index += 1) {
    await cdp.send('Runtime.evaluate', { expression: scrollToEnd, returnByValue: true });
    await delay(650);
    const count = await cdp.send('Runtime.evaluate', { expression: `document.querySelectorAll('.data-card').length`, returnByValue: true });
    if (Number(count.result && count.result.value) >= 38) break;
  }
  await waitForExpression(cdp, `document.querySelectorAll('.data-card').length >= 38`);

  const before = await cdp.send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const host = document.querySelector('.data-scroll');
      const candidates = host ? [host, ...host.querySelectorAll('*')].filter((item) => item.scrollHeight > item.clientHeight + 4) : [];
      const scroll = candidates[0] || (host && (host.querySelector('.uni-scroll-view') || host));
      const card = document.querySelectorAll('.data-card')[37];
      card.scrollIntoView({ block: 'center' });
      scroll.dispatchEvent(new Event('scroll', { bubbles: true }));
      const top = scroll.scrollTop;
      card.click();
      return { top, count: document.querySelectorAll('.data-card').length };
    })()`
  });
  await waitForSelector(cdp, '.detail-page');
  await cdp.send('Runtime.evaluate', { expression: 'history.back()' });
  await waitForSelector(cdp, '.list-page .data-card');
  await delay(500);

  const returned = await cdp.send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const host = document.querySelector('.data-scroll');
      const candidates = host ? [host, ...host.querySelectorAll('*')].filter((item) => item.scrollHeight > item.clientHeight + 4) : [];
      const scroll = candidates[0] || (host && (host.querySelector('.uni-scroll-view') || host));
      return { top: scroll ? scroll.scrollTop : -1, count: document.querySelectorAll('.data-card').length };
    })()`
  });
  const beforeValue = before.result.value;
  const returnedValue = returned.result.value;
  if (returnedValue.count < 38 || Math.abs(returnedValue.top - beforeValue.top) > 100) {
    fail(`List detail return lost position: before=${JSON.stringify(beforeValue)}, returned=${JSON.stringify(returnedValue)}`);
  }

  await cdp.send('Runtime.evaluate', { expression: `location.hash = '#/pages/business/catalog'` });
  await waitForSelector(cdp, '.catalog-page .entry-row');
  await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.catalog-page .entry-row').click()` });
  await waitForSelector(cdp, '.list-page .data-card');
  await delay(350);
  const fresh = await cdp.send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const host = document.querySelector('.data-scroll');
      const candidates = host ? [host, ...host.querySelectorAll('*')].filter((item) => item.scrollHeight > item.clientHeight + 4) : [];
      const scroll = candidates[0] || (host && (host.querySelector('.uni-scroll-view') || host));
      return { top: scroll ? scroll.scrollTop : -1, count: document.querySelectorAll('.data-card').length };
    })()`
  });
  if (fresh.result.value.count > 20 || fresh.result.value.top > 10) {
    fail(`Fresh list entry did not reset to page 1: ${JSON.stringify(fresh.result.value)}`);
  }
  console.log(`PASS business-list-return -> restored row 38 at ${Math.round(returnedValue.top)}px; fresh entry page 1.`);
}

async function testPeriodFiltersAndRefresh(cdp, appPort) {
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${appPort}/?visual=${Date.now()}#/pages/business/list?key=customers` });
  await waitForSelector(cdp, '.list-page .data-card');
  await waitForExpression(cdp, `document.body.innerText.includes('去年')`);
  const clickPeriod = async (label) => {
    await cdp.send('Runtime.evaluate', {
      expression: `(() => { const element = [...document.querySelectorAll('.period-item')].find((item) => item.innerText.includes(${JSON.stringify(label)})); if (!element) return false; element.click(); return true; })()`,
      returnByValue: true
    });
    await waitForExpression(cdp, `[...document.querySelectorAll('.period-item.active')].some((item) => item.innerText.includes(${JSON.stringify(label)}))`);
    await delay(350);
    return (await cdp.send('Runtime.evaluate', {
      expression: `(() => { const metric = [...document.querySelectorAll('.summary-metric')].find(item => /记录$/.test((item.querySelector('.summary-metric__label') || {}).innerText || '')); const text = ((metric && metric.querySelector('.summary-metric__value')) || {}).innerText || ''; const count = text.match(/^([0-9,]+)条$/); return count ? Number(count[1].replace(/,/g, '')) : -1; })()`, returnByValue: true
    })).result.value;
  };
  const today = await clickPeriod('本日');
  const month = await clickPeriod('本月');
  if (today !== 2 || month !== 9 || today === month) {
    fail(`Business period filter did not change statistics: today=${today}, month=${month}`);
  }

  const beforeRequests = mockRequestLog.filter((item) => /platform-module-data|moduleengine\/gettabledata/i.test(item.url) && item.table === 'Diy_Kehu').length;
  const refreshState = await cdp.send('Runtime.evaluate', {
    expression: `(async () => {
      let component = document.querySelector('.list-page').__vueParentComponent;
      while (component && !(component.proxy && typeof component.proxy.refresh === 'function')) component = component.parent;
      if (!component || !component.proxy) return { found: false };
      await component.proxy.refresh();
      return { found: true, refreshing: component.proxy.refreshing, loading: component.proxy.loading };
    })()`,
    awaitPromise: true,
    returnByValue: true
  });
  // Vue 的刷新事件处理器不承诺返回请求 Promise，必须等待页面自身结束实际加载。
  if (!refreshState.result.value.found) fail('Business refresh handler did not exist.');
  await waitForExpression(cdp, `(() => { let component = document.querySelector('.list-page').__vueParentComponent; while (component && !(component.proxy && typeof component.proxy.refresh === 'function')) component = component.parent; return Boolean(component && component.proxy && !component.proxy.refreshing && !component.proxy.loading && component.proxy.rows.length === 9); })()`);
  const completedRefreshState = await cdp.send('Runtime.evaluate', {
    expression: `(() => { let component = document.querySelector('.list-page').__vueParentComponent; while (component && !(component.proxy && typeof component.proxy.refresh === 'function')) component = component.parent; return { found: Boolean(component && component.proxy), refreshing: component.proxy.refreshing, loading: component.proxy.loading, count: component.proxy.rows.length }; })()`, returnByValue: true
  });
  const afterRequests = mockRequestLog.filter((item) => /platform-module-data|moduleengine\/gettabledata/i.test(item.url) && item.table === 'Diy_Kehu').length;
  if (!completedRefreshState.result.value.found || completedRefreshState.result.value.refreshing || completedRefreshState.result.value.loading || afterRequests <= beforeRequests) {
    fail(`Business pull refresh did not finish or reload: ${JSON.stringify({ state: completedRefreshState.result.value, beforeRequests, afterRequests })}`);
  }

  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${appPort}/?visual=${Date.now()}#/pages/task/list` });
  await waitForSelector(cdp, '.task-page .task-card');
  await waitForExpression(cdp, `document.body.innerText.includes('去年') && [...document.querySelectorAll('.type-chip')].some((item) => item.innerText.replace(/\\s/g, '') === '安装1') && [...document.querySelectorAll('.type-chip')].some((item) => item.innerText.replace(/\\s/g, '') === '维修2')`);
  const title = await cdp.send('Runtime.evaluate', {
    expression: `(() => { const item = document.querySelector('.mci-page-shell__title'); return { text: item.innerText, clipped: item.scrollWidth > item.clientWidth + 1, width: item.clientWidth }; })()`,
    returnByValue: true
  });
  if (title.result.value.text !== '售后任务' || title.result.value.clipped) {
    fail(`Task title is clipped: ${JSON.stringify(title.result.value)}`);
  }
  console.log(`PASS period-filter-refresh -> business 2/9, task type counts, 去年, refresh completion, full title.`);
}

async function setLoggedInState(cdp, options = {}) {
  const user = {
    Id: 'user-001', Account: 'admin', Name: '张服务', Phone: '13900001234',
    RoleName: '售后服务工程师', TenantId: 'tenant-xjy', TenantName: '集福鲤杭州运营中心',
    DeptId: 'dept-service', DeptName: '客户服务部', Level: 10,
    _Roles: [{ Id: 'role-iot' }],
    _RoleLimits: [{ Type: 'Menu', FkId: 'visual-menu-diy_shouhoudd', Permission: [{ Name: 'Edit' }, { Name: '3e66f489-6817-4a70-bf40-26a922fd3d51' }] },
      { Type: 'Menu', FkId: 'visual-menu-diy_kehufaxx', Permission: [{ Name: 'Edit' }] },
      { Type: 'Menu', FkId: 'visual-menu-diy_kehusb', Permission: [{ Name: 'Edit' }] },
      { Type: 'Menu', FkId: 'visual-menu-diy_iot_device', Permission: [{ Name: 'Add' }] },
      { Type: 'Menu', FkId: 'visual-menu-diy_shangjialxr', Permission: ['Read', 'Add', 'Edit', 'Del'] }]
  };
  if (options.renewal || options.orderAdd) {
    ['diy_dingdan', 'diy_dingdansp', 'diy_shebeiwz', 'diy_dingdansphc'].forEach(table => user._RoleLimits.push({
      Type: 'Menu', FkId: `visual-menu-${table}`, Permission: ['Read', 'Add', 'Edit', 'Del']
    }));
  }
  if (options.controlAdmin) user.Level = 9999;
  await cdp.send('Runtime.evaluate', {
    expression: `localStorage.setItem('microi_token', 'xjy-visual-token'); localStorage.setItem('microi_user', ${JSON.stringify(JSON.stringify(user))});
      if (${JSON.stringify(Boolean(options.freshFormDefinition))}) Object.keys(localStorage)
        .filter(key => key.includes('form-definition-version:'))
        .forEach(key => localStorage.removeItem(key));`,
    returnByValue: true
  });
}

async function inspectCustomerContractTotals(cdp, target) {
  if (!['customers', 'customer-detail'].includes(target.name)) return null;
  if (target.name === 'customers') {
    await waitForExpression(cdp, `document.querySelector('.data-card .field-list')?.innerText.includes('租赁总价')`);
    const result = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const cards = [...document.querySelectorAll('.data-card')];
        const fields = [...cards[0].querySelectorAll('.field-row')];
        const contracts = fields.filter(row => /租赁总价|买断总价|包年换芯总价/.test(row.querySelector('.field-label').innerText));
        const style = row => ['.field-label', '.field-value'].map(selector => {
          const s = getComputedStyle(row.querySelector(selector));
          return [s.color, s.fontSize, s.fontWeight, s.lineHeight];
        });
        return { groups: contracts.map(row => row.innerText), sameStyle: contracts.every(row => JSON.stringify(style(row)) === JSON.stringify(style(fields[0]))),
          hasBorder: contracts.some(row => parseFloat(getComputedStyle(row).borderTopWidth) > 0),
          separateSection: !!cards[0].querySelector('.contract-totals'),
          targetHasAmounts: /租赁总价|买断总价|包年换芯总价/.test(cards[1].innerText) };
      })()`, returnByValue: true
    });
    const state = result.result.value;
    if (state.groups.length !== 3 || !state.sameStyle || state.hasBorder || state.separateSection || state.targetHasAmounts) {
      fail(`Customer contract card field rendering failed: ${JSON.stringify(state)}`);
    }
    return { source: 'local visual fixture', ...state };
  }
  await waitForExpression(cdp, `document.querySelector('.contract-totals__toggle')?.getAttribute('aria-expanded') === 'false' && !document.querySelector('.contract-totals__value')`);
  return { source: 'local visual fixture', initiallyCollapsed: true };
}

async function inspectExpandedCustomerContractTotals(cdp) {
  await waitForExpression(cdp, `document.querySelectorAll('.contract-totals__value').length >= 5 && !document.querySelector('.contract-totals__value--missing')`);
  const result = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const root = document.querySelector('.contract-totals');
      const groups = [...root.querySelectorAll('.contract-totals__group')].map(group => ({
        title: group.querySelector('.contract-totals__group-title').innerText,
        labels: [...group.querySelectorAll('.contract-totals__label')].map(node => node.innerText),
        values: [...group.querySelectorAll('.contract-totals__value')].map(node => node.innerText)
      }));
      const clipped = [...root.querySelectorAll('.contract-totals__group-title,.contract-totals__label,.contract-totals__value')].filter(node => {
        const rect = node.getBoundingClientRect(), outer = node.parentElement.getBoundingClientRect();
        return node.scrollWidth > node.clientWidth + 1 || rect.left < outer.left - 1 || rect.right > outer.right + 1;
      }).map(node => node.innerText);
      return { groups, clipped };
    })()`, returnByValue: true
  });
  const state = result.result.value;
  const expectedTitles = ['租赁总价', '买断总价', '包年换芯总价'];
  const expectedLabels = ['当前有效合同期内', '所有合同'];
  if (JSON.stringify(state.groups.map(group => group.title)) !== JSON.stringify(expectedTitles) ||
      JSON.stringify(state.groups.map(group => group.values.length)) !== '[2,1,2]' ||
      state.groups[0].labels.join('|') !== expectedLabels.join('|') || state.groups[2].labels.join('|') !== expectedLabels.join('|') ||
      state.groups.flatMap(group => group.values).some(value => !/^¥[\d,]+\.\d{2}$/.test(value)) || state.clipped.length) {
    fail(`Customer contract totals render failed: ${JSON.stringify(state)}`);
  }
  return { source: 'local visual fixture', ...state };
}

async function inspectDeviceIoTControls(cdp, target) {
  if (!target.iotControlMode) return null;
  if (target.iotControlMode === 'deadline') {
    await waitForExpression(cdp, `document.querySelector('.device-control-action--power-on')?.hasAttribute('disabled')`);
    await waitForExpression(cdp, `document.querySelector('.device-control-action--power-on:not([disabled])') &&
      document.querySelector('.device-control-action--power-off:not([disabled])') &&
      [...document.querySelectorAll('.device-controls__feedback')].some(node => node.innerText.includes('等待回执超时'))`);
  }
  const headers = (await cdp.send('Runtime.evaluate', { expression: `Array.from(document.querySelectorAll('.section-heading__meta')).map(meta=>{const count=meta.querySelector('.section-count').getBoundingClientRect(),arrow=meta.querySelector('.section-toggle').getBoundingClientRect();return {gap:arrow.left-count.right,width:arrow.width,right:arrow.right};})`, returnByValue:true })).result.value;
  if (headers.some(row=>row.gap<11 || row.width<17)) fail(`Collapse header spacing: ${JSON.stringify(headers)}`);
  if (target.iotControlMode === 'groups') return headers;
  const result = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const card = document.querySelector('.device-controls');
      const bounds = card.getBoundingClientRect();
      const buttons = [...card.querySelectorAll('.device-control-action')].map(button => {
        const rect = button.getBoundingClientRect();
        return { text: button.innerText, width: rect.width, height: rect.height, left: rect.left, right: rect.right,
          disabled: button.hasAttribute('disabled'), opacity: Number(getComputedStyle(button).opacity), clipped: button.scrollWidth > button.clientWidth + 1 };
      });
      return { buttons, left: bounds.left, right: bounds.right, width: window.innerWidth };
    })()`, returnByValue: true
  });
  const state = result.result.value;
  const scheduleLocked = target.iotControlMode === 'schedule-locked';
  const expectedCount = scheduleLocked ? 3 : target.expandMaintenance ? 9 : 2;
  const unavailable = ['unlinked', 'offline'].includes(target.iotControlMode);
  if (state.buttons.length !== expectedCount || state.left < 0 || state.right > state.width + 1 ||
      state.buttons.some(button => {
        const disabled = unavailable || (scheduleLocked && button.text !== '定时开关机');
        return button.height < 44 || button.clipped || button.left < state.left || button.right > state.right + 1 ||
          button.disabled !== disabled || (disabled && button.opacity !== 0.5);
      })) fail(`Device control geometry/state failed: ${JSON.stringify(state)}`);
  const folding = (await cdp.send('Runtime.evaluate', { expression: `(() => {
    const more=document.querySelector('.device-controls__more'), arrow=more?.querySelector('.device-controls__chevron');
    const buttonRect=more?.getBoundingClientRect(), arrowRect=arrow?.getBoundingClientRect();
    const reset=document.querySelector('.device-control-action--filter-reset')?.getBoundingClientRect();
    const schedule=document.querySelector('.device-control-action--week-schedule')?.getBoundingClientRect();
    const sections=[...document.querySelectorAll('.join-form__section-toggle')];
    const band=more?.closest('.info-band'), powers=[...document.querySelectorAll('.device-control-action--power-on,.device-control-action--power-off')];
    const powerBottom=Math.max(...powers.map(node=>node.getBoundingClientRect().bottom));
    const expanded=more?.getAttribute('aria-expanded')==='true';
    const actionsBottom=more?.previousElementSibling?.getBoundingClientRect().bottom;
    return { verticalOffset:buttonRect&&arrowRect?Math.abs((buttonRect.top+buttonRect.bottom-arrowRect.top-arrowRect.bottom)/2):99,
      contained:!!band && band.querySelector('.section-heading')?.innerText.includes('loT按钮') && powers.every(node=>node.closest('.info-band')===band),
      followsPower:!!buttonRect && (expanded ? buttonRect.top>=actionsBottom && buttonRect.top-actionsBottom<20 : buttonRect.top>=powerBottom && buttonRect.top-powerBottom<20),
      paired:!reset||!schedule||Math.abs(reset.top-schedule.top)<1,
      duplicateHeading:!!document.querySelector('.join-form--embedded .join-form__heading'),
      sections:sections.length,allExpanded:sections.every(node=>node.getAttribute('aria-expanded')==='true') };
  })()`, returnByValue:true })).result.value;
  if(folding.verticalOffset>1 || !folding.contained || !folding.followsPower || !folding.paired || folding.duplicateHeading || !folding.sections || !folding.allExpanded) fail(`IoT folding geometry failed: ${JSON.stringify(folding)}`);
  // 点击真实标题切换，检查同级板块保持展开，再恢复原状供截图和后续断言。
  await cdp.send('Runtime.evaluate', {expression:`document.querySelector('.join-form__section-toggle').click()`});
  await waitForExpression(cdp, `document.querySelector('.join-form__section-toggle').getAttribute('aria-expanded')==='false' && !document.querySelector('.join-form__section--collapsible').querySelector('.join-form__grid')`);
  const peers=(await cdp.send('Runtime.evaluate',{expression:`[...document.querySelectorAll('.join-form__section-toggle')].slice(1).every(node=>node.getAttribute('aria-expanded')==='true')`,returnByValue:true})).result.value;
  if(!peers)fail('Collapsing an IoT section changed another section');
  await cdp.send('Runtime.evaluate', {expression:`document.querySelector('.join-form__section-toggle').click()`});
  await waitForExpression(cdp, `document.querySelector('.join-form__section-toggle').getAttribute('aria-expanded')==='true'`);
  // 几何验收读取真实渲染后的高度和宽度，长值必须换行且完整留在容器内。
  const metrics = (await cdp.send('Runtime.evaluate', { expression: `Array.from(document.querySelectorAll('.join-form__metric-value')).map(node => ({text:node.innerText,clipped:node.scrollWidth>node.clientWidth+1 || node.scrollHeight>node.clientHeight+1,whiteSpace:getComputedStyle(node).whiteSpace}))`, returnByValue: true })).result.value;
  if (metrics.some(item => item.clipped || item.whiteSpace === 'nowrap') || target.iotControlMode !== 'unlinked' && !metrics.some(item => item.text.includes('周日'))) fail(`Snapshot fields clipped: ${JSON.stringify(metrics)}`);
  return state;
}

async function inspectDeviceScheduleEditor(cdp, target, viewport) {
  if (!target.name.startsWith('device-iot-schedule') && target.name !== 'device-iot-snapshot') return;
  const evaluate = async expression => (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  const capture = async suffix => {
    // UniApp 确认层有入场过渡，必须等稳定绘制后截图，避免把半透明首帧误当成最终视觉。
    await delay(300);
    await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(outputRoot, `${target.name}-${suffix}-${viewport.name}.png`), Buffer.from(shot.data, 'base64'));
  };
  if (target.name === 'device-iot-snapshot') {
    await evaluate(`Array.from(document.querySelectorAll('.join-form__metric')).find(node=>node.innerText.includes('周日')).scrollIntoView({block:'center'})`);
    await delay(200); await capture('full-week');
    return;
  }
  const proxy = `let component=document.querySelector('.mci-device-schedule').__vueParentComponent; while(component && !component.proxy?.preset) component=component.parent; const page=component.proxy;`;
  // 走实际触控命中与事件链，不能直接调用 close() 冒充关闭按钮验收。
  const tap = async selector => {
    const point = await evaluate(`(() => { const node=document.querySelector(${JSON.stringify(selector)}); if(!node) return null; const rect=node.getBoundingClientRect(), x=rect.left+rect.width/2, y=rect.top+rect.height/2; return {x,y,hit:node.contains(document.elementFromPoint(x,y))}; })()`);
    if (!point?.hit) fail(`Schedule button is covered: ${selector}`);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const reopen = async () => {
    const selector = '.device-control-action--week-schedule';
    await waitForSelector(cdp, `${selector}:not([disabled])`);
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await waitForSelector(cdp, '.mci-device-schedule-mask');
  };
  const geometry = await evaluate(`(() => { const root=document.querySelector('.mci-device-schedule'), mask=document.querySelector('.mci-device-schedule-mask'), rect=root.getBoundingClientRect(), footer=root.querySelector('.mci-device-schedule__actions').getBoundingClientRect(), style=getComputedStyle(mask); return {top:rect.top,bottom:rect.bottom,dialogHeight:rect.height,height:innerHeight,header:parseFloat(style.getPropertyValue('--mci-header-height'))||0,position:style.position,footerBottom:footer.bottom,days:root.querySelectorAll('.mci-device-schedule__day').length}; })()`);
  if (geometry.days !== 7 || geometry.top < geometry.header + 23 || geometry.dialogHeight > geometry.height * .71 || geometry.bottom > geometry.height - 23 || geometry.footerBottom > geometry.bottom || geometry.position !== 'fixed') fail(`Schedule dialog geometry: ${JSON.stringify(geometry)}`);
  const buttons = await evaluate(`Array.from(document.querySelectorAll('.mci-device-schedule__actions button, .mci-device-schedule__actions uni-button')).map(button => { const rect=button.getBoundingClientRect(), style=getComputedStyle(button), label=button.querySelector('uni-text,text'), icon=button.querySelector('.mci-device-schedule__action-icon'), textRect=label.getBoundingClientRect(), iconRect=icon.getBoundingClientRect(); return {text:label.textContent,height:rect.height,verticalOffset:Math.abs((textRect.top+textRect.bottom-rect.top-rect.bottom)/2),horizontalOffset:Math.abs((iconRect.left+textRect.right-rect.left-rect.right)/2),clipped:button.scrollWidth>button.clientWidth+1,color:style.color,background:style.backgroundColor}; })`);
  if (buttons.length !== 2 || buttons.some(button => button.height < 39 || button.height > 41 || button.verticalOffset > 1 || button.horizontalOffset > 2 || button.clipped || button.color === button.background)) fail(`Schedule buttons not centered/readable: ${JSON.stringify(buttons)}`);
  await waitForExpression(cdp, `(() => { ${proxy} return !page.state.loading && !page.state.busy; })()`);
  const before = mockRequestLog.length;
  if (target.iotControlMode === 'schedule-calendar') {
    const initial = await evaluate(`document.querySelector('.mci-device-schedule__day-summary').innerText`);
    if (!initial.includes('02-08') || !initial.includes('全天关机')) fail(`本周历史计划显示错误：${initial}`);
    const add = '.mci-device-schedule__add-exception';
    await evaluate(`document.querySelector(${JSON.stringify(add)}).scrollIntoView({block:'center'})`);
    await tap(add);
    await waitForSelector(cdp, '.mci-device-schedule__exception-editor');
    await evaluate(`(() => { ${proxy} page.changeException('Date',{detail:{value:'2027-02-10'}}); page.changeException('Mode',{detail:{value:'1'}}); page.changeException('On',{detail:{value:'10:00'}}); page.changeException('Off',{detail:{value:'16:00'}}); })()`);
    const apply = '.mci-device-schedule__apply-exception';
    await evaluate(`document.querySelector(${JSON.stringify(apply)}).scrollIntoView({block:'center'})`);
    await tap(apply);
    await waitForSelector(cdp, '.mci-device-schedule__exception');
    await capture('exception');
    await tap('.mci-device-schedule__send');
    await waitForSelector(cdp, '.uni-modal');
    await evaluate(`Array.from(document.querySelectorAll('.uni-modal__btn')).find(button=>button.innerText==='确认保存').click()`);
    await waitForExpression(cdp, `document.querySelector('.uni-modal')?.innerText.includes('计划已保存')`);
    const writeActions = mockRequestLog.slice(before).map(item => item.body.Action).filter(action => ['CalendarSave','CalendarStart','SaveDraft','Prepare','Dispatch'].includes(action));
    if (writeActions.join(',') !== 'CalendarSave,CalendarStart') fail(`日期规则请求顺序不正确：${writeActions}`);
    await capture('result');
    return;
  }
  // 输入事件边界由组件单测覆盖；布局夹具选用非默认时间，实际触控填入与重置。
  await evaluate(`(() => { ${proxy} page.changeWorkdayTime('workdayOn',{detail:{value:'09:30'}});page.changeWorkdayTime('workdayOff',{detail:{value:'17:15'}}); })()`);
  await tap('.mci-device-schedule__preset');
  const compact = await evaluate(`Array.from(document.querySelectorAll('.mci-device-schedule__input')).every(node=>node.getBoundingClientRect().height<=35)`);
  if (!compact) fail('Schedule input height is not compact');
  await tap('.mci-device-schedule__reset');
  if (!await evaluate(`(() => { ${proxy} return page.days.every(day=>day.Mode===0&&day.On==='00:00'&&day.Off==='00:00'); })()`)) fail('Reset did not clear all seven draft days');
  await tap('.mci-device-schedule__preset');
  if (target.iotControlMode === 'schedule-locked') {
    if (!await evaluate(`(() => { ${proxy} return !page.editingDisabled && !page.canSend && page.days[0].On==='09:30'; })()`)) fail('Pending result incorrectly blocks draft editing or permits dispatch');
    await capture('pending-editable');
    await tap('.mci-device-schedule__close'); await waitForExpression(cdp, `!document.querySelector('.mci-device-schedule-mask')`);
    await reopen();
    await waitForExpression(cdp, `(() => { ${proxy} return !page.state.loading && !page.state.busy; })()`);
    if (!await evaluate(`(() => { ${proxy} return page.days[0].On==='09:30'; })()`)) fail('Reopening lost pending draft');
    visualIoTControlMode = 'schedule-recovered';
    await tap('.mci-device-schedule__query'); await waitForSelector(cdp, '.uni-modal');
    await evaluate(`Array.from(document.querySelectorAll('.uni-modal__btn')).find(button=>button.innerText==='知道了').click()`);
    await waitForExpression(cdp, `(() => { ${proxy} return page.canSend && page.days[0].On==='09:30'; })()`);
    if (mockRequestLog.slice(before).some(item=>['SaveDraft','Prepare','Dispatch'].includes(item.body.Action))) fail('Pending recovery sent a command');
    await capture('recovered'); await tap('.mci-device-schedule__close');
    await waitForExpression(cdp, `!document.querySelector('.mci-device-schedule-mask')`);
    return;
  }
  await tap('.mci-device-schedule__send');
  await waitForSelector(cdp, '.uni-modal');
  const confirmation = await evaluate(`document.querySelector('.uni-modal').innerText`);
  if (!['周一', '周日', '09:30', '17:15', '全天关机'].every(text => confirmation.includes(text))) fail(`Schedule confirmation incomplete: ${confirmation}`);
  await capture('confirmation');
  if (target.iotControlMode.startsWith('schedule-')) {
    await evaluate(`Array.from(document.querySelectorAll('.uni-modal__btn')).find(button=>button.innerText==='确认下发').click()`);
    const title = target.iotControlMode === 'schedule-success' ? '计划下发成功' : target.iotControlMode === 'schedule-failure' ? '计划下发失败' : '设备已确认，待回读';
    await waitForExpression(cdp, `document.querySelector('.uni-modal')?.innerText.includes(${JSON.stringify(title)})`);
    await capture('result');
    await evaluate(`Array.from(document.querySelectorAll('.uni-modal__btn')).find(button=>button.innerText==='知道了').click()`);
    if (!await evaluate(`document.querySelector('.mci-device-schedule__feedback')?.innerText.includes(${JSON.stringify(title)})`)) fail('Result not retained beside action buttons');
    const actions = mockRequestLog.slice(before).filter(item=>item.body.Action&&item.body.Action!=='Inspect'&&/xjy-device-iot-schedule/.test(item.url+' '+(item.body.ApiEngineKey||''))).map(item=>item.body.Action);
    if (actions.join(',')!=='SaveDraft,Prepare,Dispatch,Status') fail(`Unexpected mock dispatch sequence ${actions}`);
    if (target.iotControlMode === 'schedule-success') visualScheduleReportUpdated = true;
    await tap('.mci-device-schedule__close');
    await waitForExpression(cdp, `!document.querySelector('.mci-device-schedule-mask')`);
    if (target.iotControlMode === 'schedule-success') {
      await waitForExpression(cdp, `[...document.querySelectorAll('.join-form__metric')].some(node => node.innerText.includes('设备周计划') && node.innerText.includes('周一 09:30–17:15'))`);
    }
    return;
  }
  await evaluate(`Array.from(document.querySelectorAll('.uni-modal__btn')).find(button=>button.innerText==='取消').click()`);
  await waitForExpression(cdp, `(() => { const modal=document.querySelector('.uni-modal'); return !modal || getComputedStyle(modal).display==='none' || modal.getBoundingClientRect().height===0 || modal.parentElement.getAttribute('style')?.includes('display: none'); })()`);
  await waitForExpression(cdp, `(() => { ${proxy} return !page.state.busy; })()`);
  const retained = await evaluate(`(() => { ${proxy} return {busy:page.state.busy,days:JSON.parse(JSON.stringify(page.days))}; })()`);
  if (retained.busy || retained.days[0].On !== '09:30' || retained.days[6].Mode !== 0) fail(`Schedule cancellation discarded edits: ${JSON.stringify(retained)}`);
  if (mockRequestLog.slice(before).some(item => /xjy-device-iot-schedule/.test(item.url + ' ' + (item.body.ApiEngineKey || '')) && ['SaveDraft', 'Prepare', 'Dispatch'].includes(item.body.Action))) fail('Schedule confirmation/cancel wrote a plan');
  // 原生滚动体必须能到达周日，标题和底部操作保持在弹窗内；底层详情不得随之滚动。
  const scroll = await evaluate(`(() => { const root=document.querySelector('.mci-device-schedule'), body=root.querySelector('.mci-device-schedule__body'); const scroller=[body,...body.querySelectorAll('*')].find(node=>node.clientHeight>0 && node.scrollHeight>node.clientHeight+1 && /auto|scroll/.test(getComputedStyle(node).overflowY)); if(!scroller) return null; const before=scrollY; root.querySelectorAll('.mci-device-schedule__day')[6].scrollIntoView({block:'nearest'}); const day=root.querySelectorAll('.mci-device-schedule__day')[6].getBoundingClientRect(), rect=body.getBoundingClientRect(); return {moved:scroller.scrollTop>0,pageStable:before===scrollY,reachable:day.bottom<=rect.bottom+1 && day.top>=rect.top-1}; })()`);
  if (!scroll?.moved || !scroll.pageStable || !scroll.reachable) fail(`Schedule internal scroll failed: ${JSON.stringify(scroll)}`);
  await delay(200); await capture('footer');
  await tap('.mci-device-schedule__close');
  await waitForExpression(cdp, `!document.querySelector('.mci-device-schedule-mask')`);
  await reopen();
  const reopened = await evaluate(`(() => { ${proxy} return page.days[0].On; })()`);
  if (reopened !== '09:30') fail('Reopening schedule dialog discarded edits');
}

async function inspectDeviceIoTActions(cdp, target) {
  if (!target.requireDeviceIoTActions) return null;
  await waitForSelector(cdp, '.device-iot-action--link');
  const result = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const root = document.querySelector('.device-iot-actions');
      const buttons = [...root.querySelectorAll('.device-iot-action')].map(button => {
        const rect = button.getBoundingClientRect(), style = getComputedStyle(button);
        return { text: button.innerText, top: rect.top, width: rect.width, height: rect.height,
          color: style.color, background: style.backgroundColor,
          clipped: button.scrollWidth > button.clientWidth + 2 };
      });
      return { buttons, duplicateSelectors: document.querySelectorAll('.section-selector-grid .selector-field, .standalone-related-panel .selector-field').length };
    })()`, returnByValue: true
  });
  const state = result.result.value;
  if (state.buttons.length !== 3 || state.duplicateSelectors !== 0 || Math.max(...state.buttons.map(button => button.top)) - Math.min(...state.buttons.map(button => button.top)) > 1 || state.buttons.some(button => button.height < 30 || button.clipped ||
      button.color === button.background || button.color === 'rgba(0, 0, 0, 0)')) {
    fail(`Device IoT action geometry/color failed: ${JSON.stringify(state)}`);
  }
  return { source: 'local visual fixture', ...state };
}

async function testCustomerContractCollapse(cdp, viewport) {
  const read = async () => (await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const card = document.querySelector('.detail-page .contract-totals');
      const toggle = card?.querySelector('.contract-totals__toggle');
      return { height: card?.getBoundingClientRect().height || 0,
        expanded: toggle?.getAttribute('aria-expanded'),
        label: toggle?.getAttribute('aria-label'),
        values: card?.querySelectorAll('.contract-totals__value').length || 0,
        hint: !!card?.querySelector('.contract-totals__hint') };
    })()`, returnByValue: true
  })).result.value;
  const initial = await read();
  if (initial.expanded !== 'false' || initial.label !== '展开合同金额' || initial.values !== 0 || initial.hint) {
    fail(`Customer contract totals initial collapse failed: ${JSON.stringify(initial)}`);
  }
  await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.detail-page .contract-totals__toggle').click()` });
  await inspectExpandedCustomerContractTotals(cdp);
  const expanded = await read();
  if (expanded.expanded !== 'true' || expanded.label !== '收起合同金额' || !expanded.hint || expanded.height <= initial.height) {
    fail(`Customer contract totals expansion failed: ${JSON.stringify(expanded)}`);
  }
  const expandedShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(outputRoot, `customer-detail-expanded-${viewport.name}.png`), Buffer.from(expandedShot.data, 'base64'));
  await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.detail-page .contract-totals__toggle').click()` });
  await waitForExpression(cdp, `document.querySelector('.detail-page .contract-totals__toggle')?.getAttribute('aria-expanded') === 'false'`);
  const collapsed = await read();
  if (collapsed.label !== '展开合同金额' || collapsed.values !== 0 || collapsed.hint || collapsed.height >= expanded.height) {
    fail(`Customer contract totals collapse failed: ${JSON.stringify({ initial, collapsed })}`);
  }
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(outputRoot, `customer-detail-collapsed-${viewport.name}.png`), Buffer.from(shot.data, 'base64'));
  await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.detail-page .contract-totals__toggle').click()` });
  await waitForExpression(cdp, `document.querySelectorAll('.detail-page .contract-totals__value').length === 5`);
  const restored = await read();
  if (restored.expanded !== 'true' || restored.label !== '收起合同金额' || !restored.hint) {
    fail(`Customer contract totals re-expansion failed: ${JSON.stringify(restored)}`);
  }
  const selectTab = async (label) => {
    const result = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const tab = [...document.querySelectorAll('.detail-page .related-tabs__item')]
          .find(item => item.querySelector('.related-tabs__label')?.innerText === ${JSON.stringify(label)});
        if (!tab) return false;
        tab.click();
        return true;
      })()`, returnByValue: true
    });
    if (!result.result.value) fail(`Customer detail tab was not found: ${label}`);
  };
  const assertRelatedContentVisible = async () => {
    const inspect = `(() => {
      const panel = document.querySelector('.detail-page .related-tab-panel');
      const list = panel?.querySelector('.related-business-list');
      const body = list?.querySelector('.related-list-body');
      const content = body?.querySelector('.related-data-list, .related-empty');
      const actions = document.querySelector('.detail-page .bottom-actions');
      if (!panel || !list || !body || !content) return { ok: false, missingContent: true, text: panel?.innerText };
      const panelRect = panel.getBoundingClientRect(), listRect = list.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect(), contentRect = content.getBoundingClientRect();
      const bottom = actions?.getBoundingClientRect().top || window.innerHeight;
      return { ok: panelRect.height >= 120 && listRect.height >= 120 && bodyRect.height > 40 &&
        bodyRect.bottom <= bottom + 2 && contentRect.top < bodyRect.bottom &&
        contentRect.bottom > bodyRect.top && content.innerText.trim().length > 0 &&
        !content.innerText.includes('重新加载'),
        tab: document.querySelector('.detail-page .related-tabs__item--active')?.innerText,
        panel: panelRect.toJSON(), list: listRect.toJSON(), body: bodyRect.toJSON(),
        content: contentRect.toJSON(), bottom, text: content.innerText };
    })()`;
    try {
      await waitForExpression(cdp, `(${inspect}).ok`);
    } catch (error) {
      const state = await cdp.send('Runtime.evaluate', { expression: inspect, returnByValue: true });
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(path.join(outputRoot, `customer-tab-failure-${viewport.name}.png`), Buffer.from(shot.data, 'base64'));
      fail(`Customer related tab is blank or clipped: ${JSON.stringify(state.result.value)}`);
    }
  };
  for (const label of ['联系人', '跟进记录', '需求方案', '订单列表', '设备列表']) {
    await selectTab(label);
    await waitForExpression(cdp, `document.querySelector('.detail-page .related-tabs__item--active')?.innerText === ${JSON.stringify(label)} && !document.querySelector('.detail-page .contract-totals')`);
    await assertRelatedContentVisible();
    if (label === '联系人') {
      await delay(250);
      const otherTabShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(path.join(outputRoot, `customer-detail-contacts-${viewport.name}.png`), Buffer.from(otherTabShot.data, 'base64'));
    }
  }
  // 切换期间不等待关联请求完成，覆盖旧组件卸载和新 Tab 首帧布局的竞争。
  for (let round = 0; round < 3; round += 1) {
    for (const label of ['基本信息', '订单列表', '需求方案', '联系人', '设备列表']) await selectTab(label);
    await assertRelatedContentVisible();
  }
  console.log(`PASS customer-related-tab-content ${viewport.name} -> five visible tabs and 15 rapid switches`);
  await selectTab('订单列表');
  await assertRelatedContentVisible();
  relatedListFailureOnce = true;
  try {
    await cdp.send('Runtime.evaluate', {
      expression: `(async () => {
        let component = document.querySelector('.detail-page .related-business-list').__vueParentComponent;
        while (component && component.type?.name !== 'MciBusinessRelatedList') component = component.parent;
        if (!component) throw new Error('Related list component not found');
        await component.proxy.refreshData();
      })()`, awaitPromise: true, returnByValue: true
    });
    if (relatedListFailureOnce) fail('Related-list failure fixture did not intercept a request');
    await waitForExpression(cdp, `document.querySelector('.related-load-error')?.innerText.includes('订单列表暂时无法加载')`);
    const errorShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(outputRoot, `customer-detail-error-${viewport.name}.png`), Buffer.from(errorShot.data, 'base64'));
    await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.related-load-error button').click()` });
    await waitForExpression(cdp, `!document.querySelector('.related-load-error') && document.querySelectorAll('.related-data-list .data-card').length > 0`);
    await assertRelatedContentVisible();
  } finally {
    relatedListFailureOnce = false;
  }
  // 单独注入页面兜底状态，检查子组件被移除后提示仍可见，点击后真实重建列表。
  await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      let component = document.querySelector('.detail-page').__vueParentComponent;
      while (component && typeof component.proxy?.failRelatedTab !== 'function') component = component.parent;
      if (!component) throw new Error('Related recovery page not found');
      component.proxy.failRelatedTab(component.proxy.standaloneChildTab.key, '关联内容显示失败，请重新加载');
    })()`
  });
  await waitForExpression(cdp, `document.querySelector('.related-tab-failure')?.getBoundingClientRect().height >= 120 && !document.querySelector('.detail-page .related-business-list')`);
  const fallbackShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(outputRoot, `customer-detail-recovery-${viewport.name}.png`), Buffer.from(fallbackShot.data, 'base64'));
  await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.related-tab-failure button').click()` });
  await assertRelatedContentVisible();
  console.log(`PASS customer-related-tab-recovery ${viewport.name} -> API error prompt/retry and page fallback/remount`);
  await selectTab('基本信息');
  await waitForExpression(cdp, `document.querySelector('.detail-page .related-tabs__item--active')?.innerText === '基本信息' && document.querySelector('.detail-page .contract-totals__toggle')?.getAttribute('aria-expanded') === 'false'`);
  console.log(`PASS customer-contract-tabs ${viewport.name} -> basic visible, five other tabs hidden, basic restored`);
}

async function testDirectoryCardRefresh(cdp) {
  const refresh = async () => {
    const state = await cdp.send('Runtime.evaluate', {
      expression: `(async () => {
        let component = document.querySelector('.list-page').__vueParentComponent;
        while (component && !(component.proxy && typeof component.proxy.refresh === 'function')) component = component.parent;
        if (!component || !component.proxy) return { found: false };
        await component.proxy.refresh();
        await new Promise(resolve => requestAnimationFrame(resolve));
        return { found: true, refreshing: component.proxy.refreshing, loading: component.proxy.loading };
      })()`, awaitPromise: true, returnByValue: true
    });
    if (!state.result.value?.found || state.result.value.refreshing || state.result.value.loading) fail('Directory refresh did not finish');
  };
  const initial = await cdp.send('Runtime.evaluate', { expression: `Array.from(document.querySelectorAll('.data-card .field-label'), e => e.innerText)`, returnByValue: true });
  if (JSON.stringify(initial.result.value) !== JSON.stringify(['登录账号', '手机号', '性别', '部门名称', '角色', '所属组织机构'])) fail(`Directory field order drifted: ${JSON.stringify(initial.result.value)}`);
  directoryCardRevision = 2;
  await refresh();
  await waitForExpression(cdp, `document.querySelector('.card-title')?.innerText === '13900001234' && document.querySelector('.data-tag')?.innerText === '销售'`);
  const changed = await cdp.send('Runtime.evaluate', { expression: `Array.from(document.querySelectorAll('.data-card .field-label'), e => e.innerText)`, returnByValue: true });
  if (JSON.stringify(changed.result.value) !== JSON.stringify(['姓名', '性别'])) fail('Directory refresh retained the previous fields');
  // 列表 refresh 不阻塞异步时间统计；先等待上一轮合法的统计请求结束。
  await delay(700);
  directoryCardRevision = 3;
  const listRequestsBefore = mockRequestLog.filter(item => /get-sysuser-list/i.test(item.url) && item.body._PageIndex).length;
  await refresh();
  await waitForExpression(cdp, `document.querySelector('.metadata-error')?.innerText.includes('当前账号无权查看通讯录') && !document.querySelector('.data-card')`);
  const listRequestsAfter = mockRequestLog.filter(item => /get-sysuser-list/i.test(item.url) && item.body._PageIndex).length;
  if (listRequestsBefore !== listRequestsAfter) fail('Denied directory metadata still queried personnel');
  directoryCardRevision = 1;
  console.log('PASS directory-card-refresh -> new title/columns/tags, then authorization failure clears old cards without a personnel request.');
}

async function testDirectoryFilters(cdp, viewport) {
  const evaluate = async expression => (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  const pageProxy = `let component = document.querySelector('.list-page').__vueParentComponent; while (component && !component.proxy?.openAdvancedFilters) component = component.parent; const page = component.proxy;`;
  const capture = async name => {
    await delay(220);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(outputRoot, `${name}-${viewport.name}.png`), Buffer.from(shot.data, 'base64'));
  };
  const labels = await evaluate(`Array.from(document.querySelectorAll('.status-item'), e => e.innerText)`);
  if (JSON.stringify(labels) !== JSON.stringify(['全部状态', '启用', '禁用'])) fail(`Directory status labels: ${JSON.stringify(labels)}`);
  await evaluate(`Array.from(document.querySelectorAll('.status-item')).find(e => e.innerText === '禁用').click()`);
  await waitForExpression(cdp, `document.querySelector('.card-title')?.innerText === '禁用测试人员' && document.querySelector('.status-chip')?.innerText === '禁用'`);
  const request = mockRequestLog.filter(item => /get-sysuser-list/i.test(item.url) && item.body._PageIndex && item.body._Where?.some(w => w.Name === 'State' && String(w.Value) === '0')).at(-1);
  const currentStatus = await evaluate(`(() => { ${pageProxy} return { selected: page.status, states: page.rows.map(row => row.State) }; })()`);
  if (!request || String(currentStatus.selected) !== '0' || currentStatus.states.some(state => state !== 0)) fail('Disabled status lost its query value or returned enabled personnel');
  await capture('directory-disabled');
  await evaluate(`Array.from(document.querySelectorAll('.status-item')).find(e => e.innerText === '全部状态').click()`);
  await waitForExpression(cdp, `document.querySelector('.card-title')?.innerText === '张服务'`);
  await evaluate(`(() => { ${pageProxy} page.openAdvancedFilters(); })()`);
  for (const label of ['所属组织机构', '兼职组织机构']) {
    await evaluate(`Array.from(document.querySelectorAll('.filter-field')).find(e => e.querySelector('.filter-field__head')?.innerText === ${JSON.stringify(label)}).querySelector('.native-select__trigger').click()`);
    await waitForExpression(cdp, `document.querySelectorAll('.native-select__popover .native-select__option.multiple').length === 2`);
    await evaluate(`document.querySelectorAll('.native-select__popover .native-select__option')[0].click()`);
    await evaluate(`document.querySelectorAll('.native-select__popover .native-select__option')[1].click()`);
    await waitForExpression(cdp, `document.querySelectorAll('.native-select__popover .native-select__checkbox.checked').length === 2`);
    await evaluate(`document.querySelector('.native-select__backdrop').click()`);
  }
  await waitForExpression(cdp, `document.querySelectorAll('.filter-sheet .selected-tag').length === 4`);
  await capture('directory-organizations');
  await evaluate(`(() => { ${pageProxy} page.applyAdvancedFilters(); })()`);
  await waitForExpression(cdp, `!document.querySelector('.filter-sheet') && !document.querySelector('.skeleton-card')`);
  const selected = await evaluate(`(() => { ${pageProxy} return page.buildFilterWhere(); })()`);
  if (!selected.some(item => item.Name === 'DeptId' && item.Type === 'In' && item.Value.length === 2) || selected.filter(item => item.Name === 'DeptIds').length < 2) fail(`Organization request was not multiple: ${JSON.stringify(selected)}`);
  await evaluate(`(async () => { ${pageProxy} page.filterValues = {}; await page.loadData(true, true); })()`);
  console.log(`PASS directory-filters ${viewport.name} -> status labels, disabled request/cards, two organization multiselect controls and grouped query.`);
}

async function testHomeHeaderRecovery(cdp, viewport) {
  const apply = async capsuleRight => {
    await cdp.send('Runtime.evaluate', { expression: `(async () => {
      globalThis.__XJY_VISUAL_SAFE_AREA__ = ${JSON.stringify({ ...viewport.safe, statusBarHeight: viewport.safe.top, windowWidth: viewport.width, windowHeight: viewport.height, capsuleTop: viewport.safe.top + 4, capsuleHeight: 32 })};
      globalThis.__XJY_VISUAL_SAFE_AREA__.capsuleRight = ${capsuleRight};
      let component = document.querySelector('.home-page').__vueParentComponent;
      while (component && !component.proxy?.refreshSafeArea) component = component.parent;
      component.proxy.refreshSafeArea();
      await new Promise(resolve => requestAnimationFrame(resolve));
    })()`, awaitPromise: true });
  };
  const measure = async () => (await cdp.send('Runtime.evaluate', { expression: `(() => {
    const logo = document.querySelector('.brand-logo').getBoundingClientRect();
    const name = document.querySelector('.brand-name'); const style = getComputedStyle(name);
    const copy = document.querySelector('.brand-copy').getBoundingClientRect();
    const actions = document.querySelector('.topbar-actions').getBoundingClientRect();
    const topbar = document.querySelector('.topbar').getBoundingClientRect();
    const rootStyle = getComputedStyle(document.querySelector('.home-page'));
    const capsuleTop = parseFloat(rootStyle.getPropertyValue('--mci-capsule-top')) || 0;
    const capsuleHeight = parseFloat(rootStyle.getPropertyValue('--mci-capsule-height')) || 0;
    const capsuleRight = parseFloat(rootStyle.getPropertyValue('--mci-capsule-right')) || 0;
    return { logo: logo.toJSON(), nameHeight: name.getBoundingClientRect().height, lineHeight: parseFloat(style.lineHeight),
      nameWidth: name.getBoundingClientRect().width, nameClipped: name.scrollWidth > name.clientWidth + 1,
      whiteSpace: style.whiteSpace, copyRight: copy.right, actionsLeft: actions.left, actionsRight: actions.right,
      capsuleCenter: capsuleTop + capsuleHeight / 2, capsuleRight,
      topbarRight: topbar.right, viewportWidth: innerWidth };
  })()`, returnByValue: true })).result.value;
  for (const [stage, footprint] of [['transient', Math.min(240, viewport.width - 60)], ['recovered', Number(viewport.safe.capsuleRight || 96)]]) {
    await apply(footprint);
    const dimensions = await measure();
    if (Math.abs(dimensions.logo.width - dimensions.logo.height) > 1 || dimensions.logo.width < viewport.width * 74 / 750 - 1 ||
      dimensions.nameHeight > dimensions.lineHeight + 1 || dimensions.copyRight > dimensions.actionsLeft + 1 || dimensions.topbarRight > viewport.width + 1) {
      fail(`Home header compressed at ${stage}: ${JSON.stringify(dimensions)}`);
    }
    if (dimensions.nameClipped || Math.abs(dimensions.logo.y + dimensions.logo.height / 2 - dimensions.capsuleCenter) > 8 ||
      dimensions.actionsRight > viewport.width - dimensions.capsuleRight + 1 || dimensions.capsuleRight > 160) {
      fail(`Home header must share one row with the capsule: ${JSON.stringify(dimensions)}`);
    }
  }
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(outputRoot, `home-header-recovered-${viewport.name}.png`), Buffer.from(shot.data, 'base64'));
  await cdp.send('Runtime.evaluate', { expression: `delete globalThis.__XJY_VISUAL_SAFE_AREA__` });
  console.log(`PASS home-header-recovery ${viewport.name} -> transient capsule measurement, reactive refresh, square logo and one-line brand.`);
}

async function inspectLayout(cdp, target, viewport) {
  const result = await cdp.send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const required = ${JSON.stringify(target.required)};
      const forbiddenSelectors = ${JSON.stringify(target.forbiddenSelectors || [])};
      const expectedSafe = ${JSON.stringify(viewport.safe || {})};
      const missing = required.filter((selector) => !document.querySelector(selector));
      const presentForbiddenSelectors = forbiddenSelectors.filter((selector) => document.querySelector(selector));
      const invisible = required.filter((selector) => {
        const element = document.querySelector(selector);
        if (!element) return false;
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width < 2 || rect.height < 2 || style.display === 'none' || style.visibility === 'hidden';
      });
      const root = document.querySelector(${JSON.stringify(target.selectorAfterClick || target.selector)});
      const rootRect = root ? root.getBoundingClientRect() : null;
      const bodyText = (document.body.innerText || '').trim();
      const globalForbiddenText = ['[object Object]', '["浙江省"', '"CreateTime":', '<p>', '</p>'];
      const forbiddenText = ([...globalForbiddenText, ...${JSON.stringify(target.forbiddenText || [])}]).filter((text) => bodyText.includes(text));
      const failedImages = ${JSON.stringify(Boolean(target.requireLoadedImages))} && root
        ? [...root.querySelectorAll('img')].filter((image) => image.src && image.complete && image.naturalWidth === 0).map((image) => image.src)
        : [];
      const visibleTabBar = ${JSON.stringify(Boolean(target.requireHiddenTabBar))}
        ? [...document.querySelectorAll('uni-tabbar, .uni-tabbar, .uni-tabbar-bottom')].some((element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return rect.width > 1 && rect.height > 1 && style.display !== 'none' && style.visibility !== 'hidden';
          })
        : false;
      const composer = ${JSON.stringify(Boolean(target.requireVisibleComposer))} ? document.querySelector('.ai-assistant__composer') : null;
      const composerRect = composer ? composer.getBoundingClientRect() : null;
      const composerClipped = !!composerRect && (composerRect.bottom > innerHeight + 1 || composerRect.top < 0 || composerRect.height < 48);
      const panel = ${JSON.stringify(Boolean(target.requireFullscreenPanel))} ? document.querySelector('.ai-assistant__panel') : null;
      const panelRect = panel ? panel.getBoundingClientRect() : null;
      const fullscreenPanel = !${JSON.stringify(Boolean(target.requireFullscreenPanel))} || !!panelRect &&
        Math.abs(panelRect.left) <= 1 && Math.abs(panelRect.top) <= 1 &&
        Math.abs(panelRect.right - innerWidth) <= 1 && Math.abs(panelRect.bottom - innerHeight) <= 1;
      const heroVideoHost = ${JSON.stringify(Boolean(target.requireHeroVideo))} && root ? root.querySelector('.mci-water-motion__video') : null;
      const heroVideoRect = heroVideoHost ? heroVideoHost.getBoundingClientRect() : null;
      const heroVideoReady = !${JSON.stringify(Boolean(target.requireHeroVideo))} || !!heroVideoRect &&
        heroVideoRect.width > 20 && heroVideoRect.height > 20;
      const horizontalOverflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth;
      const bottom = document.querySelector('.bottom-actions');
      const scroll = document.querySelector('.detail-scroll');
      const bottomRect = bottom ? bottom.getBoundingClientRect() : null;
      const scrollRect = scroll ? scroll.getBoundingClientRect() : null;
      // Only viewport-bound child tabs must end above the action bar; normal detail pages scroll behind it with bottom spacing.
      const bottomOverlap = bottomRect && scrollRect && document.querySelector('.detail-page--standalone-list') ? Math.max(0, scrollRect.bottom - bottomRect.top) : 0;
      const rootStyle = root ? getComputedStyle(root) : null;
      const safe = {
        top: rootStyle ? parseFloat(rootStyle.getPropertyValue('--mci-safe-top')) || 0 : 0,
        bottom: rootStyle ? parseFloat(rootStyle.getPropertyValue('--mci-safe-bottom')) || 0 : 0,
        left: rootStyle ? parseFloat(rootStyle.getPropertyValue('--mci-safe-left')) || 0 : 0,
        right: rootStyle ? parseFloat(rootStyle.getPropertyValue('--mci-safe-right')) || 0 : 0,
        capsuleRight: rootStyle ? parseFloat(rootStyle.getPropertyValue('--mci-capsule-right')) || 0 : 0
      };
      const safeMatches = ${JSON.stringify(Boolean(target.ignoreSafeArea))} || ['top', 'bottom', 'left', 'right', 'capsuleRight'].every((key) =>
        Math.abs(Number(safe[key] || 0) - Number(expectedSafe[key] || 0)) <= 1
      );
      const header = document.querySelector('.home-header, .profile-hero, .search-header, .news-header, .msg-header, .page-header, .page-nav, .catalog-header, .camera-nav, .login-nav');
      const headerPaddingTop = header ? parseFloat(getComputedStyle(header).paddingTop) || 0 : 0;
      const safeTopApplied = !header || Number(expectedSafe.top || 0) === 0 || headerPaddingTop + 1 >= Number(expectedSafe.top || 0);
      const fixedBottom = document.querySelector('.bottom-actions, .bottom-bar, .submit-bar, .camera-controls, .chat-input-area, .popup-footer');
      const fixedBottomPadding = fixedBottom ? parseFloat(getComputedStyle(fixedBottom).paddingBottom) || 0 : 0;
      const safeBottomApplied = !fixedBottom || Number(expectedSafe.bottom || 0) === 0 || fixedBottomPadding + 1 >= Number(expectedSafe.bottom || 0);
      const expectedTextMissing = ${JSON.stringify(target.expectedText || [])}.filter((text) => !bodyText.includes(text));
      const titles = [...document.querySelectorAll('.mci-page-shell__title, .nav-title')];
      const clippedTitles = titles.filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => ({ text: element.innerText, width: element.clientWidth, scrollWidth: element.scrollWidth }));
      const capsuleRect = {
        left: innerWidth - Number(expectedSafe.capsuleRight || 0),
        right: innerWidth,
        top: Number(expectedSafe.capsuleTop || 0),
        bottom: Number(expectedSafe.capsuleTop || 0) + Number(expectedSafe.capsuleHeight || 0)
      };
      const capsuleTargets = [...document.querySelectorAll('.ai-assistant__identity, .ai-assistant__header-actions .ai-assistant__icon-button, .ai-assistant__drawer-close, .home-page .brand, .home-page .topbar-actions .icon-button')];
      const requireCapsuleAvoidance = ${JSON.stringify(Boolean(target.requireCapsuleAvoidance))};
      const collidingCapsuleTargets = !requireCapsuleAvoidance ? [] : capsuleTargets.filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.right > capsuleRect.left && rect.left < capsuleRect.right && rect.bottom > capsuleRect.top && rect.top < capsuleRect.bottom;
      });
      return {
        ok: Boolean(root) && missing.length === 0 && presentForbiddenSelectors.length === 0 && invisible.length === 0 && forbiddenText.length === 0 && failedImages.length === 0 && expectedTextMissing.length === 0 && clippedTitles.length === 0 && collidingCapsuleTargets.length === 0 && horizontalOverflow <= 2 && bottomOverlap <= 2 && safeMatches && safeTopApplied && safeBottomApplied && !visibleTabBar && !composerClipped && fullscreenPanel && heroVideoReady,
        missing, presentForbiddenSelectors, invisible, forbiddenText, failedImages, expectedTextMissing, clippedTitles, horizontalOverflow, bottomOverlap, visibleTabBar, composerClipped,
        fullscreenPanel, panelRect, heroVideoReady, heroVideoRect, capsuleRect,
        capsuleCollisions: collidingCapsuleTargets.map((element) => ({ className: element.className, rect: element.getBoundingClientRect().toJSON() })),
        safe, expectedSafe, safeMatches, safeTopApplied, safeBottomApplied, headerPaddingTop, fixedBottomPadding,
        viewport: { width: window.innerWidth, height: window.innerHeight }, rootRect,
        bodyTextLength: bodyText.length
      };
    })()`
  });
  return result.result.value;
}

async function verifyHeroVideo(cdp, target) {
  if (!target.requireHeroVideo) return null;
  const readFrame = async () => {
    const result = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const scope = document.querySelector(${JSON.stringify(target.selector)});
        const host = scope && scope.querySelector('.mci-water-motion__video');
        const video = host && (host.matches('video') ? host : host.querySelector('video'));
        if (!host) return null;
        const rect = host.getBoundingClientRect();
        return {
          src: String((video && video.currentSrc) || host.getAttribute('src') || ''),
          currentTime: Number((video && video.currentTime) || 0),
          paused: video ? Boolean(video.paused) : null,
          readyState: Number((video && video.readyState) || 0),
          width: rect.width,
          height: rect.height
        };
      })()`,
      returnByValue: true
    });
    return result.result.value;
  };
  const before = await readFrame();
  await delay(520);
  const after = await readFrame();
  const expectedSource = 'jifuli-water-ripples-360x640.mp4';
  if (!before || !after || !after.src.includes(expectedSource) || after.width < 20 || after.height < 20) {
    fail(`Hero water video is unavailable for ${target.name}: ${JSON.stringify({ before, after })}`);
  }
  if (after.readyState >= 2 && after.paused === false && after.currentTime <= before.currentTime) {
    fail(`Hero water video is not advancing for ${target.name}: ${JSON.stringify({ before, after })}`);
  }
  return { before, after };
}

async function testOrderRenewalFlow(cdp, viewport, options = {}) {
  const start = mockRequestLog.length;
  const helpers = `
    function proxy(node, predicate) { let item = node && node.__vueParentComponent; while (item) { if (item.proxy && predicate(item.proxy)) return item.proxy; item = item.parent; } return null; }
    function page() { return proxy([...document.querySelectorAll('.native-form-page')].at(-1), item => typeof item.tenantFormContext === 'function'); }
    function related(name) { for (const node of [...document.querySelectorAll('.related-business-list')].reverse()) { const item = proxy(node, candidate => candidate.field && candidate.field.Name === name && typeof candidate.openAdd === 'function'); if (item) return item; } return null; }
    function field(name) { const current = page(); if (!current) return null; for (const node of current.$el.querySelectorAll('.native-control')) { const item = proxy(node, candidate => candidate.field && candidate.field.Name === name && typeof candidate.changeDate === 'function'); if (item) return item; } return null; }
  `;
  const evaluate = async body => {
    const result = await cdp.send('Runtime.evaluate', { expression: `(async () => { ${helpers} ${body} })()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) fail(`续签本地流程脚本失败：${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
    return result.result.value;
  };
  const wait = body => waitForExpression(cdp, `(() => { ${helpers} return ${body}; })()`);
  const capture = async suffix => {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const screenshotPath = path.join(outputRoot, `order-renewal-${suffix}-${viewport.name}.png`);
    fs.writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'));
    return screenshotPath;
  };

  await wait(`related('XiangguanDD')?.canAdd === true`);
  if (options.save) await evaluate(`const source=related('XiangguanDD'); window.__renewalSourceRelated=source; window.__renewalRefreshTrace=[];
    const refresh=source.refreshData; source.refreshData=function(...args){window.__renewalRefreshTrace.push({disposed:this.componentDisposed,relation:this.relationValue,table:this.config?.table,parentId:this.parentId,time:Date.now()}); return refresh.apply(this,args);};`);
  await evaluate(`const control = related('XiangguanDD').$el.querySelector('.preview-action--add'); if (!control) throw new Error('相关订单新增按钮不存在'); control.click();`);
  await wait(`page()?.tableName === 'Diy_Dingdan' && page()?.mode === 'Add' && page()?.tenantFormState.orderDraftReady === true && !page()?.error`);
  const initial = await evaluate(`const current = page(); const names = ['HetongKSSJ','HetongJSSJ','FuwuKSSJ','FuwuJSSJ']; return { table:current.tableName, mode:current.mode, id:current.draftRowId, source:current.form.XQDingdanID, dates:names.map(name => { const control=field(name); return { name, editable:Boolean(control && !control.readonly && control.$el.querySelector('uni-picker')), value:current.form[name] }; }) };`);
  if (initial.table !== 'Diy_Dingdan' || initial.mode !== 'Add' || initial.source !== renewalSourceOrder.Id || initial.dates.some(item => !item.editable)) {
    fail(`续签未打开真实可编辑完整合同：${JSON.stringify(initial)}`);
  }
  // 通过实际原生字段的日期回调发出更新事件，覆盖页面联动，不能只改页面数据伪装可编辑。
  await evaluate(`for (const [name,value] of [['HetongKSSJ','2027-08-03'],['HetongJSSJ','2028-08-02'],['FuwuKSSJ','2027-08-03'],['FuwuJSSJ','2028-08-02']]) { field(name).changeDate({detail:{value}}); await page().$nextTick(); } field('FuwuKSSJ').$el.scrollIntoView({block:'center'});`);
  const datesScreenshot = await capture('dates-editable');
  await wait(`related('ShangpinSZ')?.rows?.length === 1`);
  await evaluate(`const card=related('ShangpinSZ').$el.querySelector('.data-card'); if(!card)throw new Error('继承商品卡片不存在'); card.click();`);
  await wait(`page()?.tableName === 'Diy_DingdanSP' && page()?.mode === 'View' && !page()?.loading && !page()?.error`);
  const product = await evaluate(`return { id:page().form.Id, source:page().form.RenewalSourceSPID, scope:page().form.RenewalChargeMode, hardware:page().form.ShebeiSJDJ };`);
  if (!product.id || product.id === renewalSourceProduct.Id || product.source !== renewalSourceProduct.Id || product.scope !== 'Service' || Number(product.hardware) !== 0) fail(`商品未按续签复制：${JSON.stringify(product)}`);
  await evaluate(`page().$el.querySelector('.edit-command').click();`);
  await wait(`page()?.tableName === 'Diy_DingdanSP' && page()?.mode === 'Edit' && !page()?.loading && !page()?.error`);
  await evaluate(`const control=field('LvxinSJDJ'); if(!control || control.readonly)throw new Error('续签滤芯费用不可编辑'); const input=control.$el.querySelector('input'); if(!input)throw new Error('滤芯费用输入框不存在'); input.value='380'; input.dispatchEvent(new Event('input',{bubbles:true})); await page().$nextTick(); page().$el.querySelector('.form-actions__primary').click();`);
  await wait(`page()?.tableName === 'Diy_DingdanSP' && page()?.mode === 'View' && Number(page()?.form.LvxinSJDJ) === 380 && !page()?.loading`);
  await wait(`related('AnzhuangWZ')?.rows?.length === 1`);
  await evaluate(`const card=related('AnzhuangWZ').$el.querySelector('.data-card'); if(!card)throw new Error('继承安装位置卡片不存在'); card.click();`);
  await wait(`page()?.tableName === 'diy_shebeiwz' && page()?.mode === 'View' && !page()?.loading && !page()?.error`);
  const position = await evaluate(`return { id:page().form.Id, source:page().form.SourcePositionID, device:page().form.ReuseKehuSBID, number:page().form.ShangpinBH, iot:page().form.IoTDeviceId };`);
  if (!position.id || position.id === renewalSourcePosition.Id || position.source !== renewalSourcePosition.Id || position.device !== 'device-001' || position.number !== renewalSourcePosition.ShangpinBH || position.iot !== 'iot-001') fail(`沿用设备身份或IoT绑定不一致：${JSON.stringify(position)}`);
  await evaluate(`page().$el.querySelector('.edit-command').click();`);
  await wait(`page()?.tableName === 'diy_shebeiwz' && page()?.mode === 'Edit' && !page()?.loading && !page()?.error`);
  await evaluate(`const control=field('AnzhuangWZ'); if(!control || control.readonly)throw new Error('续签安装位置不可编辑'); const input=control.$el.querySelector('input'); input.value='教学楼一层饮水间（续签微调）'; input.dispatchEvent(new Event('input',{bubbles:true})); await page().$nextTick(); page().$el.querySelector('.form-actions__primary').click();`);
  await wait(`page()?.tableName === 'diy_shebeiwz' && page()?.mode === 'View' && page()?.form.AnzhuangWZ === '教学楼一层饮水间（续签微调）' && !page()?.loading`);
  await delay(1600);
  const positionScreenshot = await capture('position-inherited');
  await evaluate(`for(let index=0;index<4;index++){const current=page();if(current?.tableName==='Diy_Dingdan')return true;current.goBack();await new Promise(resolve=>setTimeout(resolve,350));}throw new Error('未返回续签合同录入页');`);
  await wait(`page()?.tableName === 'Diy_Dingdan' && page()?.mode === 'Add' && !page()?.loading`);
  const final = await evaluate(`const current=page();return { start:current.form.HetongKSSJ,end:current.form.HetongJSSJ,serviceStart:current.form.FuwuKSSJ,serviceEnd:current.form.FuwuJSSJ };`);
  if (final.start !== '2027-08-03' || final.end !== '2028-08-02' || final.serviceStart !== final.start || final.serviceEnd !== final.end) fail(`返回明细后丢失合同日期微调：${JSON.stringify(final)}`);
  const saves = mockRequestLog.slice(start).filter(item => item.body.Action === 'DraftSave').map(item => item.body);
  if (!saves.some(item => String(item.TableName).toLowerCase() === 'diy_dingdansp') || !saves.some(item => item.TableName === 'diy_shebeiwz')) fail('商品或点位微调未通过草稿服务保存');
  if (mockRequestLog.slice(start).some(item => /iot.*bind|bind.*iot/i.test(item.url))) fail('续签微调错误触发真实IoT绑定接口');
  const result = { source: 'local isolated API fixture', orderId: initial.id, product, position, dates: final,
    datesScreenshot, positionScreenshot, draftSaves: saves.length };
  if (!options.save) return result;

  const sourceRowsBeforeSave = await evaluate(`return related('XiangguanDD')?.rows?.length || 0;`);
  if (sourceRowsBeforeSave !== 0 || visualRenewalRelations.size !== 0) fail('续签保存前关系夹具应为空');
  const saveStart = mockRequestLog.length;
  await evaluate(`const current=page(); const channel=current.getOpenerEventChannel?.(); const source=window.__renewalSourceRelated;
    window.__renewalSaveContext={channelOwnKeys:channel ? Object.getOwnPropertyNames(channel) : [],
      eventKeys:channel ? Object.fromEntries(Object.getOwnPropertyNames(channel).filter(key=>channel[key] && typeof channel[key]==='object').map(key=>[key,Object.keys(channel[key])])) : {},
      source:source ? {disposed:source.componentDisposed,relation:source.relationValue,table:source.config?.table,parentId:source.parentId,uid:source.$?.uid} : null};`);
  await evaluate(`const button=page().$el.querySelector('.form-actions__primary'); if(!button)throw new Error('合同保存按钮不存在'); button.click();`);
  // 保存必须走完整原生表单、真实保存事件和自动返回；不手动刷新原详情，也不伪造 data-changed。
  try {
    await wait(`!document.querySelector('.native-form-page') && location.hash.includes('/pages/business/detail') && related('XiangguanDD')?.rows?.some(row=>row.XQDingdanID === ${JSON.stringify(initial.id)})`);
  } catch (error) {
    // 失败证据只包含本地隔离夹具，保留提交参数和页面状态以区分表单校验、保存协议与刷新失败。
    const pageState = await evaluate(`const current=page(); return { hash:location.hash, nativeFormCount:document.querySelectorAll('.native-form-page').length,
      current:current ? { table:current.tableName, mode:current.mode, rowId:current.rowId, draftRowId:current.draftRowId,
        error:current.error, saving:current.saving, form:current.form, tenantState:current.tenantFormState,
        fields:(current.definition?.fields || []).map(item=>({Name:item.Name,NotEmpty:item.NotEmpty,Readonly:item.Readonly,editable:item.editable,component:item.component})) } : null,
      related:[...document.querySelectorAll('.related-business-list')].map(node=>{const item=proxy(node,candidate=>candidate.field && typeof candidate.openAdd==='function');return item ? {name:item.field.Name,parentId:item.parentId,rows:item.rows,error:item.error,loading:item.loading,text:node.innerText} : null;}),
      originalSource:(()=>{const source=window.__renewalSourceRelated; const live=related('XiangguanDD'); return source ? {disposed:source.componentDisposed,relation:source.relationValue,
        table:source.config?.table,parentId:source.parentId,uid:source.$?.uid,liveUid:live?.$?.uid,isCurrent:source===live,
        rows:source.rows?.map(row=>({...row})),error:source.error,loading:source.loading} : null;})(),
      saveContext:window.__renewalSaveContext,refreshTrace:window.__renewalRefreshTrace,
      toasts:[...document.querySelectorAll('uni-toast,.uni-toast,.uni-modal')].map(node=>node.innerText), bodyText:document.body.innerText.slice(-6000) };`);
    fs.writeFileSync(path.join(outputRoot, 'renewal-save-debug.json'), JSON.stringify({ viewport:viewport.name, error:error.message,
      pageState, requests:mockRequestLog.slice(saveStart), orders:[...visualRenewalOrders.values()],
      relations:[...visualRenewalRelations.values()], drafts:[...visualOrderDrafts.values()] }, null, 2));
    await capture('save-failed');
    throw error;
  }
  const saved = visualRenewalOrders.get(initial.id);
  const parentRelation = await evaluate(`const current=related('XiangguanDD'); current.$el.scrollIntoView({block:'center'}); return { parentId:current.parentId, rows:current.rows.map(row=>({Id:row.Id,XQDingdanID:row.XQDingdanID,ParentDingdanID:row.ParentDingdanID})), text:current.$el.innerText };`);
  const formalSaves = mockRequestLog.slice(saveStart).filter(item => /\/formengine\/addformdata/i.test(item.url) && String(item.table).toLowerCase() === 'diy_dingdan');
  const relationReads = mockRequestLog.slice(saveStart).filter(item => String(item.table).toLowerCase() === 'diy_dingdanxq_relation' &&
    /gettabledata|platform-module-data/i.test(item.url));
  if (formalSaves.length !== 1 || !saved || saved.HetongKSSJ !== final.start || saved.HetongJSSJ !== final.end ||
    visualOrderDrafts.get(initial.id)?.Status !== 'Committed') fail(`续签主合同未正确提交：${JSON.stringify({ saved, saves: formalSaves.length })}`);
  if (parentRelation.parentId !== renewalSourceOrder.Id || parentRelation.rows.length !== 1 ||
    parentRelation.rows[0].XQDingdanID !== initial.id || !parentRelation.text.includes(saved.DingdanBH) || !relationReads.length) {
    fail(`保存返回后原订单相关列表未从服务端刷新：${JSON.stringify({ parentRelation, reads: relationReads.length })}`);
  }
  if (mockRequestLog.slice(start).some(item => /iot.*bind|bind.*iot/i.test(`${item.url} ${item.body.ApiEngineKey || ''}`))) fail('续签保存错误触发 IoT 绑定接口');
  await delay(1600);
  return { ...result, committed: true, relatedOrderId: parentRelation.rows[0].XQDingdanID,
    orderNumber: saved.DingdanBH, relationReads: relationReads.length, returnScreenshot: await capture('saved-return') };
}

function waitForProcessExit(child, timeoutMs = 2500) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

async function testPaymentTaskDraft(cdp, viewport) {
  const input = `document.querySelector('.feedback-page .result-textarea textarea') || document.querySelector('.feedback-page textarea')`;
  const original = (await cdp.send('Runtime.evaluate', { expression: `(${input}).value`, returnByValue: true })).result.value;
  const historyState=async()=>{const result=await cdp.send('Runtime.evaluate',{expression:`({count:document.querySelectorAll('.payment-timeline-item:not(.payment-timeline-item--legacy)').length,actions:document.querySelectorAll('.payment-history-more').length,collapse:!!document.querySelector('.payment-history-collapse'),more:[...document.querySelectorAll('.payment-history-more')].some(node=>node.innerText.includes('查看更多记录'))})`,returnByValue:true});return result.result.value};
  const collapsedHistory=await historyState(),historyReadStart=mockRequestLog.filter(item=>item.body.Action==='History').length,expectedHistoryCount=paymentProgressFixture.history.length;
  if(collapsedHistory.count!==5||collapsedHistory.collapse||!collapsedHistory.more)fail('收款历史默认首批或展开入口异常');
  await cdp.send('Runtime.evaluate',{expression:`document.querySelector('.payment-history-more').click()`});
  await waitForExpression(cdp,`document.querySelectorAll('.payment-timeline-item').length===${expectedHistoryCount} && document.querySelector('.payment-history-collapse')?.innerText==='收起记录'`);
  const expandedHistory=await historyState();
  if(expandedHistory.more||expandedHistory.actions!==1)fail('一次展开全部后未只保留收起入口');
  const historyReadComplete=mockRequestLog.filter(item=>item.body.Action==='History').length;
  if(historyReadComplete!==historyReadStart+Math.ceil((expectedHistoryCount-5)/5))fail('一次点击没有连续读完全部历史页');
  await cdp.send('Runtime.evaluate',{expression:`document.querySelector('.payment-history-collapse').click()`});
  await waitForExpression(cdp,`document.querySelectorAll('.payment-timeline-item').length===5 && !document.querySelector('.payment-history-collapse')`);
  await cdp.send('Runtime.evaluate',{expression:`document.querySelector('.payment-history-more').click()`});
  await waitForExpression(cdp,`document.querySelectorAll('.payment-timeline-item').length===${expandedHistory.count} && !!document.querySelector('.payment-history-collapse')`);
  if(mockRequestLog.filter(item=>item.body.Action==='History').length!==historyReadComplete)fail('收款记录再次展开重复请求已加载页');
  await cdp.send('Runtime.evaluate',{expression:`document.querySelector('.payment-history-collapse').scrollIntoView({block:'center'})`});
  const historyScreenshot=path.join(outputRoot,`task-history-expanded-${viewport.name}.png`);
  fs.writeFileSync(historyScreenshot,Buffer.from((await cdp.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await cdp.send('Runtime.evaluate',{expression:`document.querySelector('.payment-history-collapse').click()`});
  await waitForExpression(cdp,`document.querySelectorAll('.payment-timeline-item').length===5 && !document.querySelector('.payment-history-collapse')`);
  if((await historyState()).actions!==1)fail('收起后未只保留查看更多入口');
  const text = `本次已拜访客户，等待下次收款 ${viewport.name}`;
  await cdp.send('Runtime.evaluate', { expression: `(() => { const input = ${input}; input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()` });
  const actionLayout = (await cdp.send('Runtime.evaluate', { expression: `(() => {
    const buttons = [...document.querySelectorAll('.feedback-page .bottom-bar > .bottom-button')];
    return buttons.map(node => {const rect=node.getBoundingClientRect();return {text:node.innerText,x:rect.x,y:rect.y,width:rect.width,height:rect.height,overflow:node.scrollWidth>node.clientWidth+1}});
  })()`, returnByValue:true })).result.value;
  if (actionLayout.length!==3 || actionLayout.some(button=>button.overflow||button.height<44||Math.abs(button.y-actionLayout[0].y)>1) || actionLayout[1].text!=='临时保存') fail(`收款底部三个操作未完整同行展示：${JSON.stringify(actionLayout)}`);
  await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.feedback-page .bottom-button--save').click()` });
  await waitForExpression(cdp, `document.querySelector('.payment-timeline')?.innerText.includes(${JSON.stringify(text)}) && (${input})?.value === '' && !document.querySelector('.payment-progress-note')`);
  const screenshot = async state => {
    const file = path.join(outputRoot, `task-draft-${state}-${viewport.name}.png`);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
    return file;
  };
  const savedScreenshot = await screenshot('saved');
  await cdp.send('Runtime.evaluate', { expression: 'window.__paymentDraftReload = true' });
  await cdp.send('Page.reload');
  await waitForExpression(cdp, `window.__paymentDraftReload !== true && document.querySelector('.payment-timeline')?.innerText.includes(${JSON.stringify(text)}) && (${input})?.value === ''`);
  const restoredScreenshot = await screenshot('restored');
  const second=`再次联系，客户确认周五付款 ${viewport.name}`;
  await cdp.send('Runtime.evaluate', { expression: `(() => {const input=${input};input.value=${JSON.stringify(second)};input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.feedback-page .bottom-button--save').click();})()` });
  await waitForExpression(cdp, `document.querySelector('.payment-timeline')?.innerText.includes(${JSON.stringify(second)}) && document.querySelector('.payment-timeline')?.innerText.includes(${JSON.stringify(text)}) && (${input})?.value === ''`);
  await cdp.send('Runtime.evaluate',{expression:`document.querySelector('.payment-timeline-meta .payment-process-action').click()`});
  await waitForExpression(cdp, `(${input})?.value === ${JSON.stringify(second)}`);
  const correction=`客户更正为下周一付款 ${viewport.name}`;
  const beforeCorrection=paymentProgressFixture.history.find(row=>row.Entry?.Text===second);
  const historyCountBeforeCorrection=paymentProgressFixture.history.length;
  await cdp.send('Runtime.evaluate',{expression:`(()=>{const input=${input};input.value=${JSON.stringify(correction)};input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.feedback-page .bottom-button--save').click();})()`});
  await waitForExpression(cdp, `document.querySelector('.payment-timeline-item')?.innerText.includes('已更正') && document.querySelector('.payment-timeline')?.innerText.includes(${JSON.stringify(correction)}) && !document.querySelector('.payment-timeline')?.innerText.includes(${JSON.stringify(second)}) && (${input})?.value === ''`);
  if(paymentProgressFixture.history.length!==historyCountBeforeCorrection||beforeCorrection?.Entry.Text!==correction||
    paymentProgressFixture.values.Jieguo.includes(second))fail('更正应更新原跟进，且结果汇总仅显示更正后的内容');
  await cdp.send('Runtime.evaluate', { expression: `Object.keys(localStorage).filter(key=>key.startsWith('microi_uniapp_cache_v3:page:task-draft:')).forEach(key=>localStorage.removeItem(key))` });
  await cdp.send('Runtime.evaluate', { expression: 'window.__paymentDraftReload = true' });
  await cdp.send('Page.reload');
  await waitForSelector(cdp, '.feedback-page .amount-row');
  await waitForExpression(cdp, `window.__paymentDraftReload !== true && document.querySelector('.payment-timeline')?.innerText.includes(${JSON.stringify(correction)}) && (${input})?.value === ''`);
  if((await cdp.send('Runtime.evaluate',{expression:`Boolean(document.querySelector('.payment-progress-note,.payment-progress-discard'))`,returnByValue:true})).result.value)fail('顶部保存及放弃栏仍存在');
  await cdp.send('Runtime.evaluate',{expression:`document.querySelector('.payment-order__heading').click()`});
  await waitForSelector(cdp,'.payment-order__detail');
  const evaluate=async expression=>{const value=await cdp.send('Runtime.evaluate',{expression,returnByValue:true});if(value.exceptionDetails)throw new Error(value.exceptionDetails.exception?.description||value.exceptionDetails.text);return value.result.value};
  // 注入草稿持久化失败，走真实订单按钮和返回按钮；缓存异常本身由 task-drafts 行为测试覆盖。
  await evaluate(`(()=>{let component=document.querySelector('.feedback-page').__vueParentComponent;while(component&&!component.proxy?.openPaymentOrder)component=component.parent;if(!component)throw new Error('收款页实例不存在');window.__paymentPage=component.proxy;window.__paymentSaveDraft=component.proxy.saveDraft;window.__paymentDraftWriteFailures=0;component.proxy.saveDraft=()=>{window.__paymentDraftWriteFailures++;return false};document.querySelector('.payment-order__detail').click()})()`);
  await waitForExpression(cdp,`location.hash.includes('/pages/business/detail') && location.hash.includes('key=orders') && Boolean(document.querySelector('.detail-page'))`);
  await evaluate(`document.querySelector('.detail-page .nav-button').click()`);
  try{await waitForExpression(cdp,`location.hash.includes('/pages/native/task-feedback') && (${input}) !== null`)}catch(error){const state=(await cdp.send('Runtime.evaluate',{expression:`({hash:location.hash,text:document.body.innerText.slice(-1800),pages:typeof getCurrentPages==='function'?getCurrentPages().map(p=>p.route):[]})`,returnByValue:true})).result.value;throw new Error('订单返回失败：'+JSON.stringify(state))}
  if((await cdp.send('Runtime.evaluate',{expression:`window.__paymentDraftWriteFailures`,returnByValue:true})).result.value!==0)fail('无修改查看订单仍尝试写草稿');
  const unsaved=`查看订单前尚未保存的跟进 ${viewport.name}`;
  await cdp.send('Runtime.evaluate',{expression:`(()=>{const input=${input};input.value=${JSON.stringify(unsaved)};input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.payment-order__detail').click()})()`});
  await waitForExpression(cdp,`location.hash.includes('/pages/business/detail') && location.hash.includes('key=orders') && Boolean(document.querySelector('.detail-page'))`);
  await evaluate(`document.querySelector('.detail-page .nav-button').click()`);
  await waitForExpression(cdp,`location.hash.includes('/pages/native/task-feedback') && (${input})?.value===${JSON.stringify(unsaved)}`);
  const failures=(await cdp.send('Runtime.evaluate',{expression:`window.__paymentDraftWriteFailures`,returnByValue:true})).result.value;
  if(failures<1)fail('未实际覆盖草稿存储故障');
  await evaluate(`(()=>{window.__paymentPage.saveDraft=window.__paymentSaveDraft;delete window.__paymentSaveDraft;const input=${input};input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await waitForExpression(cdp,`!document.body.innerText.includes('本机暂存失败')`);
  const finalNote=`最后一次联系，款项已到账 ${viewport.name}`,submitStart=mockRequestLog.length,historyCountBeforeSubmit=paymentProgressFixture.history.length;
  await evaluate(`(()=>{window.__paymentSubmitGoBack=window.__paymentPage.goBack;window.__paymentSubmitBack=0;window.__paymentPage.goBack=()=>window.__paymentSubmitBack++;const input=${input};input.value=${JSON.stringify(finalNote)};input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.bottom-button--primary').click()})()`);
  await waitForExpression(cdp,`document.querySelector('.uni-modal__title')?.innerText==='完成收款任务' && getComputedStyle(document.querySelector('uni-modal')).display!=='none'`);
  const confirmText=await evaluate(`document.querySelector('.uni-modal__btn_primary').innerText`);
  if(confirmText!=='确认提交'||confirmText.length>4)fail('提交确认按钮不满足小程序四字符限制');
  await waitForExpression(cdp,`!document.querySelector('uni-modal').classList.contains('uni-fade-enter-active') && getComputedStyle(document.querySelector('uni-modal')).opacity==='1'`);
  const confirmationScreenshot=await screenshot('submit-confirm');
  await evaluate(`document.querySelector('.uni-modal__btn_default').click()`);
  await waitForExpression(cdp,`(!document.querySelector('uni-modal')||getComputedStyle(document.querySelector('uni-modal')).display==='none') && (${input})?.value===${JSON.stringify(finalNote)}`);
  if(mockRequestLog.slice(submitStart).some(item=>item.body.Action==='Save'||/shouhoudd_finish/.test(item.url)||item.body.ApiEngineKey==='shouhoudd_finish'))fail('取消完成确认仍保存或提交了任务');
  await evaluate(`document.querySelector('.bottom-button--primary').click()`);
  await waitForExpression(cdp,`getComputedStyle(document.querySelector('uni-modal')).display!=='none'`);
  await evaluate(`document.querySelector('.uni-modal__btn_primary').click()`);
  await waitForExpression(cdp,`[...document.querySelectorAll('.payment-process-hint')].some(node=>node.innerText.includes('任务已流转')) && window.__paymentSubmitBack===1`);
  const finishCalls=mockRequestLog.slice(submitStart).filter(item=>item.body.Id==='task-payment'&&(/shouhoudd_finish/.test(item.url)||item.body.ApiEngineKey==='shouhoudd_finish'));
  const saveCalls=mockRequestLog.slice(submitStart).filter(item=>item.body.Action==='Save');
  if(finishCalls.length!==1||saveCalls.length!==1||paymentProgressFixture.history.length!==historyCountBeforeSubmit+1||!finishCalls[0].body.Jieguo.includes(finalNote)||finishCalls[0].body.PaymentProgressVersion!==`payment-${paymentProgressFixture.revision}`)fail('最后一条跟进保存及完成请求链路异常：'+JSON.stringify({finishes:finishCalls.length,saves:saveCalls.length,historyDelta:paymentProgressFixture.history.length-historyCountBeforeSubmit,hasFinal:finishCalls[0]?.body.Jieguo?.includes(finalNote),version:finishCalls[0]?.body.PaymentProgressVersion,expectedVersion:`payment-${paymentProgressFixture.revision}`}));
  await evaluate(`window.__paymentPage.goBack=window.__paymentSubmitGoBack;delete window.__paymentSubmitGoBack`);
  const navigationBase=await evaluate('location.origin+location.pathname+location.search');
  await cdp.send('Page.navigate',{url:navigationBase+'#/pages/task/detail?id=task-payment'});
  await waitForSelector(cdp,'.detail-page .metadata-section__heading');
  await cdp.send('Runtime.evaluate',{expression:`[...document.querySelectorAll('.metadata-section__heading')].find(node=>node.innerText.includes('处理结果'))?.click()`});
  await waitForExpression(cdp,`[...document.querySelectorAll('.metadata-field')].some(node=>node.innerText.includes('结果')&&node.innerText.includes(${JSON.stringify(text)})&&node.innerText.includes(${JSON.stringify(correction)})&&!node.innerText.includes(${JSON.stringify(second)}))`);
  await waitForExpression(cdp,`!document.body.innerText.includes('本机暂存失败')`);
  await evaluate(`[...document.querySelectorAll('.metadata-field')].find(node=>node.innerText.includes(${JSON.stringify(correction)}))?.scrollIntoView({block:'center'})`);
  const summaryScreenshot=await screenshot('summary');
  // 前一条故障用例验证过输入保留，此处只清理夹具草稿，再从新的深链打开验证服务器记录。
  await evaluate(`Object.keys(localStorage).filter(key=>key.startsWith('microi_uniapp_cache_v3:page:task-draft:')).forEach(key=>localStorage.removeItem(key))`);
  // 更换文档查询参数以创建新夹具实例，避免同文档 hash 跳转或重载竞态恢复旧详情路由。
  const freshFixtureUrl=new URL(navigationBase);
  freshFixtureUrl.searchParams.set('paymentScenario',`after-finish-${viewport.name}-${Date.now()}`);
  freshFixtureUrl.hash='/pages/native/task-feedback?taskId=task-payment&taskType='+encodeURIComponent('收款');
  await cdp.send('Page.navigate',{url:freshFixtureUrl.href});
  try{await waitForExpression(cdp,`location.hash.includes('/pages/native/task-feedback') && (${input})?.value===''`)}catch(error){const state=await evaluate(`(()=>{let component=document.querySelector('.feedback-page')?.__vueParentComponent;while(component&&!component.proxy?.savePaymentProgress)component=component.parent;const page=component?.proxy;return {hash:location.hash,input:(${input})?.value,ready:page?.paymentReady,editable:page?.paymentEditable,error:page?.paymentError,followup:page?.paymentFollowupText,taskType:page?.taskType,text:document.body.innerText.slice(-700)}})()`);fail('提交后的夹具重建失败：'+JSON.stringify(state))}
  return { source: 'local isolated API fixture', actionLayout, historyExpandCollapse: true, historyReopenUsesCache: true, historyCollapseAfterLastPage: true, historyScreenshot, paymentFinishVerified: true, cancelPreservesInput: true, finalFollowupSavedBeforeFinish: true, confirmationScreenshot, savedToServer: true, restoredAfterReload: true, multipleEntriesRetained: true, correctionRetainsOriginal: true, resultSummaryVerified: true, orderNavigationWithStorageFailure: true, unsavedInputRetained: true, retainedAfterLocalCacheClear: true, savedScreenshot, restoredScreenshot, summaryScreenshot };
}

async function main() {
  if (!fs.existsSync(path.join(h5Root, 'index.html'))) fail('H5 build is missing. Run npm run build:h5 first.');
  const browserPath = findBrowser();
  if (!browserPath) fail('Chrome or Edge was not found.');

  fs.mkdirSync(outputRoot, { recursive: true });
  const appPort = await getFreePort();
  const debugPort = await getFreePort();
  const server = createStaticServer();
  const profileDir = fs.mkdtempSync(path.join(outputRoot, 'browser-profile-'));
  let browser;
  let cdp;
  const report = [];
  const crossPageChecks = [];
  let navigationViewport = null;
  let completed = false;
  const browserErrors = [];
  let browserStartupLog = '';
  let currentContext = 'startup';

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(appPort, '127.0.0.1', resolve);
    });
    browser = spawn(browserPath, [
      `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`,
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', '--disable-extensions', '--renderer-process-limit=1',
      '--hide-scrollbars', 'about:blank'
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    browser.stderr.on('data', chunk => { browserStartupLog = (browserStartupLog + chunk.toString()).slice(-4000); });
    try { cdp = await connectCdp(await waitForDebugger(debugPort)); }
    catch (error) { throw new Error(`Browser debugger connection failed (${browserPath}, exit=${browser.exitCode}): ${error?.message || String(error)}; ${browserStartupLog}`); }
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    cdp.on('Runtime.exceptionThrown', (event) => {
      const detail = event.exceptionDetails || {};
      browserErrors.push({ context: currentContext, type: 'exception', text: detail.exception?.description || detail.text || 'Uncaught exception' });
    });
    cdp.on('Runtime.consoleAPICalled', (event) => {
      if (!['error', 'assert'].includes(event.type)) return;
      const text = (event.args || []).map((item) => item.value || item.description || '').filter(Boolean).join(' ');
      browserErrors.push({ context: currentContext, type: event.type, text });
    });
    await installApiMock(cdp);

    if (process.env.XJY_VISUAL_NAVIGATION_ONLY === '1') {
      // 独立导航补测也必须明确使用手机视口，不能因跳过图集循环而回到浏览器桌面默认尺寸。
      const viewport = activeViewports.find(item => item.name === 'large-430x932') || activeViewports[0];
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.scale,
        mobile: true, screenWidth: viewport.width, screenHeight: viewport.height
      });
      navigationViewport = { name: viewport.name, requested: { width: viewport.width, height: viewport.height, mobile: true, deviceScaleFactor: viewport.scale }, actual: null };
    }

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` });
    await waitForSelector(cdp, 'body');
    await setLoggedInState(cdp);

    for (const viewport of process.env.XJY_VISUAL_NAVIGATION_ONLY === '1' ? [] : activeViewports) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.scale,
        mobile: true, screenWidth: viewport.width, screenHeight: viewport.height
      });
      await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
        color: { r: 244, g: 248, b: 250, a: 1 }
      });
      for (const target of activeTargets) {
        visualOrderAdd = target.name === 'order-add-empty' || target.name === 'order-add-customer';
        visualIoTControlMode = target.iotControlMode || '';
        visualIoTControlDeadline = 0;
        visualScheduleDraft = null;
        visualScheduleCalendar = null;
        visualScheduleReportUpdated = false;
        visualTaskTypeCounts = target.taskTypeCounts === true;
        visualTaskOrderAccess = target.taskOrderAccess || '';
        if (target.renewalFlow) resetRenewalFixture();
        if (target.name === 'directory') directoryCardRevision = 1;
        currentContext = `${target.name}/${viewport.name}`;
        const errorStart = browserErrors.length;
        if (target.name === 'login' || target.anonymous) {
          await cdp.send('Runtime.evaluate', {
            expression: `localStorage.removeItem('microi_token'); localStorage.removeItem('microi_user');`,
            returnByValue: true
          });
        } else {
          await setLoggedInState(cdp, { renewal: target.renewalFlow === true, orderAdd: visualOrderAdd, controlAdmin: Boolean(target.iotControlMode), freshFormDefinition: Boolean(target.taskOrderAccess) });
        }
        const route = target.route.startsWith('/#') ? target.route.slice(1) : target.route;
        const safe = viewport.safe || {};
        const safeQuery = [
          'visualSafe=1',
          `safeTop=${Number(safe.top || 0)}`,
          `safeBottom=${Number(safe.bottom || 0)}`,
          `safeLeft=${Number(safe.left || 0)}`,
          `safeRight=${Number(safe.right || 0)}`,
          `capsuleRight=${Number(safe.capsuleRight || 0)}`,
          `capsuleTop=${Number(safe.capsuleTop || 0)}`,
          `capsuleHeight=${Number(safe.capsuleHeight || 0)}`,
          `windowWidth=${viewport.width}`,
          `windowHeight=${viewport.height}`
        ].join('&');
        await cdp.send('Page.navigate', { url: `http://127.0.0.1:${appPort}/?visual=${Date.now()}&${safeQuery}${route}` });
        await waitForSelector(cdp, target.selector);
        await delay(900);
        if (target.taskTypeCounts) {
          await waitForExpression(cdp, `[...document.querySelectorAll('.type-chip')].some(item => item.innerText.replace(/\\s/g,'') === '安装8')`);
          const state = await cdp.send('Runtime.evaluate', { expression: `({ scope: document.querySelector('.scope-chip.active')?.innerText, types: [...document.querySelectorAll('.type-chip')].map(item => item.innerText.replace(/\\s/g,'')) })`, returnByValue: true });
          if (state.result.value?.scope !== '全部有权' ||
              !['安装8', '维修2', '保养37', '换芯+保养101'].every(value => state.result.value.types.includes(value)) ||
              state.result.value.types.some(value => /^换芯\d/.test(value))) {
            fail(`全部有权类型计数错误: ${JSON.stringify(state.result.value)}`);
          }
        }
        const taskDraft = target.name === 'task-feedback-payment' ? await testPaymentTaskDraft(cdp, viewport) : null;
        if (taskDraft) crossPageChecks.push(`task-draft-${viewport.name}`);
        if (target.feedbackVisit) {
          const state = await cdp.send('Runtime.evaluate', { expression: `(() => {
            const radio = document.querySelector('.follow-type-radio');
            let component = radio?.__vueParentComponent;
            while (component && !component.proxy?.selectFollowType) component = component.parent;
            const page = component?.proxy;
            radio?.scrollIntoView({ block: 'center', behavior: 'instant' });
            return { options: [...radio.querySelectorAll('.native-control__option')].map(item => item.innerText.trim()), selected: page?.selectedFollowType?.Key, active: radio.querySelector('.native-control__option.active')?.innerText.trim() };
          })()`, returnByValue: true });
          if (JSON.stringify(state.result.value?.options) !== JSON.stringify(['线下','电话','微信','其它']) || state.result.value.selected !== '1' || state.result.value.active !== '电话') fail(`回访单选选项或回显错误: ${JSON.stringify(state.result.value)}`);
          for (const label of ['微信', '电话']) {
            await cdp.send('Runtime.evaluate', { expression: `[...document.querySelectorAll('.follow-type-radio .native-control__option')].find(item => item.innerText.trim() === ${JSON.stringify(label)}).click()` });
            await waitForExpression(cdp, `document.querySelector('.follow-type-radio .native-control__option.active')?.innerText.trim() === ${JSON.stringify(label)}`);
          }
        }
        if (target.taskDeviceForm) {
          const state = await cdp.send('Runtime.evaluate', { expression: `(() => {
            const node = document.querySelector('.device-remark');
            const input = node?.querySelector('textarea');
            const headings = [...document.querySelectorAll('.device-page .section-heading')].map(item => item.innerText);
            const contact = document.querySelector('.point-contact');
            const name = contact?.firstElementChild?.getBoundingClientRect();
            const phone = contact?.querySelector('.mci-detail-contact-phone__number')?.getBoundingClientRect();
            const previousLabel = contact?.parentElement?.previousElementSibling?.firstElementChild?.textContent;
            contact?.scrollIntoView({ block: 'center', behavior: 'instant' });
            return { remark: input?.value, headings, previousLabel, phoneAfterName: !!name && !!phone && phone.left >= name.right };
          })()`, returnByValue: true });
          if (state.result.value?.remark !== '完工后检查进水阀与管路') fail(`任务设备备注未从档案回显: ${JSON.stringify(state.result.value)}`);
          if (state.result.value.previousLabel !== '服务类型' || !state.result.value.phoneAfterName) fail(`点位联系人行或电话位置错误: ${JSON.stringify(state.result.value)}`);
          const headings = state.result.value.headings;
          const expectedSections = target.taskDeviceForm === '安装' ? ['结果照片', '安装验收照片'] : ['处理结果', '结果照片'];
          if (!expectedSections.every((label, index) => headings[index]?.includes(label))) fail(`任务处理区显隐或顺序错误: ${headings.join(' ')}`);
        }
        const renewalFlow = target.renewalFlow ? await testOrderRenewalFlow(cdp, viewport, { save: target.renewalSave === true }) : null;
        if (target.invokeMethod) {
          const invocation = await cdp.send('Runtime.evaluate', {
            expression: `(async () => {
              let component = document.querySelector(${JSON.stringify(target.selector)}).__vueParentComponent;
              while (component && !(component.proxy && typeof component.proxy[${JSON.stringify(target.invokeMethod)}] === 'function')) component = component.parent;
              if (!component || !component.proxy) return false;
              if (${JSON.stringify(Boolean(target.clearDeviceQr))}) component.proxy.detail = { ...component.proxy.detail, ShebeiEWM: '' };
              if (${JSON.stringify(Boolean(target.autoConfirm))}) component.proxy.confirm = async () => true;
              await component.proxy[${JSON.stringify(target.invokeMethod)}]();
              return { invoked: true, action: component.proxy.deviceActionKey };
            })()`,
            awaitPromise: true,
            returnByValue: true
          });
          if (!(invocation.result && invocation.result.value && invocation.result.value.invoked)) fail(`Component method did not render: ${target.invokeMethod}; result=${JSON.stringify(invocation.result && invocation.result.value)}`);
          await delay(500);
          const invokedView = await cdp.send('Runtime.evaluate', {
            expression: `({ found: Boolean(document.querySelector(${JSON.stringify(target.afterSelector || target.selector)})), url: location.href })`,
            returnByValue: true
          });
          if (!(invokedView.result && invokedView.result.value && invokedView.result.value.found)) {
            fail(`Component method did not navigate: ${target.invokeMethod}; result=${JSON.stringify(invocation.result.value)}; view=${JSON.stringify(invokedView.result && invokedView.result.value)}; requests=${JSON.stringify(mockRequestLog.slice(-8))}`);
          }
          await waitForSelector(cdp, target.afterSelector || target.selector);
          await delay(450);
        } else if (target.clickSelector) {
          const interactionTarget = await cdp.send('Runtime.evaluate', {
            expression: `(() => { const element = document.querySelector(${JSON.stringify(target.clickSelector)}); if (!element) return null; const rect = element.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })()`,
            returnByValue: true
          });
          const point = interactionTarget.result && interactionTarget.result.value;
          if (!point) fail(`Interaction target did not render: ${target.clickSelector}`);
          if (target.touchTap) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
            await delay(80);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await delay(180);
            const touchResult = await cdp.send('Runtime.evaluate', {
              expression: `!!document.querySelector(${JSON.stringify(target.afterSelector || target.selector)})`,
              returnByValue: true
            });
            // Chromium H5 does not consistently synthesize Vue's `tap` event
            // after CDP touch input. Keep touch as the primary path and use a
            // DOM click only when that H5-specific bridge did not fire.
            if (!(touchResult.result && touchResult.result.value)) {
              await cdp.send('Runtime.evaluate', {
                expression: `document.querySelector(${JSON.stringify(target.clickSelector)}).click()`,
                returnByValue: true
              });
            }
          } else {
            await cdp.send('Runtime.evaluate', {
              expression: `document.querySelector(${JSON.stringify(target.clickSelector)}).click()`,
              returnByValue: true
            });
          }
          await waitForSelector(cdp, target.afterSelector || target.selector);
          await delay(450);
        }
        if (target.expandMaintenance) {
          await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.device-controls__more').click()` });
          await waitForSelector(cdp, '.device-control-action--week-schedule');
        }
        if (target.secondClickSelector) {
          await cdp.send('Runtime.evaluate', {
            expression: `document.querySelector(${JSON.stringify(target.secondClickSelector)}).click()`,
            returnByValue: true
          });
          await waitForSelector(cdp, target.afterSecondSelector || target.selector);
          await delay(450);
        }
        if (target.scrollSelector) {
          await cdp.send('Runtime.evaluate', { expression: `(() => { document.querySelector(${JSON.stringify(target.scrollSelector)}).scrollIntoView({block:'start'}); window.scrollBy(0,-(document.querySelector('.page-nav')?.getBoundingClientRect().height || 0)-12); })()` });
          await delay(250);
        }
        await cdp.send('Runtime.evaluate', {
          expression: `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
          awaitPromise: true,
          returnByValue: true
        });
        if (target.statusList) {
          const expected = Object.values(target.statusList.counts).map(String);
          const badgeCheck = `JSON.stringify([...document.querySelectorAll('.status-item__badge')].map(item => item.innerText)) === ${JSON.stringify(JSON.stringify(expected))}`;
          try { await waitForExpression(cdp, badgeCheck); }
          catch (error) {
            const observed = await cdp.send('Runtime.evaluate', { expression: `({ text: document.querySelector('.list-page')?.innerText,
              badges: [...document.querySelectorAll('.status-item__badge')].map(item => item.innerText) })`, returnByValue: true });
            fail(`${error.message}; status list observed: ${JSON.stringify(observed.result.value)}; queries: ${JSON.stringify(mockRequestLog.filter(item => item.table === (target.statusList.key === 'devices' ? 'Diy_KehuSB' : 'Diy_GenjinJL')).map(item => item.body).slice(-12))}`);
          }
          // 点击状态后其它角标仍保留，且角标位于按钮右上方、没有被滚动容器裁掉。
          await cdp.send('Runtime.evaluate', { expression: `document.querySelectorAll('.status-item')[1].click()` });
          await waitForExpression(cdp, badgeCheck);
          const geometry = await cdp.send('Runtime.evaluate', { expression: `(() => {
            const item = document.querySelector('.status-item');
            const badge = item.querySelector('.status-item__badge').getBoundingClientRect();
            const tab = item.getBoundingClientRect();
            const scroll = document.querySelector('.status-scroll').getBoundingClientRect();
            return badge.top < tab.top && badge.top >= scroll.top && badge.right > tab.right - 20;
          })()`, returnByValue: true });
          if (!geometry.result.value) fail('状态数量角标未完整显示在按钮右上角');
        }
        if (target.listSpacing) {
          const spacing = await cdp.send('Runtime.evaluate', { expression: `(() => {
            const cards = [...document.querySelectorAll('.data-list .data-card')].map(card => card.getBoundingClientRect());
            const header = document.querySelector('.page-header').getBoundingClientRect();
            const tools = document.querySelector('.proposal-compare-tools')?.getBoundingClientRect();
            if (cards.length < 2) return { cardCount: cards.length };
            return { topGap: cards[0].top - (tools || header).bottom, cardGap: cards[1].top - cards[0].bottom,
              toolsGap: tools ? tools.top - header.bottom : null };
          })()`, returnByValue: true });
          const gaps = spacing.result.value;
          if (!gaps || !(gaps.cardGap > 0) || Math.abs(gaps.topGap - gaps.cardGap) > 1 ||
            (gaps.toolsGap !== null && Math.abs(gaps.toolsGap - gaps.cardGap) > 1)) {
            fail(`列表顶部间距与卡片间距不一致: ${JSON.stringify(gaps)}`);
          }
        }
        if (target.name === 'proposals-spacing') {
          const bounds = await cdp.send('Runtime.evaluate', { expression: `(() => {
            const page = document.querySelector('.list-page');
            const root = page.getBoundingClientRect();
            const scroll = page.querySelector('.data-scroll').getBoundingClientRect();
            const safeBottom = parseFloat(getComputedStyle(page).getPropertyValue('--mci-safe-bottom')) || 0;
            return { bottomGap: root.bottom - scroll.bottom, safeBottom, scrollHeight: scroll.height };
          })()`, returnByValue: true });
          const value = bounds.result.value;
          if (!value || value.scrollHeight <= 0 || Math.abs(value.bottomGap - value.safeBottom) > 1) {
            fail(`需求方案滚动区未填满安全区上方剩余高度: ${JSON.stringify(value)}`);
          }
          await cdp.send('Runtime.evaluate', { expression: `(() => {
            const host = document.querySelector('.data-scroll');
            const scroller = [host, ...host.querySelectorAll('*')].find(node => node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(node).overflowY));
            if (!scroller) throw new Error('长列表没有可滚动容器');
            scroller.scrollTop = scroller.scrollHeight;
          })()` });
          await waitForExpression(cdp, `(() => {
            const last = [...document.querySelectorAll('.data-list .data-card')].at(-1).getBoundingClientRect();
            const scroll = document.querySelector('.data-scroll').getBoundingClientRect();
            return last.bottom <= scroll.bottom + 1 && last.top >= scroll.top - 1;
          })()`);
          await cdp.send('Runtime.evaluate', { expression: `(() => {
            const host = document.querySelector('.data-scroll');
            for (const node of [host, ...host.querySelectorAll('*')]) if (node.scrollTop) node.scrollTop = 0;
          })()` });
          await waitForExpression(cdp, `Math.abs(document.querySelector('.data-list .data-card').getBoundingClientRect().top - document.querySelector('.data-scroll').getBoundingClientRect().top) < 1`);
        }
        const layout = await inspectLayout(cdp, target, viewport);
        if (target.orderOverview) {
          const overview = await cdp.send('Runtime.evaluate', { expression: `(() => {
            const panel = document.querySelector('.order-overview');
            const hero = document.querySelector('.hero-band').getBoundingClientRect();
            const rect = panel.getBoundingClientRect();
            const info = document.querySelector('.info-band')?.getBoundingClientRect();
            const arrow = panel.querySelector('.order-overview__arrow').getBoundingClientRect();
            const total = panel.querySelector('.order-overview__total').getBoundingClientRect();
            return { rows: panel.querySelectorAll('.order-overview__item').length,
              text: panel.innerText, afterHero: rect.top >= hero.bottom - 1,
              beforeInfo: !info || rect.bottom <= info.top + 1,
              arrowAfterTotal: arrow.left > total.right,
              overflow: panel.scrollWidth > panel.clientWidth + 1 };
          })()`, returnByValue: true });
          const value = overview.result.value;
          const expected = target.name.endsWith('-collapsed') ? 0 : target.name.endsWith('-expanded') ? 4 : 3;
          if (!value || value.rows !== expected || !value.afterHero || !value.beforeInfo || !value.arrowAfterTotal || value.overflow ||
              !value.text.includes('设备合计 14 台')) fail(`订单商品概览展示异常: ${JSON.stringify(value)}`);
          if (expected === 0) {
            const reads = () => mockRequestLog.filter(item => item.url.includes('xjy-order-product-overview')).length;
            const before = reads();
            await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.order-overview__heading').click()` });
            await waitForSelector(cdp, '.order-overview__body');
            await waitForExpression(cdp, `document.querySelectorAll('.order-overview__item').length === 3 && document.querySelector('.order-overview__total').innerText.includes('14 台')`);
            if (reads() !== before) fail('展开商品概览不应重新请求汇总');
            await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.order-overview__heading').click()` });
            await waitForExpression(cdp, `!document.querySelector('.order-overview__body')`);
          }
        }
        const waterMotion = await verifyHeroVideo(cdp, target);
        const customerContractTotals = await inspectCustomerContractTotals(cdp, target);
        if (target.name === 'customers') await inspectCustomerListSummary(cdp);
        if (target.name === 'order-list') await inspectOrderListSummary(cdp, viewport);
        if (target.name === 'customer-orders') await inspectRelatedOrderSummary(cdp, viewport);
        const deviceIoTActions = await inspectDeviceIoTActions(cdp, target);
        const deviceIoTControls = await inspectDeviceIoTControls(cdp, target);
        await inspectDeviceScheduleEditor(cdp, target, viewport);
        const fileName = `${target.name}-${viewport.name}.png`;
        const screenshotPath = path.join(outputRoot, fileName);
        // Prime Chromium's compositor after rapid full-page navigations. Without
        // this warm capture, headless mode can intermittently omit safe-area
        // backgrounds or the final Chinese glyph on the first rendered frame.
        await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        await delay(220);
        const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, 'base64'));
        const fileSize = fs.statSync(screenshotPath).size;
        const routeErrors = browserErrors.slice(errorStart);
        const allowedPatterns = target.allowedErrorPatterns || [];
        const expectedBrowserErrors = routeErrors.filter((item) => allowedPatterns.some((pattern) => item.text.includes(pattern)));
        const unexpectedBrowserErrors = routeErrors.filter((item) => !allowedPatterns.some((pattern) => item.text.includes(pattern)));
        const result = {
          target: target.name, viewport: viewport.name, screenshotPath, fileSize, layout,
          waterMotion, customerContractTotals, deviceIoTActions, deviceIoTControls, renewalFlow, taskDraft, browserErrors: unexpectedBrowserErrors, expectedBrowserErrors
        };
        report.push(result);
        if (!layout || !layout.ok) fail(`Layout check failed for ${target.name} at ${viewport.name}: ${JSON.stringify(layout)}`);
        if (unexpectedBrowserErrors.length) fail(`Browser error for ${target.name} at ${viewport.name}: ${JSON.stringify(unexpectedBrowserErrors)}`);
        if (fileSize < 12000 || layout.bodyTextLength < 20) fail(`Screenshot appears blank for ${target.name} at ${viewport.name}.`);
        if (target.relatedCustomerDetail) {
          const geometry = await cdp.send('Runtime.evaluate', { expression: `(() => {
            const action = [...document.querySelectorAll('.tenant-field-label-action')].find(item => item.innerText.includes('查看客户详情'));
            const heading = action?.closest('.form-field__label, .visit-target-fields__heading');
            const label = heading?.querySelector('.form-field__label-copy') || heading?.querySelector('text, uni-text');
            const rect = action?.getBoundingClientRect(), left = label?.getBoundingClientRect();
            return rect && left ? { height: rect.height, gap: rect.left-left.right, disabled: action.classList.contains('tenant-field-label-action--disabled') } : null;
          })()`, returnByValue: true });
          if (!geometry.result.value || geometry.result.value.disabled || geometry.result.value.height > 32 || geometry.result.value.gap < 6) fail(`客户详情按钮尺寸/间距异常: ${JSON.stringify(geometry.result.value)}`);
          await cdp.send('Runtime.evaluate', { expression: `[...document.querySelectorAll('.tenant-field-label-action')].find(item => item.innerText.includes('查看客户详情')).click()` });
          await waitForExpression(cdp, `location.hash.includes('/pages/business/detail?') && location.hash.includes('key=customers') && location.hash.includes('id=customer-001')`);
          await waitForSelector(cdp, '.detail-page .hero-band .metric-row');
          await waitForSelector(cdp, '.detail-page .contract-totals');
        }
        console.log(`PASS ${target.name} ${viewport.name} -> ${screenshotPath}`);
        if (target.name === 'proposal-pdf') await proposalPdfVisual.inspect(cdp, mockRequestLog, waitForExpression);
        if (renewalFlow && !renewalFlow.committed) {
          await cdp.send('Runtime.evaluate', { expression: `(() => {let item=[...document.querySelectorAll('.native-form-page')].at(-1).__vueParentComponent;while(item && !(item.proxy && typeof item.proxy.goBack==='function' && item.proxy.tableName==='Diy_Dingdan'))item=item.parent;if(!item)throw new Error('续签取消页不存在');item.proxy.goBack();})()`, returnByValue: true });
          const deadline = Date.now() + 5000;
          while (visualOrderDrafts.get(renewalFlow.orderId)?.Status !== 'Cancelled' && Date.now() < deadline) await delay(50);
          if (visualOrderDrafts.get(renewalFlow.orderId)?.Status !== 'Cancelled') fail('本地续签取消没有释放服务器草稿');
          renewalFlow.cancelled = true;
        }
        if (renewalFlow) resetRenewalFixture();
        if (target.name === 'customer-detail') await testCustomerContractCollapse(cdp, viewport);
        if (target.name === 'home-header') await testHomeHeaderRecovery(cdp, viewport);
        if (target.name === 'directory') {
          await testDirectoryFilters(cdp, viewport);
          await testDirectoryCardRefresh(cdp);
        }
        if (target.name === 'customers' && process.env.XJY_VISUAL_LOADING === '1') report.push(await testCustomerFirstLoading(cdp, viewport));
      }
    }

    // Targeted visual runs are intentionally isolated from the unrelated
    // catalogue/list navigation scenarios. The full suite still exercises
    // these cross-page checks when no target filter is supplied.
    if (!process.env.XJY_VISUAL_TARGET || process.env.XJY_VISUAL_NAVIGATION === '1' || process.env.XJY_VISUAL_NAVIGATION_ONLY === '1') {
      currentContext = 'business-list-return';
      await testBusinessListReturn(cdp, appPort);
      crossPageChecks.push('business-list-return');
      currentContext = 'period-filter-refresh';
      await testPeriodFiltersAndRefresh(cdp, appPort);
      crossPageChecks.push('period-filter-refresh');
      if (navigationViewport) {
        const measured = await cdp.send('Runtime.evaluate', {
          expression: `({ innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio })`, returnByValue: true
        });
        navigationViewport.actual = measured.result.value;
        if (!navigationViewport.actual || navigationViewport.actual.innerWidth !== navigationViewport.requested.width || navigationViewport.actual.innerHeight !== navigationViewport.requested.height) {
          fail(`Navigation mobile viewport did not match requested metrics: ${JSON.stringify(navigationViewport)}`);
        }
        console.log(`PASS navigation-mobile-viewport -> ${navigationViewport.actual.innerWidth}x${navigationViewport.actual.innerHeight}, mobile=true, DPR=${navigationViewport.actual.devicePixelRatio}.`);
      }
    }

    completed = true;
    console.log(process.env.XJY_VISUAL_NAVIGATION_ONLY === '1' ? `Navigation delivery check passed: ${crossPageChecks.length} checks.` : `Visual delivery check passed: ${report.length} screenshots.`);
  } finally {
    // 额外历史目标失败时同样保留此前已完成图像与断言，不能把部分成功记录冒称全链通过。
    const reportName = process.env.XJY_VISUAL_NAVIGATION_ONLY === '1' ? 'navigation-report.json' : 'report.json';
    fs.writeFileSync(path.join(outputRoot, reportName), JSON.stringify({ generatedAt: new Date().toISOString(), completed, context: currentContext, targets: activeTargets.map(target => target.name), crossPageChecks, navigationViewport, browserErrors, report }, null, 2));
    if (cdp) cdp.close();
    if (browser && !browser.killed) browser.kill();
    await waitForProcessExit(browser);
    server.close();
    try {
      const relativeProfilePath = path.relative(outputRoot, path.resolve(profileDir));
      if (relativeProfilePath && !relativeProfilePath.startsWith('..') && !path.isAbsolute(relativeProfilePath)) {
        fs.rmSync(profileDir, { recursive: true });
      }
    } catch (error) {}
  }
}

module.exports = { getFreePort, createStaticServer, findBrowser, connectCdp, waitForDebugger,
  installApiMock, setLoggedInState, waitForSelector, waitForExpression, delay };

if (require.main === module) main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
