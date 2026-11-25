import { trainingCaseAssets } from './training-case-assets.js'
import { salesOrders, shortDramaOriginals } from './training-case-originals.js'
import { agentOriginals, mobileOriginals } from './training-case-mobile-agent.js'
import { businessBlueprint } from './training-engine-originals.js'

const gameCase = {
  title: '让游戏创意，快速进入可交付产品',
  summary: '吾码系统架构非常适合游戏服务器端的玩家数据管理与实时通信。',
  metric: '几天',
  metricLabel: '范围明确的类CS / 棋牌游戏交付周期',
  cards: [
    {title:'玩家数据管理',text:'以成熟系统架构管理玩家账号、业务数据与运营后台。'},
    {title:'实时通信技术',text:'连接游戏客户端与服务端，支撑实时消息和互动业务。'},
    {title:'快速商业交付',text:'复用系统架构与现成能力，范围明确的类CS、棋牌游戏可在几天内开发为可商用交付产品。'},
  ],
  takeaway: '把时间留给玩法与体验；实际周期随玩法、素材、联机规模和验收范围变化。',
  gallery: trainingCaseAssets.filter(asset => asset.group === 'games'),
}

const dramaCase = {
  title: 'AI短剧，从分镜制作到作品交付',
  summary: '创作门户、导演画布、媒体执行与算力运营协同工作。',
  cards: [
    {title:'创作与分镜',text:'从剧本和角色参考建立镜头草案，在画布核对并确认制作。'},
    {title:'镜头与成片',text:'按镜头生成图像、视频和声音，挑选片段，处理口型、字幕与多音轨，导出作品。'},
    {title:'发布与运营',text:'在作品页回看成片和历史工作流，在后台查看统一任务队列及算力状态。'},
  ],
  sources: [{label:'了解吾码 AI短剧',href:'/doc/system-engine/ai-short-drama.html'}],
  gallery: shortDramaOriginals,
}

const agentCase = {
  title: '吾码智能体',
  summary: 'Microi Agent 服务研发交付，AI 助手面向业务人员问数与分析。',
  cards: [
    {title:'Microi Agent',text:'在桌面工作台连接工作区、模型、Skills 与 MCP，协助分析需求、修改源码、配置吾码资源并回读验收。'},
    {title:'本体工程',text:'把业务对象、关系、指标口径与已授权数据源关联起来。通过关系图和数据血缘查看接口、字段及来源证据。'},
    {title:'AI 数据分析',text:'用自然语言查询客户、订单及跟进等业务，按已发布口径和租户、角色与数据权限取数，给出结论并支持追问。'},
  ],
  sources: [
    {label:'Microi Agent',href:'/doc/v8-engine/microi-agent.html'},
    {label:'本体工程',href:'/doc/system-engine/business-model.html'},
    {label:'AI 数据分析',href:'/doc/system-engine/ai-data-analysis.html'},
  ],
  gallery: [...agentOriginals, businessBlueprint],
}

