import { resolveOrderStatus } from './order-status.mjs'
import { navigateToVisitCheckin } from './checkin-location.js'
import { faultAssignmentParams, FAULT_ASSIGNMENT_COMMAND } from './fault-assignment.mjs'
import { openPdfFile } from '@/platform/pdf-file.js'
import { PROPOSAL_PDF_ACTION, proposalPdfPresentation, exportProposalPdf } from './proposal-pdf.mjs'
import {
  mapPickerCenter,
  requestMapPosition,
  resolveMapSelection,
  stripRegionFromAddress
} from '@/platform/location.js'
import {
  loadNativeFormDefinition,
  normalizeOptions,
  parseJson
} from '@/platform/native-form.js'
import { findMenu, formatRegion, openForm } from '@/platform/business-runtime.js'
import { canAddMenuRecord } from '@/platform/menu-permission.js'
import { IOT_DEVICE_TABLE, IOT_SELECTOR_FIELDS, deviceIoTField, deviceIoTMenuId,
  deviceIoTSelectorField, deviceIoTWhere, installationIoTSelectionValues, newIoTDeviceDefaults } from './device-iot-actions.mjs'
import { loadFormRecord } from './native-table.js'
import {
  TERMINATION_TABLE, terminationFromOrder,
  terminationOrderValues, bindTerminationOrder
} from './contract-termination.mjs'
import { normalizeUploadItems } from '@/platform/display.js'
import { userOrganizationValues } from './user-organization.mjs'
import { userRoleLevel } from './user-role-level.mjs'
import { iotFormPresentation, iotSnapshotPresentation } from './iot-form-presentation.mjs'
import {
  V8,
  getUser,
  getVerifiedCurrentUser,
  post
} from '@/utils/request.js'
import {
  calculateProposalCosts,
  isProposalCalculationField,
  proposalInheritedValues,
  proposalInitialValues
} from './proposal-calculation.js'
import {
  calculateInstallationPointCosts,
  aggregateInstallationPointCosts,
  proposalCostYears,
  validateProposalCostInputs
} from './proposal-cost-model.mjs'
import { XJY_CUSTOMER_DEFAULT_REGION } from './customer-location.mjs'
import { installationPositionButtonVisible } from './order-installation-button-visibility.mjs'
import {
  createOrderDraftLifecycle,
  isInitializedRenewalOrder,
  isRenewalOrder,
  isReusedInstallationPosition,
  renewalDateValues,
  renewalFieldPresentation,
  renewalPositionSubmitValues
} from './order-renewal.mjs'
import { proposalCostFieldPresentation } from './proposal-cost-presentation.mjs'
import {
  PROPOSAL_INSTALLATION_DEFAULT_PEOPLE,
  proposalInstallationDeviceValues
} from './proposal-installation-points.mjs'
import { childDraftRows, findChildDraftGroup } from '@/platform/child-form-drafts.mjs'
import { casePhotoField, caseFieldDescription } from './case-form.mjs'
import {
  CUSTOMER_FOLLOW_FIELDS,
  customerFollowScopeValues
} from './customer-follow-scope.mjs'
import { followupApprovalDefaultValues } from './followup-approval-defaults.mjs'
import { SUPPLIER_CONTACT_TABLE, followupParty, followupPartyValues, followupContactQuery, followupPartnerContact, linkedFollowupPartyType } from './followup-party.mjs'
import { leadFollowupDefaultValues } from './lead-followup-defaults.mjs'
import {
  normalizedOrderProductPrices,
  createOrderProductPricing
} from './order-product-cooperation.mjs'
import {
  emptyOrderAmountValues,
  loadOrderAmountValues,
  orderSummarySubmitValues,
  orderSummaryValues
} from './order-summary.mjs'
import {
  orderInitialCustomerDefaults,
  orderCustomerSourceValues
} from './order-contract.mjs'
import {
  canGenerateDeviceQrCode,
  createDeviceQrCodeAdapters,
  generateDeviceQrCode,
  resolveDeviceProductId,
  withDeviceActionTimeout
} from './device-detail-actions.mjs'

const CUSTOMER_TABLE = 'diy_kehu'
const CUSTOMER_CASE_TABLE = 'diy_anli'
const CASEBOOK_TABLE = 'diy_anlice'
const CASEBOOK_CASE_TABLE = 'diy_anlice_child'
// zhy：合同订单在所有移动端入口共用同一表单钩子，避免“我的订单”和客户订单 Tab 行为不一致。
const ORDER_TABLE = 'diy_dingdan'
function isTerminationForm(context) {
  return String(context.tableName || '').toLowerCase() === 'diy_duanyueshenqing'
}
function isDeviceForm(context) {
  return String(context.tableName || '').toLowerCase() === 'diy_kehusb'
}
const ORDER_PRODUCT_TABLE = 'diy_dingdansp'
const PRODUCT_TABLE = 'diy_shangpin'
const ORDER_PRODUCT_CONSUMABLE_TABLE = 'diy_dingdansphc'
const ORDER_RENEWAL_TYPE = '老客户续签订单'
const INSTALLATION_POSITION_TABLE = 'diy_shebeiwz'
const INSTALLATION_CONTACT_FIELDS = { LianxiR: 'AnzhuangLXR', Dianhua: 'AnzhuangLXRDH' }
const openOrderForms = new Map()
const INSTALLATION_POSITION_CODE_FIELD = 'ShangpinBH'
const INSTALLATION_POSITION_CODE_ENGINE = 'create_unique_value'
const INSTALLATION_POSITION_LOCATION_FIELDS = {
  address: 'AnzhuangWZ',
  latitude: 'AnzhuangWZ_Lat',
  longitude: 'AnzhuangWZ_Lng'
}
const CUSTOMER_ADDRESS_TABLE = 'diy_kehudz'
const CHECKIN_TABLE = 'diy_location'
// zhy：跟进记录及联系人表，用于新增跟进时按客户加载联系人。
const FOLLOWUP_TABLE = 'diy_genjinjl'
const LEAD_TABLE = 'diy_xiansuo'
const LEAD_FOLLOWUP_TABLE = 'diy_xiansuogjjl'
const CONTACT_TABLE = 'Diy_LianxiR'
const CUSTOMER_CARE_TABLE = 'diy_kehuguanhuai'
// zhy：客户方案表及设备联动字段集中配置。
const PROPOSAL_TABLE = 'diy_kehufaxx'
const PROPOSAL_FIELDS = {
  proposalName: 'FanganMC',
  deviceModel: 'ShebeiXH',
  deviceModelId: 'ShebeiXHID',
  deviceName: 'ShebeiMC',
  rentalPrice: 'ShebeiDJZL',
  buyoutPrice: 'ShebeiDJ',
  filterPrice: 'GenghuanLXJG',
  installationPositionCount: 'ChangsuoDWSL',
  expectedCooperationDate: 'YujiHZSJ',
  bottledWaterPrice: 'TongzhuangSDJ',
  rentalDeviceCount: 'HezuoHYSSBSL',
  rentalTrialYears: 'ShisuanNS',
  buyoutDeviceCount: 'HezuoHYSSBSLMD',
  buyoutTrialYears: 'ShisuanNSMD'
}
const AMAP_REVERSE_GEOCODE_ENGINE = 'xjy-amap-regeo'
const CUSTOMER_LOCATION_FIELDS = {
  region: 'Chengshi',
  address: 'XiangxiDZ',
  latitude: 'KehuDT_Lat',
  longitude: 'KehuDT_Lng'
}
const ORDER_LOCATION_FIELDS = {
  region: 'Chengshi',
  address: 'XiangxiDZ',
  latitude: ['DingdanDT_Lat', 'DingdanDZ_Lat', 'KehuDT_Lat'],
  longitude: ['DingdanDT_Lng', 'DingdanDZ_Lng', 'KehuDT_Lng']
}
const AFTER_SALES_TABLE = 'diy_shouhoudd'
const AFTER_SALES_LOCATION_FIELDS = {
  region: 'Chengshi',
  address: 'Dizhi',
  latitude: ['ShouhouDT_Lat', 'ShouhouDZ_Lat', 'KehuDT_Lat'],
  longitude: ['ShouhouDT_Lng', 'ShouhouDZ_Lng', 'KehuDT_Lng']
}
const CHECKIN_FIELDS = {
  targetType: 'BaifangDXLX',
  customerId: 'KehuID',
  customerName: 'BaifangDX',
  address: 'DakaDD',
  longitude: 'DakaDD_Lng',
  latitude: 'DakaDD_Lat',
  time: 'DakaSJ',
  userName: 'DakaR'
}
// zhy：集中维护跟进表单联动字段，避免在初始化和客户切换逻辑中散落字段名。
const FOLLOWUP_FIELDS = {
  targetType: 'BaifangDXLX',
  targetName: 'KehuMC',
  customerId: 'KehuID',
  customerName: 'KehuMC',
  contacts: 'BeibaiFR',
  user: 'BaifangR',
  time: 'GenjinSJ',
  effective: 'GuanjianJCR',
  approvalStatus: 'ShenpiZT',
  approvalStatusValue: 'ShenpiZTZ'
}
const LEAD_FOLLOWUP_FIELDS = {
  leadName: 'XiansuoMC',
  leadId: 'XiansuoID',
  user: 'GenjinR',
  time: 'GenjinSJ'
}
const CONTACT_FIELDS = {
  customerId: 'KehuID',
  customerName: 'SuoshuKH'
}
const CUSTOMER_CARE_FIELDS = {
  customerId: 'KehuID',
  customerName: 'KehuMC',
  contact: 'LianxiR',
  contactId: 'LianxiRID',
  quantity: 'Shuliang',
  unitPrice: 'Danjia',
  totalPrice: 'Zongjia'
}
const CUSTOMER_PERSONNEL_LINKS = [
  {
    sourceNames: ['ZhuanxiangYSR'],
    sourceLabels: ['专项验收人员'],
    phoneName: 'ZhuanxiangYSRDH',
    phoneLabel: '专项验收人电话',
    idName: 'ZhuanxiangYSRID'
  },
  {
    sourceNames: ['FuzeR'],
    sourceLabels: ['负责人'],
    phoneName: 'FuzeRDH',
    phoneLabel: '负责人电话',
    idName: 'FuzeRID'
  },
  {
    sourceNames: ['ZhuanshuKF', 'ZhaunshuKF'],
    sourceLabels: ['专属客服'],
    phoneName: 'ZhuanshuKFDH',
    phoneLabel: '专属客服电话',
    // 列表按人员 ID 授权，名称与电话不足以建立专属客服的数据关联。
    idName: 'ZhuanshuKFID'
  },
  {
    sourceNames: ['ShouhouRY'],
    sourceLabels: ['售后人员'],
    phoneName: 'ShouhouRYDH',
    phoneLabel: '售后人员电话',
    idName: 'ShouhouRYID'
  }
]
// zhy：集中维护订单客户、负责人、安装人及新增默认值字段，包含需要随表单提交的隐藏 Id。
const ORDER_FIELDS = {
  customerId: 'KehuID',
  customerName: 'KehuMC',
  contact: 'LianxiR',
  contactPhone: 'LianxiDH',
  installationContact: 'AnzhuangLXR',
  installationPhone: 'AnzhuangLXRDH',
  city: 'Chengshi',
  address: 'XiangxiDZ',
  owner: 'YewuY',
  ownerId: 'YewuYID',
  ownerPhone: 'YewuYDH',
  serviceAgent: 'ZhaunshuKF',
  serviceAgentId: 'ZhaunshuKFID',
  serviceAgentPhone: 'ZhuanshuKFDH',
  specialInspector: 'ZhuanxiangYSR',
  specialInspectorId: 'ZhuanxiangYSRID',
  specialInspectorPhone: 'ZhuanxiangYSRDH',
  afterSales: 'ShouhouRY',
  afterSalesId: 'ShouhouRYID',
  afterSalesPhone: 'ShouhouRYDH',
  orderType: 'XinLDD',
  orderDate: 'XiadanRQ',
  renewalOrderNumber: 'XQDingdanBH',
  renewalState: 'DingdanSFXQ',
  contractAttachment: 'HetongFJ',
  contractUploadState: 'IsDingdanHT',
  contractEnd: 'HetongJSSJ',
  contractState: 'HetongZT',
  installer: 'AnzhuangR',
  installerId: 'AnzhuangRID',
  installerPhone: 'AnzhuangRDH'
}
const ORDER_CUSTOMER_SELECT_FIELDS = [
  'Id', 'KehuMC', 'LianxiR', 'LianxiDH', 'Chengshi', 'XiangxiDZ',
  'AnzhuangLXR', 'AnzhuangLXRDH',
  'FuzeR', 'FuzeRID', 'FuzeRDH',
  'ZhuanshuKF', 'ZhuanshuKFID', 'ZhuanshuKFDH',
  'ZhuanxiangYSR', 'ZhuanxiangYSRID', 'ZhuanxiangYSRDH',
  'ShouhouRY', 'ShouhouRYID', 'ShouhouRYDH'
]
const ORDER_PERSONNEL_LINKS = [
  {
    source: ORDER_FIELDS.specialInspector,
    id: 'specialInspectorId',
    phone: 'specialInspectorPhone',
    idLabel: '专项验收人员ID',
    phoneLabel: '专项验收人电话'
  },
  {
    source: ORDER_FIELDS.owner,
    id: 'ownerId',
    phone: 'ownerPhone',
    idLabel: '负责人ID',
    phoneLabel: '负责人电话'
  },
  {
    source: ORDER_FIELDS.serviceAgent,
    id: 'serviceAgentId',
    phone: 'serviceAgentPhone',
    idLabel: '专属客服ID',
    phoneLabel: '专属客服电话'
  },
  {
    source: ORDER_FIELDS.afterSales,
    id: 'afterSalesId',
    phone: 'afterSalesPhone',
    idLabel: '售后人员Id',
    phoneLabel: '售后人员电话'
  },
  {
    source: ORDER_FIELDS.installer,
    id: 'installerId',
    phone: 'installerPhone',
    idLabel: '安装人Id',
    phoneLabel: '安装人电话'
  }
]
const PERSON_ID_KEYS = ['Id', 'ID', 'id', 'UserId', 'UserID', 'userId', 'Value', 'value']
const PERSON_PHONE_KEYS = [
  'Phone', 'phone', 'Mobile', 'mobile', 'MobilePhone', 'mobilePhone',
  'ShoujiH', 'Shouji', 'Tel', 'Telephone', 'LianxiDH', 'PhoneNumber'
]

function isCustomerAdd(context) {
  return String(context.tableName || '').toLowerCase() === CUSTOMER_TABLE &&
    context.mode === 'Add' && !context.rowId
}

function isCustomerForm(context) {
  return String(context.tableName || '').toLowerCase() === CUSTOMER_TABLE
}

function isCustomerCaseForm(context) {
  return [CUSTOMER_CASE_TABLE, CASEBOOK_CASE_TABLE].includes(String(context.tableName || '').toLowerCase())
}

async function initializeCustomerCaseMerchant(context) {
  if (!isCustomerCaseForm(context) || context.mode !== 'Add' || context.rowId) return {}
  // 新增页和保存共用同一次身份回源，隐藏商家 Id 也随提交传递；编辑时保留原记录归属。
  if (!context.state.caseMerchantPromise) {
    context.state.caseMerchantPromise = V8.ApiEngine.Run('platform-current-user', {}).then((result) => {
      const user = result?.Data?.CurrentUser || result?.Data
      if (Number(result?.Code) !== 1 || !user?.Id) {
        throw new Error(result?.Msg || '当前账号的商家信息获取失败，请重试')
      }
      return { TenantId: user.TenantId || '', TenantName: user.TenantName || '' }
    }).catch((error) => {
      context.state.caseMerchantPromise = null
      throw error
    })
  }
  const values = await context.state.caseMerchantPromise
  context.patchForm(values)
  return values
}

function isCustomerCaseView(context) {
  const tableName = String(context.tableName || '').toLowerCase()
  return [CUSTOMER_CASE_TABLE, CASEBOOK_CASE_TABLE].includes(tableName) && context.mode === 'View'
}

function customerCasePoster(context) {
  const isCasebookCase = String(context.tableName || '').toLowerCase() === CASEBOOK_CASE_TABLE
  return {
    eyebrow: 'XINJIYUAN COOPERATIVE CASE',
    brandImage: '/static/xjy/anli/cunse.png',
    brandSubtitle: '新纪源 · 新商净',
    titleField: 'Biaoti',
    // 子表已保留语义字段 KehuGK/KehuPJ，优先使用它们以兼容历史收录记录。
    introField: 'KehuGK',
    photoField: isCasebookCase ? 'KehuALZP' : 'Tupian',
    merchantField: 'TenantName',
    metaFields: [
      { label: '客户名称', field: 'KehuMC' },
      { label: '所属城市', field: 'Chengshi' }
    ],
    rows: [
      { label: '合作时间', field: isCasebookCase ? 'DateTime340' : 'HezuoSJ', badge: { image: '/static/xjy/anli/oen_energy.png', icon: 'energy', text: '1级', subtext: '能效', tone: 'teal' } },
      { label: '合作内容', field: isCasebookCase ? 'Textarea579' : 'HezuoNR', badge: { image: '/static/xjy/anli/water_energy.png', icon: 'water', text: '1级', subtext: '水效', tone: 'blue' } },
      { label: '客户评价', field: 'KehuPJ', badge: { image: '/static/xjy/anli/save_electric.png', icon: 'saving', text: '30%~50%', subtext: '节电', tone: 'green' } },
      { label: '数据证明', field: isCasebookCase ? 'Textarea749' : 'ShujuZM', badge: { image: '/static/xjy/anli/reverse_perco.png', icon: 'filter', text: '5级', subtext: '反渗透', tone: 'red' } }
    ],
    footerNote: '一站式商用饮水解决方案服务商',
    footerTagField: isCasebookCase ? 'Select178' : 'KehuLX',
    photoEmptyText: '暂未上传客户案例照片'
  }
}

// zhy：按表名识别订单表单；联动同时适用于新增和编辑，默认值仅适用于新增。
function isOrderForm(context) {
  return String(context.tableName || '').toLowerCase() === ORDER_TABLE
}

function isOrderAdd(context) {
  return isOrderForm(context) && context.mode === 'Add' && !context.rowId
}

function isAfterSalesForm(context) {
  return String(context.tableName || '').toLowerCase() === AFTER_SALES_TABLE
}

function isDeviceFaultForm(context) {
  return String(context.tableName || '').toLowerCase() === 'diy_xjy_iot_fault'
}

function isOrderProductForm(context) {
  return String(context.tableName || '').toLowerCase() === ORDER_PRODUCT_TABLE
}

async function refreshInstallationSelectorVisibility(context) {
  if (!isOrderProductForm(context)) return
  const requestId = Number(context.state.installationSelectorVisibilityRequestId || 0) + 1
  context.state.installationSelectorVisibilityRequestId = requestId
  context.state.installationSelectorVisible = false
  const childField = (context.definition?.childFields || []).find((field) => field.Name === 'AnzhuangWZ')
  const menuId = String(childField?.config?.TableChildSysMenuId || '').trim()
  if (!menuId) return
  try {
    const result = await post('/apiengine/platform-sys-menu?Action=GetSysMenuModel', { Id: menuId })
    if (requestId === context.state.installationSelectorVisibilityRequestId) {
      context.state.installationSelectorVisible = Number(result?.Code) === 1 &&
        installationPositionButtonVisible(result.Data?.PageBtns)
    }
  } catch (error) {
    if (requestId === context.state.installationSelectorVisibilityRequestId) {
      context.state.installationSelectorVisible = false
    }
  }
}

function isInstallationPositionForm(context) {
  return String(context.tableName || '').toLowerCase() === INSTALLATION_POSITION_TABLE
}

function isInstallationPositionAdd(context) {
  return isInstallationPositionForm(context) &&
    context.mode === 'Add' && !context.rowId
}

function isInstallationPositionEditable(context) {
  return isInstallationPositionForm(context) && ['Add', 'Edit'].includes(context.mode)
}

function installationIoTActionField(context, action) {
  const field = deviceIoTField(context.definition, action)
  const readonly = String(field?.Readonly ?? field?.ReadOnly ?? '').toLowerCase()
  return isInstallationPositionEditable(context) && !isReusedInstallationPosition(context.form)
    && field?.visible && !['1', 'true'].includes(readonly) ? field : null
}

async function installationIoTDefaults(context) {
  const form = context.form
  const productId = String(form.DingdanSPID || context.defaultValues?.DingdanSPID || '').trim()
  if (!productId) throw new Error('请先保存所属订单商品')
  const draft = await loadFormRecord({ tableName: ORDER_PRODUCT_TABLE, rowId: productId })
  const auth = context.tableChildAuth
  const access = auth?.ParentRowId === productId ? {
    ...(auth.ParentSysMenuId ? { _SysMenuId: auth.ParentSysMenuId } : {}),
    ...(auth.Parent ? { _TableChildAuth: auth.Parent } : {})
  } : {}
  const productResult = draft || await V8.FormEngine.GetFormData(ORDER_PRODUCT_TABLE, { Id: productId, ...access })
  if (Number(productResult?.Code) !== 1 || !productResult.Data) throw new Error(productResult?.Msg || '所属订单商品读取失败')
  const product = productResult.Data
  let merchant = product
  // 草稿通过现有订单接口确定归属，已保存合同以合同本身的商家为准。
  if (!draft && product.DingdanID) {
    const orderAccess = auth?.Parent?.ParentRowId === product.DingdanID && auth.Parent.ParentSysMenuId
      ? { _SysMenuId: auth.Parent.ParentSysMenuId } : {}
    const order = await V8.FormEngine.GetFormData(ORDER_TABLE, {
      Id: product.DingdanID, _SelectFields: ['Id', 'TenantId', 'TenantName'], ...orderAccess
    })
    if (Number(order?.Code) !== 1 || !order.Data) throw new Error(order?.Msg || '所属合同订单读取失败')
    merchant = order.Data
  }
  if (!String(merchant.TenantId || '').trim()) throw new Error('所属合同订单缺少商家信息')
  return newIoTDeviceDefaults({
    ShangpinMC: product.ShangpinMC, ShangpinXH: form.ShangpinXH || product.ShangpinXH,
    AnzhuangWZ: form.AnzhuangWZ, TenantId: merchant.TenantId, TenantName: merchant.TenantName
  })
}

