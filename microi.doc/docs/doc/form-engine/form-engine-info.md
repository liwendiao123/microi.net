# 📝 表单引擎介绍

> **这篇文档可能会让读者对“表单引擎”有更新奇的看法：“原来表单引擎还能这样玩？”**

---

## 🌟 “万物皆表单引擎”
> 表单设计器继续作为表、字段与校验规则的入口。菜单可以选择表单引擎动态渲染，也可以选择编译后的 Vue 3 页面运行。

## 设计器生成表单代码

保存表单设计后，点击设计器顶部【生成表单代码】预览 `.vue` 页面源码；点击【保存到微服务】会把页面写入当前租户的 `microi-generated-forms` 私有源码，并登记 `microi.routes.json`。每张表有自己的 `src/pages/Form_表名.vue`，可在 AI 应用工作台直接修改文字、样式、结构和交互。

基础控件生成独立的列表与表单，通过前端 V8 SDK 调用 FormEngine，并传入当前菜单的 `_SysMenuId`。复杂控件、动态数据源、未配置选项的多选以及前端 V8 事件/模板采用平台原表单：生成页提供列表和新增、编辑入口，再由微服务宿主打开原表单，保留设计器的控件、校验和事件。保存后列表自动刷新。

两种模式都以服务端的菜单、数据范围和字段权限为准。隐藏字段不返回，也不能用来筛选；只读字段不写入。基础表单同时使用查询返回的 `DataAppend.FieldAccess` 控制字段显示和编辑。字段权限配置请参阅[模块引擎的数据源配置](../system-engine/module-engine.md#数据源配置)。

保存源码后按微服务标准流程用 Vite 构建并发布运行产物，再在模块引擎把菜单打开方式设为 `CodeForm`，绑定原 `DiyTableId`、微服务及对应路由。源码保存、构建发布和菜单切换是独立步骤。继续修改设计器时可重新生成草稿；若目标 `.vue` 已人工修改，设计器会停止覆盖，请在源码工作台比较并手工合并。原 `Diy` 菜单仍可继续使用。

## “模块引擎”由表单引擎驱动
> 模块引擎即常规理解的“系统菜单配置”，包括了菜单基础配置、数据源配置、更多按钮配置、替换配置
> 优点：可以使用表单引擎去设计模块引擎，自由新增配置项
> 比如说前段时间刘老师需要给“菜单配置”新增一个“App是否显示”的配置项，10秒解决
<img src="https://file.microi.net/upload/img/csdn/012ef3417a0edefe280ed22972b4bc32.png" alt="模块引擎菜单配置" />
<img src="https://file.microi.net/upload/img/csdn/7197b448e310da3e0945937664f0047f.png" alt="菜单 App 是否显示配置" />

## “流程引擎”由表单引擎驱动
> 流程引擎的流程属性、节点属性也由表单引擎驱动
> 这带来的好处是开发者可自由新增流程、节点的可配置项
> 比如说我们想给节点属性新增一个自定义配置“”，仅需10秒
<img src="https://file.microi.net/upload/img/csdn/812c3691ce7b2c7e9965accfc605891e.png" alt="流程节点属性扩展">

## “接口引擎”由表单引擎驱动
>* 接口引擎是Microi吾码平台的特色之一，在线使用javascript语法编写任何复杂的业务逻辑，适用于大型ERP、互联网等项目
>* 开发者可自由给接口引擎添加可配置项，如：接口调用频率限制？
<img src="https://file.microi.net/upload/img/csdn/0fccb24ace37b9b36f8f9de801fb7d90.png" alt="接口引擎配置扩展">

## “SaaS引擎”由表单引擎驱动
> SaaS引擎包含了租户的数据库、阿里云、MinIO、Redis、MQ、搜索引擎等独立配置
> 开发者可自由新增配置，如：租户允许登录？
<img src="https://file.microi.net/upload/img/csdn/a16ab7aabec6834dff731d4db4b457d2.png" alt="SaaS 引擎租户配置">

## “表单引擎”也由表单引擎驱动
> 重头戏来了：表单引擎也由表单引擎驱动！即表单引擎列表、表单属性、字段属性也是由表单引擎驱动
<img src="https://file.microi.net/upload/img/csdn/f4ead7346e69b9d362e50d3aafb9dcfe.png" alt="表单引擎自驱配置">

## 表单工具栏与字段定位

### 框架手机端全屏表单

使用手机访问 `Microi.Client` 时，标准表单对话框与抽屉均占满可视区域；顶部保留标题与关闭，
底部固定保存、编辑或工作流主操作，并避开手机安全区。内容区独立滚动，字段搜索保持整行可用。
普通字段按内容自然增高，代码、富文本、地图、上传及子表继续使用自身布局，不把所有字段固定为同一高度。
桌面端继续使用配置的宽度、固定高度及拖动行为；无需修改数据库表单配置。

手机表单的分组导航采用单行横向滚动，保留完整分组名和选中状态。查看态的普通短字段按
“名称—值”紧凑排列，备注、富文本、附件及子表仍按内容展开；编辑态保留至少44px的控件。
普通字段的长说明在手机上通过名称旁的说明按钮点击查看，桌面仍遵循表单配置的说明模式。
表单遮罩不再为全屏内容保留桌面两侧间距，底部操作不覆盖最后一个字段。
全屏对话框与抽屉的外壳、标题栏均为直角，不保留顶部装饰边；
右下角【更多】使用主题色圆形按钮、轻阴影和入场／菜单动效，系统减少动态时停用动画。
该入口继续保留原表单操作、显隐、拖动和安全区，不与列表中的停靠操作入口混用样式。

手机后台采用紧凑工作台布局：内容左右边距为8px，每个分组使用一层主题表面和细分隔线；
清除桌面表单的300px最小高度，短分组按实际字段收缩。顶部与底部保持紧凑，
输入、关闭、说明和主操作仍保留至少44px的触控范围；代码、附件及长备注不会被强行裁短。

标准表单的顶部工具栏优先显示【保存】或当前工作流主操作，业务自定义按钮位于其后。
记录选择、【共 N 条】、字段搜索与保存、更多按钮保持同一密度高度。

- **记录标题**：按配置和字段顺序选择可读业务值，跳过图片、文件、数字列和身份标识。
  下拉字段显示已解析的 Label，不直接显示存储 Id；没有合理标题时显示“第 N 条记录”，不截取 Id。
- **字段定位**：输入字段名称或说明可获得模糊联想。选择后切到所属 Tab、展开相关分组，
  滚动并聚焦该字段；搜索不会重新显示权限或字段事件隐藏的字段，也不改变表单值。
- **紧凑密度**：90%/95%进一步收紧 Banner、FORM SECTION、字段纵向间距、子表标题、
  折叠与 Tab 的留白和高度；重型控件保留内容高度，手机点击目标不小于44px。

设计器的窄属性栏会按表单自身容器宽度折行显示分组，只收起重复的“表单分组”概览和数量，
保留各业务 Tab 的完整标题；宽栏恢复概览，手机仍保留至少44px的点击区域，无需新增表属性。

表单属性的【事件】Tab 同时包含原有表事件和日志、评论、数据版本各四阶段写入事件。
后三类分别以“数据日志写入事件”“数据评论写入事件”“数据版本写入事件”分隔显示；
分隔项属于布局元数据，不对应业务数据列，十二个脚本仍保存到原有顶层 `diy_table` 属性。

## 分组导航的项数说明与数字角标

在【表单设计 → 表单属性 → 工作台与分组】内的【分组导航显示】可以按表单分别配置两个开关。
开关由 PC 设计器直接提供，不依赖 `diy_field` 中新增配置字段：

| 开关 | 开启后的效果 | 默认值 |
| --- | --- | --- |
| 隐藏分组项数说明 | 隐藏分组名称下方的“64项”“1项”等整行副标题，包含该分组的自定义副标题。 | 关闭，继续显示 |
| 隐藏分组数字角标 | 隐藏分组导航右侧的圆形数字角标。 | 关闭，继续显示 |

两个开关互相独立。需要左侧仅保留图标和分组名称时，同时开启两个开关，保存设计后重新打开业务表单。
它们作用于当前表单的全部分组；共用该表单的模块同步使用该配置，其他表单保持原样。
它们只控制现代表单分组导航，支持导航在左、右、上、下方的布局；不改变内容区顶部的项数、必填项、
分组总数、折叠控件内部计数、关联记录、权限或业务数据。

“几项”和角标默认统计分组中的字段/控件数量，排除纯布局控件；一个关联列表组件通常计为一项，
并不表示只有一条关联数据。配置了接口统计时数字可来自该统计，隐藏开关同样生效。

### 通过 AI 或 MCP 配置

先读取目标表单，确认其表名或表 Id，再使用新版 `microi_update_table`：

```json
{
  "name": "Biz_Customer",
  "formHideNavigationCount": true,
  "formHideNavigationBadge": true
}
```

参数 `true` 表示隐藏，`false` 或 `null` 恢复显示；省略参数保留原值。MCP 先按当前租户回读目标表，
再将两个键合并到已有 `diy_table.FormPresentation` JSON 的 `Navigation.HideCount/HideBadge`，
保留其它配置。无权限、目标不存在或不唯一、旧 JSON 损坏时停止写入。保存后回读该 JSON 并重新打开表单验收。

```json
{"Navigation":{"HideCount":true,"HideBadge":true}}
```

此功能只需更新支持该配置的 **PC 前端**；使用 AI 参数时同时更新 MCP。
后端已有 `FormPresentation` 字段即可，无需新增数据库列、修改 `DiyTable.cs` 或安装新的表单引擎应用包。
现有 JSON 未设置这两个键时继续显示。不要覆盖整个 JSON，不写已废弃的 `DiyConfig`。
其它表单展示项仍优先使用其现有物理属性；复用此 JSON 不代表将所有属性迁回旧配置。

### 使用前端 V8 临时控制

在当前表单的【进入表单 V8】中设置同一展示配置，只影响本次打开，不写数据库，也不会保存为业务字段：

```javascript
if (V8.LoadMode === 'Design') return;
var presentation = V8.TableModel.FormPresentation;
if (typeof presentation === 'string') presentation = JSON.parse(presentation || '{}');
presentation = presentation || {};
if (Array.isArray(presentation) || typeof presentation !== 'object' ||
    (presentation.Navigation != null && (typeof presentation.Navigation !== 'object' || Array.isArray(presentation.Navigation)))) {
  throw new Error('现有表单展示配置结构不正确');
}
presentation.Navigation = Object.assign({}, presentation.Navigation || {}, {
  HideCount: true,
  HideBadge: true
});
V8.TableModel.FormPresentation = presentation;
```

可把布尔值换成业务条件，或设置 `false` 恢复显示。只操作当前 `V8.TableModel`，不要通过 DOM/CSS
全局隐藏其它表单，也不要用 `V8.FormSet` 写入不存在的业务字段。旧 JSON 损坏时先修复，不能捕获后直接清空配置。

### 使用接口引擎持久保存

管理员专用接口引擎可以复用 `V8.FormEngine.GetFormData/UptFormData` 读取并更新同一个现有字段。
以下示例固定目标表，两个开关都设为隐藏；部署时将示例表名替换为已核验的目标表。
接口必须禁止匿名、限制管理员角色，不能向普通业务用户开放修改任意表配置的通道：

```javascript
if (!V8.CurrentUser || !(Number(V8.CurrentUser.Level) >= 9999)) {
  return { Code: 0, Msg: '需要表单设计管理员权限' };
}
var current = V8.FormEngine.GetFormData('diy_table', {
  _Where: [['Name', '=', 'Biz_Customer']],
  _SelectFields: ['Id', 'Name', 'FormPresentation']
}, V8.DbTrans);
if (current.Code !== 1 || !current.Data) return { Code: 0, Msg: '目标表不存在或不可读取' };
var config = current.Data.FormPresentation;
if (typeof config === 'string') config = JSON.parse(config || '{}');
config = config || {};
if (Array.isArray(config) || typeof config !== 'object' ||
    (config.Navigation != null && (typeof config.Navigation !== 'object' || Array.isArray(config.Navigation)))) {
  return { Code: 0, Msg: '现有表单展示配置结构不正确' };
}
config.Navigation = Object.assign({}, config.Navigation || {}, { HideCount: true, HideBadge: true });
return V8.FormEngine.UptFormData('diy_table', {
  Id: current.Data.Id,
  FormPresentation: JSON.stringify(config)
}, V8.DbTrans);
```

保存后按平台现有方式刷新表结构缓存（AI 可用 `microi_refresh_schema_cache`），再回读配置并重新打开表单。
接口返回成功不代表旧页面已刷新；实际租户的保存、缓存和页面效果须单独验收。

## 弹窗高度与稳定布局

表单属性的【弹窗高度】对应 `diy_table.FormOpenHeight`，只影响 Dialog。可填写 `600`（默认px）、
`600px`、`75%`、`80dvh`、`40rem` 等单一CSS长度；空值或非法值按全部字段中内容最多的Tab估算。
自动高度也计入所有Tab共用的字段、子表、富文本与分组；字段少的小表单仍保持小窗，长表单受视口高度限制，内容内部滚动。

弹窗显示前先读取完整布局并固定本次高度，数据加载和切换Tab不会反复改变外框；重新打开时根据新配置重新计算。
抽屉保持原有全高，手机保持适配布局。通过AI配置时可用 `microi_update_table({ id: '表Id', formOpenHeight: '75%' })`，
传`null`或空串恢复自动；省略该属性保留原值。禁止写入样式片段或执行表达式。

## 记录深链接

模块地址可通过 `RecordId` 直接打开指定记录，包括当前列表分页之外的记录。打开前仍经过当前菜单与表单权限校验；记录已删除或不存在时，页面移除失效的 `RecordId`、返回列表并提示重新选择。权限、登录态或网络错误保留原链接并显示实际错误，不会将其误判为记录已删除。缓存的旧模块也不能把自己的记录 Id 写入新模块的地址。

## 草稿保存与恢复

表单草稿按当前租户、表单和登录用户隔离。保存草稿只保存当前字段快照，不提交业务记录；草稿箱仅加载 `SourceTableId` 为当前表单、`Status=Draft`、固定审计字段 `UserId` 为当前用户的记录。创建人由后端写入，前端不能指定其他用户，也不能通过取消归属条件修复空列表。

选择草稿后恢复当前表单的字段值，`false`、`0`、空字符串及数组都应保留。切换帐号、租户、API、表单、记录或重新打开表单时，旧请求的迟到结果不能覆盖新的草稿列表或表单状态。读取失败应结束加载并显示实际错误。

若保存成功但草稿箱为空，先核对当前租户、`SourceTableId`、`Status` 和 `UserId`，再检查网络响应；不要把不存在的 `CreateUser` 当作创建人过滤字段。排查时先读取不含 `Data` 正文的最小元数据，恢复验收使用当前用户自己的测试草稿。

## TableChild 明细详情与授权

需要主表与明细同时编辑、一次保存时，在子模块配置【表内编辑】、允许编辑的字段，
【新增方式】选表内新增、【保存方式】选提交一起保存（`SaveType=Submit`）。列表列、查询列（`SelectFields`）和表内编辑列应覆盖必填项，必填录入列不能仍列在隐藏列中；
复合列编辑时仍使用原生字段控件。新增父表和子行先保留在页面，点击父表保存才按父、子顺序进入同一原生事务。
任意子行校验失败时父表也不落库，原输入保留；后端事件仍执行，权限和外键由服务器重新检查。
取消父表不保存这些草稿，网络结果未知不会自动重放。

该流程使用新版 `SaveBatch.OperationList`，仅涵盖当前租户主库。旧后端仅在AddList后UptList与实际顺序一致时兼容；
父表更新后新增子行需要更新后端。跨扩展库或自定义替换接口应由可信接口引擎显式编排事务。
请勿在子表进入事件中提前保存父表，或使用浏览器全局变量、递归提交替代原生暂存。

新表单的Id可在保存前生成，用于主子表关联和附件预上传。上传携带该Id仍属于新增，后端以写库记录是否已存在决定新增/编辑权限，
同时检查菜单、字段和完整主子表授权，不能通过客户端传入FormMode或伪造父关系绕过权限。

用户具有父模块的读取权限时，可以从配置的 `TableChild` 进入所属明细，无需给隐藏的子菜单额外授予直接读取权限。前端读取明细菜单、字段、记录和关联数据时须携带完整的 `_TableChildAuth`；嵌套子表保留 `Parent` 链。服务端仍校验根模块权限、父记录可见范围、表字段与菜单绑定以及子记录外键归属，不能用伪造上下文、切换父记录或直接访问隐藏子模块绕过权限。

同次打开的相同上下文菜单请求合并，失败提示不会因初始化回调重复弹出；重新打开、切换记录或主动重试仍可重新读取。日志、评论与代码版本关联功能全部关闭时，不发送关联 `Counts` 请求；启用时在真实表元数据和记录就绪后读取。关联数据失败与菜单读取失败应按各自处理分支判断，不能把两次失败机械地等同于两条提示。

## 默认表单 Banner

新增、编辑和查看表单默认共用一套紧凑 Banner。默认视觉以当前租户主题色约 50% 的混合强度
叠加深蓝灰渐变：比普通浅色卡片更有层次，但不会变成纯黑重色；文字、标签和统计卡片会自动
保持安全对比度，并适配浅色、深色和移动端。Banner 属于表单本身，因此全部配置都保存在 `diy_table`，不要写入
`sys_menu`。在表单设计器右侧【表单属性 → 表单 Banner】中可以配置：

| 表单属性 | 物理字段 | 说明 |
|---|---|---|
| 显示表单 Banner | `FormBannerEnabled` | 默认显示；只有显式关闭才隐藏。旧数据库没有该字段值时仍安全显示。 |
| Banner 标题字段 | `FormBannerTitleField` | 业务编号、名称或标题字段名。 |
| Banner 副标题字段 | `FormBannerSubtitleField` | 客户、项目、公司、分类、日期等辅助字段名。 |
| Banner 左侧图片字段 | `FormBannerImageField` | `ImgUpload` 字段名；支持单图、多图取首图。 |
| Banner 默认图标 | `FormBannerIcon` | 图片为空时使用的 Font Awesome 图标。 |
| Banner 背景字段 | `FormBannerBackgroundField` | 图片字段，或保存主题安全颜色/渐变的文本字段。 |
| Banner 右侧标签字段 | `FormBannerTagFields` | 逗号分隔字段名，或标签描述 JSON 数组。 |
| Banner 统计项 | `FormBannerMetrics` | 本地数值字段或接口引擎动态统计描述 JSON 数组。 |

### 存量表的智能默认

上述字段未配置或数据库值为 `NULL` 时不是“空白 Banner”。运行时会按真实 `diy_field` 智能选择：自动编号、
标题、名称、单号作为标题；客户、项目、公司等作为副标题；第一个图片上传字段作为左侧
图片；下拉、单选、开关、树和部门等选项字段作为标签；仅把金额、合计、数量、成本、余额、
评分、比率、进度等具有明确业务口径的数值字段作为统计项。`Id`、排序、启用、状态、版本、
分页和本页加载量等技术数字不会进入 Banner。因此升级前创建的表不需要逐表补配置。显式保存 `[]` 可关闭自动标签或自动
统计，显式关闭 `FormBannerEnabled` 才隐藏整块 Banner。

标题、副标题、图片和背景的**字段绑定**显式保存空字符串 `""` 时，表示不绑定该字段，
不能再次自动推断，也不能被旧配置别名覆盖。例如 `formBanner: { subtitleField: "" }`
表示不自动显示客户、类型或审计字段作为副标题；省略 `subtitleField` 才继续智能选择。
取消标题字段后仍保留表单名称作为标题，取消图片字段后仍使用默认图标。
这一空值语义需要包含该修复的 MCP 和平台前端；只更新其中一侧不能替代完整保存、回读与显示验收。

使用 MCP/AI 创建新系统时，Manifest 的 `tables[].formBanner` 会写入同一组物理字段；
未显式指定时，生成器仍会基于新字段写入可用默认值，不会生成一块空 Banner。逐步建模
完成字段后可调用 `microi_configure_form_banner`，它会读取真实字段、写入并回读校验。
`microi_generate_system` 的最终验收及 `microi_validate_system` 也会按表回读这些配置，
缺失或与 Manifest 不一致时返回失败。写入成功或结构接口 `Code=1` 不表示整体验收通过，
还需检查 `Data.Passed`。旧库缺少上述物理列时，应完成平台正式升级，再配置并重新验收。

### 标签和统计 JSON

标签既可简单填写 `Status,OrderType`，也可精细配置：

```json
[
  { "Field": "Status", "Label": "状态", "Tone": "success", "Icon": "fas fa-circle", "ShowLabel": true },
  { "Field": "OrderType", "Label": "订单类型" }
]
```

统计项可以直接读取当前表单，也可以调用接口引擎：

```json
[
  { "Field": "Amount", "Label": "订单金额", "Prefix": "¥", "Icon": "fas fa-coins" },
  {
    "Key": "Pending",
    "Label": "待处理",
    "ApiEngineKey": "order-banner-metrics",
    "ValuePath": "Data.Pending",
    "DefaultValue": 0,
    "RefreshSeconds": 30,
    "ParamMap": { "CustomerId": "Form.CustomerId" }
  }
]
```

同一个 `ApiEngineKey` 的多个统计项会合并为一次请求，避免 N+1。接口会同时收到
`TableId`、`TableName`、`RecordId`、`SysMenuId`、`Form`、`MetricKeys` 和 `Metrics`；
推荐返回 `{ "Code": 1, "Data": { "Pending": 3 } }`，再用 `ValuePath` 取值。
统计必须来自真实字段或真实接口口径，禁止使用随机数和固定演示数字。未显式配置统计时，
运行时最多展示 3 个高价值指标；如果表单存在 `TableChild`，会在当前菜单、父表、父字段、
父记录的授权上下文中，对完整关联子表数据计算行数及有业务语义的数值字段合计，而不是只统计
当前分页。没有可靠指标时会直接隐藏统计区，不用 `0` 填充没有意义的卡片。显式配置的
`FormBannerMetrics` 或接口引擎统计始终优先。

旧版模块视图的 Hero 仍可兼容迁移标题、图片和背景，但模块列表总数、分类数量等全局统计不会
再带入单条记录 Banner。只有 `Source=Field`、明确标记记录作用域，或接口参数引用当前
`Form/RecordId` 的指标才会迁移；其余情况自动回到上述当前记录/授权子表规则。

### 图片与背景文件

- 图片字段继续保存吾码上传控件原始值，不能把临时授权 URL 写回业务表。
- 单图可为路径字符串或文件对象；多图数组取第一张有效图片。
- 公开文件通过平台文件服务器路径解析；私有图片必须携带当前表、记录、字段和菜单上下文，
  由平台获取短期授权地址，不能在前端拼接私有 URL。
- 未配置背景或字段为空时使用当前主题色约 50% 混合强度的深色渐变；背景图片加载失败也会安全回退。
- 自定义背景图片上自动叠加深色安全遮罩，避免浅色图片导致标题和统计不可读。
- 统计卡片使用轻量半透明背景和柔和阴影分层，不依赖密集边框；窄屏自动从横向排列降为两列或单列。

### 固定审计字段不是异常字段

平台表固定包含 `Id`、`CreateTime`、`UpdateTime`、`UserId`、`UserName`、`IsDeleted`。这些字段必须同时存在物理列和 `diy_field` 元数据；它们属于正常表单字段，不应出现在设计器【异常字段修复】列表。

表单属性【显示默认字段】对应 `diy_table.DisplayDefaultField`，默认关闭时只是隐藏上述字段，并不删除元数据。打开后可以在设计器中查看和配置。进入异常字段页时，平台会在租户级分布式锁内为“物理列已存在、元数据缺失”的固定字段自动补齐或恢复元数据，并刷新共享缓存；不会重复执行 DDL。

MCP 可用 `microi_repair_audit_fields` 按 `tableId` 或 `tableName` 修复任意已有表，适合直接说“修复某表的审计字段异常”。新建表时 `microi_create_table` 会一次创建六个固定物理列及其 `diy_field` 元数据。列表中的创建人、创建时间、修改时间也与普通字段一样支持点击列头打开高级搜索。

## 记录评论与历史内容

评论、日志、版本和角标均绑定当前菜单、父表及记录。切换记录会清空旧列表、回复草稿和历史弹窗，
过期请求或头像解析完成后也不能覆盖新记录。评论提交的作者、父表及回复关系由服务器核验。

日志和版本列表只读取元信息。当前主库复核通过的管理员可以点击【查看变更】或版本的
【预览／查看差异／加载】按需读取单条正文；普通用户和访问密钥会话仍不获得历史原文权限。
平台观察当前正常读取在字段权限、DataFilter 和文件权限处理前后的结果，隐藏、删除或改写的字段
不会通过历史恢复。密码控件、加密字段、凭据、签名密钥及嵌套 Secret/Token 等内容继续排除；
SaaS 租户表只开放名称、标识、启用状态等明确安全元数据白名单，并继续要求当前读取未掩码；
连接、基础设施、第三方凭据和未知配置不开放历史原文。富配置的 Key/Value、密码控件标识及
再次 JSON 编码的秘密同样脱敏。代码版本继续使用代码字段白名单。查看历史不会重新执行历史
V8 事件、产生业务写入或回填版本。

【加载】只把可读字段放入当前表单，最终保存仍执行原有编辑权限、字段权限、校验及状态规则。
侧栏标签的模块级文字配置见[模块引擎](../system-engine/module-engine#表单右侧标签文字)。

## 还有更多如任务调度、MQ等均由表单引擎驱动
> 后期再补充

## 黑科技
## 拓展表单组件
> 表单引擎组件库支持二次开发自由扩展，比如说我想增加一个“显示天气”组件
<img src="https://file.microi.net/upload/img/csdn/9a37d32ab119cf8d9a8eee9230d916c2.png" alt="扩展天气表单组件">
## 定制表单组件
> 表单设计里面可以任意嵌入自己开发的vue组件
> 嵌入的vue组件也能通过一句代码&lt;DiyForm TableId="1" /&gt;来调用表单引擎
<img src="https://file.microi.net/upload/img/csdn/e67595311cdb3119244fc6ed0edb3a93.png" alt="定制 Vue 表单组件">

## 二次开发引用表单组件
> 如图：定制开发一个比较复杂的页面，均可以通过一句代码来调用表单引擎设计好的表单进行编辑或新增
<img src="https://file.microi.net/upload/img/csdn/caa80acf3b86e28ff78cd74514982a36.png" alt="二次开发引用表单组件">

## 强大的V8.FormEngine
* 见CSDN文章：[https://microi.blog.csdn.net/article/details/143623519](https://microi.blog.csdn.net/article/details/143623519)

## 丰富的V8事件
> 平台提供了非常丰富的前端事件、后端事件、键盘事件、值变更事件等等
> 比如说表单提交前在“前端事件”中判断哪些字段必填、哪些字段填写不符合规则
> 比如说表单提交前在“后端事件”中判断更严格的数据校验，防止通过postman调用接口绕开前端验证
> 相关CSDN文章：[https://microi.blog.csdn.net/article/details/143623205](https://microi.blog.csdn.net/article/details/143623205)

## 动态关联表单
> 比如说商品信息中，我的商品可能是饮水机、也可能是电脑
> 而饮水机我需要填写出水模式、出水龙头、制水能力等信息
> 而电脑我需要填写CPU、内存、显卡等信息
> 此时就可以用到动态关联表单，为商品分类设计多张表单引擎，然后动态调用
<img src="https://file.microi.net/upload/img/csdn/a405352e6078d8868a6e42d7a12aca31.png" alt="动态关联表单示例">