// 企业版按真实交付案例组织；前三页和致辞复用技术版组件，避免两份优势文案漂移。
const definitions = [
  { id:'enterprise-opening', nav:'企业版开场', commonKind:'cover', title:'Microi吾码 AI 开发框架', summary:'以成功案例为路线，现场了解平台、行业实践与企业交付。' },
  { id:'enterprise-framework', nav:'框架/系统架构重要性', commonKind:'decision', title:'企业研发，为什么要先选一套开源 AI 开发框架？', summary:'选对成熟系统底座，让 AI 的开发速度成为可持续的产品能力。' },
  { id:'enterprise-why', nav:'为什么选择吾码？', commonKind:'why', title:'为什么选择吾码？', summary:'AI 原生、企业级、全生命周期——通用能力复用，业务灵活生长。' },
  { id:'enterprise-case-overview', nav:'成功案例总览', layout:'overview', title:'看见行业，才看见平台的可能', summary:'从上千人工厂到数字世界，同一套系统底座承接不同业务。', eyebrow:'04 / INDUSTRY IN ACTION',
    cards:[
      {title:'大型MES/ERP/OA',text:'15+ MES交付 · 国企集团OA · 100余家服装工厂',label:'01 / MANUFACTURING & OPERATIONS',target:4,glyph:'MES',accent:'cyan'},
      {title:'数字孪生/IoT物联网',text:'AI建模 · 三维场景 · 实时设备通信',label:'02 / DIGITAL TWIN',target:5,glyph:'3D',accent:'blue'},
      {title:'游戏/AI短剧/智能体',text:'游戏服务 · 多媒体制作 · 研发与经营智能体',label:'03 / INTERACTIVE & AI',target:6,glyph:'AI',accent:'purple'},
      {title:'移动端',text:'响应式 PC · UniApp · Flutter',label:'04 / MOBILE',target:7,glyph:'APP',accent:'green'},
      {title:'更多成功案例',text:'500余套软件 · 跨行业持续应用',label:'05 / BEYOND',target:8,glyph:'500+',accent:'amber'},
    ], takeaway:'点击行业，直接进入对应案例；也可使用底部上一页、下一页逐页介绍。' },
  { id:'enterprise-mes', nav:'大型MES/ERP/OA', layout:'case', compact:true, groups:['mes','oaerp'], title:'大型MES/ERP/OA', summary:'从上千人工厂的生产执行，到国企、集团办公和服装、电器及轻量级ERP，覆盖计划、执行、追溯与经营协同。', eyebrow:'05 / MANUFACTURING & OPERATIONS',
    metrics:[{value:'15+',label:'中大型工厂 / 上市公司MES交付'},{value:'100余家',label:'慈溪服装工厂已应用 · SaaS引擎模式'}],
    cards:[
      {title:'从订单到现场',text:'工艺流程 · 采购协同 · 计划排产（APS）· 生产派工 · 车间管理 · BOM'},
      {title:'从质量到资源',text:'质量管理 · 仓储管理 · 设备管理 · 设备机联 · 模具管理 · 能耗管理'},
      {title:'从执行到经营',text:'计件工资 · 全链路追溯 · 报表看板 · 移动端现场流程办公 · 蓝牙打印'},
      {title:'系统打通，持续调整',text:'第三方 ERP 流程对接打通；实施、交付人员可在线调整业务配置。'},
      {title:'国企与集团OA',text:'多家国企、集团公司的OA办公系统承接日常办公、流程审批与跨岗位协同。'},
      {title:'服装ERP',text:'慈溪服装工厂已应用100余家，基于SaaS引擎模式，复用行业能力并保持租户隔离。'},
      {title:'电器ERP',text:'面向电器行业的订单、采购、生产与经营流程，根据实际业务持续扩展。'},
      {title:'轻量级ERP',text:'从核心经营流程起步，随企业规模与管理深度逐步生长。'},
    ],takeaway:'业务变化时，实施与交付人员可在线调整。成熟底座承接集团协同，也服务行业化SaaS。' },
  { id:'enterprise-iot', nav:'数字孪生/IoT物联网', layout:'case', group:'iot', title:'从真实现场，到实时数字世界', summary:'AI驱动场景构建，30+引擎驱动业务，IoT实时通信连接设备与运营。', eyebrow:'06 / DIGITAL TWIN & IOT', metric:'AI + 3D',metricLabel:'照片 / 视频 → AI建模 → 三维呈现',
    cards:[
      {title:'前端呈现',text:'AI + Blender / CAD / 3ds Max + Three.js / Unity，构建数字孪生与交互场景。'},
      {title:'照片、视频直接起步',text:'无需人工从零绘图、建模，只需照片 / 视频完成AI建模，再按现场精度与交付要求校验。'},
      {title:'实时设备通信',text:'后端由系统架构30+引擎驱动；IoT支持Socket、MQTT、TCP透传等多种实时通信方式。'},
      {title:'现场设备与网关',text:'采用主流Zigbee、RS-485等通信方式，支持Modbus等协议，连接物理现场。'},
    ],takeaway:'场景、设备、数据与业务流程，进入同一条实时链路。' },
  { id:'enterprise-games', nav:'游戏/AI短剧/智能体', layout:'topics', title:'游戏/AI短剧/智能体',
    summary:'从实时游戏服务、短剧生产到软件研发和经营分析，展示三类交付实景。', eyebrow:'07 / INTERACTIVE & AI',
    topics:[gameCase, dramaCase, agentCase] },
  { id:'enterprise-mobile', nav:'移动端', layout:'mobile', title:'移动端', summary:'业务系统可通过响应式 PC 页面、UniApp 或 Flutter 交付到手机。', eyebrow:'08 / MOBILE',
    cards:[
      {title:'PC 页面兼容手机',text:'手机浏览器可直接进入同一个吾码 PC 系统。工作台、查询、卡片列表、表单与业务微应用随屏幕适配，复用账号和租户权限。'},
      {title:'UniApp 多端交付',text:'同一套 UniApp 工程可按目标平台构建微信、支付宝、抖音小程序、H5，以及 Android / iOS App。现场业务可结合扫码、拍照和蓝牙打印。'},
      {title:'Flutter App',text:'提供 Flutter 版本用于打包 Android / iOS，复用吾码业务服务。图中展示 Flutter 版吾码 CRM 在 iOS 模拟器中的工作台。'},
    ], originals:mobileOriginals, sources:[{label:'查看全端客户端文档',href:'/doc/system-engine/multi-end-client.html'}] },
  { id:'enterprise-more', nav:'更多成功案例', layout:'universe', group:'more', title:'跨越行业边界，连接更多可能', summary:'吾码在其它领域共计交付500余套软件，持续把业务想法变成真实系统。', eyebrow:'09 / ONE PLATFORM · MANY WORLDS', metric:'500+',metricLabel:'其它领域软件交付',
    originals:[salesOrders],
    sectors:['CRM客户关系','CMS内容管理','B2C商城','酒店管理','财税服务','考试系统','售后系统','企业服务平台','商会管理','互联网平台','园区与公共服务','物流与供应链','教育教务','农业牧场','资产管理'],
    takeaway:'对某个领域感兴趣？欢迎联系我们参观更多成功案例，与我们一起深入了解实际业务。',sources:[{label:'参观成功案例',href:'/case/case-index.html'},{label:'联系吾码',href:'/contact/'}] },
  { id:'enterprise-closing', nav:'致辞', commonKind:'closing', title:'把 AI 的速度，变成企业可持续交付力', summary:'从今天开始，少重复造轮子，多创造真正有差异的业务价值。' },
]