function stageInstallationIoT(context, values) {
  // 只在保存点位时提交关联 Id，名称由后端使用当前设备资料重算。
  context.state.installationIoTValues = { IoTDeviceId: values.IoTDeviceId }
  context.patchForm(values)
}

function installationPositionCodeField(context) {
  // 线上历史表可能使用 ShangpinBH 或 ShebeiBH，以当前元数据中“设备编号”的真实字段为准。
  const labelledField = findField(context, '__device_number__', '设备编号')
  return labelledField && labelledField.Name
    ? labelledField.Name
    : fieldName(context, INSTALLATION_POSITION_CODE_FIELD)
}

function isCustomerAddressForm(context) {
  return String(context.tableName || '').toLowerCase() === CUSTOMER_ADDRESS_TABLE
}

function isCustomerAddressAdd(context) {
  return isCustomerAddressForm(context) && context.mode === 'Add' && !context.rowId
}

function isCheckinForm(context) {
  return String(context.tableName || '').toLowerCase() === CHECKIN_TABLE
}

function isCheckinAdd(context) {
  return isCheckinForm(context) &&
    context.mode === 'Add' && !context.rowId
}

function isCheckinEditable(context) {
  return isCheckinForm(context) && ['Add', 'Edit'].includes(context.mode)
}

function isFollowupAdd(context) {
  return isFollowupForm(context) && context.mode === 'Add' && !context.rowId
}

function isLeadFollowupForm(context) {
  return String(context.tableName || '').toLowerCase() === LEAD_FOLLOWUP_TABLE
}

function isLeadFollowupAdd(context) {
  return isLeadFollowupForm(context) && context.mode === 'Add' && !context.rowId
}

function isPrimaryFollowupForm(context) {
  return String(context.tableName || '').toLowerCase() === FOLLOWUP_TABLE
}

function isFollowupForm(context) {
  if (isPrimaryFollowupForm(context)) return true
  // zhy：项目合伙人跟进记录与普通跟进记录使用同一组核心字段，
  // 不依赖租户动态表名，按字段结构复用当前用户、当天日期及客户联系人联动。
  return [
    FOLLOWUP_FIELDS.customerName,
    FOLLOWUP_FIELDS.contacts,
    FOLLOWUP_FIELDS.user,
    FOLLOWUP_FIELDS.time
  ].every((name) => Boolean(findField(context, name)))
}

function isVisitTargetPresentationForm(context) {
  return (isCheckinForm(context) || isPrimaryFollowupForm(context)) &&
    ['Add', 'Edit', 'View'].includes(context.mode)
}

function visitTargetNameField(context) {
  return fieldName(
    context,
    isPrimaryFollowupForm(context) ? FOLLOWUP_FIELDS.targetName : CHECKIN_FIELDS.customerName,
    '拜访对象'
  )
}

function isContactForm(context) {
  return String(context.tableName || '').toLowerCase() === CONTACT_TABLE.toLowerCase()
}

function isSupplierContactForm(context) {
  return String(context.tableName || '').toLowerCase() === SUPPLIER_CONTACT_TABLE.toLowerCase()
}

function isCustomerCareForm(context) {
  return String(context.tableName || '').toLowerCase() === CUSTOMER_CARE_TABLE
}

function isProposalForm(context) {
  return String(context.tableName || '').toLowerCase() === PROPOSAL_TABLE
}

function isProposalAdd(context) {
  return isProposalForm(context) && context.mode === 'Add' && !context.rowId
}

function proposalSummaryValues(costFields, deviceCount) {
  // 租赁和买断是同一批设备的两种报价，设备总数只取其中一份。
  const total = deviceCount ?? costFields.HezuoHYSSBSL ?? costFields.HezuoHYSSBSLMD
  return total == null ? costFields : { ...costFields, ShebeiZS: String(total) }
}

function isProposalInstallationChild(field = {}) {
  const config = field.config || {}
  const title = [
    field.Label,
    field.Name,
    config.TableChildSysMenuName,
    config.TableChild?.Title
  ].filter(Boolean).join(' ')
  return /安装点位|安装位置/.test(title)
}

function isOrderProductInstallationChild(field = {}) {
  const config = field.config || {}
  const tableName = String(config.TableChildTableName || config.TableChild?.TableName || '').toLowerCase()
  if (tableName === INSTALLATION_POSITION_TABLE) return true
  const title = [field.Label, field.Name, config.TableChildSysMenuName, config.TableChild?.Title]
    .filter(Boolean)
    .join(' ')
  return /安装位置/.test(title)
}

function fieldName(context, expectedName, expectedLabel = '') {
  const definition = context.definition || {}
  const fields = definition.layoutFields || definition.fields || []
  const expected = String(expectedName || '').toLowerCase()
  const field = fields.find((item) => String(item.Name || '').toLowerCase() === expected) ||
    (expectedLabel
      ? fields.find((item) => String(item.Label || '').trim() === expectedLabel)
      : null)
  return field && field.Name ? field.Name : expectedName
}

function findField(context, expectedName, expectedLabel = '') {
  const definition = context.definition || {}
  const groupedFields = (definition.groups || []).reduce(
    (result, group) => result.concat(group.fields || []),
    []
  )
  const fields = groupedFields.concat(definition.fields || [], definition.layoutFields || [])
  const expected = String(expectedName || '').toLowerCase()
  return fields.find((item) => String(item.Name || '').toLowerCase() === expected) ||
    (expectedLabel
      ? fields.find((item) => String(item.Label || '').trim() === expectedLabel)
      : null)
}

function definitionFields(context) {
  const definition = context.definition || {}
  const groupedFields = (definition.groups || []).reduce(
    (result, group) => result.concat(group.fields || []),
    []
  )
  const fields = groupedFields.concat(definition.fields || [], definition.layoutFields || [])
  return fields.filter((field, index) => field && fields.indexOf(field) === index)
}

function configuredCoordinateFieldName(context, candidates, axis) {
  const fields = definitionFields(context)
  const expectedNames = (Array.isArray(candidates) ? candidates : [candidates])
    .map((name) => String(name || '').toLowerCase())
    .filter(Boolean)
  const exact = fields.find((field) => expectedNames.includes(String(field.Name || '').toLowerCase()))
  if (exact && exact.Name) return exact.Name

  const labelPattern = axis === 'latitude' ? /纬度|latitude/i : /经度|longitude/i
  const namePattern = axis === 'latitude'
    ? /(?:^|_)(?:lat|latitude)$/i
    : /(?:^|_)(?:lng|longitude)$/i
  const configured = fields.find((field) =>
    labelPattern.test(String(field.Label || '')) || namePattern.test(String(field.Name || ''))
  )
  return configured && configured.Name ? configured.Name : ''
}

function businessAddressLocationConfig(context) {
  const fields = isOrderForm(context)
    ? ORDER_LOCATION_FIELDS
    : isAfterSalesForm(context)
      ? AFTER_SALES_LOCATION_FIELDS
      : null
  if (!fields) return null
  return {
    regionName: fieldName(context, fields.region, '城市'),
    addressName: fieldName(context, fields.address, isOrderForm(context) ? '详细地址' : '地址'),
    latitudeName: configuredCoordinateFieldName(context, fields.latitude, 'latitude'),
    longitudeName: configuredCoordinateFieldName(context, fields.longitude, 'longitude')
  }
}

function findFieldCopies(context, expectedName, expectedLabel = '') {
  // zhy：ViewSchema 可能复制字段对象，需要同步更新分组、可见字段和完整字段中的所有副本。
  const definition = context.definition || {}
  const groupedFields = (definition.groups || []).reduce(
    (result, group) => result.concat(group.fields || []),
    []
  )
  const candidates = groupedFields.concat(definition.fields || [], definition.layoutFields || [])
  const expected = String(expectedName || '').toLowerCase()
  const matches = candidates.filter((item) =>
    String(item && item.Name || '').toLowerCase() === expected ||
    (expectedLabel && String(item && item.Label || '').trim() === expectedLabel)
  )
  return matches.filter((field, index) => matches.indexOf(field) === index)
}

function personValue(row, keys) {
  if (!row || typeof row !== 'object') return ''
  for (const key of keys) {
    const value = row[key]
    if (value !== undefined && value !== null && String(value).trim()) return value
  }
  return ''
}

function personnelLink(field) {
  const name = String(field && field.Name || '').toLowerCase()
  const label = String(field && field.Label || '').trim()
  return CUSTOMER_PERSONNEL_LINKS.find((link) =>
    link.sourceNames.some((item) => String(item).toLowerCase() === name) ||
    link.sourceLabels.includes(label)
  )
}

function isCustomerOwnerField(field) {
  const name = String(field && field.Name || '').toLowerCase()
  const label = String(field && field.Label || '').trim()
  return name === CUSTOMER_FOLLOW_FIELDS.owner.toLowerCase() || label === '负责人'
}

function applyCustomerFollowScope(context, overrides = {}) {
  const values = customerFollowScopeValues({
    ...context.form,
    ...overrides
  })
  context.patchForm(values)
  context.state.customerFollowScopeValues = values
  return values
}

function selectedPersonId(payload, row) {
  const direct = personValue(row, PERSON_ID_KEYS)
  if (direct !== '') return direct
  const field = payload && payload.field || {}
  const config = field.config || {}
  const saveField = String(config.SelectSaveField || '')
  if (/id$/i.test(saveField) && payload.value !== undefined && payload.value !== null) {
    return payload.value
  }
  return ''
}

function selectedRow(payload = {}) {
  // zhy：兼容原生选择控件直接返回 raw，以及 option.raw 两种单选事件结构。
  return payload.raw && typeof payload.raw === 'object'
    ? payload.raw
    : payload.option && payload.option.raw && typeof payload.option.raw === 'object'
      ? payload.option.raw
      : {}
}

function orderFieldName(context, key, label = '') {
  return fieldName(context, ORDER_FIELDS[key], label)
}

function orderCustomerValues(context, row = {}, cleared = false) {
  // 切换客户时整组覆盖（包括空值），防止新客户缺少某项时遗留上一客户的联系人或服务人员。
  const sourceValues = orderCustomerSourceValues(row, cleared)
  const labels = {
    customerId: '客户Id',
    customerName: '客户名称',
    contact: '联系人',
    contactPhone: '联系电话',
    installationContact: '安装联系人',
    installationPhone: '安装联系人电话',
    city: '城市',
    address: '详细地址',
    owner: '负责人',
    ownerId: '负责人ID',
    ownerPhone: '负责人电话',
    serviceAgent: '专属客服',
    serviceAgentId: '专属客服ID',
    serviceAgentPhone: '专属客服电话',
    specialInspector: '专项验收人员',
    specialInspectorId: '专项验收人员ID',
    specialInspectorPhone: '专项验收人电话',
    afterSales: '售后人员',
    afterSalesId: '售后人员Id',
    afterSalesPhone: '售后人员电话'
  }
  return Object.fromEntries(Object.entries(sourceValues).map(([key, value]) => [
    orderFieldName(context, key, labels[key]),
    value
  ]))
}

function applyOrderValues(context, values = {}) {
  // zhy：同时更新页面和提交态，确保不可见的负责人/安装人 Id 也能正常落库。
  context.patchForm(values)
  context.state.orderValues = {
    ...(context.state.orderValues || {}),
    ...values
  }
  return values
}

function afterSalesCustomerValues(context, row = {}) {
  const values = orderCustomerSourceValues(row)
  return {
    [fieldName(context, 'KehuID', '客户Id')]: values.customerId,
    [fieldName(context, 'KehuMC', '客户名称')]: values.customerName,
    [fieldName(context, 'AnzhuangLXR', '安装联系人')]: values.installationContact,
    [fieldName(context, 'AnzhuangLXRDH', '安装联系人电话')]: values.installationPhone,
    [fieldName(context, 'Chengshi', '城市')]: values.city,
    [fieldName(context, 'Dizhi', '地址')]: values.address
  }
}

function applyAfterSalesCustomer(context, values) {
  context.patchForm(values)
  context.state.afterSalesCustomerFields = Object.keys(values)
  // 切换客户后不能让之前手动定位的地址在提交阶段覆盖新客户地址。
  context.state.businessLocationValues = {}
}

async function loadAfterSalesCustomer(context, row, initial = false) {
  const requestId = (context.state.afterSalesCustomerRequestId || 0) + 1
  context.state.afterSalesCustomerRequestId = requestId
  context.state.afterSalesCustomerError = ''
  const customerId = personValue(row, ['Id', 'ID', 'id', 'KehuID', 'KehuId'])
  context.state.afterSalesCustomerLoading = Boolean(customerId)
  try {
    if (customerId) {
      const result = await V8.FormEngine.GetFormData(CUSTOMER_TABLE, {
        Id: customerId,
        _SelectFields: ['Id', 'KehuMC', 'AnzhuangLXR', 'AnzhuangLXRDH', 'Chengshi', 'XiangxiDZ']
      })
      if (requestId !== context.state.afterSalesCustomerRequestId) return
      if (!result || Number(result.Code) !== 1 || !result.Data) {
        throw new Error(result?.Msg || '客户资料读取失败，请重新选择客户')
      }
      row = result.Data
    }
    // 客户选择与清空都递增代次，慢请求不能把旧客户资料回填到新选择。
    if (requestId !== context.state.afterSalesCustomerRequestId) return
    const values = afterSalesCustomerValues(context, row)
    applyAfterSalesCustomer(context, initial
      ? orderInitialCustomerDefaults(values, context.defaultValues)
      : values)
  } catch (error) {
    if (requestId !== context.state.afterSalesCustomerRequestId) return
    context.state.afterSalesCustomerError = error?.message || error?.Msg || '客户资料读取失败，请重新选择客户'
    throw new Error(context.state.afterSalesCustomerError)
  } finally {
    if (requestId === context.state.afterSalesCustomerRequestId) {
      context.state.afterSalesCustomerLoading = false
    }
  }
}

async function initializeOrder(context) {
  // zhy：仅为空字段设置新增默认值，保留路由或业务侧已经传入的订单数据。
  const defaults = {
    [orderFieldName(context, 'orderType', '订单类型')]: '老客户新增订单',
    [orderFieldName(context, 'orderDate', '下单日期')]: currentDate(),
    [orderFieldName(context, 'contractState', '合同状态')]: '未断约',
    [orderFieldName(context, 'renewalState', '订单是否续签')]: '未续签'
  }
  const emptyDefaults = Object.fromEntries(
    Object.entries(defaults).filter(([name]) => isEmptyFormValue(context.form[name]))
  )
  applyOrderValues(context, emptyDefaults)

  // 客户资料只是新增订单的初始快照；编辑页必须保留订单自己的可修改值。
  if (!isOrderAdd(context)) return

  // 续签先建立服务器受控草稿，再复制独立合同明细；刷新或返回不能覆盖用户已改的资料。
  await initializeOrderDraft(context)
  if (isRenewalOrder(context.form)) return

  // 从客户/合作客户的订单 Tab 进入时只有客户 Id、名称，没有触发客户选择事件。
  // 路由明确传入的字段优先，未显式传入的字段才从客户主数据补齐。
  const customerId = context.form[orderFieldName(context, 'customerId', '客户Id')]
  if (!customerId) return
  try {
    const result = await V8.FormEngine.GetFormData(CUSTOMER_TABLE, {
      Id: customerId,
      _SelectFields: ORDER_CUSTOMER_SELECT_FIELDS
    })
    if (result && Number(result.Code) === 1 && result.Data) {
      applyOrderValues(context, orderInitialCustomerDefaults(
        orderCustomerValues(context, result.Data),
        context.defaultValues
      ))
    }
  } catch (error) {
    // 客户联动属于便捷回填，读取失败不阻断订单新增，用户仍可手动选择客户或负责人。
  }
}

function orderDraftLifecycle(context) {
  if (!context.state.orderDraftLifecycle) {
    context.state.orderDraftLifecycle = createOrderDraftLifecycle({
      run: (key, params) => V8.ApiEngine.Run(key, params)
    })
  }
  return context.state.orderDraftLifecycle
}

async function initializeOrderDraft(context) {
  const orderId = context.draftRowId || context.form.Id || context.defaultValues?.Id
  const customerId = context.form.KehuID || ''
  context.state.orderDraftLoading = true
  context.state.orderDraftReady = false
  try {
    const lifecycle = orderDraftLifecycle(context)
    await lifecycle.begin({ orderId, customerId })
    const sourceOrderId = context.form.XQDingdanID
    if (sourceOrderId) {
      const inherited = await lifecycle.initialize({ orderId, customerId, sourceOrderId })
      if (context.state.orderDraftDisposed) return
      if (inherited.applyDefaults || !isInitializedRenewalOrder(context.form)) context.patchForm(inherited.defaults)
      context.state.renewalInitializedSource = sourceOrderId
      context.state.renewalSubmitFields = Object.keys(inherited.result?.Data?.Defaults || {})
      const skipped = inherited.result?.Data?.SkippedDevices || []
      if (skipped.length) uni.showToast({ title: `已跳过${skipped.length}台无效设备，请核对续签范围`, icon: 'none' })
    }
    context.state.orderDraftId = orderId
    context.state.orderDraftReady = true
  } finally {
    context.state.orderDraftLoading = false
  }
}

function requestChosenLocation(position = {}) {
  return new Promise((resolve, reject) => {
    uni.chooseLocation({ ...mapPickerCenter(position.latitude, position.longitude), success: resolve, fail: reject })
  })
}

function currentTimestamp() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
}

function currentDate() {
  return currentTimestamp().slice(0, 10)
}

function isProposalInstallationPointForm(context) {
  return String(context.tableName || '').toLowerCase() === 'diy_anzhuang_dw'
}

function currentMinuteTimestamp() {
  return currentTimestamp().slice(0, 16)
}

function isEmptyFormValue(value) {
  return value === undefined || value === null || value === '' ||
    (Array.isArray(value) && value.length === 0) ||
    (typeof value === 'string' && value.trim() === '[]')
}

function cooperationOptionKey(field, value) {
  const option = Array.isArray(field && field.options)
    ? field.options.find((item) => String(item && item.value) === String(value))
    : null
  const raw = option && option.raw && typeof option.raw === 'object' ? option.raw : {}
  return raw.Key ?? raw.key ?? ''
}

function isAfterSalesAdd(context) {
  return isAfterSalesForm(context) && context.mode === 'Add' && !context.rowId
}

function afterSalesStatusKey(context, value) {
  if (isEmptyFormValue(value)) return ''
  const key = cooperationOptionKey(findField(context, 'Zhuangtai'), value)
  if (!isEmptyFormValue(key)) return key
  // 新增初始化与状态字典并行加载；待接单对应租户 ShouHouDDZT 的 Key=1。
  if (value === '待接单') return 1
  throw new Error('任务状态选项尚未加载，请稍后重试')
}

function initializeAfterSalesDefaults(context) {
  if (!isAfterSalesAdd(context) || context.state.afterSalesDefaultsInitialized) return
  const values = {}
  if (isEmptyFormValue(context.form.Zhuangtai)) {
    values.Zhuangtai = '待接单'
    values.ZhuangtaiZ = 1
  } else if (context.form.Zhuangtai === '待接单' && isEmptyFormValue(context.form.ZhuangtaiZ)) {
    values.ZhuangtaiZ = 1
  }
  if (isEmptyFormValue(context.form.ZhipaiSJ)) values.ZhipaiSJ = currentTimestamp()
  if (isEmptyFormValue(context.form.ZhipaiR)) values.ZhipaiR = getUser()?.Name || ''
  context.patchForm(values)
  context.state.afterSalesDefaultsInitialized = true
}

function afterSalesDefaultSubmitValues(context) {
  if (!isAfterSalesAdd(context) || !context.state.afterSalesDefaultsInitialized) return {}
  // 隐藏状态值也必须提交；读取当前表单，保留用户在初始化后的修改。
  return {
    Zhuangtai: context.form.Zhuangtai,
    ZhuangtaiZ: afterSalesStatusKey(context, context.form.Zhuangtai),
    ZhipaiSJ: context.form.ZhipaiSJ,
    ZhipaiR: context.form.ZhipaiR
  }
}

function orderProductReadScope(context) {
  return {
    ...(context.menuId ? { _SysMenuId: context.menuId } : {}),
    ...(context.tableChildAuth ? { _TableChildAuth: context.tableChildAuth } : {})
  }
}

function orderProductConsumableField(context) {
  const fields = context.definition?.childFields || []
  // 标准 TableChild 配置保存目标表 Id；本租户用 SpLvXin + DingdanSPID 标识滤芯关系。
  // Label 可为空或由菜单名称生成，不能用显示文案判断是否存在授权字段。
  const configured = fields.find(field => field.Name === 'SpLvXin' &&
    field.config?.TableChildTableId && field.config?.TableChildFkFieldName === 'DingdanSPID')
  return configured || fields.find(field => {
    const config = field.config || {}
    return String(config.TableChildTableName || config.TableChild?.TableName || '').toLowerCase() === ORDER_PRODUCT_CONSUMABLE_TABLE
  })
}

function orderProductConsumableScope(context, id) {
  const field = orderProductConsumableField(context), tableId = context.definition?.table?.Id
  if (!field?.Id || !tableId || (!context.menuId && !context.tableChildAuth)) {
    throw new Error('滤芯明细授权信息不完整，请重新打开表单')
  }
  // 沿用页面真实父子授权链；子表菜单无独立读取权限时不能退为裸表查询。
  return { _TableChildAuth: {
    ParentFieldId: field.Id, ParentTableId: tableId, ParentSysMenuId: context.menuId || '',
    ParentRowId: String(id), ParentValue: String(id), ParentFormMode: context.mode || 'View',
    ...(context.tableChildAuth ? { Parent: context.tableChildAuth } : {})
  } }
}