export const enterpriseSlides = definitions.map((slide,index)=>({
  ...slide, chapter:String(index+1).padStart(2,'0'),kind:'enterprise',
  commonKind:slide.commonKind||'',layout:slide.layout||'common',eyebrow:slide.eyebrow||'',
  lead:'',cards:slide.cards||[],steps:[],metrics:slide.metrics||[],image:null,sources:slide.sources||[],takeaway:slide.takeaway||'',sectors:slide.sectors||[],
  metric:slide.metric||'',metricLabel:slide.metricLabel||'',
  topics:slide.topics||[],
  gallery:[...trainingCaseAssets.filter(asset=>slide.groups?.includes(asset.group) || asset.group===slide.group), ...(slide.originals||[]), ...(slide.topics||[]).flatMap(topic=>topic.gallery)],
}))
export const enterpriseSlideCount=10
export const enterpriseSections=[
  {id:'enterprise-platform',title:'平台与选型',slideIds:definitions.slice(0,3).map(s=>s.id)},
  {id:'enterprise-cases',title:'成功案例',slideIds:definitions.slice(3,9).map(s=>s.id)},
  {id:'enterprise-closing',title:'致辞',slideIds:['enterprise-closing']},
]
if(enterpriseSlides.length!==enterpriseSlideCount)throw new Error('企业版必须包含10页')