async function orderProductFilterRows(context, form) {
  const id = context.rowId
  if (!id) return []
  const rows = [], seen = new Set()
  let native = false, expectedCount, hasStatistics, statisticsTotal
  for (let page = 1; page <= 10; page += 1) {
    let result
    if (!native) {
      result = await V8.ApiEngine.Run('xjy-order-renewal', {
        Action: 'DraftRows', TableName: ORDER_PRODUCT_CONSUMABLE_TABLE,
        ParentId: id, DingdanID: form.DingdanID, _PageIndex: page, _PageSize: 100
      })
      if (Number(result?.Code) !== 1) throw new Error(result?.Msg || '订单耗材读取失败')
      native = result.DataAppend?.UseNativeQuery === true
    }
    if (native) {
      result = await V8.FormEngine.GetTableData(ORDER_PRODUCT_CONSUMABLE_TABLE, {
        ...orderProductConsumableScope(context, id),
        _Where: [['DingdanSPID', '=', id]],
        _SelectFields: ['Id', 'YouhuiHLXZJ', 'GenghuanZQ', 'MeinianGHLXSL', 'LvxinDJ', 'YouhuiFD'],
        _OrderBy: 'Id', _OrderByType: 'ASC', _PageIndex: page, _PageSize: 100
      })
    }
    if (Number(result?.Code) !== 1 || !Array.isArray(result.Data)) throw new Error(result?.Msg || '订单耗材读取失败')
    if (native) {
      // 原生查询由菜单 SelectFields 决定明细列，_SelectFields 不保证金额列进入响应。
      // 沿用同一授权/父外键查询返回的后台合计，不能在小程序重算折扣或另查裸表。
      const statistics = result.DataAppend?.StatisticsFields
      const supplied = !!statistics && Object.prototype.hasOwnProperty.call(statistics, 'YouhuiHLXZJ')
      if (hasStatistics !== undefined && hasStatistics !== supplied) throw new Error('滤芯价格合计返回不一致，请重试')
      hasStatistics = supplied
      if (supplied) {
        const amount = statistics.YouhuiHLXZJ
        if (amount === null || amount === '' || !['string', 'number'].includes(typeof amount) ||
          !String(amount).trim() || !Number.isFinite(Number(amount)) || Number(amount) < 0) {
          throw new Error('后台滤芯价格合计无效，请核对滤芯明细')
        }
        const total = Number(Number(amount).toFixed(2))
        if (statisticsTotal !== undefined && statisticsTotal !== total) throw new Error('滤芯价格合计已变化，请重试')
        statisticsTotal = total
      }
    }
    const count = result.DataCount == null ? undefined : Number(result.DataCount)
    if (count !== undefined) {
      if (!Number.isInteger(count) || count < 0 || count > 1000) throw new Error('耗材明细过多或数量无效，请在平台核对')
      if (expectedCount !== undefined && expectedCount !== count) throw new Error('耗材明细已变化，请重试')
      expectedCount = count
    }
    for (const row of result.Data) {
      if (row.Id && seen.has(row.Id)) throw new Error('耗材明细分页重复，请重试')
      if (row.Id) seen.add(row.Id)
      rows.push(row)
    }
    if (expectedCount !== undefined && rows.length > expectedCount) throw new Error('耗材明细数量不一致，请重试')
    if (result.Data.length < 100 || rows.length === expectedCount) {
      if (expectedCount !== undefined && rows.length !== expectedCount) throw new Error('耗材明细未完整读取，请重试')
      return hasStatistics ? { rows, statisticsTotal } : rows
    }
  }
  throw new Error('耗材明细超过移动端核对范围，请在平台调整')
}

function orderProductPricing(context) {
  if (!context.state.orderProductPricing) {
    context.state.orderProductPricing = createOrderProductPricing({
      loadFilters: orderProductFilterRows,
      async loadRecord(ctx) {
        if (!ctx.rowId) return null
        let result = await V8.ApiEngine.Run('xjy-order-renewal', {
          Action: 'DraftRecord', TableName: ORDER_PRODUCT_TABLE, Id: ctx.rowId
        })
        if (Number(result?.Code) !== 1) throw new Error(result?.Msg || '订单商品读取失败')
        if (result.DataAppend?.UseNativeQuery === true) {
          result = await V8.FormEngine.GetFormData(ORDER_PRODUCT_TABLE, { Id: ctx.rowId, ...orderProductReadScope(ctx) })
        }
        if (Number(result?.Code) !== 1 || !result.Data || String(result.Data.Id) !== String(ctx.rowId)) {
          throw new Error(result?.Msg || '订单商品读取失败，请刷新后重试')
        }
        return result.Data
      },
      async loadProduct(ctx, form) {
        if (!form.HezuoFS || !form.ShangpinID) throw new Error('请先选择商品和合作方式')
        const result = await V8.FormEngine.GetFormData(PRODUCT_TABLE, {
          Id: form.ShangpinID, _SelectFields: ['Id', 'Yuanjia', 'Xianjia', 'ZulinYJ', 'ZulinXJ', 'GenghuanLXJG']
        })
        if (Number(result?.Code) !== 1 || !result.Data) throw new Error(result?.Msg || '商品价格读取失败')
        return result.Data
      },
      notify: title => uni.showToast({ title, icon: 'none' })
    })
  }
  return context.state.orderProductPricing
}

async function updateOrderProductCooperation(context, payload) {
  const cooperationKey = cooperationOptionKey(payload.field, payload.value)
  const values = { HezuoFS: String(payload.value || ''), HezuoFSZ: cooperationKey }
  context.patchForm(values)
  context.form = { ...context.form, ...values }
  await orderProductPricing(context).refresh(context, { reset: true, cooperationKey })
  return { handled: true }
}

async function loadDraftSummaryRows(table, orderId, limit) {
  const rows = []
  for (let page = 1; page <= Math.ceil(limit / 100); page += 1) {
    const result = await V8.ApiEngine.Run('xjy-order-renewal', {
      Action: 'DraftRows', TableName: table, DingdanID: orderId,
      ParentId: table === ORDER_PRODUCT_TABLE ? orderId : '',
      _PageIndex: page, _PageSize: 100
    })
    if (Number(result?.Code) !== 1 || result?.DataAppend?.UseNativeQuery === true) {
      throw new Error(result?.Msg || '订单草稿明细读取失败')
    }
    const data = Array.isArray(result.Data) ? result.Data : []
    if (Number(result.DataCount) > limit) throw new Error('订单明细过多，请在平台核对后操作')
    rows.push(...data)
    if (data.length < 100 || (Number.isFinite(Number(result.DataCount)) && rows.length >= Number(result.DataCount))) return rows
  }
  throw new Error('订单明细超过移动端汇总范围，请在平台核对后操作')
}

async function loadOrderSummaryValues(orderId, context) {
  const id = String(orderId || '').trim()
  if (!id) return orderSummaryValues([], [])
  if (isOrderAdd(context)) {
    // 列表新增允许先打开完整表单再选客户；未绑定客户时尚不能维护商品，
    // 也不能调用要求客户归属的草稿明细接口。选定客户后仍走原受控读取与校验。
    if (!String(context.form.KehuID || '').trim()) return orderSummaryValues([], [])
    const products = await loadDraftSummaryRows(ORDER_PRODUCT_TABLE, id, 1000)
    const positions = products.length ? await loadDraftSummaryRows(INSTALLATION_POSITION_TABLE, id, 5000) : []
    return orderSummaryValues(products, positions)
  }
  const productResult = await V8.FormEngine.GetTableData(ORDER_PRODUCT_TABLE, {
    _Where: [{ Name: 'DingdanID', Type: '=', Value: id }],
    _OrderBy: 'CreateTime',
    _OrderByType: 'ASC',
    _PageIndex: 1,
    _PageSize: 1000
  })
  if (!productResult || Number(productResult.Code) !== 1) {
    throw new Error(productResult && productResult.Msg || '订单商品读取失败')
  }
  const products = Array.isArray(productResult.Data) ? productResult.Data : []
  const productIds = products.map((item) => item && item.Id).filter(Boolean)
  if (!productIds.length) return orderSummaryValues(products, [])
  const positionResult = await V8.FormEngine.GetTableData(INSTALLATION_POSITION_TABLE, {
    _Where: [{ Name: 'DingdanSPID', Type: 'In', Value: productIds }],
    _OrderBy: 'Paixu',
    _OrderByType: 'ASC',
    _PageIndex: 1,
    _PageSize: 5000
  })
  if (!positionResult || Number(positionResult.Code) !== 1) {
    throw new Error(positionResult && positionResult.Msg || '设备安装位置读取失败')
  }
  return orderSummaryValues(
    products,
    Array.isArray(positionResult.Data) ? positionResult.Data : []
  )
}

function proposalDefaults(context) {
  // zhy：只填充空值，保留路由参数或业务侧已传入的客户方案默认值。
  const defaults = {
    [fieldName(context, PROPOSAL_FIELDS.expectedCooperationDate, '预计合作时间')]: currentDate(),
    ...proposalInitialValues(context.form)
  }
  return Object.fromEntries(
    Object.entries(defaults).filter(([name]) => isEmptyFormValue(context.form[name]))
  )
}

async function latestProposalValues(context) {
  const customerId = context.form[fieldName(context, 'KehuID', '客户Id')]
  if (!customerId) return { Paixu: 0 }
  try {
    const result = await V8.FormEngine.GetTableData(PROPOSAL_TABLE, {
      _Where: [['KehuID', '=', customerId]],
      _OrderBy: 'Paixu',
      _OrderByType: 'DESC',
      _PageIndex: 1,
      _PageSize: 1
    })
    const source = result && Number(result.Code) === 1 &&
      Array.isArray(result.Data) && result.Data.length
      ? result.Data[0]
      : null
    return source ? proposalInheritedValues(source) : { Paixu: 0 }
  } catch (error) {
    // zhy：继承上一方案是便捷能力，查询失败不阻断用户新建方案。
    return { Paixu: 0 }
  }
}

function currentUserOption() {
  // zhy：新增打卡和跟进统一优先使用当前登录用户的 Name。
  const currentUser = getUser() || {}
  const name = String(currentUser.Name || currentUser.Account || '').trim()
  return name
    ? {
        Id: currentUser.Id || '',
        Name: name
      }
    : null
}

async function verifiedCurrentUserOption() {
  const currentUser = await getVerifiedCurrentUser()
  const name = String(currentUser.Name || currentUser.Account || '').trim()
  if (!name) throw new Error('当前登录账号缺少姓名和账号，无法填写打卡人')
  return { Id: currentUser.Id || '', Name: name }
}

function setLocalFieldOptions(field, rows) {
  // zhy：联系人选项在小程序端由客户联动产生，切换为本地数据源供下拉组件直接使用。
  if (!field) return
  const data = Array.isArray(rows) ? rows : []
  field.config = {
    ...(field.config || {}),
    DataSource: 'Data',
    Sql: '',
    DataSourceSqlRemote: false,
    SelectLabel: 'Xingming',
    SelectSaveField: ''
  }
  field.Config = JSON.stringify(field.config)
  field.Data = data
  field.options = normalizeOptions({
    ...field,
    Data: data,
    Config: field.config
  })
  field.optionsRemote = false
  field.optionsLoading = false
  field.optionError = ''
}

function setCustomerCareContactOptions(field, rows) {
  if (!field) return
  const data = Array.isArray(rows) ? rows : []
  field.component = 'MultipleSelect'
  field.Component = 'MultipleSelect'
  field.config = {
    ...(field.config || {}),
    DataSource: 'Data',
    Sql: '',
    DataSourceSqlRemote: false,
    SelectLabel: 'Xingming',
    SelectSaveField: ''
  }
  field.Config = JSON.stringify(field.config)
  field.Data = data
  field.options = normalizeOptions({
    ...field,
    Data: data,
    Config: field.config
  })
  field.optionsRemote = false
  field.optionsLoading = false
  field.optionError = ''
}

function customerCareTotalValues(context, overrides = {}) {
  const quantityName = fieldName(context, CUSTOMER_CARE_FIELDS.quantity, '数量')
  const unitPriceName = fieldName(context, CUSTOMER_CARE_FIELDS.unitPrice, '单价')
  const totalPriceName = fieldName(context, CUSTOMER_CARE_FIELDS.totalPrice, '总价')
  const source = {
    ...context.form,
    ...overrides
  }
  const numberValue = (value) => {
    const result = Number(String(value ?? '').replace(/,/g, ''))
    return Number.isFinite(result) ? result : 0
  }
  const total = Math.round(numberValue(source[quantityName]) * numberValue(source[unitPriceName]) * 100) / 100
  return { [totalPriceName]: total }
}

async function loadCustomerCareContacts(context) {
  const contactFields = findFieldCopies(context, CUSTOMER_CARE_FIELDS.contact, '客户联系人')
  const contactField = contactFields[0]
  if (!contactField) return
  const customerIdName = fieldName(context, CUSTOMER_CARE_FIELDS.customerId, '客户Id')
  const contactIdName = fieldName(context, CUSTOMER_CARE_FIELDS.contactId, '客户联系人Id')
  const contactName = fieldName(context, CUSTOMER_CARE_FIELDS.contact, '客户联系人')
  const customerId = String(context.form[customerIdName] || '').trim()
  if (!customerId) {
    contactFields.forEach((field) => setCustomerCareContactOptions(field, []))
    return
  }

  contactFields.forEach((field) => {
    field.optionsLoading = true
    field.optionError = ''
  })
  try {
    const result = await V8.FormEngine.GetTableData(CONTACT_TABLE, {
      _Where: [['KehuID', '=', customerId]],
      _SelectFields: ['Id', 'Xingming', 'ShoujiH', 'Zhiwu', 'Bumen', 'GuanjianJCR', 'KehuID'],
      _OrderBy: 'CreateTime',
      _OrderByType: 'ASC',
      _PageIndex: 1,
      _PageSize: 500
    })
    if (!result || Number(result.Code) !== 1) {
      throw new Error((result && result.Msg) || '客户联系人加载失败')
    }
    const rows = Array.isArray(result.Data) ? result.Data : []
    contactFields.forEach((field) => setCustomerCareContactOptions(field, rows))
    const selectedId = String(context.form[contactIdName] || '').trim()
    const parsedSelection = parseJson(context.form[contactName], context.form[contactName])
    const currentSelection = Array.isArray(parsedSelection)
      ? parsedSelection
      : parsedSelection
        ? [parsedSelection]
        : []
    const selectedIds = new Set(currentSelection.map((item) =>
      String(item && typeof item === 'object' ? personValue(item, ['Id', 'ID', 'id']) : item || '')
    ).filter(Boolean))
    const selectedNames = new Set(currentSelection.map((item) =>
      String(item && typeof item === 'object'
        ? personValue(item, ['Xingming', 'Name', 'name'])
        : item || '')
    ).filter(Boolean))
    const selectedRows = rows.filter((row) =>
      (selectedId && String(row.Id || '') === selectedId) ||
      selectedIds.has(String(row.Id || '')) ||
      selectedNames.has(String(row.Xingming || ''))
    )
    if (selectedRows.length) {
      context.patchForm({
        [contactIdName]: selectedRows[0].Id || '',
        [contactName]: selectedRows
      })
    }
  } catch (error) {
    contactFields.forEach((field) => {
      setCustomerCareContactOptions(field, [])
      field.optionError = error.message || error.Msg || '客户联系人加载失败'
    })
    uni.showToast({ title: contactField.optionError, icon: 'none' })
  } finally {
    contactFields.forEach((field) => {
      field.optionsLoading = false
    })
  }
}

function contactSubmitValue(value, rows) {
  const source = value && typeof value === 'object' ? value : {}
  const id = String(personValue(source, ['Id', 'ID', 'id']) || value || '').trim()
  const matched = (Array.isArray(rows) ? rows : []).find((row) =>
    String(personValue(row, ['Id', 'ID', 'id'])) === id
  )
  if (matched && typeof matched === 'object') return { ...matched }
  return id ? { ...source, Id: id } : null
}

function normalizeFollowupContactSelection(context, rows, requireNames = false) {
  const contactName = fieldName(context, FOLLOWUP_FIELDS.contacts, '联系人')
  const parsed = parseJson(context.form[contactName], context.form[contactName])
  const values = Array.isArray(parsed) ? parsed : parsed ? [parsed] : []
  const normalized = values.map((value) => contactSubmitValue(value, rows)).filter(Boolean)
  if (requireNames && normalized.some((value) => !value.Xingming)) {
    throw new Error('联系人信息不完整，请重新选择联系人')
  }
  if (normalized.length) context.patchForm({ [contactName]: normalized })
  return normalized
}

function isEffectiveFollowupVisit(contacts) {
  // 与后台联系人字段事件保持同一口径：任一所选联系人在决策链上即为有效拜访。
  return contacts.some((contact) =>
    contact.GuanjianJCR === '关键决策人' || contact.GuanjianJCR === '决策线'
  )
}

async function followupContactScope(party, parentField) {
  const menu = await findMenu(party.menus, party.table)
  if (!menu?.Id) throw new Error('当前账号无法读取商家资料')
  const definition = await loadNativeFormDefinition(party.table, false, { menuId: menu.Id })
  const field = definition.childFields?.find((item) => item.Name === parentField)
  if (!field?.Id || !definition.table?.Id) throw new Error('商家联系人子表尚未配置')
  // 选择联系人与在商家详情查看联系人共用同一条父表授权链。
  return { _TableChildAuth: {
    ParentFieldId: field.Id, ParentTableId: definition.table.Id, ParentSysMenuId: menu.Id,
    ParentRowId: party.id, ParentValue: party.id, ParentFormMode: 'View'
  } }
}

function selectedCustomer(context, payload = {}) {
  if (payload.cleared) return { id: '', name: '' }
  const row = payload.raw && typeof payload.raw === 'object'
    ? payload.raw
    : payload.option && payload.option.raw && typeof payload.option.raw === 'object'
      ? payload.option.raw
      : {}
  const fromSelection = Boolean(payload.field)
  const customerIdName = fieldName(context, FOLLOWUP_FIELDS.customerId, '客户Id')
  const legacyCustomerNameField = fieldName(context, FOLLOWUP_FIELDS.customerName, '客户名称')
  const targetNameField = fieldName(context, FOLLOWUP_FIELDS.targetName, '拜访对象')
  const targetTypeField = fieldName(context, FOLLOWUP_FIELDS.targetType, '拜访对象类型')
  const targetType = String(payload.targetType || context.form[targetTypeField] ||
    (context.form[customerIdName] || context.form[legacyCustomerNameField] ? '客户' : '')).trim()
  if (targetType && targetType !== '客户') return { id: '', name: '' }
  return {
    id: personValue(row, ['Id', 'ID', 'id', 'KehuID', 'KehuId', 'CustomerId', 'CustomerID']) ||
      (fromSelection ? '' : context.form[customerIdName] || context.state.followupCustomerId || ''),
    name: personValue(row, ['KehuMC', 'Name', 'name', 'CustomerName']) ||
      payload.value || (fromSelection ? '' : context.form[targetNameField] || context.form[legacyCustomerNameField] || context.state.followupCustomerName || '')
  }
}

async function resolveFollowupCustomer(context) {
  const current = selectedCustomer(context)
  const normalizedId = String(current.id || '').trim()
  const normalizedName = String(current.name || '').trim()
  if (normalizedId) return { id: normalizedId, name: normalizedName }
  return { id: '', name: normalizedName }
}

function selectedContactCustomer(context, payload = {}) {
  if (payload.cleared) return { id: '', name: '' }
  const row = selectedRow(payload)
  const fromSelection = Boolean(payload.field)
  const customerIdName = fieldName(context, CONTACT_FIELDS.customerId, '客户Id')
  const customerNameField = fieldName(context, CONTACT_FIELDS.customerName, '所属客户')
  const stateValues = context.state.contactCustomerValues || {}
  return {
    id: personValue(row, ['Id', 'ID', 'id', 'KehuID', 'KehuId', 'CustomerId', 'CustomerID']) ||
      (fromSelection ? '' : context.form[customerIdName] || stateValues[customerIdName] || ''),
    name: personValue(row, ['KehuMC', 'CustomerName', 'Name', 'name']) ||
      payload.value || (fromSelection ? '' : context.form[customerNameField] || stateValues[customerNameField] || '')
  }
}

function applyContactCustomerValues(context, customer = {}) {
  // 联系人所属客户保存名称，同时用隐藏 KehuID 建立客户详情页可查询的真实关联。
  const customerIdName = fieldName(context, CONTACT_FIELDS.customerId, '客户Id')
  const customerNameField = fieldName(context, CONTACT_FIELDS.customerName, '所属客户')
  const values = {
    [customerIdName]: String(customer.id || '').trim(),
    [customerNameField]: String(customer.name || '').trim()
  }
  context.patchForm(values)
  context.state.contactCustomerValues = values
  return values
}

async function resolveContactCustomer(context, requireUnique = false) {
  const current = selectedContactCustomer(context)
  const normalizedId = String(current.id || '').trim()
  const normalizedName = String(current.name || '').trim()
  if (normalizedId && normalizedName) return { id: normalizedId, name: normalizedName }
  if (!normalizedId && !normalizedName) {
    if (requireUnique) throw new Error('请选择所属客户')
    return { id: '', name: '' }
  }

  const where = normalizedId
    ? [['Id', '=', normalizedId]]
    : [['KehuMC', '=', normalizedName]]
  const result = await V8.FormEngine.GetTableData(CUSTOMER_TABLE, {
    _Where: where,
    _SelectFields: ['Id', 'KehuMC'],
    _PageIndex: 1,
    _PageSize: 2
  })
  if (!result || Number(result.Code) !== 1) {
    if (requireUnique) throw new Error((result && result.Msg) || '所属客户关联信息加载失败')
    return { id: normalizedId, name: normalizedName }
  }
  const rows = Array.isArray(result.Data) ? result.Data : []
  if (rows.length !== 1) {
    if (requireUnique) {
      throw new Error(rows.length > 1 ? '存在同名客户，请重新选择所属客户' : '未找到所选客户，请重新选择')
    }
    return { id: normalizedId, name: normalizedName }
  }
  return {
    id: String(personValue(rows[0], ['Id', 'ID', 'id']) || normalizedId).trim(),
    name: String(personValue(rows[0], ['KehuMC', 'CustomerName', 'Name', 'name']) || normalizedName).trim()
  }
}

async function loadFollowupContacts(context, party, clearSelection = false) {
  const contactFields = findFieldCopies(context, FOLLOWUP_FIELDS.contacts, '联系人')
  const contactField = contactFields[0]
  if (!contactField) return
  const requestId = (context.state.followupContactsRequestId || 0) + 1
  context.state.followupContactsRequestId = requestId
  const isCurrent = () => requestId === context.state.followupContactsRequestId
  const source = followupContactQuery(party)
  if (clearSelection) {
    context.patchForm({ [contactField.Name]: [] })
    contactFields.forEach((field) => setLocalFieldOptions(field, []))
  }
  const selfContact = party?.selfContact && party.id
  if (!source && !selfContact) {
    contactFields.forEach((field) => setLocalFieldOptions(field, []))
    return
  }

  contactFields.forEach((field) => {
    field.optionsLoading = true
    field.optionError = ''
  })
  try {
    if (selfContact) {
      if (context.mode === 'View') {
        const saved = normalizeFollowupContactSelection(context, [])
        if (saved.length) {
          contactFields.forEach((field) => setLocalFieldOptions(field, saved))
          return
        }
      }
      // 合伙人本人就是联系人。详情入口只带入对象 ID，因此通过授权菜单读取姓名和电话。
      const menu = await findMenu(party.menus, party.table)
      if (!isCurrent()) return
      if (!menu?.Id) throw new Error('当前账号无法读取项目合伙人')
      const result = await V8.FormEngine.GetFormData(party.table, {
        Id: party.id, _SysMenuId: menu.Id, _SelectFields: ['Id', 'Xingming', 'Dianhua']
      })
      if (!isCurrent()) return
      const contact = Number(result?.Code) === 1 && followupPartnerContact(result.Data)
      if (!contact || String(contact.Id) !== party.id) throw new Error(result?.Msg || '项目合伙人资料加载失败')
      contactFields.forEach((field) => setLocalFieldOptions(field, [contact]))
      context.patchForm({ [contactField.Name]: [contact] })
      return
    }
    const scope = source.parentField ? await followupContactScope(party, source.parentField) : {}
    if (!isCurrent()) return
    const rows = []
    const pageSize = 200
    for (let pageIndex = 1; pageIndex <= 50; pageIndex += 1) {
      const result = await V8.FormEngine.GetTableData(source.table, {
        ...source.query,
        ...scope,
        _OrderBy: 'CreateTime',
        _OrderByType: 'ASC',
        _PageIndex: pageIndex,
        _PageSize: pageSize
      })
      if (!isCurrent()) return
      if (!result || Number(result.Code) !== 1) {
        throw new Error((result && result.Msg) || '联系人加载失败')
      }
      const pageRows = Array.isArray(result.Data) ? result.Data : []
      rows.push(...pageRows)
      const total = Number(result.DataCount || result.Total || result.Count || 0)
      if (pageRows.length < pageSize || (total > 0 && rows.length >= total)) break
    }
    contactFields.forEach((field) => setLocalFieldOptions(field, rows))
    // zhy：联系人按平台对象数组契约保存数据源返回的完整行；兼容历史纯 Id 数组。
    const selectedContacts = normalizeFollowupContactSelection(context, rows)
    if (isFollowupAdd(context)) {
      context.patchForm({
        [fieldName(context, FOLLOWUP_FIELDS.effective, '是否有效拜访')]: isEffectiveFollowupVisit(selectedContacts)
      })
    }
  } catch (error) {
    if (!isCurrent()) return
    contactFields.forEach((field) => {
      setLocalFieldOptions(field, [])
      field.optionError = error.message || error.Msg || '联系人加载失败'
    })
    uni.showToast({
      title: contactField.optionError,
      icon: 'none'
    })
  } finally {
    if (isCurrent()) contactFields.forEach((field) => {
      field.optionsLoading = false
    })
  }
}

function initializeFollowup(context) {
  // 新增跟进只预填人员、时间和审批状态；有效拜访由所选联系人决定。
  const user = currentUserOption()
  const updates = {}
  const userName = fieldName(context, FOLLOWUP_FIELDS.user, '跟进人')
  const timeName = fieldName(context, FOLLOWUP_FIELDS.time, '跟进时间')
  const effectiveName = fieldName(context, FOLLOWUP_FIELDS.effective, '是否有效拜访')
  const targetTypeName = fieldName(context, FOLLOWUP_FIELDS.targetType, '拜访对象类型')

  if (user) updates[userName] = [user]
  const linkedType = linkedFollowupPartyType(context.form)
  if (linkedType) updates[targetTypeName] = linkedType
  else if (!String((context.defaultValues || {})[targetTypeName] || '').trim()) updates[targetTypeName] = '客户'
  if (!String((context.defaultValues || {})[timeName] || '').trim()) {
    updates[timeName] = currentMinuteTimestamp()
  }
  updates[effectiveName] = isEffectiveFollowupVisit(
    normalizeFollowupContactSelection(context, [], false)
  )
  context.patchForm({
    ...updates,
    ...followupApprovalDefaultValues({
      form: context.form,
      mode: context.mode,
      rowId: context.rowId,
      statusField: fieldName(context, FOLLOWUP_FIELDS.approvalStatus, '审批状态'),
      statusValueField: fieldName(context, FOLLOWUP_FIELDS.approvalStatusValue, '审批状态值')
    })
  })
}

function initializeLeadFollowup(context) {
  const timeName = fieldName(context, LEAD_FOLLOWUP_FIELDS.time, '跟进时间')
  const userName = fieldName(context, LEAD_FOLLOWUP_FIELDS.user, '跟进人')
  context.patchForm(leadFollowupDefaultValues({
    mode: context.mode,
    rowId: context.rowId,
    form: context.form,
    currentTime: currentMinuteTimestamp(),
    currentUser: getUser() || {},
    timeField: timeName,
    userField: userName
  }))
}

function initializeFollowupTarget(context) {
  const targetTypeName = fieldName(context, FOLLOWUP_FIELDS.targetType, '拜访对象类型')
  const targetName = fieldName(context, FOLLOWUP_FIELDS.targetName, '拜访对象')
  const customerIdName = fieldName(context, FOLLOWUP_FIELDS.customerId, '客户Id')
  const legacyCustomerName = fieldName(context, FOLLOWUP_FIELDS.customerName, '客户名称')
  const updates = {}
  const linkedType = linkedFollowupPartyType(context.form)
  if (linkedType) updates[targetTypeName] = linkedType
  else if (!String(context.form[targetTypeName] || '').trim()) updates[targetTypeName] = '客户'
  if (!String(context.form[targetName] || '').trim() &&
    (context.form[customerIdName] || context.form[legacyCustomerName])) {
    updates[targetName] = String(context.form[legacyCustomerName] || '').trim()
  }
  if (Object.keys(updates).length) context.patchForm(updates)
}

function configureFollowupTimeField(context) {
  const field = findField(context, FOLLOWUP_FIELDS.time, '跟进时间')
  if (!field) return
  field.component = 'DateTime'
  field.Component = 'DateTime'
  field.config = {
    ...(field.config || {}),
    DateTimeType: 'datetime'
  }
  field.Config = JSON.stringify(field.config)
}

function applyCustomerLocation(context, location) {
  const latitude = Number(location && location.latitude)
  const longitude = Number(location && location.longitude)
  const updates = {}
  const submitValues = {}
  const regionName = fieldName(context, CUSTOMER_LOCATION_FIELDS.region, '城市')
  const addressName = fieldName(context, CUSTOMER_LOCATION_FIELDS.address, '详细地址')
  const latitudeName = fieldName(context, CUSTOMER_LOCATION_FIELDS.latitude)
  const longitudeName = fieldName(context, CUSTOMER_LOCATION_FIELDS.longitude)

  if (Array.isArray(location.region) && location.region.length) {
    const regionValue = JSON.stringify(location.region)
    updates[regionName] = regionValue
    submitValues[regionName] = regionValue
  }
  if (location.address) {
    // 城市字段已经保存省、市、区，详细地址只保留街道、门牌及地图点名称。
    const detailAddress = stripRegionFromAddress(location.address, location.region)
    updates[addressName] = detailAddress
    submitValues[addressName] = detailAddress
  }
  if (Number.isFinite(latitude)) {
    updates[latitudeName] = latitude
    submitValues[latitudeName] = latitude
  }
  if (Number.isFinite(longitude)) {
    updates[longitudeName] = longitude
    submitValues[longitudeName] = longitude
  }

  context.patchForm(updates)
  context.state.locationValues = {
    ...(context.state.locationValues || {}),
    ...submitValues
  }
}

async function locateCustomer(context, chooseFromMap) {
  const editableLocationForm = (isCustomerForm(context) || isCustomerAddressForm(context)) &&
    ['Add', 'Edit'].includes(context.mode)
  if (!editableLocationForm || context.state.locating) return
  const requestId = ++context.state.locationRequestId
  const isCurrent = () => isCurrentFormLocation(context, requestId)
  const onPosition = (position) => { if (isCurrent()) context.state.locationPreview = position }
  context.state.locating = true
  try {
    const source = chooseFromMap
      ? await requestChosenLocation(formMapPosition(context, CUSTOMER_LOCATION_FIELDS, '详细地址'))
      : await requestMapPosition(options => uni.getLocation(options), onPosition)
    if (!isCurrent()) return
    const location = await resolveMapSelection(source, { apiEngineKey: AMAP_REVERSE_GEOCODE_ENGINE, onPosition })
    if (!isCurrent()) return
    // 已填写的地址缺少可确认的新地址时，保留原位置，避免旧地址和新坐标被一起保存。
    const addressName = fieldName(context, CUSTOMER_LOCATION_FIELDS.address, '详细地址')
    if (location.address || !context.form[addressName]) applyCustomerLocation(context, location)
    if (chooseFromMap) {
      uni.showToast(location.address
        ? { title: '位置已更新', icon: 'success' }
        : { title: '未获取到详细地址，请重新选点', icon: 'none' })
    } else if (!location.address || !location.region.length) {
      uni.showToast({ title: '已获取坐标，地址解析失败', icon: 'none' })
    }
  } catch (error) {
    const message = String(error && error.errMsg || error && error.message || '')
    if (isCurrent() && !/cancel/i.test(message)) {
      uni.showToast({
        title: chooseFromMap ? '位置选择失败' : '自动定位失败，请点击重新定位',
        icon: 'none'
      })
    }
  } finally {
    finishFormLocation(context, requestId)
  }
}

function applyBusinessAddressLocation(context, location) {
  const config = businessAddressLocationConfig(context)
  if (!config) return
  const latitude = Number(location && location.latitude)
  const longitude = Number(location && location.longitude)
  const updates = {}

  if (Array.isArray(location.region) && location.region.length) {
    updates[config.regionName] = JSON.stringify(location.region)
  }
  if (location.address) {
    // 合同订单和售后任务的地址只保留街道、门牌及地图点名称。
    updates[config.addressName] = stripRegionFromAddress(location.address, location.region)
  }
  if (validCoordinatePair(latitude, longitude) && config.latitudeName && config.longitudeName) {
    updates[config.latitudeName] = latitude
    updates[config.longitudeName] = longitude
  }

  context.patchForm(updates)
  context.state.businessLocationValues = {
    ...(context.state.businessLocationValues || {}),
    ...updates
  }
}

async function locateBusinessAddress(context) {
  if ((!isOrderForm(context) && !isAfterSalesForm(context)) ||
    !['Add', 'Edit'].includes(context.mode) || context.state.locating) return
  context.state.locating = true
  try {
    const { latitudeName, longitudeName } = businessAddressLocationConfig(context)
    const source = await requestChosenLocation({
      latitude: context.form[latitudeName], longitude: context.form[longitudeName]
    })
    const location = await resolveMapSelection(source, { apiEngineKey: AMAP_REVERSE_GEOCODE_ENGINE })
    if (!location.address) throw new Error('未获取到详细地址')
    if (!Array.isArray(location.region) || !location.region.length) throw new Error('未获取到省市区信息')
    applyBusinessAddressLocation(context, location)
    uni.showToast({ title: '位置已更新', icon: 'success' })
  } catch (error) {
    const message = String(error && error.errMsg || error && error.message || '')
    if (!/cancel/i.test(message)) {
      uni.showToast({ title: error.message || '位置选择失败', icon: 'none' })
    }
  } finally {
    context.state.locating = false
  }
}

function validCoordinatePair(latitude, longitude) {
  if (latitude == null || longitude == null || String(latitude).trim() === '' ||
    String(longitude).trim() === '') return false
  const lat = Number(latitude)
  const lng = Number(longitude)
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
    Number.isFinite(lng) && lng >= -180 && lng <= 180 &&
    !(lat === 0 && lng === 0)
}

function formMapPosition(context, fields, addressLabel) {
  const saved = {
    latitude: context.form[fieldName(context, fields.latitude)],
    longitude: context.form[fieldName(context, fields.longitude)],
    address: context.form[fieldName(context, fields.address, addressLabel)]
  }
  const preview = context.state?.locationPreview
  const position = preview || saved
  const mapReady = validCoordinatePair(position.latitude, position.longitude)
  return {
    latitude: mapReady ? Number(position.latitude) : null,
    longitude: mapReady ? Number(position.longitude) : null,
    address: String(position.address || ''),
    markerIcon: '/static/xjy/map.png',
    mapReady,
    statusText: preview
      ? (preview.address === undefined ? '已显示大致位置，正在确认坐标…' : '正在解析地址…')
      : ''
  }
}

function isCurrentFormLocation(context, requestId) {
  return context.state.locationRequestId === requestId &&
    (!context.readCurrentForm || Boolean(context.readCurrentForm()))
}

function finishFormLocation(context, requestId) {
  if (context.state.locationRequestId !== requestId) return
  context.state.locationPreview = null
  context.state.locating = false
}

function applyInstallationPositionLocation(context, location, options = {}) {
  const latitudeName = fieldName(context, INSTALLATION_POSITION_LOCATION_FIELDS.latitude)
  const longitudeName = fieldName(context, INSTALLATION_POSITION_LOCATION_FIELDS.longitude)
  const addressName = fieldName(context, INSTALLATION_POSITION_LOCATION_FIELDS.address, '安装位置')
  const latitude = Number(location && location.latitude)
  const longitude = Number(location && location.longitude)
  const updates = {}
  const submitValues = {}

  if (validCoordinatePair(latitude, longitude)) {
    updates[latitudeName] = latitude
    updates[longitudeName] = longitude
    submitValues[latitudeName] = latitude
    submitValues[longitudeName] = longitude
  }
  if (location && location.address &&
    (!options.addressOnlyWhenEmpty || isEmptyFormValue(context.form[addressName]))) {
    // 定位返回值去掉省、市、区三级，只保留街道、门牌与地图点名称。
    updates[addressName] = stripRegionFromAddress(location.address, location.region)
  }

  if (Object.keys(updates).length) context.patchForm(updates)
  context.state.installationLocationValues = {
    ...(context.state.installationLocationValues || {}),
    ...submitValues
  }
}

async function installationPositionCustomer(context) {
  const orderProductId = String(
    context.form.DingdanSPID ||
    (context.defaultValues || {}).DingdanSPID ||
    ''
  ).trim()
  if (!orderProductId) return null

  const productResult = await V8.FormEngine.GetFormData(ORDER_PRODUCT_TABLE, {
    Id: orderProductId,
    _SelectFields: ['Id', 'DingdanID', 'KehuID']
  })
  if (!productResult || Number(productResult.Code) !== 1 || !productResult.Data) return null

  let customerId = String(productResult.Data.KehuID || '').trim()
  if (!customerId && productResult.Data.DingdanID) {
    const orderResult = await V8.FormEngine.GetFormData(ORDER_TABLE, {
      Id: productResult.Data.DingdanID,
      _SelectFields: ['Id', 'KehuID']
    })
    customerId = String(orderResult && orderResult.Data && orderResult.Data.KehuID || '').trim()
  }
  if (!customerId) return null

  const customerResult = await V8.FormEngine.GetFormData(CUSTOMER_TABLE, {
    Id: customerId,
    _SelectFields: ['Id', 'Chengshi', 'XiangxiDZ', 'KehuDT_Lat', 'KehuDT_Lng']
  })
  return customerResult && Number(customerResult.Code) === 1 ? customerResult.Data : null
}

async function initializeInstallationPositionLocation(context) {
  if (!isInstallationPositionEditable(context) || context.state.installationLocationInitialized) return
  context.state.installationLocationInitialized = true

  const latitudeName = fieldName(context, INSTALLATION_POSITION_LOCATION_FIELDS.latitude)
  const longitudeName = fieldName(context, INSTALLATION_POSITION_LOCATION_FIELDS.longitude)
  if (validCoordinatePair(context.form[latitudeName], context.form[longitudeName])) {
    applyInstallationPositionLocation(context, {
      latitude: context.form[latitudeName],
      longitude: context.form[longitudeName]
    })
    return
  }

  try {
    const customer = await installationPositionCustomer(context)
    if (!customer || !validCoordinatePair(customer.KehuDT_Lat, customer.KehuDT_Lng)) return
    const region = formatRegion(customer.Chengshi)
    const detail = String(customer.XiangxiDZ || '').trim()
    const address = detail && region && !detail.startsWith(region) ? `${region}${detail}` : (detail || region)
    applyInstallationPositionLocation(context, {
      latitude: customer.KehuDT_Lat,
      longitude: customer.KehuDT_Lng,
      address
    }, { addressOnlyWhenEmpty: true })
  } catch (error) {
    // 客户默认坐标是便捷兜底；读取失败不阻断安装点位表单，用户仍可手动定位。
  }
}

async function readInstallationContactRow(tableName, id, fields, relation) {
  const result = await V8.FormEngine.GetFormData(tableName, {
    Id: id,
    _SelectFields: fields,
    ...(relation?.ParentSysMenuId ? { _SysMenuId: relation.ParentSysMenuId } : {}),
    ...(relation?.Parent ? { _TableChildAuth: relation.Parent } : {})
  })
  return Number(result?.Code) === 1 && String(result.Data?.Id || '') === id ? result.Data : null
}

async function initializeInstallationPositionContact(context) {
  if (!isInstallationPositionAdd(context)) return
  const readForm = context.readCurrentForm || (() => context.form)
  const productId = String(readForm()?.DingdanSPID || '')
  const userId = getUser()?.Id
  const mappings = Object.entries(INSTALLATION_CONTACT_FIELDS).filter(([name]) =>
    context.definition?.fields?.some(field => field.Name === name && field.editable))
  if (!productId || !userId || !mappings.length) return

  const productRelation = String(context.tableChildAuth?.ParentRowId || '') === productId
    ? context.tableChildAuth : null
  const orderRelation = productRelation?.Parent
  const parentOrderId = String(orderRelation?.ParentRowId || '')
  let source = [...openOrderForms.values()].reverse()
    .filter(entry => entry.userId === userId && entry.orderId === parentOrderId &&
      entry.tableId === orderRelation?.ParentTableId)
    .map(entry => entry.read())
    .find(form => String(form?.Id || '') === parentOrderId)

  if (!source) {
    try {
      const product = await readInstallationContactRow(ORDER_PRODUCT_TABLE, productId, ['Id', 'DingdanID'], productRelation)
      const orderId = String(product?.DingdanID || '')
      if (!orderId || (parentOrderId && parentOrderId !== orderId)) return
      source = await readInstallationContactRow(ORDER_TABLE, orderId,
        ['Id', 'AnzhuangLXR', 'AnzhuangLXRDH'], orderRelation)
    } catch {
      return
    }
  }

  const current = readForm()
  if (!source || !current || String(current.DingdanSPID || '') !== productId || getUser()?.Id !== userId) return
  const updates = {}
  for (const [target, origin] of mappings) {
    const value = source[origin]
    if (!context.state.installationContactsEdited.has(target) && isEmptyFormValue(current[target]) &&
      typeof value === 'string' && value.trim()) updates[target] = value
  }
  if (Object.keys(updates).length) context.patchForm(updates)
}

async function locateInstallationPosition(context) {
  if (!isInstallationPositionEditable(context) || context.state.locating) return
  context.state.locating = true
  try {
    const source = await requestChosenLocation(formMapPosition(context, INSTALLATION_POSITION_LOCATION_FIELDS, '安装位置'))
    const location = await resolveMapSelection(source, { apiEngineKey: AMAP_REVERSE_GEOCODE_ENGINE })
    if (!location.address) throw new Error('未获取到详细地址')
    applyInstallationPositionLocation(context, location)
    uni.showToast({ title: '安装位置已更新', icon: 'success' })
  } catch (error) {
    const message = String(error && error.errMsg || error && error.message || '')
    if (!/cancel/i.test(message)) {
      uni.showToast({ title: error.message || '位置选择失败', icon: 'none' })
    }
  } finally {
    context.state.locating = false
  }
}

function applyCheckinTime(context) {
  const timeName = fieldName(context, CHECKIN_FIELDS.time, '打卡时间')
  const value = context.state.currentTime || currentTimestamp()
  context.patchForm({ [timeName]: value })
  context.state.checkinValues = {
    ...(context.state.checkinValues || {}),
    [timeName]: value
  }
}

function applyCheckinLocation(context, location) {
  const longitudeName = fieldName(context, CHECKIN_FIELDS.longitude)
  const latitudeName = fieldName(context, CHECKIN_FIELDS.latitude)
  const longitude = Number(location.longitude)
  const latitude = Number(location.latitude)
  const addressName = fieldName(context, CHECKIN_FIELDS.address, '签到地点')
  const locationValues = {
    [addressName]: location.address,
    [longitudeName]: longitude,
    [latitudeName]: latitude
  }
  context.patchForm(locationValues)
  context.state.checkinValues = {
    ...(context.state.checkinValues || {}),
    ...locationValues
  }
}

async function locateCheckin(context, chooseFromMap) {
  if (!isCheckinEditable(context) || context.state.locating) return
  const requestId = ++context.state.locationRequestId
  const isCurrent = () => isCurrentFormLocation(context, requestId)
  const onPosition = (position) => { if (isCurrent()) context.state.locationPreview = position }
  context.state.locating = true
  try {
    const source = chooseFromMap
      ? await requestChosenLocation(formMapPosition(context, CHECKIN_FIELDS, '签到地点'))
      : await requestMapPosition(options => uni.getLocation(options), onPosition)
    if (!isCurrent()) return
    const location = await resolveMapSelection(source, { apiEngineKey: AMAP_REVERSE_GEOCODE_ENGINE, requireRegion: false, onPosition })
    if (!isCurrent()) return
    if (!location.address) throw new Error('当前坐标的详细地址解析失败')
    applyCheckinLocation(context, location)
    if (chooseFromMap) uni.showToast({ title: '签到地点已更新', icon: 'success' })
  } catch (error) {
    const message = String(error && error.errMsg || error && error.message || '')
    if (isCurrent() && !/cancel/i.test(message)) {
      uni.showToast({
        title: chooseFromMap ? '位置选择失败' : '自动定位失败，请点击重新定位',
        icon: 'none'
      })
    }
  } finally {
    finishFormLocation(context, requestId)
  }
}

// 对齐 PC 端安装位置 InFormV8：设备编号统一由接口引擎生成，客户端不自行拼号。
async function initializeInstallationPositionCode(context) {
  if (isReusedInstallationPosition(context.form)) return
  if (!isInstallationPositionAdd(context) || context.state.installationCodeInitializing) return

  const codeField = installationPositionCodeField(context)
  context.state.installationCodeField = codeField
  if (context.state.installationCodeInitialized) {
    if (context.state.installationCodeValue) {
      context.patchForm({ [codeField]: context.state.installationCodeValue })
    }
    return
  }

  context.state.installationCodeInitializing = true
  try {
    let result
    try {
      result = await V8.ApiEngine.Run(INSTALLATION_POSITION_CODE_ENGINE, { Batch: 1 })
    } catch (error) {
      result = await V8.ApiEngine.RunLegacy(INSTALLATION_POSITION_CODE_ENGINE, { Batch: 1 })
    }
    if (result && Number(result.Code) === 0) {
      result = await V8.ApiEngine.RunLegacy(INSTALLATION_POSITION_CODE_ENGINE, { Batch: 1 })
    }

    const generatedCode = result && result.Data !== undefined && result.Data !== null
      ? String(result.Data).trim()
      : ''
    if (!result || Number(result.Code) !== 1 || !generatedCode || generatedCode === '[object Object]') {
      throw new Error(result && result.Msg || '设备编号生成失败请重试！')
    }

    context.state.installationCodeValue = generatedCode
    context.state.installationCodeInitialized = true
    context.patchForm({ [codeField]: generatedCode })
    findFieldCopies(context, codeField).forEach((field) => {
      field.editable = false
      field.Readonly = true
    })
  } catch (error) {
    uni.showToast({
      title: error.message || error.Msg || '设备编号生成失败请重试！',
      icon: 'none'
    })
  } finally {
    context.state.installationCodeInitializing = false
  }
}

export function createState() {
  return {
    locating: false,
    locationInitialized: false,
    locationRequestId: 0,
    locationPreview: null,
    locationValues: {},
    businessLocationValues: {},
    personnelValues: {},
    checkinInitialized: false,
    checkinValues: {},
    currentTime: '',
    followupInitialized: false,
    leadFollowupInitialized: false,
    followupCustomerId: '',
    followupCustomerName: '',
    followupContactsRequestId: 0,
    openingFollowupCheckin: false,
    followupCheckinSucceeded: false,
    proposalInitialized: false,
    proposalPdfExporting: false,
    proposalPointInitialized: false,
    customerFollowScopeValues: {},
    orderInitialized: false,
    orderDraftReady: false,
    orderDraftLoading: false,
    orderDraftDisposed: false,
    orderDraftId: '',
    orderDraftLifecycle: null,
    renewalSubmitFields: [],
    orderValues: {},
    afterSalesCustomerInitialized: false,
    afterSalesDefaultsInitialized: false,
    afterSalesCustomerRequestId: 0,
    afterSalesCustomerLoading: false,
    afterSalesCustomerError: '',
    afterSalesCustomerFields: [],
    orderSummaryValues: null,
    installationSelectorVisible: false,
    installationSelectorVisibilityRequestId: 0,
    orderProductPricing: null,
    installationContactsEdited: new Set(),
    installationCodeInitialized: false,
    installationCodeInitializing: false,
    installationCodeField: '',
    installationCodeValue: '',
    installationLocationInitialized: false,
    installationLocationValues: {},
    deviceActionKey: ''
  }
}

export async function initialize(context) {
  if (isOrderForm(context) && context.readCurrentForm && context.form.Id && context.definition?.table?.Id) {
    openOrderForms.set(context.state, {
      orderId: String(context.form.Id),
      tableId: context.definition.table.Id,
      userId: getUser()?.Id,
      read: context.readCurrentForm
    })
  }
  if (isInstallationPositionForm(context)) context.state.installationIoTValues = null
  if (isDeviceFaultForm(context) && context.defaultValues?.FaultCommand === 'xjy-iot-fault-assign') {
    if (Number(context.form.CanAssign) !== 1) throw new Error('当前故障不可指派或指派权限已撤销')
    // 指派页每次打开使用本次操作者与当前时间，不能沿用上一轮指派的审计值。
    // 这些值用于表单默认展示；提交仍只传业务白名单，由接口按 DiyToken 重算最终审计。
    if (context.mode !== 'View') {
      const actor = getUser() || {}
      context.patchForm({ AssignedBy: actor.Id || '', AssignedName: actor.Name || '', AssignedAt: currentTimestamp() })
    }
    return
  }
  initializeAfterSalesDefaults(context)
  await refreshInstallationSelectorVisibility(context)
  if (isTerminationForm(context) && context.mode === 'Add' && !context.state.terminationInitialized) {
    context.state.terminationInitialized = true
    const goodsMenu = await findMenu(['订单商品'], ORDER_PRODUCT_TABLE)
    context.state.terminationGoodsMenuId = goodsMenu?.Id || ''
    context.patchForm({ ShenqingKF: getUser()?.Name || '' })
    if (terminationFromOrder(context)) {
      const orderMenu = await findMenu(['合同订单'], ORDER_TABLE)
      if (!orderMenu?.Id) throw new Error('当前账号没有订单查看权限')
      const result = await V8.FormEngine.GetFormData(ORDER_TABLE, {
        Id: context.defaultValues.DingdanID, _SysMenuId: orderMenu.Id
      })
      if (Number(result?.Code) !== 1) throw new Error(result?.Msg || '订单读取失败')
      await bindTerminationOrder(context, result.Data, V8)
    }
    return
  }
  await initializeCustomerCaseMerchant(context)
  await initializeInstallationPositionContact(context)
  await initializeInstallationPositionCode(context)
  await initializeInstallationPositionLocation(context)
  // 详情、编辑、新增统一按当前单价和数量展示派生价格，修复历史记录中的不一致值。
  if (isOrderProductForm(context)) {
    context.patchForm(normalizedOrderProductPrices(context.form))
    if (context.form.ShangpinID) await orderProductPricing(context).refresh(context)
  }
  // zhy：所有入口进入订单新增页时统一初始化，避免各页面分别维护相同逻辑。
  if (isOrderAdd(context) && !context.state.orderInitialized) {
    await initializeOrder(context)
    context.state.orderInitialized = true
  }
  // 客户详情的“客户服务数据”和首页“我的任务”共用新增表单；编辑保留任务自己的快照。
  if (isAfterSalesForm(context) && context.mode === 'Add' && !context.rowId &&
    !context.state.afterSalesCustomerInitialized) {
    const customerId = context.form[fieldName(context, 'KehuID', '客户Id')]
    if (customerId) await loadAfterSalesCustomer(context, { Id: customerId }, true)
    context.state.afterSalesCustomerInitialized = true
  }
  if (isOrderForm(context)) {
    // 首次打开按双日期预览订单状态，实际合同断约状态保持服务端原值。
    applyOrderValues(context, resolveOrderStatus(context.form))
    await refreshDerivedValues(context)
  }
  if (isProposalAdd(context) &&
    isEmptyFormValue(context.form[fieldName(context, PROPOSAL_FIELDS.installationPositionCount, '场所点位数量')])) {
    context.patchForm({
      [fieldName(context, PROPOSAL_FIELDS.installationPositionCount, '场所点位数量')]: 0
    })
  }
  if (isCustomerForm(context) && ['Add', 'Edit'].includes(context.mode)) {
    if (isCustomerAdd(context)) {
      const regionName = fieldName(context, CUSTOMER_LOCATION_FIELDS.region, '城市')
      if (isEmptyFormValue(context.form[regionName])) {
        context.patchForm({
          [regionName]: JSON.stringify(XJY_CUSTOMER_DEFAULT_REGION)
        })
      }
    }
    // zhy：新增、编辑客户统一按负责人归一跟进状态，兼容历史记录状态为空的情况。
    applyCustomerFollowScope(context)
  }
  if ((isCustomerAdd(context) || isCustomerAddressAdd(context)) &&
    !context.state.locationInitialized) {
    context.state.locationInitialized = true
    if (!formMapPosition(context, CUSTOMER_LOCATION_FIELDS, '详细地址').mapReady) void locateCustomer(context, false)
  }
  if (isCheckinEditable(context) && !context.state.checkinInitialized) {
    context.state.checkinInitialized = true
    if (isCheckinAdd(context)) {
      if (!formMapPosition(context, CHECKIN_FIELDS, '签到地点').mapReady) void locateCheckin(context, false)
      context.state.currentTime = currentTimestamp()
      applyCheckinTime(context)
      const targetTypeName = fieldName(context, CHECKIN_FIELDS.targetType, '拜访对象类型')
      if (!String(context.form[targetTypeName] || '').trim()) {
        context.patchForm({ [targetTypeName]: '客户' })
      }
      // zhy：新增打卡记录时自动将当前登录用户 Name 填入打卡人。
      const user = await verifiedCurrentUserOption()
      const userName = fieldName(context, CHECKIN_FIELDS.userName, '打卡人')
      context.patchForm({ [userName]: user.Name })
      context.state.checkinValues = {
        ...(context.state.checkinValues || {}),
        [userName]: user.Name
      }
    }
  }
  if (isFollowupForm(context)) {
    // zhy：跟进时间与人员定位的打卡时间保持一致，移动端同时选择日期和时分。
    configureFollowupTimeField(context)
    // zhy：新增时初始化默认值；新增、编辑和详情都加载联系人选项，避免详情直接显示联系人 Id。
    if (isFollowupAdd(context) && !context.state.followupInitialized) {
      context.state.followupInitialized = true
      initializeFollowup(context)
    }
    initializeFollowupTarget(context)
    const customer = await resolveFollowupCustomer(context)
    context.state.followupCustomerId = customer.id
    context.state.followupCustomerName = customer.name
    if (customer.id) {
      context.patchForm({
        [fieldName(context, FOLLOWUP_FIELDS.customerId, '客户Id')]: customer.id
      })
    }
    const party = followupParty(context.form)
    await loadFollowupContacts(context, party?.type === '客户' ? { ...party, id: customer.id } : party)
  }
  if (isSupplierContactForm(context) && context.form.GongyingSID && !context.form.SuoshuGYS) {
    const party = followupParty(context.form, '供应商')
    try {
      const menu = await findMenu(party.menus, party.table)
      if (menu?.Id) {
        const result = await V8.FormEngine.GetFormData(party.table, {
          Id: party.id, _SysMenuId: menu.Id, _SelectFields: ['Mingcheng']
        })
        if (Number(result?.Code) === 1 && result.Data?.Mingcheng) {
          context.patchForm({ SuoshuGYS: result.Data.Mingcheng })
        }
      }
    } catch (error) {
      uni.showToast({ title: error?.message || '所属供应商加载失败', icon: 'none' })
    }
  }
  if (isLeadFollowupForm(context)) {
    // zhy：线索跟进表字段与客户跟进表不同，仅复用日期时间展示并填入当前登录人员。
    configureFollowupTimeField(context)
    if (isLeadFollowupAdd(context) && !context.state.leadFollowupInitialized) {
      context.state.leadFollowupInitialized = true
      initializeLeadFollowup(context)
    }
  }
  if (isCustomerCareForm(context)) {
    context.patchForm(customerCareTotalValues(context))
    await loadCustomerCareContacts(context)
  }
  if (isProposalAdd(context) && !context.state.proposalInitialized) {
    // zhy：新增客户方案时补齐 PC 默认值、继承上一方案并生成合作前/后成本。
    context.state.proposalInitialized = true
    const inherited = await latestProposalValues(context)
    const inheritedForm = {
      ...context.form,
      ...inherited
    }
    // zhy：上一方案的空字段不应覆盖新增默认值，已有有效值则继续保留。
    const defaults = proposalDefaults({
      ...context,
      form: inheritedForm
    })
    const initialForm = {
      ...inheritedForm,
      ...defaults
    }
    context.patchForm({
      ...inherited,
      ...defaults,
      ...calculateProposalCosts(initialForm),
      ...proposalSummaryValues(aggregateInstallationPointCosts([], proposalCostYears(initialForm)))
    })
  }
  if (isProposalForm(context) && !isProposalAdd(context)) {
    context.patchForm(calculateProposalCosts(context.form))
    await refreshDerivedValues(context)
  }
  if (isProposalInstallationPointForm(context)) {
    const initialValues = {}
    if (context.mode === 'Add' && !context.rowId && !context.state.proposalPointInitialized) {
      const peopleField = fieldName(context, 'Renshu', '本点位用水总人数')
      const explicitPeople = context.defaultValues?.[peopleField]
      if (isEmptyFormValue(explicitPeople)) initialValues[peopleField] = PROPOSAL_INSTALLATION_DEFAULT_PEOPLE
      if (isEmptyFormValue(context.form.DangqianYSSBSL)) initialValues.DangqianYSSBSL = 1
    }
    const parentId = context.form.AnzhuangdianweiId || context.defaultValues?.AnzhuangdianweiId
    const draftParent = findChildDraftGroup(context.draftRelation)?.parentForm
    if (draftParent) {
      context.state.proposalPointYears = proposalCostYears(draftParent)
    } else if (parentId) {
      const response = await V8.FormEngine.GetFormData(PROPOSAL_TABLE, { Id: parentId })
      if (!response || Number(response.Code) !== 1) throw new Error(response?.Msg || '所属需求方案读取失败')
      context.state.proposalPointYears = proposalCostYears(response.Data)
    }
    context.patchForm({
      ...initialValues,
      ...calculateInstallationPointCosts({ ...context.form, ...initialValues }, context.state.proposalPointYears || proposalCostYears(context.form))
    })
    context.state.proposalPointInitialized = true
  }
}

// zhy：客户方案的场所点位数量始终取安装点位子表接口返回的完整总数，空子表显示 0。
export async function handleRelatedCount(context, payload = {}) {
  if (payload.filtered) return
  if (isOrderProductForm(context) && payload.field?.Id === orderProductConsumableField(context)?.Id && payload.field?.Id) {
    await orderProductPricing(context).refresh(context)
    return
  }
  const count = Number(payload.count)
  const value = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0

  // 订单商品的设备数量以安装位置完整总数为唯一事实源。
  if (isOrderProductForm(context) && isOrderProductInstallationChild(payload.field)) {
    // 数量自动同步也是写入入口，必须先核对价格，不能绕过主表保存的失败保护。
    if (context.form.ShangpinID) {
      await orderProductPricing(context).refresh(context)
      const error = orderProductPricing(context).busy()
      if (error) throw new Error(error)
    }
    const field = fieldName(context, 'Shuliang', '设备数量')
    if (Number(context.form[field] || 0) === value) return
    const quantityValues = { [field]: value }
    const nextForm = { ...context.form, ...quantityValues }
    const priceValues = normalizedOrderProductPrices(nextForm)
    if (context.rowId && context.mode !== 'View') {
      let result = await V8.ApiEngine.Run('xjy-order-renewal', {
        Action: 'DraftSave', TableName: ORDER_PRODUCT_TABLE, Id: context.rowId,
        Form: { ...quantityValues, ...priceValues }
      })
      if (Number(result?.Code) === 1 && result.DataAppend?.UseNativeQuery === true) {
        result = await V8.FormEngine.UptFormData(ORDER_PRODUCT_TABLE, {
          Id: context.rowId, ...quantityValues, ...priceValues, _InvokeType: 'Client'
        })
      }
      if (!result || Number(result.Code) !== 1) {
        throw new Error((result && result.Msg) || '设备数量同步失败')
      }
    }
    context.patchForm({
      ...quantityValues,
      ...priceValues
    })
    orderProductPricing(context).observe({ ...context, form: { ...nextForm, ...priceValues } })
    return
  }

  if (!isProposalForm(context) || !isProposalInstallationChild(payload.field)) return
  // 数量未变化也可能改了型号、价格；回读全部点位汇总，父表持久化由后端点位事件负责。
  await refreshDerivedValues(context)
}

export function getPresentation(context) {
  const proposalPresentation = proposalPdfPresentation(context)
  if (proposalPresentation) return proposalPresentation
  const iotPresentation = iotFormPresentation(context)
  if (iotPresentation) return iotPresentation
  if (isCustomerCaseView(context)) {
    // zhy：首页案例与案例册快照在查看态共用宣传册式编排；差异字段在租户层映射，平台仍只消费通用协议。
    return {
      detailPoster: customerCasePoster(context)
    }
  }
  if (isCheckinForm(context)) {
    const editable = isCheckinEditable(context)
    return {
      location: {
        ...formMapPosition(context, CHECKIN_FIELDS, '签到地点'),
        title: '现场位置',
        actionKey: editable ? 'xjy-checkin-location' : '',
        actionLabel: context.state.locating ? '定位中…' : '重新定位',
        locating: Boolean(context.state.locating),
        emptyText: editable ? '点击获取当前位置' : '该记录暂未保存坐标'
      }
    }
  }
  if (isCustomerAddressForm(context)) {
    const editable = context.mode !== 'View'
    return {
      location: {
        ...formMapPosition(context, CUSTOMER_LOCATION_FIELDS, '详细地址'),
        title: '地址定位',
        actionKey: editable ? 'xjy-customer-address-location' : '',
        actionLabel: context.state.locating ? '定位中…' : '重新定位',
        locating: Boolean(context.state.locating),
        emptyText: editable ? '点击选择地址位置' : '该地址暂未保存坐标'
      }
    }
  }
  // 仅标准跟进记录提供拜访打卡；项目合伙人跟进记录只复用字段联动，不显示该入口。
  if (isPrimaryFollowupForm(context)) {
    return {
      floatingAction: {
        key: 'xjy-followup-checkin',
        label: context.state.followupCheckinSucceeded ? '已打卡' : '拜访打卡',
        iconType: 'location'
      }
    }
  }
  return {}
}

export async function runPresentationAction(context, action) {
  if (action?.key === PROPOSAL_PDF_ACTION) {
    // H5 按调用点导入 uni 方法，不能把全局 uni 对象直接传给业务模块。
    await exportProposalPdf(context, {
      api: (...args) => V8.ApiEngine.RunDirect(...args), open: openPdfFile,
      ui: { showLoading: options => uni.showLoading(options), hideLoading: () => uni.hideLoading(), showToast: options => uni.showToast(options) }
    })
    return { handled: true }
  }
  if (action && action.key === 'xjy-checkin-location') {
    await locateCheckin(context, true)
    return { handled: true }
  }
  if (action && action.key === 'xjy-customer-address-location') {
    await locateCustomer(context, true)
    return { handled: true }
  }
  if (action && action.key === 'xjy-followup-checkin') {
    if (context.state.openingFollowupCheckin) return { handled: true }
    context.state.openingFollowupCheckin = true
    const customerIdName = fieldName(context, FOLLOWUP_FIELDS.customerId, '客户Id')
    const customerNameName = fieldName(context, FOLLOWUP_FIELDS.customerName, '客户名称')
    const customerId = String(context.form[customerIdName] || context.state.followupCustomerId || '')
    const customerName = String(context.form[customerNameName] || context.state.followupCustomerName || '')
    const params = [
      `returnToFollowup=1`,
      `customerId=${encodeURIComponent(customerId)}`,
      `customer=${encodeURIComponent(customerName)}`
    ]
    navigateToVisitCheckin({
      url: `/pages/native/checkin?${params.join('&')}`,
      success: (result) => {
        if (result.eventChannel && typeof result.eventChannel.on === 'function') {
          result.eventChannel.on('checkinSuccess', () => {
            context.state.followupCheckinSucceeded = true
          })
        }
        setTimeout(() => { context.state.openingFollowupCheckin = false }, 600)
      },
      fail: () => {
        context.state.openingFollowupCheckin = false
        uni.showToast({ title: '拜访打卡页面打开失败', icon: 'none' })
      }
    })
    return { handled: true }
  }
  return { handled: false }
}

function attemptedFaultUserNames(form) {
  const ids = [...new Set(String(form.AttemptedUserIds || '').split('|').map(id => id.trim()).filter(Boolean))]
  if (!ids.length) return ''

  let attempts = form.AttemptsJson
  if (typeof attempts === 'string') {
    try { attempts = JSON.parse(attempts) } catch { attempts = [] }
  }
  // 按本轮已联系的 ID 匹配投递时的姓名快照，历史指派和未联系候选不会混入。
  const names = new Map()
  if (Array.isArray(attempts)) {
    for (const attempt of attempts) {
      const name = String(attempt?.Name || '').trim()
      if (attempt?.UserId && name) names.set(String(attempt.UserId), name)
    }
  }
  const recipientId = String(form.RecipientId || '')
  const recipientName = String(form.RecipientName || '').trim()
  return ids.map(id => names.get(id) || (id === recipientId && recipientName) || '姓名未记录').join('、')
}

export function getFieldPresentation(context, field) {
  if (isPrimaryFollowupForm(context) && field?.Name === FOLLOWUP_FIELDS.contacts) {
    const party = followupParty(context.form)
    if (party?.selfContact) return { readonly: true, visible: Boolean(party.id) }
    if (party?.type === '商家' && !party.id) return { readonly: true }
  }
  if (isDeviceFaultForm(context) && String(field?.Name || '').toLowerCase() === 'attempteduserids') {
    return context.mode === 'View' ? { displayValue: attemptedFaultUserNames(context.form) } : {}
  }
  if (isDeviceFaultForm(context) && context.defaultValues?.FaultCommand === 'xjy-iot-fault-assign' &&
    String(field?.Name || '').toLowerCase() === 'assignuserphone') {
    return { readonly: true }
  }
  if (isAfterSalesForm(context)) {
    const name = String(field?.Name || '').toLowerCase()
    const adding = context.mode === 'Add' && !context.rowId
    // 以当前选择文字优先，避免改类型时尚未更新的 LeixingZ 让日期继续显示。
    const paymentTask = context.form.Leixing ? context.form.Leixing === '收款' : Number(context.form.LeixingZ) === 10
    if (['yujisksj', 'kaipiaosj', 'shoukuandzsj'].includes(name)) return { visible: paymentTask }
    if (['shangmensj', 'finishtime'].includes(name) && paymentTask) return { visible: false }
    if (['genjinsj', 'xiacigjrq'].includes(name)) {
      return { visible: !adding && (context.form.Leixing === '回访' || Number(context.form.LeixingZ) === 7) }
    }
    // 与服务人员使用相同的姓名选择方式；ID 永远是隐藏关联值，不能在详情里直接显示。
    if (name === 'houxufzrid') return { visible: false, readonly: true }
    if (name === 'houxufzr') return { visible: true, readonly: !adding }
    if (name === 'houxufzrdh') return { readonly: true }
  }
  if (isInstallationPositionForm(context) && isReusedInstallationPosition(context.form) &&
    String(field?.Name || '').toLowerCase() === 'yulansbxq') {
    return { type: 'action', hideLabel: true, visible: true }
  }
  const renewal = renewalFieldPresentation(context, field?.Name)
  if (Object.keys(renewal).length) return renewal
  if (isTerminationForm(context)) {
    if (String(field?.Name || '').toLowerCase() === 'dingdanxq') {
      return { type: 'action', hideLabel: true, visible: true }
    }
    if (field?.Name === 'DingdanBH' && terminationFromOrder(context)) return { readonly: true }
  }
  const costPresentation = proposalCostFieldPresentation(context.tableName, field)
  if (costPresentation) return costPresentation
  if (isCustomerCaseForm(context)) {
    const description = caseFieldDescription(context.tableName, field?.Name)
    if (description) return { description: field.Description || description }
  }
  if (isVisitTargetPresentationForm(context) && field) {
    const name = String(field.Name || '').toLowerCase()
    const typeName = fieldName(context, CHECKIN_FIELDS.targetType, '拜访对象类型').toLowerCase()
    const targetName = visitTargetNameField(context).toLowerCase()
    if (name === typeName) {
      const party = isPrimaryFollowupForm(context) ? followupParty(context.form) : null
      return {
        type: 'visit-target-fields',
        targetId: party?.id,
        existingOnly: Boolean(party?.selfContact || party?.type === '商家'),
        readonly: Boolean(party && party.type !== '客户' &&
          (context.rowId || context.defaultValues?.[party.idField]) && party.id)
      }
    }
    if (name === targetName) return { type: 'visit-target-member', clearable: false }
  }
  if (isVisitTargetPresentationForm(context) && field &&
    String(field.Name || '').toLowerCase() === visitTargetNameField(context).toLowerCase()) {
    return {
      clearable: true,
      clearFields: [fieldName(context, CHECKIN_FIELDS.customerId, '客户Id')]
    }
  }
  if (isOrderForm(context) && field &&
    String(field.Name || '').toLowerCase() === ORDER_FIELDS.renewalOrderNumber.toLowerCase()) {
    return {
      visible: String(context.form[orderFieldName(context, 'orderType', '订单类型')] || '') === ORDER_RENEWAL_TYPE
    }
  }
  if ((isProposalForm(context) || isProposalInstallationPointForm(context)) && field &&
    String(field.Name || '').toLowerCase() === PROPOSAL_FIELDS.bottledWaterPrice.toLowerCase()) {
    return {
      // 单价只在选择桶装水的点位维护，主表汇总不具有统一单价。
      visible: isProposalInstallationPointForm(context) && String(context.form.DangqianYSFS || '') === '桶装水'
    }
  }
  if (!isCustomerForm(context) || !field) return {}
  const label = String(field.Label || '').trim()
  const component = String(field.component || field.Component || '').toLowerCase()
  if (label !== '客户地图' && !['map', 'maparea'].includes(component)) return {}

  return {
    type: 'map',
    ...formMapPosition(context, CUSTOMER_LOCATION_FIELDS, '详细地址'),
    emptyText: context.state?.locating ? '正在获取客户位置…' : '该客户暂未保存位置信息'
  }
}

export function getRelatedPresentation(context, field) {
  if (!field) return {}
  if (field.config?.JoinForm?.SnapshotApiEngineKey === 'xjy-device-iot-snapshot') return iotSnapshotPresentation(context.snapshot || {})
  if (isOrderAdd(context) && field.Name === 'XiangguanDD') return { visible: false }
  // 两个新增入口保持相同分组；客户和草稿前置条件只阻止挂载关联控件，避免空客户请求。
  if (isOrderAdd(context) && !context.form.KehuID) return { blockedReason: '请先在客户信息中选择客户' }
  if (isOrderAdd(context) && context.state.orderDraftReady !== true) return { blockedReason: '订单信息正在准备，请稍候；若失败请重新打开表单' }
  if (isInstallationPositionForm(context) && field.Name === 'XuanzeIoT') {
    if (!installationIoTActionField(context, 'link')) return { visible: false }
    return {
      afterField: 'IoTDeviceNames',
      actionLabel: '关联IoT设备',
      selectorField: deviceIoTSelectorField(field),
      selectFields: IOT_SELECTOR_FIELDS,
      loadWhere: async () => deviceIoTWhere(await installationIoTDefaults(context)),
      submitSelection: ({ rows }) => {
        if (!installationIoTActionField(context, 'link')) throw new Error('当前安装位置不可修改 IoT 关联')
        stageInstallationIoT(context, installationIoTSelectionValues(rows[0]))
        return { handled: true, changedField: 'IoTDeviceId' }
      }
    }
  }
  if (isOrderProductForm(context) && field.Name === 'XuanzeFA') {
    return { visible: context.state?.installationSelectorVisible === true }
  }
  if (isCustomerCaseForm(context) && field.Name === 'XuanzeZP') {
    return {
      beforeField: casePhotoField(context.tableName),
      icon: 'images',
      tone: 'primary',
      rememberSelection: true,
      selectionScopeFields: ['KehuID'],
      filters: [
        { key: 'serviceType', field: 'Leixing', label: '服务类型', type: 'select', source: 'baseData', parentKey: 'ShouhouDDLX', valueField: 'Value', labelField: 'Value' },
        { key: 'status', field: 'Zhuangtai', label: '状态', type: 'select', source: 'baseData', parentKey: 'ShouHouDDZT', valueField: 'Value', labelField: 'Value' },
        { key: 'staff', field: 'ShouhouRY', label: '服务人员', type: 'text', placeholder: '输入服务人员姓名' },
        { key: 'city', field: 'Chengshi', label: '城市', type: 'address' },
        { key: 'plannedService', field: 'YujiSHSJ', label: '计划服务时间', type: 'datetime-range' }
      ],
      hint: context.form.KehuID ? '从当前客户的售后任务中选取' : '从有权限查看的售后任务中选取'
    }
  }
  if (isProposalForm(context) && isProposalInstallationChild(field)) {
    return { previewLimit: 5 }
  }
  const config = field.config || {}
  const parentTable = String(context.tableName || '').toLowerCase()
  const childFkField = String(config.TableChildFkFieldName || '').toLowerCase()
  if (parentTable === CASEBOOK_TABLE && childFkField === 'anlicid') {
    // zhy：案例册编辑页复用详情页的信息层级，但仍由通用子表组件负责权限、分页和写入。
    return {
      layout: 'collection-cards',
      title: '已收录案例',
      addLabel: '添加案例',
      titleField: 'Biaoti',
      subtitleField: 'KehuMC',
      lineFields: [
        { label: '饮水需求', field: 'YinshuiXQ' },
        { label: '解决方案', field: 'JiejueFA' },
        { label: '客户评价', field: 'KehuPJ' }
      ],
      imageField: 'KehuALZP',
      footerLabel: '编辑案例详情',
      openMode: 'Edit',
      removePermission: 'parent-edit',
      picker: {
        title: '选择客户案例',
        sourceTable: CUSTOMER_CASE_TABLE,
        menuAliases: ['客户案例', '案例'],
        searchPlaceholder: '搜索标题或客户',
        emptyText: '未找到客户案例',
        titleField: 'Biaoti',
        subtitleFields: ['KehuMC', 'SuoshuKH'],
        duplicateFields: [
          { source: 'KehuID', target: 'KehuID' },
          { source: 'Biaoti', target: 'Biaoti' }
        ],
        fieldMap: {
          Biaoti: ['Biaoti'],
          KehuMC: ['KehuMC', 'SuoshuKH'],
          KehuID: ['KehuID'],
          KehuALZP: ['KehuALZP', 'Tupian'],
          KehuGK: ['KehuGK', 'Textarea419'],
          YinshuiXQ: ['YinshuiXQ'],
          JiejueFA: ['JiejueFA'],
          KehuPJ: ['KehuPJ', 'Textarea619'],
          TuijianPY: ['TuijianPY'],
          Select178: ['Select178', 'KehuLX'],
          Select224: ['Select224', 'ShebeiXH'],
          Textarea419: ['Textarea419', 'KehuGK'],
          DateTime340: ['DateTime340', 'HezuoSJ'],
          Text727: ['Text727', 'ShebeiSL'],
          Textarea579: ['Textarea579', 'HezuoNR'],
          Textarea619: ['Textarea619', 'KehuPJ'],
          Textarea749: ['Textarea749', 'ShujuZM']
        },
        userFields: { TenantId: 'TenantId', TenantName: 'TenantName' }
      }
    }
  }
  if (!isCustomerForm(context) || !field.layoutGroupKey) return {}
  const title = [
    field.Label,
    field.Name,
    config.TableChildSysMenuName,
    config.TableChild?.Title
  ].filter(Boolean).join(' ')
  if (!/客户地址/.test(title)) return {}
  return {
    embedInLayoutGroup: true,
    displayMode: 'preview',
    previewLimit: 2
  }
}

function formParty(context) {
  if (isContactForm(context)) {
    return { ...followupParty(context.form, '客户'), field: fieldName(context, CONTACT_FIELDS.customerName, '所属客户') }
  }
  if (isSupplierContactForm(context)) {
    return { ...followupParty(context.form, '供应商'), field: fieldName(context, 'SuoshuGYS', '所属供应商') }
  }
  const party = isFollowupForm(context) ? followupParty(context.form) : null
  return party && { ...party, field: fieldName(context, FOLLOWUP_FIELDS.targetName, '拜访对象') }
}

export function getFieldActions(context, field) {
  if (!field) return []
  const name = String(field.Name || '').toLowerCase()
  const label = String(field.Label || '').trim()
  if (isInstallationPositionEditable(context) && name === 'iotdevicenames') {
    const actions = []
    const user = getUser() || {}
    const targetMenuId = deviceIoTMenuId(context.definition)
    if (installationIoTActionField(context, 'create') && targetMenuId && canAddMenuRecord(targetMenuId, user)) {
      actions.push({ key: 'xjy-installation-iot-create', label: '新增IoT设备', icon: '＋', compact: true,
        disabled: Boolean(context.state.installationIoTCreating) })
    }
    if (installationIoTActionField(context, 'unlink')) {
      actions.push({ key: 'xjy-installation-iot-unlink', label: '解除IoT关联', compact: true,
        disabled: !context.form.IoTDeviceId })
    }
    return actions
  }
  const party = formParty(context)
  if (party && name === party.field.toLowerCase()) {
    return [{ key: 'xjy-related-party-detail', label: `查看${party.label}详情`, position: 'label', disabled: !party.id }]
  }
  if (isInstallationPositionForm(context) && isReusedInstallationPosition(context.form) && name === 'yulansbxq') {
    return [{ key: 'xjy-renewal-device-detail', label: '查看沿用设备', icon: '▤', disabled: !context.form.ReuseKehuSBID }]
  }
  if (isDeviceForm(context) && ['Add', 'Edit'].includes(context.mode) && name === 'shebeiewmpath') {
    const busy = String(context.state.deviceActionKey || '')
    const actions = [{
      key: 'xjy-device-product-preview',
      label: busy === 'product' ? '正在打开…' : '预览商品详情',
      icon: '▤',
      compact: true,
      tone: 'preview',
      disabled: Boolean(busy)
    }]
    if (canGenerateDeviceQrCode(context.menuId, getUser() || {}, context.mode)) {
      actions.push({
        key: 'xjy-device-qrcode',
        label: busy === 'qrcode' ? '生成中…' : '生成设备二维码',
        icon: '▦',
        compact: true,
        tone: 'qrcode',
        disabled: Boolean(busy)
      })
    }
    return actions
  }
  if (isTerminationForm(context) && name === 'dingdanxq') {
    return [{ key: 'xjy-termination-order-detail', label: field.Label || '查看订单详情', icon: '▤',
      disabled: !context.form.DingdanID }]
  }
  // 订单下方已有断约申请关联面板及新增入口，暂时隐藏编号字段上的重复按钮。
  // 若以后恢复快捷入口，需同时恢复 TERMINATION_MENU_ID 的导入。
  /*
  if (isOrderForm(context) && context.mode === 'View' && name === 'dingdanbh' &&
    canAddMenuRecord(TERMINATION_MENU_ID, getUser() || {})) {
    return [{ key: 'xjy-order-termination', label: '断约申请', icon: '▤', position: 'label' }]
  }
  */
  if (isCheckinEditable(context) &&
    (name === visitTargetNameField(context).toLowerCase() || label === '拜访对象')) {
    return [{
      key: 'xjy-checkin-customer',
      label: '选择客户',
      iconType: 'search',
      position: 'label'
    }]
  }
  if (isCustomerForm(context) && ['Add', 'Edit'].includes(context.mode) &&
    (name === CUSTOMER_LOCATION_FIELDS.address.toLowerCase() || label === '详细地址')) {
    return [{
      key: 'xjy-customer-location',
      label: context.state.locating ? '定位中…' : '手动定位',
      iconType: 'location',
      disabled: Boolean(context.state.locating)
    }]
  }
  const businessLocation = businessAddressLocationConfig(context)
  if (businessLocation && ['Add', 'Edit'].includes(context.mode) &&
    name === String(businessLocation.addressName || '').toLowerCase()) {
    return [{
      key: 'xjy-business-address-location',
      label: context.state.locating ? '定位中…' : '手动定位',
      iconType: 'location',
      disabled: Boolean(context.state.locating)
    }]
  }
  if (isInstallationPositionEditable(context) &&
    (name === INSTALLATION_POSITION_LOCATION_FIELDS.address.toLowerCase() || label === '安装位置')) {
    return [{
      key: 'xjy-installation-position-location',
      label: context.state.locating ? '定位中…' : '现场定位',
      iconType: 'location',
      position: 'label',
      disabled: Boolean(context.state.locating)
    }]
  }
  return []
}

export async function runFieldAction(context, field, action) {
  if (action?.key === 'xjy-installation-iot-create') {
    const menuId = deviceIoTMenuId(context.definition)
    if (context.state.installationIoTCreating) return
    if (!installationIoTActionField(context, 'create') || !menuId || !canAddMenuRecord(menuId, getUser() || {})) {
      throw new Error('当前账号没有新增 IoT 设备的权限')
    }
    context.state.installationIoTCreating = true
    try {
      const menu = await findMenu(['IoT物联网设备'], IOT_DEVICE_TABLE, true, menuId)
      if (menu?.Id !== menuId) throw new Error('当前账号没有新增 IoT 设备的权限')
      const defaultValues = await installationIoTDefaults(context)
      await openForm({ table: IOT_DEVICE_TABLE, mode: 'Add', title: '新增IoT物联网设备',
        menuId, menuAliases: ['IoT物联网设备'], defaultValues })
    } finally {
      context.state.installationIoTCreating = false
    }
    return
  }
  if (action?.key === 'xjy-installation-iot-unlink') {
    if (!installationIoTActionField(context, 'unlink') || !context.form.IoTDeviceId) return
    stageInstallationIoT(context, { IoTDeviceId: null, IoTDeviceNames: '' })
    uni.showToast({ title: '保存后解除IoT关联', icon: 'none' })
    return
  }
  if (action?.key === 'xjy-related-party-detail') {
    const party = formParty(context)
    if (!party?.id) throw new Error(`请先选择已建档的${party?.label || '拜访对象'}`)
    const menu = await findMenu(party.menus, party.table)
    if (!menu?.Id) throw new Error(`当前账号没有${party.label}查看权限`)
    if (party.detailKey) {
      await new Promise((resolve, reject) => {
        uni.navigateTo({
          url: `/pages/business/detail?key=${party.detailKey}&id=${encodeURIComponent(party.id)}&menuId=${encodeURIComponent(menu.Id)}`,
          success: resolve,
          fail: () => reject(new Error(`${party.label}详情页面打开失败，请重试`))
        })
      })
    } else {
      await openForm({ table: party.table, rowId: party.id, mode: 'View', title: `${party.label}详情`, menuId: menu.Id })
    }
    return { handled: true }
  }
  if (action?.key === 'xjy-renewal-device-detail') {
    const id = context.form.ReuseKehuSBID
    if (!id || !isReusedInstallationPosition(context.form)) throw new Error('沿用设备信息不完整，请重新打开点位')
    const menu = await findMenu(['设备列表', '客户设备'], 'Diy_KehuSB')
    if (!menu?.Id) throw new Error('当前账号没有设备查看权限')
    await openForm({ table: 'Diy_KehuSB', rowId: id, mode: 'View', title: '沿用设备详情', menuId: menu.Id })
    return { handled: true }
  }
  if (action?.key === 'xjy-device-product-preview') {
    context.state.deviceActionKey = 'product'
    try {
      const productId = await withDeviceActionTimeout(resolveDeviceProductId(context.form, (orderProductId) =>
        V8.FormEngine.Request('getformdata', 'Diy_DingdanSP', {
          Id: orderProductId,
          _SelectFields: ['Id', 'ShangpinID']
        }, {
          checkCode: false,
          timeout: 8000
        })
      ), 10000, '商品信息读取超时，请重试')
      uni.navigateTo({ url: `/pages/mall/detail?id=${encodeURIComponent(productId)}` })
      return { handled: true }
    } finally {
      context.state.deviceActionKey = ''
    }
  }
  if (action?.key === 'xjy-device-qrcode') {
    if (!canGenerateDeviceQrCode(context.menuId, getUser() || {}, context.mode)) {
      throw new Error(`当前账号没有设备列表${context.mode === 'Add' ? '新增' : '编辑'}权限`)
    }
    context.state.deviceActionKey = 'qrcode'
    try {
      const isAdd = context.mode === 'Add' && !context.rowId
      const deviceId = context.rowId || context.form.Id || context.draftRowId
      const qrCode = await withDeviceActionTimeout(
        generateDeviceQrCode(deviceId, createDeviceQrCodeAdapters(V8, {
          menuId: context.menuId || '',
          isAdd
        })),
        15000,
        '二维码生成超时，请稍后重试'
      )
      context.patchForm(qrCode)
      context.state.deviceQrCodeValues = qrCode
      uni.showToast({ title: '设备二维码已生成', icon: 'success' })
      return { handled: true }
    } finally {
      context.state.deviceActionKey = ''
    }
  }
  if (action?.key === 'xjy-termination-order-detail' && context.form.DingdanID) {
    const menu = await findMenu(['合同订单'], ORDER_TABLE)
    if (!menu?.Id) throw new Error('当前账号没有订单查看权限')
    await openForm({ table: ORDER_TABLE, rowId: context.form.DingdanID, mode: 'View', title: '订单详情',
      menuId: menu.Id,
      menuAliases: ['合同订单'], fileMenuAliases: ['合同订单'] })
    return { handled: true }
  }
  if (action?.key === 'xjy-order-termination') {
    const menu = await findMenu(['断约申请'], TERMINATION_TABLE)
    if (!menu?.Id || !canAddMenuRecord(menu.Id, getUser() || {})) throw new Error('当前账号没有断约申请新增权限')
    await openForm({ table: TERMINATION_TABLE, mode: 'Add', title: '新增断约申请', menuId: menu.Id,
      defaultValues: terminationOrderValues(context.form), readonlyFieldNames: ['DingdanBH'] })
    return { handled: true }
  }
  if (action && action.key === 'xjy-checkin-customer') {
    return {
      handled: true,
      customerPicker: {
        fieldName: visitTargetNameField(context),
        idFieldName: fieldName(context, CHECKIN_FIELDS.customerId, '客户Id')
      }
    }
  }
  if (action && action.key === 'xjy-customer-location') {
    await locateCustomer(context, true)
    return { handled: true }
  }
  if (action && action.key === 'xjy-business-address-location') {
    await locateBusinessAddress(context)
    return { handled: true }
  }
  if (action && action.key === 'xjy-installation-position-location') {
    await locateInstallationPosition(context)
    return { handled: true }
  }
  return { handled: false }
}

export async function handleFieldSelect(context, payload) {
  if (String(context.tableName || '').toLowerCase() === LEAD_TABLE &&
    String(payload?.field?.Name || '').toLowerCase() === 'fuzer' && !payload.multiple) {
    const ownerId = payload.cleared ? '' : selectedPersonId(payload, selectedRow(payload))
    context.patchForm({ FuzeRID: ownerId })
    context.state.leadOwnerChanged = true
    return { handled: true }
  }
  if (String(payload?.field?.Name || '').toLowerCase() === 'devicemodel' && !payload.multiple &&
    String(context.tableName || '').toLowerCase() === IOT_DEVICE_TABLE) {
    const deviceName = payload.cleared ? '' : selectedRow(payload).ShangpinMC || ''
    context.patchForm({ DeviceName: deviceName })
    return { handled: true }
  }
  if (isAfterSalesForm(context) && payload && !payload.multiple &&
    String(payload.field?.Name || '').toLowerCase() === 'houxufzr') {
    if (context.mode !== 'Add' || context.rowId) throw new Error('已保存任务请通过“转交客服”更换负责人')
    const row = payload.cleared ? {} : selectedRow(payload)
    const values = {
      HouxuFZRID: payload.cleared ? '' : selectedPersonId(payload, row),
      HouxuFZR: personValue(row, ['Name', 'name', 'Account']),
      HouxuFZRDH: personValue(row, PERSON_PHONE_KEYS)
    }
    context.patchForm(values)
    // 显式提交隐藏 ID 和只读电话；后端按 ID 重读，禁止信任客户端快照作为授权。
    context.state.afterSalesSupportFields = Object.keys(values)
    return { handled: true }
  }
  if (String(context.tableName || '').toLowerCase() === 'sys_user' &&
    String(payload?.field?.Name || '').toLowerCase() === 'roleids' && payload.multiple) {
    const levelField = (context.definition?.fields || []).find((field) => String(field.Name || '').toLowerCase() === 'level')
    if (levelField) context.patchForm({ [levelField.Name]: userRoleLevel(payload) })
    return { handled: true }
  }
  if (String(context.tableName || '').toLowerCase() === 'sys_user' &&
    String(payload?.field?.Name || '').toLowerCase() === 'deptid' && !payload.multiple) {
    const values = userOrganizationValues(payload)
    // 只回填当前真实表单已有字段，避免新增未授权的业务字段。
    const fields = context.definition?.fields || []
    const patch = {}
    fields.forEach((field) => { if (Object.prototype.hasOwnProperty.call(values, field.Name)) patch[field.Name] = values[field.Name] })
    context.patchForm(patch)
    return { handled: true }
  }
  if (isTerminationForm(context) && payload?.field?.Name === 'DingdanBH' && !payload.multiple) {
    const menu = await findMenu(['订单商品'], ORDER_PRODUCT_TABLE)
    context.state.terminationGoodsMenuId = menu?.Id || ''
    await bindTerminationOrder(context, payload.cleared ? {} : selectedRow(payload), V8)
    return { handled: true }
  }
  if (isLeadFollowupForm(context) && payload && !payload.multiple &&
    String(payload.field?.Name || '').toLowerCase() === LEAD_FOLLOWUP_FIELDS.leadName.toLowerCase()) {
    // 名称字段保存文本，子表却按隐藏外键查询；必须取实际选中行的 Id，不能按名称猜测关联。
    const row = payload.cleared ? {} : selectedRow(payload)
    context.patchForm({
      [fieldName(context, LEAD_FOLLOWUP_FIELDS.leadId)]: personValue(row, ['Id', 'ID', 'id']),
      [fieldName(context, LEAD_FOLLOWUP_FIELDS.leadName)]: payload.cleared
        ? ''
        : personValue(row, ['XiansuoMC']) || payload.value || ''
    })
    return { handled: true }
  }
  if (isCustomerCaseForm(context) && payload?.field?.Name === 'KehuMC' && !payload.multiple) {
    // 客户选择器已返回完整客户行；新增、编辑共用此联动，避免额外请求和旧客户信息残留。
    const row = payload.cleared ? {} : selectedRow(payload)
    const city = row.Chengshi ?? ''
    context.patchForm({
      KehuID: personValue(row, ['Id', 'id']),
      KehuLX: row.KehuLX ?? '',
      Chengshi: Array.isArray(city) ? [...city] : city,
      KehuGK: row.KehuGK ?? ''
    })
    return { handled: true }
  }
  if (isAfterSalesForm(context) && payload && !payload.multiple &&
    String(payload.field?.Name || '').toLowerCase() === 'kehumc') {
    try {
      await loadAfterSalesCustomer(context, payload.cleared ? {} : selectedRow(payload))
    } catch (error) {
      uni.showToast({ title: error.message, icon: 'none' })
    }
    return { handled: true }
  }
  if (isDeviceFaultForm(context) && payload && !payload.multiple &&
    String(payload.field?.Name || '').toLowerCase() === 'assignuserid') {
    // 原生小程序不执行 PC 字段 V8；选项原始行包含电话，清空或缺号时同步移除旧电话。
    const row = payload.cleared ? {} : selectedRow(payload)
    const phoneName = fieldName(context, 'AssignUserPhone', '售后人员电话')
    context.patchForm({ [phoneName]: personValue(row, PERSON_PHONE_KEYS) })
    context.state.deviceFaultPersonnelFields = [phoneName]
    return { handled: true }
  }
  if (isAfterSalesForm(context) && payload && !payload.multiple &&
    String(payload.field?.Name || '').toLowerCase() === 'shouhoury') {
    // 小程序不执行后台字段 V8，使用同一选项原始行回填；清空或无电话时不能保留上一人的资料。
    const row = payload.cleared ? {} : selectedRow(payload)
    const values = {
      [fieldName(context, 'ShouhouRYID', '售后人员ID')]: payload.cleared ? '' : selectedPersonId(payload, row),
      [fieldName(context, 'ShouhouRYDH', '服务人员电话')]: personValue(row, PERSON_PHONE_KEYS)
    }
    context.patchForm(values)
    // 隐藏 ID 也需提交；只记录字段名，保存时读取当前值以保留用户随后修改的电话。
    context.state.afterSalesPersonnelFields = Object.keys(values)
    return { handled: true }
  }
  // zhy：订单客户、负责人和安装人的选择联动统一在表单层处理，新增、编辑及不同入口均生效。
  if (isOrderForm(context) && payload && !payload.multiple) {
    const selectedFieldName = String(payload.field && payload.field.Name || '').toLowerCase()
    let row = selectedRow(payload)
    if (selectedFieldName === ORDER_FIELDS.customerName.toLowerCase()) {
      if (isInitializedRenewalOrder(context.form)) throw new Error('已初始化的续签订单不能更换客户')
      const selectedCustomerId = payload.cleared ? '' : personValue(row, ['Id', 'ID', 'id', 'KehuID', 'KehuId'])
      if (selectedCustomerId) {
        // 选择器数据源可能只返回 Id/名称；立即回读客户完整行，保证页面当场带出全部快照字段。
        try {
          const result = await V8.FormEngine.GetFormData(CUSTOMER_TABLE, {
            Id: selectedCustomerId,
            _SelectFields: ORDER_CUSTOMER_SELECT_FIELDS
          })
          if (result && Number(result.Code) === 1 && result.Data) row = result.Data
        } catch (error) {
          // 仍使用选择器已有行；保存时后端会再次权威回读并在失败时阻止提交。
        }
      }
      const updates = orderCustomerValues(context, row, payload.cleared)
      if (isOrderAdd(context) && selectedCustomerId) {
        await orderDraftLifecycle(context).touch({ orderId: context.state.orderDraftId || context.draftRowId || context.form.Id, customerId: selectedCustomerId })
      }
      applyOrderValues(context, updates)
      return { handled: true }
    }
    if (selectedFieldName === ORDER_FIELDS.renewalOrderNumber.toLowerCase()) {
      if (isOrderAdd(context)) {
        const sourceId = payload.cleared ? '' : personValue(row, ['Id', 'ID', 'id'])
        if (!sourceId) throw new Error('请选择有效的原订单')
        const initializedSource = context.state.renewalInitializedSource ||
          (isInitializedRenewalOrder(context.form) ? context.form.XQDingdanID : '')
        if (initializedSource && initializedSource !== sourceId) throw new Error('已初始化的续签订单不能更换原订单，请关闭后重新新增')
        context.form.XQDingdanID = sourceId
        await initializeOrderDraft(context)
      }
      // 平台保存订单编号文本而不是订单 Id，后续续签事件会按 DingdanBH 回查原订单。
      applyOrderValues(context, {
        [orderFieldName(context, 'renewalOrderNumber', '续签订单编号')]: payload.cleared
          ? ''
          : personValue(row, ['DingdanBH']) || payload.value || ''
      })
      return { handled: true }
    }
    const personnel = ORDER_PERSONNEL_LINKS.find((item) =>
      selectedFieldName === item.source.toLowerCase()
    )
    if (personnel) {
      // zhy：人员选择器返回 sys_user 原始行，从中提取 Id、Phone 并同步到订单关联字段。
      applyOrderValues(context, {
        [orderFieldName(context, personnel.id, personnel.idLabel)]: payload.cleared
          ? ''
          : selectedPersonId(payload, row),
        [orderFieldName(context, personnel.phone, personnel.phoneLabel)]: payload.cleared
          ? ''
          : personValue(row, PERSON_PHONE_KEYS)
      })
      return { handled: true }
    }
  }
  if (isCustomerCareForm(context) && payload) {
    const selectedFieldName = String(payload.field && payload.field.Name || '').toLowerCase()
    if (selectedFieldName === CUSTOMER_CARE_FIELDS.contact.toLowerCase()) {
      const rows = payload.multiple
        ? (Array.isArray(payload.raw) ? payload.raw : [])
        : payload.raw && typeof payload.raw === 'object'
          ? [payload.raw]
          : payload.option && payload.option.raw && typeof payload.option.raw === 'object'
            ? [payload.option.raw]
            : []
      context.patchForm({
        [fieldName(context, CUSTOMER_CARE_FIELDS.contactId, '客户联系人Id')]: payload.cleared
          ? ''
          : personValue(rows[0], ['Id', 'ID', 'id']),
        [fieldName(context, CUSTOMER_CARE_FIELDS.contact, '客户联系人')]: payload.cleared
          ? []
          : rows
      })
      return { handled: true }
    }
  }
  if ((isProposalForm(context) || isProposalInstallationPointForm(context)) && payload && !payload.multiple) {
    const selectedFieldName = String(payload.field && payload.field.Name || '').toLowerCase()
    if (selectedFieldName === PROPOSAL_FIELDS.deviceModel.toLowerCase()) {
      // 卡片、完整点位页和批量配置共用设备报价映射，清空型号也清空旧报价。
      const values = proposalInstallationDeviceValues(payload)
      const updates = {
        [fieldName(context, PROPOSAL_FIELDS.deviceModelId, '设备型号Id')]: values.ShebeiXHID,
        [fieldName(context, PROPOSAL_FIELDS.deviceName, '设备名称')]: values.ShebeiMC,
        [fieldName(context, PROPOSAL_FIELDS.rentalPrice, '设备单价（租赁）')]: values.ShebeiDJZL,
        [fieldName(context, PROPOSAL_FIELDS.buyoutPrice, '设备单价（买断）')]: values.ShebeiDJ,
        [fieldName(context, PROPOSAL_FIELDS.filterPrice, '更换滤芯价格')]: values.GenghuanLXJG
      }
      // 隐藏型号 Id 不在通用可编辑字段集合中；仅记录本次选型产生的联动，提交时显式补入。
      context.state.proposalDeviceValues = updates
      context.patchForm({
        ...updates,
        ...(isProposalInstallationPointForm(context)
          ? calculateInstallationPointCosts({ ...context.form, ...updates }, context.state.proposalPointYears || context.form.ShisuanNS)
          : calculateProposalCosts({ ...context.form, ...updates }))
      })
      return { handled: true }
    }
  }
  if (isContactForm(context) && payload && !payload.multiple) {
    const selectedFieldName = String(payload.field && payload.field.Name || '').toLowerCase()
    const customerNameField = fieldName(context, CONTACT_FIELDS.customerName, '所属客户')
    if (selectedFieldName === customerNameField.toLowerCase()) {
      let customer = selectedContactCustomer(context, payload)
      applyContactCustomerValues(context, customer)
      if (!customer.id && customer.name) {
        customer = await resolveContactCustomer(context)
        applyContactCustomerValues(context, customer)
      }
      return { handled: true }
    }
  }
  if (isFollowupForm(context) && payload?.multiple &&
    String(payload.field?.Name || '').toLowerCase() === FOLLOWUP_FIELDS.contacts.toLowerCase()) {
    // 原生多选先发 change 再发 select；使用本次事件值与原始行，避免读取上一次的联系人。
    const contactField = findField(context, FOLLOWUP_FIELDS.contacts, '联系人')
    const optionRows = (contactField?.options || []).map((option) => option.raw).filter(Boolean)
    const selectedRows = Array.isArray(payload.raw) ? payload.raw : []
    const values = Array.isArray(payload.value) ? payload.value : []
    const contacts = values.map((value) => contactSubmitValue(value, selectedRows.concat(optionRows))).filter(Boolean)
    context.patchForm({
      [fieldName(context, FOLLOWUP_FIELDS.contacts, '联系人')]: contacts,
      [fieldName(context, FOLLOWUP_FIELDS.effective, '是否有效拜访')]: isEffectiveFollowupVisit(contacts)
    })
    return { handled: true }
  }
  if (isFollowupForm(context) && payload && !payload.multiple) {
    // zhy：用户切换客户后同步客户 Id，清空旧联系人并重新加载该客户的联系人。
    const selectedFieldName = String(payload.field && payload.field.Name || '').toLowerCase()
    if ([FOLLOWUP_FIELDS.customerName, FOLLOWUP_FIELDS.targetName].map((name) => name.toLowerCase()).includes(selectedFieldName)) {
      const targetTypeName = fieldName(context, FOLLOWUP_FIELDS.targetType, '拜访对象类型')
      const targetNameField = fieldName(context, FOLLOWUP_FIELDS.targetName, '拜访对象')
      const customerIdName = fieldName(context, FOLLOWUP_FIELDS.customerId, '客户Id')
      const targetType = String(payload.targetType || context.form[targetTypeName] || '客户').trim()
      const targetName = String(payload.value || '').trim()
      const customer = targetType === '客户' ? selectedCustomer(context, payload) : { id: '', name: '' }
      const targetId = targetType === '客户' ? customer.id : personValue(selectedRow(payload), ['Id', 'id'])
      const partyValues = isPrimaryFollowupForm(context) ? followupPartyValues(targetType, targetId) : {}
      context.state.followupCustomerId = String(customer.id || '').trim()
      context.state.followupCustomerName = String(customer.name || '').trim()
      context.patchForm({
        [targetTypeName]: targetType,
        [targetNameField]: targetName,
        ...partyValues,
        [customerIdName]: context.state.followupCustomerId
      })
      context.patchForm({ [fieldName(context, FOLLOWUP_FIELDS.effective, '是否有效拜访')]: false })
      await loadFollowupContacts(context, followupParty({
        ...partyValues, [customerIdName]: context.state.followupCustomerId
      }, targetType), true)
      return { handled: true }
    }
  }
  // zhy：客户新增和详情编辑都要在选中服务人员后同步带出对应电话。
  if (!isCustomerForm(context) || !payload || payload.multiple) return { handled: false }
  const link = personnelLink(payload.field)
  if (!link) return { handled: false }
  const row = payload.raw && typeof payload.raw === 'object'
    ? payload.raw
    : payload.option && payload.option.raw && typeof payload.option.raw === 'object'
      ? payload.option.raw
      : {}
  const phone = payload.cleared ? '' : personValue(row, PERSON_PHONE_KEYS)
  const personId = selectedPersonId(payload, row)
  const phoneName = fieldName(context, link.phoneName, link.phoneLabel)
  const updates = { [phoneName]: phone }
  const submitValues = { [phoneName]: phone }

  if (link.idName && payload.cleared) {
    const idName = fieldName(context, link.idName)
    updates[idName] = ''
    submitValues[idName] = ''
  } else if (link.idName && personId !== '') {
    const idName = fieldName(context, link.idName)
    updates[idName] = personId
    submitValues[idName] = personId
  }

  if (isCustomerOwnerField(payload.field)) {
    Object.assign(updates, customerFollowScopeValues({
      ...context.form,
      ...updates,
      [CUSTOMER_FOLLOW_FIELDS.owner]: payload.cleared ? '' : payload.value
    }))
  }

  context.patchForm(updates)
  context.state.personnelValues = {
    ...(context.state.personnelValues || {}),
    ...submitValues
  }
  if (isCustomerOwnerField(payload.field)) {
    context.state.customerFollowScopeValues = customerFollowScopeValues({
      ...context.form,
      ...updates
    })
  }
  return { handled: true }
}

export async function handleFieldChange(context, payload) {
  if (isPrimaryFollowupForm(context) && payload?.source === 'visit-target-clear') {
    context.patchForm(followupPartyValues('', ''))
    context.state.followupCustomerId = ''
    context.state.followupCustomerName = ''
    await loadFollowupContacts(context, null, true)
    return { handled: true }
  }
  if (isInstallationPositionAdd(context) && Object.prototype.hasOwnProperty.call(INSTALLATION_CONTACT_FIELDS, payload?.field?.Name)) {
    context.state.installationContactsEdited.add(payload.field.Name)
  }
  if (isDeviceFaultForm(context) && payload &&
    String(payload.field?.Name || '').toLowerCase() === 'assignuserid' && isEmptyFormValue(payload.value)) {
    const phoneName = fieldName(context, 'AssignUserPhone', '售后人员电话')
    context.patchForm({ [phoneName]: '' })
    context.state.deviceFaultPersonnelFields = [phoneName]
    return { handled: true }
  }
  if (isAfterSalesAdd(context) && payload?.field?.Name === 'Zhuangtai') {
    context.patchForm({ ZhuangtaiZ: afterSalesStatusKey(context, payload.value) })
    return { handled: true }
  }
  if (isAfterSalesForm(context) && payload &&
    String(payload.field?.Name || '').toLowerCase() === 'kehumc') {
    // 原生控件先 change 再 select；先清理旧快照，失败时也不能留下上一客户资料。
    context.state.afterSalesCustomerRequestId = (context.state.afterSalesCustomerRequestId || 0) + 1
    context.state.afterSalesCustomerLoading = false
    context.state.afterSalesCustomerError = ''
    const values = afterSalesCustomerValues(context)
    delete values[fieldName(context, 'KehuMC', '客户名称')]
    applyAfterSalesCustomer(context, values)
    return { handled: true }
  }
  if (isOrderForm(context) && isRenewalOrder(context.form) &&
    ['RenewalTermMonths', 'FuwuKSSJ'].includes(payload?.field?.Name)) {
    try { context.patchForm(renewalDateValues({ ...context.form, [payload.field.Name]: payload.value })) }
    catch (error) { uni.showToast({ title: error.message, icon: 'none' }) }
    return { handled: true }
  }
  if (isOrderProductForm(context) && payload?.field?.Name === 'RenewalChargeMode') {
    // 收费范围也会改变设备/滤芯是否收费，必须作废之前的报价请求。
    context.form = { ...context.form, RenewalChargeMode: payload.value }
    await orderProductPricing(context).refresh(context, { reset: true, preserveFilter: true,
      cooperationKey: context.form.HezuoFSZ })
    return { handled: true }
  }
  if (isTerminationForm(context) && payload?.field?.Name === 'DingdanBH' && !payload.value) {
    await bindTerminationOrder(context, {}, V8)
    return { handled: true }
  }
  if (isLeadFollowupForm(context) &&
    String(payload?.field?.Name || '').toLowerCase() === LEAD_FOLLOWUP_FIELDS.leadName.toLowerCase()) {
    // 原生选择器先 change 再 select：先解除旧关联，再由选中行回填，清空也不会残留旧 Id。
    context.patchForm({ [fieldName(context, LEAD_FOLLOWUP_FIELDS.leadId)]: '' })
    return { handled: true }
  }
  if (isCheckinEditable(context) && payload &&
    String(payload.field && payload.field.Name || '').toLowerCase() ===
      visitTargetNameField(context).toLowerCase()) {
    // 手动修改拜访对象后解除旧客户 Id；通过客户选择器回填时会同时写入新 Id。
    context.patchForm({ [fieldName(context, CHECKIN_FIELDS.customerId, '客户Id')]: '' })
    return { handled: true }
  }
  if (isOrderProductForm(context) && payload &&
    String(payload.field && payload.field.Name || '').toLowerCase() === 'hezuofs') {
    return updateOrderProductCooperation(context, payload)
  }
  if (isOrderProductForm(context) && payload) {
    const changedFieldName = String(payload.field && payload.field.Name || '').toLowerCase()
    if (['shuliang', 'shebeisjdj', 'lvxinsjdj'].includes(changedFieldName)) {
      orderProductPricing(context).change(context, payload.field.Name, payload.value)
      return { handled: true }
    }
  }
  // 非续签订单必须清空历史续签编号，与平台订单类型字段事件保持一致。
  if (isOrderForm(context) && payload &&
    String(payload.field && payload.field.Name || '').toLowerCase() === ORDER_FIELDS.orderType.toLowerCase()) {
    if (String(payload.value || '') !== ORDER_RENEWAL_TYPE) {
      applyOrderValues(context, {
        [orderFieldName(context, 'renewalOrderNumber', '续签订单编号')]: ''
      })
    }
    return { handled: true }
  }
  // zhy：用户清空客户或人员时同步清空对应 Id、电话，避免提交残留的旧关联数据。
  if (isOrderForm(context) && payload && isEmptyFormValue(payload.value)) {
    const changedFieldName = String(payload.field && payload.field.Name || '').toLowerCase()
    if (changedFieldName === ORDER_FIELDS.customerName.toLowerCase()) {
      applyOrderValues(context, orderCustomerValues(context, {}, true))
      return { handled: true }
    }
    const personnel = ORDER_PERSONNEL_LINKS.find((item) =>
      changedFieldName === item.source.toLowerCase()
    )
    if (personnel) {
      applyOrderValues(context, {
        [orderFieldName(context, personnel.id, personnel.idLabel)]: '',
        [orderFieldName(context, personnel.phone, personnel.phoneLabel)]: ''
      })
      return { handled: true }
    }
  }
  if (isCustomerCareForm(context) && payload) {
    const fieldNameValue = String(payload.field && payload.field.Name || '').toLowerCase()
    if ([
      CUSTOMER_CARE_FIELDS.quantity.toLowerCase(),
      CUSTOMER_CARE_FIELDS.unitPrice.toLowerCase()
    ].includes(fieldNameValue)) {
      context.patchForm(customerCareTotalValues(context, {
        [payload.field.Name]: payload.value
      }))
      return { handled: true }
    }
  }
  if (isCustomerForm(context) && payload && isCustomerOwnerField(payload.field)) {
    const ownerName = fieldName(context, CUSTOMER_FOLLOW_FIELDS.owner, '负责人')
    const ownerIdName = fieldName(context, CUSTOMER_FOLLOW_FIELDS.ownerId)
    const ownerPhoneName = fieldName(context, CUSTOMER_FOLLOW_FIELDS.ownerPhone, '负责人电话')
    const ownerCleared = isEmptyFormValue(payload.value)
    const personnelValues = ownerCleared
      ? {
          [ownerIdName]: '',
          [ownerPhoneName]: ''
        }
      : {}
    context.state.personnelValues = {
      ...(context.state.personnelValues || {}),
      ...personnelValues
    }
    applyCustomerFollowScope(context, {
      ...personnelValues,
      [ownerName]: payload.value
    })
    return { handled: true }
  }
  if (isProposalInstallationPointForm(context) && payload && isProposalCalculationField(payload.field?.Name)) {
    context.patchForm(calculateInstallationPointCosts(context.form, context.state.proposalPointYears || context.form.ShisuanNS))
    return { handled: true }
  }
  if (isOrderForm(context) && payload &&
    ['hetongjssj','fuwujssj'].includes(String(payload.field && payload.field.Name || '').toLowerCase())) {
    // 两个结束日期只影响订单到期，不修改合同断约事实。
    applyOrderValues(context, resolveOrderStatus({ ...context.form, [payload.field.Name]: payload.value }))
    return { handled: true }
  }
  if (!isProposalForm(context) || !payload ||
    !isProposalCalculationField(payload.field && payload.field.Name)) {
    return { handled: false }
  }
  // zhy：普通输入、开关及选项变化统一重算，避免只在设备型号下拉时更新成本。
  context.patchForm(calculateProposalCosts(context.form))
  if (String(payload.field?.Name).toLowerCase() === 'hesuanns') await refreshDerivedValues(context)
  return { handled: true }
}

export async function beforeSubmit(context) {
  if (String(context.tableName || '').toLowerCase() === LEAD_TABLE && context.state.leadOwnerChanged) {
    const ownerId = String(context.form.FuzeRID || '').trim()
    if (String(context.form.FuzeR || '').trim() && !ownerId) {
      throw new Error('请重新选择有效的线索负责人')
    }
    return { FuzeRID: ownerId }
  }
  if (isDeviceFaultForm(context) && context.defaultValues?.FaultCommand === 'xjy-iot-fault-assign') {
    if (Number(context.form.CanAssign) !== 1) throw new Error('当前故障不可指派或指派权限已撤销')
    const params = faultAssignmentParams(context.rowId, context.form, context.menuId)
    return { ...params, FaultCommand: FAULT_ASSIGNMENT_COMMAND }
  }
  if (isDeviceFaultForm(context)) {
    // 电话可能是后台只读快照；显式提交本次联动后的当前值，未换人则保留原记录。
    return Object.fromEntries((context.state.deviceFaultPersonnelFields || []).map(name => [name, context.form[name]]))
  }
  if (isDeviceForm(context) && context.state.deviceQrCodeValues) {
    // 二维码图片字段为只读控件，新增时显式随表单提交，保证草稿 Id 与二维码内容一致。
    return { ...context.state.deviceQrCodeValues }
  }
  if (isTerminationForm(context)) {
    if (!context.form.DingdanID) throw new Error('请重新选择有效订单')
    if (context.state.terminationGoodsReady === false) throw new Error('请确认订单商品已完整加载')
    // 后台只读的快照字段也必须保存最新联动值，避免通用提交器忽略它们而保留初始 defaults。
    return Object.fromEntries(['DingdanID', 'DingdanBH', 'KehuID', 'KehuMC', 'HezuoFS',
      'ShangpinMC', 'Shuliang', 'ShijiJG', 'ShenqingKF'].map((name) => [name, context.form[name] ?? '']))
  }
  if (isLeadFollowupForm(context)) {
    const idField = fieldName(context, LEAD_FOLLOWUP_FIELDS.leadId)
    const nameField = fieldName(context, LEAD_FOLLOWUP_FIELDS.leadName)
    const leadId = String(context.form[idField] || '').trim()
    if (String(context.form[nameField] || '').trim() && !leadId) {
      throw new Error('请重新选择对应线索后保存')
    }
    // 隐藏字段不在通用表单的提交集合中；独立新增、编辑与子表入口均显式提交最终关联。
    return { [idField]: leadId }
  }
  if (isCustomerCaseForm(context)) {
    return {
      ...await initializeCustomerCaseMerchant(context),
      KehuID: context.form.KehuID || ''
    }
  }
  if (isOrderProductForm(context)) {
    // 派生字段可能为只读或隐藏，显式随主表单保存，保证落库值与页面联动结果一致。
    return {
      ...await orderProductPricing(context).prepare(context),
      HezuoFSZ: context.form.HezuoFSZ,
      ...(context.form.RenewalSourceSPID ? {
        RenewalSourceSPID: context.form.RenewalSourceSPID,
        RenewalChargeMode: context.form.RenewalChargeMode
      } : {})
    }
  }
  if (isInstallationPositionForm(context)) {
    if (context.state.locating) throw new Error('正在获取安装位置，请稍候')
    const values = { ...context.state.installationLocationValues, ...renewalPositionSubmitValues(context.form),
      ...(!isReusedInstallationPosition(context.form) ? context.state.installationIoTValues : null) }
    if (isInstallationPositionAdd(context)) {
      const codeField = context.state.installationCodeField ||
        installationPositionCodeField(context)
      const codeValue = context.state.installationCodeValue || context.form[codeField]
      if (isEmptyFormValue(codeValue)) throw new Error('设备编号尚未生成，请重新进入页面后重试')
      // 只读编号和隐藏坐标不进入通用 editable 字段集合，必须显式提交。
      values[codeField] = codeValue
    }
    return values
  }
  // zhy：提交前补入隐藏关联字段，并为新增订单兜底默认值；编辑订单不覆盖历史值。
  if (isOrderForm(context)) {
    if (context.state.locating) throw new Error('正在获取位置，请稍候')
    if (isOrderAdd(context)) {
      if (!context.state.orderDraftReady) throw new Error('订单草稿尚未完成初始化，请重新打开表单')
      await orderDraftLifecycle(context).touch({ orderId: context.state.orderDraftId, customerId: context.form.KehuID || '' })
      if (isRenewalOrder(context.form) && !isInitializedRenewalOrder(context.form)) throw new Error('请选择原订单并等待续签资料初始化完成')
    }
    const values = {
      ...Object.fromEntries(Object.keys(context.state.orderValues || {}).map(name => [name, context.form[name]])),
      ...(context.state.businessLocationValues || {})
    }
    // 隐藏来源与只读默认资料要显式提交，但始终读取当前值，不能用原默认日期覆盖微调。
    if (isInitializedRenewalOrder(context.form)) {
      for (const name of context.state.renewalSubmitFields || []) values[name] = context.form[name]
      for (const name of ['XQDingdanID', 'XQDingdanBH', 'XinLDD', 'KehuID', 'RenewalInitialized', 'RenewalTermMonths']) {
        if (context.form[name] !== undefined) values[name] = context.form[name]
      }
      renewalDateValues(context.form)
    }
    if (context.state.orderSummaryValues) {
      Object.assign(values, orderSummarySubmitValues(context.state.orderSummaryValues))
    }
    // 合同附件的上传状态是派生数据；小程序不会执行 PC 字段 V8，保存时按最终附件值统一回写。
    const attachmentName = orderFieldName(context, 'contractAttachment', '合同附件')
    const uploadStateName = orderFieldName(context, 'contractUploadState', '合同是否上传')
    values[uploadStateName] = normalizeUploadItems(context.form[attachmentName]).length
      ? '已上传'
      : '未上传'
    Object.assign(values, resolveOrderStatus(context.form))
    if (isOrderAdd(context)) {
      // 有受控草稿明细时保留当前汇总；无商品的新订单以 0 开始，后端仍会权威重算。
      if (!context.state.orderSummaryValues) Object.assign(values, emptyOrderAmountValues())
      const defaults = {
        [orderFieldName(context, 'orderType', '订单类型')]: '老客户新增订单',
        [orderFieldName(context, 'orderDate', '下单日期')]: currentDate(),
        [orderFieldName(context, 'renewalState', '订单是否续签')]: '未续签'
      }
      Object.entries(defaults).forEach(([name, value]) => {
        if (isEmptyFormValue(context.form[name]) && isEmptyFormValue(values[name])) values[name] = value
      })
    }
    if (String(context.form[orderFieldName(context, 'orderType', '订单类型')] || '') !== ORDER_RENEWAL_TYPE) {
      values[orderFieldName(context, 'renewalOrderNumber', '续签订单编号')] = ''
    }
    return values
  }
  if (isAfterSalesForm(context)) {
    if (context.state.locating) throw new Error('正在获取位置，请稍候')
    if (context.state.afterSalesCustomerLoading) throw new Error('正在读取客户资料，请稍候')
    if (context.state.afterSalesCustomerError) throw new Error(context.state.afterSalesCustomerError)
    return {
      ...Object.fromEntries((context.state.afterSalesCustomerFields || []).map(name => [name, context.form[name]])),
      ...Object.fromEntries((context.state.afterSalesPersonnelFields || []).map(name => [name, context.form[name]])),
      ...Object.fromEntries((context.mode === 'Add' && !context.rowId ? context.state.afterSalesSupportFields || [] : []).map(name => [name, context.form[name]])),
      ...afterSalesDefaultSubmitValues(context),
      ...(context.state.businessLocationValues || {})
    }
  }
  if (context.state.locating) throw new Error('正在获取位置，请稍候')
  if (isCustomerForm(context)) {
    // zhy：隐藏状态字段也必须提交，最终负责人为空时写公海/2，否则写私有/1。
    const personnelValues = context.state.personnelValues || {}
    const followScopeValues = customerFollowScopeValues({
      ...context.form,
      ...personnelValues
    })
    return {
      ...(isCustomerAdd(context) ? context.state.locationValues : {}),
      ...personnelValues,
      ...followScopeValues
    }
  }
  if (isCustomerAddressForm(context)) {
    return {
      ...(context.state.locationValues || {})
    }
  }
  if (isContactForm(context)) {
    const current = selectedContactCustomer(context)
    if (!String(current.id || '').trim() && !String(current.name || '').trim()) {
      // 编辑时清空所属客户也要显式清空隐藏 KehuID，避免遗留旧关联。
      return applyContactCustomerValues(context, current)
    }
    // KehuID 可能是隐藏字段，提交前显式补入，确保首页新增与客户详情新增的关联行为一致。
    const customer = await resolveContactCustomer(context, true)
    return applyContactCustomerValues(context, customer)
  }
  if (isCustomerCareForm(context)) {
    return customerCareTotalValues(context)
  }
  if (isCheckinEditable(context)) {
    // zhy：提交打卡记录时再次兜底打卡人，确保保存当前登录用户 Name。
    const addressName = fieldName(context, CHECKIN_FIELDS.address, '签到地点')
    const timeName = fieldName(context, CHECKIN_FIELDS.time, '打卡时间')
    const userName = fieldName(context, CHECKIN_FIELDS.userName, '打卡人')
    const customerIdName = fieldName(context, CHECKIN_FIELDS.customerId, '客户Id')
    const targetTypeName = fieldName(context, CHECKIN_FIELDS.targetType, '拜访对象类型')
    const longitudeName = fieldName(context, CHECKIN_FIELDS.longitude)
    const latitudeName = fieldName(context, CHECKIN_FIELDS.latitude)
    const targetType = String(context.form[targetTypeName] || '').trim()
    const rawLongitude = context.form[longitudeName]
    const rawLatitude = context.form[latitudeName]
    const longitude = rawLongitude === null || rawLongitude === undefined || String(rawLongitude).trim() === ''
      ? null
      : Number(rawLongitude)
    const latitude = rawLatitude === null || rawLatitude === undefined || String(rawLatitude).trim() === ''
      ? null
      : Number(rawLatitude)
    const hasCoordinates = Number.isFinite(longitude) && longitude >= -180 && longitude <= 180 &&
      Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    const values = {
      ...context.state.checkinValues,
      [addressName]: context.form[addressName] || '',
      [customerIdName]: targetType === '客户' ? context.form[customerIdName] || '' : '',
      ...(hasCoordinates ? { [longitudeName]: longitude, [latitudeName]: latitude } : {})
    }
    if (isCheckinAdd(context)) {
      if (!validCoordinatePair(latitude, longitude) || !String(values[addressName]).trim()) {
        throw new Error('请先获取有效签到位置')
      }
      const user = await verifiedCurrentUserOption()
      values[timeName] = context.form[timeName] || context.state.currentTime || currentTimestamp()
      values[userName] = user.Name
      if (!String(values[userName] || '').trim()) throw new Error('打卡人获取失败，请重新登录后再试')
    }
    return values
  }
  if (isFollowupForm(context)) {
    // zhy：审批状态值、KehuID 等字段可能隐藏或只读，提交前必须显式补入。
    const approvalDefaults = followupApprovalDefaultValues({
      form: context.form,
      mode: context.mode,
      rowId: context.rowId,
      statusField: fieldName(context, FOLLOWUP_FIELDS.approvalStatus, '审批状态'),
      statusValueField: fieldName(context, FOLLOWUP_FIELDS.approvalStatusValue, '审批状态值')
    })
    if (Object.keys(approvalDefaults).length) context.patchForm(approvalDefaults)
    const contactField = findField(context, FOLLOWUP_FIELDS.contacts, '联系人')
    const contactRows = contactField && Array.isArray(contactField.options)
      ? contactField.options.map((option) => option.raw).filter(Boolean)
      : []
    const contacts = normalizeFollowupContactSelection(context, contactRows, true)
    const customer = await resolveFollowupCustomer(context)
    const customerIdName = fieldName(context, FOLLOWUP_FIELDS.customerId, '客户Id')
    const customerNameField = fieldName(context, FOLLOWUP_FIELDS.customerName, '客户名称')
    const customerTransferName = fieldName(context, 'KehuMCCD', '客户名称（传递）')
    const targetTypeName = fieldName(context, FOLLOWUP_FIELDS.targetType, '拜访对象类型')
    const targetNameField = fieldName(context, FOLLOWUP_FIELDS.targetName, '拜访对象')
    const targetType = String(context.form[targetTypeName] || '客户').trim()
    const party = isPrimaryFollowupForm(context) ? followupParty(context.form, targetType) : null
    if ((party?.selfContact || party?.type === '商家') && !party.id) {
      throw new Error(`请从列表中选择${party.label}`)
    }
    if (party?.type === '商家' && !contactRows.length) {
      throw new Error(contactField?.optionError || '请先在商家详情的联系人页签添加联系人')
    }
    if (party?.type === '商家' && (!contacts.length ||
      contacts.some((contact) => !contactRows.some((row) => String(row.Id) === contact.Id)))) {
      throw new Error('请选择当前商家的联系人')
    }
    const linkedCustomer = targetType === '客户' && customer.id ? customer : { id: '', name: '' }
    const targetName = String(context.form[targetNameField] || '').trim()
    context.state.followupCustomerId = customer.id
    context.state.followupCustomerName = customer.name
    return {
      ...approvalDefaults,
      ...(isPrimaryFollowupForm(context) ? followupPartyValues(targetType, party?.id) : {}),
      [targetTypeName]: targetType,
      [targetNameField]: targetName,
      [customerIdName]: linkedCustomer.id,
      [customerNameField]: targetName,
      [customerTransferName]: linkedCustomer.name
    }
  }
  if (isProposalForm(context)) {
    const error = validateProposalCostInputs(context.form, false)
    if (error) throw new Error(error)
    const drafts = childDraftRows(context.form.Id || context.defaultValues?.Id, 'diy_anzhuang_dw') || []
    drafts.forEach((row, index) => {
      const pointError = validateProposalCostInputs(row, true)
      if (pointError) throw new Error(`点位${index + 1}：${pointError}`)
    })
    const years = proposalCostYears(context.form)
    const total = isProposalAdd(context)
      ? proposalSummaryValues(aggregateInstallationPointCosts(drafts, years)).ShebeiZS
      : context.form.ShebeiZS
    return {
      ...calculateProposalCosts(context.form), HesuanNS: years,
      ...(total != null && total !== '' ? { ShebeiZS: total } : {})
    }
  }
  if (isProposalInstallationPointForm(context)) {
    const error = validateProposalCostInputs(context.form, true)
    if (error) throw new Error(error)
    return {
      ...Object.fromEntries(Object.keys(context.state.proposalDeviceValues || {}).map(name => [name, context.form[name]])),
      ...calculateInstallationPointCosts(context.form, context.state.proposalPointYears || context.form.ShisuanNS)
    }
  }
  return {}
}

export async function refreshDerivedValues(context) {
  if (isOrderProductForm(context)) {
    await Promise.all([
      refreshInstallationSelectorVisibility(context),
      context.form.ShangpinID ? orderProductPricing(context).refresh(context) : Promise.resolve()
    ])
    return {}
  }
  if (isProposalForm(context)) {
    const years = proposalCostYears(context.form)
    const drafts = childDraftRows(context.form.Id || context.defaultValues?.Id, 'diy_anzhuang_dw')
    if (drafts !== null || isProposalAdd(context)) {
      const values = proposalSummaryValues(aggregateInstallationPointCosts(drafts || [], years))
      context.patchForm(values)
      return values
    }
    const id = context.rowId || context.form.Id
    if (!id) return {}
    const requestId = Number(context.state.proposalCostRequestId || 0) + 1
    context.state.proposalCostRequestId = requestId
    const result = await V8.ApiEngine.Run('xjy_compare_customer_proposals', { Ids: [id], Years: years })
    if (requestId !== context.state.proposalCostRequestId) return {}
    if (!result || Number(result.Code) !== 1 || !result.Data?.[0]?.CostFields) {
      throw new Error(result?.Msg || '方案成本汇总读取失败')
    }
    const { CostFields, DeviceCount, Locations, PointCount } = result.Data[0]
    const values = { ...proposalSummaryValues(CostFields, DeviceCount) }
    const missingFilterCosts = ['genghuanLXCBZL', 'genghuanLXCBMD'].filter(name => values[name] === undefined)
    if (missingFilterCosts.length && Array.isArray(Locations) && Locations.length === PointCount) {
      const totals = aggregateInstallationPointCosts(Locations, years)
      for (const name of missingFilterCosts) values[name] = totals[name]
    }
    context.patchForm(values)
    return values
  }
  if (!isOrderForm(context)) return {}
  if (isOrderAdd(context) && !context.state.orderDraftReady) return {}
  const orderId = context.rowId || context.form.Id || context.defaultValues?.Id || ''
  const requestId = Number(context.state.orderSummaryRequestId || 0) + 1
  context.state.orderSummaryRequestId = requestId
  let values
  try {
    // 子表返回会触发本钩子；金额读取父订单权威快照，不从分页商品列表再次算一套总价。
    const [summary, amounts] = await Promise.all([
      loadOrderSummaryValues(orderId, context),
      loadOrderAmountValues(context, V8.FormEngine)
    ])
    values = { ...summary, ...amounts }
  } catch (error) {
    if (requestId !== context.state.orderSummaryRequestId || context.state.orderDraftDisposed) return {}
    uni.showToast({ title: error?.message || '订单汇总刷新失败，请重新打开订单', icon: 'none' })
    throw error
  }
  if (requestId !== context.state.orderSummaryRequestId || context.state.orderDraftDisposed) return {}
  context.state.orderSummaryValues = values
  context.patchForm(values)
  return values
}

export async function afterSubmit(context) {
  if (isOrderForm(context) && context.state.orderDraftId) {
    orderDraftLifecycle(context).committed(context.state.orderDraftId)
  }
  if (String(context.tableName || '').toLowerCase() === CHECKIN_TABLE && context.wasAdd) {
    dispose(context)
  }
}

export function getBusyMessage(context) {
  if (isAfterSalesForm(context) && context.state.afterSalesCustomerLoading) return '正在读取客户资料，请稍候'
  if (isOrderProductForm(context)) return context.state.orderProductPricing?.busy() || ''
  if (isOrderAdd(context) && !context.state.orderDraftReady) return '正在初始化订单资料，请稍候'
  return context.state && context.state.locating ? '正在获取位置，请稍候' : ''
}

export function dispose(context) {
  if (isFollowupForm(context)) context.state.followupContactsRequestId += 1
  if (isAfterSalesForm(context)) {
    context.state.afterSalesCustomerRequestId = (context.state.afterSalesCustomerRequestId || 0) + 1
    context.state.afterSalesCustomerLoading = false
  }
  if (isOrderProductForm(context)) context.state.orderProductPricing?.dispose()
  if (isOrderForm(context)) {
    openOrderForms.delete(context.state)
    // 正式订单也会异步回读金额，离开页面后必须使迟到响应失效。
    context.state.orderDraftDisposed = true
    context.state.orderSummaryRequestId = (context.state.orderSummaryRequestId || 0) + 1
  }
  if (isOrderForm(context) && context.state.orderDraftLifecycle) {
    const id = context.state.orderDraftId || context.draftRowId || context.form.Id
    context.state.orderDraftLifecycle.cancel(id).catch(() => {
      // 网络中断仍由服务端过期回收兜底，不能改设备或原合同来伪装取消成功。
      uni.showToast({ title: '草稿暂未释放，将由系统自动回收', icon: 'none' })
    })
  }
  if (context.state) {
    finishFormLocation(context, ++context.state.locationRequestId)
  }
}

export default {
  createState,
  initialize,
  getPresentation,
  runPresentationAction,
  getFieldPresentation,
  getRelatedPresentation,
  getFieldActions,
  runFieldAction,
  handleFieldChange,
  handleFieldSelect,
  handleRelatedCount,
  refreshDerivedValues,
  beforeSubmit,
  afterSubmit,
  getBusyMessage,
  dispose
}
