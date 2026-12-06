# 🧩 所有表单组件

> **本篇对 Microi吾码平台所有表单组件进行介绍**

---

## 通用配置项速查

表单字段的配置主要存储在 `diy_field.Config`。以下配置项为 AI 生成字段、人工设计字段时必须优先理解的通用约定：

| 配置项 | 说明 |
| --- | --- |
| `DataSource`、`Data` | 选项/下拉/树/级联的数据来源。`Select`、`MultipleSelect`、`Radio`、`Checkbox` 必须配置数据源，否则表单为空。 |
| `Sql`、`DataSourceSqlRemote` | SQL 数据源与远程搜索。远程搜索时注意 `$Keyword$` 过滤和 `limit`。 |
| `SelectLabel`、`SelectSaveField`、`SelectSaveFormat` | 显示字段、保存字段、保存格式。用于下拉、树、级联、关联选择等组件。 |
| `EnableSearch` | 是否作为列表搜索条件。 |
| `V8Code`、`V8CodeBlur` | 值变更、失焦等前端 V8 事件代码，代码应格式化保存。 |
| `TextIcon`、`TextIconPosition`、`TextApend`、`TextApendPosition` | 文本类输入框图标、前后缀。 |
| `DateTimeType` | 日期控件类型，例如 `date`、`datetime`。 |
| `ImgUpload`、`FileUpload`、`Upload` | 上传数量、大小、私有文件、上传前后 V8 等配置。 |
| `OpenTable`、`JoinForm`、`JoinTable` | 弹表选择、关联表单、关联表配置。 |
| `TableChild` | 子表配置，包含关联子表、外键、导入匹配、导入回填等。 |

## 单行文本 Text

### 插槽按钮

开启【插槽按钮】后，输入框的前缀或后缀文字会变成按钮。按钮行为统一配置在【插槽按钮V8代码】，不再配置“弹出表格Id”。点击时可使用：

- `V8.EventName === 'FieldSlotButtonClick'`
- `V8.ThisValue`：当前文本框值
- `V8.Event`：原生点击事件
- `V8.Form`、`V8.Field`：当前表单及字段上下文

```js
// 打开任意列表
V8.OpenAnyTable({
  TableName: 'sys_user',
  Title: '选择用户'
});

// 也可以打开表单或调用接口引擎
// V8.OpenAnyForm({ TableName: 'sys_user', Id: V8.ThisValue, FormMode: 'View' });
// var result = await V8.ApiEngine.Run('my-api', { Value: V8.ThisValue });
```

【禁用插槽按钮】只禁用按钮本身，不改变文本框的只读状态。它适合按权限或业务状态禁止按钮操作，因此保留；底层继续兼容历史配置键 `ReadOnlyButton`。

若要限制单行文本只允许输入数字、身份证号、手机号、纯字母等，可通过字段的值变更 V8 事件、表单提交前 V8 事件进行限制：
```js
//Phone字段属性的【值变更V8事件】
V8.Form.Phone = V8.Form.Phone.replace(/\D/g, '');//输入框只能输入数字

//表单提交前V8事件（前后端V8事件均可）
if(V8.Form.Phone.length != 11){
  return { Code : 0,  Msg : '请输入正确的手机号码' };
}
```

## 多行文本 Textarea
>* 多行文本，不限制字数

## 富文本 RichText
>* 富文本编辑器支持图片、视频和普通文件附件，并在编辑器上方用一行紧凑摘要显示当前存储与大小策略。
>* 在表单设计器中双击富文本字段，打开【富文本与附件配置】，将【默认高度（px）】设为 80 到 1200 之间的整数，再保存表单。该高度用于 PC 的正文编辑区与 HTML 源码编辑区。清空后恢复自动高度，查看时正文按内容展开。
>* 控件配置可以统一选择公有桶或私有桶，并分别开关图片、视频、文件上传及设置单个大小、单次数量；图片还支持服务端压缩目标体积和最大宽度。旧字段没有这些配置时安全默认为私有桶，图片默认压缩到约 `500 KB`、最长边 `1920 px`。
>* 官网公告、商品详情等需要被匿名网页直接读取的正文应由平台超级管理员显式配置 `Limit=false`；内部通知、合同说明等使用 `Limit=true`。普通交互式帐号不能用前端配置绕过后端强制私有策略。
>* 私有正文不会把 30 分钟短效 URL 或 Token 保存进数据库，而是保存稳定对象标识；每次重新打开记录时，组件按当前菜单、表、记录和字段权限换取新的审计代理地址，所以旧临时地址过期不影响再次预览。外部网站不会获得这段权限上下文，因此要公开展示的正文必须使用公有桶。

推荐配置示例：

```json
{
  "RichText": {
    "EditorProduct": "WangEditor",
    "Height": 240,
    "Limit": false,
    "Image": {
      "Enabled": true,
      "MaxSize": 20,
      "MaxCount": 10,
      "Preview": true,
      "CompressMaxSize": 500,
      "CompressMaxWidth": 1920
    },
    "Video": { "Enabled": true, "MaxSize": 200, "MaxCount": 3 },
    "File": { "Enabled": true, "MaxSize": 100, "MaxCount": 10, "Accept": ".pdf,.docx,.xlsx" }
  }
}
```

`MaxSize` 单位为 MB，`CompressMaxSize` 单位为 KB。图片压缩开启时，展示图遵循这里的目标值，压缩前原图仍先保存到 HDFS 私有桶；正文只保存展示图引用，不暴露原图路径。普通附件通过编辑器工具栏的“上传附件”插入安全链接。

## 文本联想 Autocomplete
>* 输入联想查询下拉选择，也可自定义输入

## 关联Id Guid
>* 一般用于存储string类型的guid值

## 数字 NumberText
>* 默认int类型，如果开启了小数点，记得手动将类型修改为decimal类型，如果4位小数点就是decimal(12,4)，2位小数点就是decimal(12,2)

## 单选框 Radio
>* 常用的单选框

## 复选框 Checkbox
>* 数据库存储为json字符串

## 下拉单选 Select
>* 常用的下拉选择

## 下拉复选 MultipleSelect
>* 数据库存储为json字符串

## 开关 Switch
>* 开关组件默认为int类型，打开1，关闭0（很老的版本默认是bit类型，建议更换为int类型）
>* __<span class="mci-doc-danger">开关组件不能是varchar类型，否则不管数据库存的是"1"或者"0"，都会显示打开</span>__

## 日期时间 DateTime

日期、钟点、年月和月日都使用 `DateTime` 控件，通过 `Config.DateTimeType` 决定精度。
生日月日、每年纪念日等不应因为不含年份而使用文本框；时长分钟数则应使用数值与单位。

| 业务值 | DateTimeType | 显示与保存示例 |
| --- | --- | --- |
| 日历日期 | `date` | `2026-11-04` |
| 日期到秒 / 分钟 | `datetime` / `datetime_HHmm` | `2026-11-04 09:30:00` / `2026-11-04 09:30` |
| 仅钟点 | `HH:mm` / `HH:mm:ss` | `09:30` / `09:30:00` |
| 年月 / 年 | `month` / `year` | `2026-11` / `2026` |
| 月日，不含年份 | `MM-dd` | `11-04`；配套新版 PC 支持，前端 Day.js 使用 `MM-DD` |
| 年周 | `week` | 按业务核对周定义 |
| 多选天 / 月 / 年 | `dates` / `months` / `years` | 对应格式的字符串数组 |

单值日期通常使用 `varchar(25)`，多选日期需使用容量足够的 varchar 或 mediumtext 保存数组。
`MM` 是月，`mm` 是分钟；不要把业务格式 `MM-dd` 直接当成 Element 的 picker type。
月日区间没有年份，跨年生日筛选需单独设计业务查询。MCP Manifest 可用
`valueKind:date/datetime/time/monthDay/month/year` 明确语义，生成前核对控件和格式是否匹配。

## 图片上传 ImgUpload
>* 默认不允许匿名访问
>* 物理字段使用 `mediumtext`，已有 `longtext` 可继续保留。控件保存附件描述 JSON，包含文件名、路径、大小等信息，单张图片也可能超过 `varchar(255)`；不能按“只传一张图”缩短列长度。
>* 新增/编辑表单把拖放上传区和当前配置合并成一个紧凑面板，直接显示公有/私有桶、单图/多图与最大数量、压缩状态、最大体积；裁剪开关也位于同一面板内，位置不受字段 Label 的 `left/top/right` 布局影响。
>* 主上传卡片本身就是选择图片入口，可点击或通过Enter、Space打开原生文件选择器，不再重复显示独立“选择图片”按钮。移动布局仍可点击主卡片选择图库；拍照使用单独的后置摄像头入口。单图/多图和数量限制继续按字段配置，裁剪开关不会意外触发选图，查看或隐藏状态不保留可操作的文件选择器。
>* 控件配置中的“默认开启裁剪”只决定表单用户进入当前表单时裁剪开关的初始状态，用户仍可按本次上传自行开启或关闭。
>* 裁剪工作台支持自由裁剪、固定比例、用户可选比例和自定义宽高比，并可单独开关缩放、旋转、镜像工具；用户也可点击“不裁剪直接上传”，该动作会继续上传而不是取消选图。
>* 实际应用裁剪时，裁剪图用于业务展示；裁剪前的未改动原图会先写入当前租户 HDFS 私有桶。原图真实路径不会写入业务字段或返回给普通前端。
>* 上传前V8事件可通过`V8.ThisValue`访问到属性
```js
{
  name : "WX20220109-155433@2x.png",
  size : 952063,
  type : "image/png"
}
```
>* 上传后可通过`V8.Form.字段名`访问到图片URL地址、Name等

AI/MCP 创建图片字段时应写入 `diy_field.Config.ImgUpload`，推荐完整配置如下：

```json
{
  "ImgUpload": {
    "Limit": true,
    "Multiple": true,
    "MaxCount": 6,
    "Tips": "支持 JPG、PNG、WebP",
    "Preview": true,
    "MaxSize": 10,
    "SaveFullPath": false,
    "Crop": {
      "Enabled": true,
      "Mode": "select",
      "Ratio": "16:9",
      "CustomWidth": 7,
      "CustomHeight": 5,
      "AllowZoom": true,
      "AllowRotate": true,
      "AllowFlip": true
    }
  }
}
```

`Limit=true` 表示配置为私有桶，`false` 表示配置为公有桶；`Multiple=true` 时必须同时给出合理的 `MaxCount`；`Preview` 表示图片压缩，未配置时也默认开启；`MaxSize` 单位为 MB。`Crop.Enabled` 表示“默认开启裁剪”，不是裁剪能力总开关。`Mode=free` 表示自由构图；`fixed` 将 `Ratio` 锁定为设计器指定比例；`select` 允许用户在裁剪时切换自由、1:1、4:3、3:4、16:9、9:16、3:2、2:3 与自定义比例。旧字段没有 `Crop` 时运行时开关默认关闭，但用户仍可主动开启裁剪。

多图模式下，Element Plus 会逐张发起上传，而 HDFS 接口在 `Multiple=true` 时仍可能为每次请求返回 `Data: [{...}]`。客户端必须同时兼容 `Data` 对象与单元素数组，逐张替换对应 `uid` 占位项，不能因读取不到数组中的 `Path` 而出现“接口成功但图片不回显”。

## 文件上传 FileUpload
>* 默认不允许匿名访问
>* 物理字段同样使用 `mediumtext` 或已有的 `longtext`，不使用固定长度的 `varchar` 保存附件 JSON。
>* V8事件同`图片上传 ImgUpload`
>* 与图片上传共用紧凑的拖放/配置二合一面板，显示公有/私有桶、单文件/多文件与最大数量、保留原文件、最大体积。常用配置为 `FileUpload.Limit/Multiple/MaxCount/Tips/MaxSize/SaveFullPath`；文件上传不使用图片压缩或裁剪配置。

出现 `Data too long for column` 时，先核对报错表的真实字段类型、`diy_field.Type` 与索引，
通过字段设计器或 MCP `microi_update_field` 将上传字段扩为 `mediumtext`，再回读实际物理列。
只改元数据、截断附件 JSON 或放宽上传大小限制都不能修复数据库列长度；旧字段已有唯一索引
或仅为报表配置、没有物理表时，应先查明设计用途，不能盲目重建表或删除索引。
系统设置、帐号和菜单等官方字段通过各自官方应用及基础空库包同步升级，已有租户值保持不变。

### 媒体类型与小程序选择入口

在表单设计器的文件上传控件配置中选择【媒体类型】，保存表单设计后生效。
配置存于 `diy_field.Config.FileUpload.MediaType`，不会改变字段物理类型或已有附件数据。

| 媒体类型 | 配置值 | 小程序行为 |
| --- | --- | --- |
| 普通文件（默认） | `file` | 微信小程序从聊天文件选择，适合 PDF、合同等附件 |
| 图片 | `image` | 从相册或拍摄选择图片，显示图片预览 |
| 视频 | `video` | 从相册或拍摄选择视频，显示视频播放器 |

PC 文件选择器同时按媒体类型筛选文件，拖放时校验格式。该配置是选择体验约束，
不能替代后端文件安全校验或访问权限。原有 `ImgUpload` 控件继续使用图片入口。
未配置或无法识别的 `MediaType` 沿用普通文件，不根据“视频上传”等字段名称猜测。

首次使用须更新 PC 前端和小程序到支持该配置的版本；旧小程序不会识别新增配置。
升级后修改类型只需保存后台配置、重新打开表单。数量、公私桶、角色权限、上传事件和
单文件对象/多文件数组保存格式仍沿用原配置，不需要迁移业务记录。

通过 MCP 配置时，先用 `microi_get_field_list` 读取完整 Config，合并
`FileUpload.MediaType="video"` 后用 `microi_update_field` 保存并回读；不要覆盖其它配置。
真机视频选择取消或失败不会转入聊天文件；设备相册和相机权限仍需真机验收。
微信开发者工具通过微信运行时 `platform="devtools"` 单独识别，使用
`chooseMessageFile({count:1,type:"video"})` 从电脑选择视频，避免部分工具版本在
`chooseVideo/chooseMedia` 读取视频信息时返回 `[object Event]`，导致尚未上传就失败。
模拟器中展示的 iPhone/Android 型号不是实际运行环境。H5 继续使用浏览器视频选择器；
各端选择结果都进入原上传、字段鉴权和保存流程。工具文件窗口可能允许选中图片，
控件会提示“请选择视频文件”；其它选择失败保留原始日志，不统一归因于权限。

### 跨端附件预览

小程序保存的附件可能只有 `Path/Name/Limit` 等元数据，没有 PC 上传队列的 `State`。
PC 将有存储路径且缺少 `State` 的附件显示为已上传；已有等待、失败状态保持原样。
读取附件时同时检查字段配置和附件实际 `Limit`，任一要求私有均使用带菜单、表单、
记录和字段上下文的授权地址；签发失败不会回退到公有文件服务器。

微信小程序下载私有文档后，临时文件路径可能没有扩展名。预览必须从附件的原始名称或
存储路径识别 `doc/docx/xls/xlsx/ppt/pptx/pdf`，显式传入 `uni.openDocument.fileType`，
不能从 `OpenPrivateFile` 代理地址推断格式。

表单尚未保存时，新上传的附件使用本次选择的本地临时文件预览：图片进入图片预览，
MP4 等视频进入带关闭按钮的视频播放器，PDF/Office 文档直接打开本地文件，
不重复下载微信的 `wxfile://` 或开发者工具的 `http://tmp/` 临时路径。
保存后重新打开的附件仍使用原有授权地址；其它格式提示暂不支持文档预览。
预览不触发表单保存，也不会把本地路径或临时签名 URL 写入附件字段；
待上传、待审核和审核失败状态仍按原规则拦截提交与附件预览。

PC 视频通过页内播放器打开，播放格式取决于浏览器解码能力。未配置 OnlyOffice 时，
`docx` 使用内置 Word 组件只读预览，仍遵循原附件权限；配置 OnlyOffice 后继续走原有
预览、编辑和版本流程。禁用 `EnableOfficePreview` 时不启用 Word 预览。
这些兼容处理不需要迁移附件数据或重新上传原文件。

### 每个附件的可见角色

在文件上传组件配置中开启【启用附件角色权限】后，每个附件可通过【设置可见角色】多选角色，
角色名称显示在文件名下方的标签中，保存表单后生效。未选择角色的附件继续跟随表单权限。
附件权限叠加在菜单、表单和记录权限之上，不会授予用户原本没有的表单访问权。

| 组件配置（`Config.FileUpload`） | 默认值 | 行为 |
| --- | --- | --- |
| `EnableRolePermission` 启用附件角色权限 | `false` | 开启逐附件角色设置，并强制上传至私有桶 |
| `HideUnauthorizedFiles` 隐藏无权限文件列表 | `false` | 默认显示带锁的无权限占位行；开启后隐藏这些行 |
| `ConfigurableRoleIds` 可配置角色列表 | `[]` | 空数组可选全部角色；非空时只能选指定角色。后端校验新增授权，已有范围外角色保留，可移除但不可再添加 |
| `ShowUnauthorizedFileName` 显示无权限文件名称 | `false` | 默认名称为“无权限附件”；开启后仅显示名称，仍不可访问或修改 |
| `DisableRoleInheritance` 关闭角色继承 | `false` | 默认允许更高 `Level` 的角色继承较低角色的附件权限；开启后只匹配所选角色 |

例如三个文件配置一级角色（`Level=300`），两个配置二级角色（`Level=200`）：
二级用户默认看到两个可操作附件和三个锁定占位；一级用户可操作五个附件。
三级角色可设置为 `Level=100`。同级不同角色不会互相继承，多角色命中任一角色即可。
管理员保留管理权限；普通用户仍须拥有该表单的编辑权限才能更名、删除和设置角色。

```json
{
  "FileUpload": {
    "Limit": true, "Multiple": true, "MaxCount": 10,
    "EnableRolePermission": true,
    "HideUnauthorizedFiles": false,
    "ShowUnauthorizedFileName": false,
    "DisableRoleInheritance": false
  }
}
```

**升级与安全：** 先更新后端和前端，再开启配置。后端按当前租户主库中的角色和等级判定权限，
无权限附件不返回路径、版本路径或下载地址。省略无权限附件时后端保留原值，篡改其名称、角色或路径会被拒绝，
记录包含无权限附件时也不能通过删除整条记录绕过。条件批量修改附件或条件批量删除必须改为逐条操作。
新附件必须来自该用户在当前字段、当前记录上的私有上传，不能复制另一条记录的路径。
历史公有附件不会自动搬迁，设置角色前需重新上传到私有桶；未设置角色的历史附件保持原权限语义。

AI 可用 `microi_build_field_config` 的 `sourceType="FileUpload"` 构造配置，
使用 `microi_get_field_list` 读取并合并原配置后，通过 `microi_update_field` 保存、回读并刷新字段缓存。
角色使用 `microi_list_roles` / `microi_save_role`；附件 JSON 的 `VisibleRoleIds` 保存角色 Id 数组，
`VisibleRoleNames` 和 `_FileAccess` 是服务端返回的展示信息，不是授权凭据。

## 评分 Rate
>* 评分组件，默认int类型，数据库存储为int类型

## 颜色选择 ColorPicker
>* 颜色选择组件，默认varchar类型，数据库存储为rgb颜色值

## 分割线 Divider
>* 分割表单，不产生物理字段

## 按钮 Button
>* 按钮组件，支持V8代码

## HTML
>* HTML组件，支持自定义HTML代码

## 自动编号 AutoNumber
>* 自带分布式锁的自动编号，支持自定义前缀

双击控件进入配置。少量规则使用单选项直接选择，固定前缀、数字位数和关联列继续分别配置：

| 配置 | 选择 | 含义 |
| --- | --- | --- |
| 数据规则 | 全部数据 / 排除已删除数据 | 默认包含全部匹配记录；`NoDeleted` 排除 `IsDeleted=1`，空值仍视为未删除。 |
| 生成规则 | 匹配记录数 + 1 / 最大编号 + 1 | 默认按匹配记录数计算；`MaxValueAdd1` 按匹配最大编号的数字部分计算。 |

新增表单可以显示标为【预计】的编号。预计值由后端按真实字段配置、当前关联列值和新增权限只读计算，
不占号、不预留编号，也不写入表单模型。其他人可能在此期间保存记录，因此保存时服务器会重新分配，
不能把预估当作最终单号。需要配套新版前后端；预览不可用时仍明确提示“保存时自动生成”。

**字段类型必须能原样保存编号。** 含前缀或数字补零位数大于1时，使用容量足够的 `varchar`；
数值类型会丢失前缀或前导零，设计器、预览与保存会拒绝该组合并提示调整类型。
现有数值列应先核对数据、容量及索引兼容性，再通过表单设计或 MCP 调整为兼容字符类型，
保留历史业务编号，不由前端悄悄去掉前缀或重写历史值。无前缀且位数为1时可以使用纯数值列。

**升级边界：不支持新旧分配协议的写节点混合运行。** 升级前暂停相关表的编号写入，
排空并停止旧 API 节点，确认旧连接的未提交事务已提交或回滚，再启动新节点并验证预估和实际保存。
客户端升级或旧缓存过期均不能替代事务排空；不要将本次改动视为可直接无缝滚动升级。

同一物理列的未完成事务预留跨规则、前缀和关联分组共享，避免配置切换或数据库将大小写分组视为相同时重号。
不同分组同时保存可能暂时避让其它组的预留而跳号；事务完成后，各组重新按本组已提交数据计算。
编号不承诺连续无缺口，预计值仍不占号。

### 业务编号、内部 Id 与历史编码

内部 Id/外键用于稳定关联，业务编号用于查找、沟通及打印，历史外部编码保留来源和映射。
例如组织名称配 `ZZ001`；不应因为内部 Id 是长串字符，就把它当作面向业务人员的编号。
已有正式行业编码或客户指定格式时优先保留，不要求所有表都新增流水号。

需要流水时，先确定前缀、位数、分组、是否存在年度规则及唯一范围，再配置服务端 AutoNumber。
单列唯一与分组组合唯一应按实际业务选择；不能用前端 max+1、当前页行号或截短随机 Id 代替。
编号保存为文本以保留前导零；已有主键、外键及已发正式单据不得为美化展示批量重写。

通过 MCP 建模可用 `component:"AutoNumber"`，配合
`configSource:{sourceType:"AutoNumber",prefix:"ZZ",length:3}`；该示例不包含年度重置逻辑。
写后检查持久编号、搜索/复制和适用的导出，并按真实唯一范围验证并发与重试。

## 子表格 TableChild
>* 非常常用的子表
>* 常用配置：
```json
{
  "TableChildTableId": "子表 diy_table.Id",
  "TableChildSysMenuId": "子表菜单 sys_menu.Id",
  "TableChildSysMenuName": "子表菜单名称",
  "TableChildFkFieldName": "XiangmuID",
  "TableChild": {
    "PrimaryTableFieldName": "Id",
    "DisablePagination": false,
    "NoneDefaultHeight": false,
    "ImportAutoFillFk": true,
    "FieldRelations": [
      ["Code", "XiangmuBM", true],
      ["Name", "XiangmuMC"]
    ]
  }
}
```
>* `TableChildFkFieldName`：子表保存主表关联值的字段。
>* `TableChild.PrimaryTableFieldName`：主表被关联字段，默认 `Id`。
>* `ImportAutoFillFk`：导入子表 Excel 时自动补齐子表外键。
>* `FieldRelations`：每项格式为 `[主表字段, 子表字段, 是否参与导入匹配]`。全部关系用于新增回写和导入回填；第三位 `true` 表示用子表/Excel 值反查主表，多项 `true` 表示组合匹配。
>* 上例只用 `Code -> XiangmuBM` 匹配主表，`Name -> XiangmuMC` 只负责回填，避免 Excel 缺少名称时组合匹配失败。
>* 旧版 `TableChildCallbackField`、`ImportRelations`、`ImportBackfillFields` 和单字段匹配配置仍兼容读取；新版前端会合并去重，并在字段下次保存时清除旧键。
>* 在主表详情子表区域、左右树形页面或通过 `V8.OpenAnyTable` 带主表条件打开子表后导入时，即使 Excel 没有主表关联列，也应由前端把固定主表关系传给 `/api/FormEngine/ImportDiyTableRow`，后端再补齐外键和 `FieldRelations` 回填列。
>* 子表回查索引必须匹配真实物理隔离方式：物理表有 `OsClient` 时要求以 `(OsClient, 外键)` 开头；独立租户表没有该列时要求以 `(外键)` 开头。物理字段或索引读取失败时配置应拒绝，不能新增无业务语义的 `OsClient` 列规避校验。

## 地图(点) Map

`Map` 用于搜索、点击或拖动标注点，保存经纬度和地址；支持高德、百度、腾讯三种浏览器地图。字段双击配置中的 `Config.MapCompany` 可选：

- `System`：跟随租户“系统设置 → 安全与服务接入”的 `Map.Provider`，推荐使用。
- `AMap`：高德地图。
- `Baidu`：百度地图。
- `Tencent`：腾讯地图。

地图凭据不能写在字段 `Config`、前端源码或公开 `V8.SysConfig` 中。由超级管理员在“安全与服务接入”填写并启用：

| 设置 Key | Secret | 说明 |
|---|:---:|---|
| `Map.Provider` | 否 | 系统默认供应商：`AMap`、`Baidu`、`Tencent` |
| `Map.AMap.JsApiKey` | 是 | 高德 Web JS API Key |
| `Map.AMap.SecurityJsCode` | 是 | 高德 JS API 2.0 安全密钥；未使用安全代理时填写 |
| `Map.AMap.ServiceHost` | 否 | 高德安全代理 `serviceHost`；配置后后端不会把 `SecurityJsCode` 返回浏览器 |
| `Map.Baidu.JsApiKey` | 是 | 百度 JavaScript API AK |
| `Map.Tencent.JsApiKey` | 是 | 腾讯 JavaScript API GL Key |

升级前已经配置的 `sys_config.AMapKey`、`AMapSecret`、`BaiduAK` 会继续作为兼容回退；租户启用新的私密设置后，以新设置为准。地图 JS SDK 的客户端 Key 在浏览器网络面板中天然可见，因此 Secret 表示“数据库密文保存、管理列表掩码”，不能代替供应商的域名/Referer 白名单。高德生产环境优先使用 `serviceHost` 安全代理。

旧设计器曾把 `MapKey / MapSecret` 等凭据写进字段 `Config`。新版运行时不会读取这些字段；管理员在设计器中重新保存地图配置时会自动移除已知的历史凭据属性，只保留供应商选择。正式迁移凭据时应先在“安全与服务接入”保存并启用对应 `Map.*` 设置，再清理旧字段元数据，避免在迁移窗口内中断地图。

控件先显示加载状态；缺少 Key、后端版本不匹配、SDK 网络失败、超时、Key/安全密钥无效、域名未授权、WebGL 不可用或容器没有尺寸时，不会再留下空白区域，而会在地图区域直接显示原因码、处理建议和“重新加载”按钮。接口只按当前供应商返回一份最小配置，响应为 `no-store`，访问密钥会话不能读取。

点位数据继续兼容原格式：经度保存到 `{字段名}_Lng`，纬度保存到 `{字段名}_Lat`，地址、视野中心和缩放级别保存在 `{字段名}` 对象的 `Address`、`Center`、`Zoom` 中。

## 地图(区域) MapArea

`MapArea` 与 `Map` 使用同一供应商和安全配置。编辑模式可开始/停止绘制、右键结束当前折线并清除重画；查看模式只展示结果。路径保存在 `{字段名}.Paths`，格式为二维点集 `[[{ lng, lat }, ...], ...]`，同时保存 `Center` 与 `Zoom`。应按业务限制路径数量和点数，避免把超大轨迹直接放入表单字段。

## 级联选择器 Cascader
>* 自定义级联选择器

## 组织机构 Department
>* 平台组织机构选择

## 地址 Address
>* 省市区联动

## 手机验证码 PhoneSMS
>* 手机验证码组件，支持发送短信验证码

## 进度条 Progress
>* 显示进度，数据库存储数字

## 时间线 Timeline
>* 时间线组件

## 图标库 FontAwesome
>* 集成FontAwesome

## 二维码 Qrcode

`Qrcode` 是表单中的二维码卡片展示控件。字段设置里的“显示宽度、显示下载按钮、下载按钮文案”只控制外观；真正要编码的内容必须放在字段运行态的 `DataAppend.Code` 中。`Code` 可以是网址、编号或任意需要扫码得到的文本。

最常用的做法是在当前表的【进入表单前端 V8 事件（InFormV8）】中设置：

```js
// 设计器保存字段时不要把运行态数据固化进字段配置。
if (V8.LoadMode !== 'Design') {
  var code = V8.Form.OrderNo || V8.Form.Id || 'https://microi.net';
  V8.FieldSet('Qrcode116', 'DataAppend', {
    Code: code,                         // 必填：二维码实际内容
    title: '订单二维码',                // 可选：卡片标题
    titleValue: V8.Form.OrderNo || '',  // 可选：标题右侧值
    fields: [                           // 可选：二维码下方说明
      { Label: '客户：', Value: V8.Form.CustomerName || '' },
      { Label: '状态：', Value: V8.Form.StatusName || '' }
    ],
    Color: '#000000',                   // 可选：二维码颜色
    CardColor: '#3161a6',               // 可选：卡片头尾颜色
    FileName: '订单-' + (V8.Form.OrderNo || '二维码'),
    createTime: false                   // 下载文件名是否追加时间戳
  });
}
```

兼容旧配置时，说明项也可写为 `DataConfig: [{ label:'客户：', key:'张三' }]`；`code`、`fileName` 小写写法同样支持。字段专项配置对应：

```json
{
  "Qrcode": {
    "DisplayWidth": 400,
    "ShowDownload": true,
    "DownloadText": "下载二维码"
  }
}
```

使用时注意：

- `DataAppend.Code` 为空时不生成二维码；仅设置 `Config.Qrcode` 不会自动猜测业务字段。
- 表单中的 `Qrcode` 会生成 PNG Data URL 并回写当前字段以兼容历史代码。纯展示场景应将二维码字段设为 `IsVirtual=1`，或在进入表单事件中把该字段加入 `V8.NotSaveField`，不要用短 `varchar` 保存整张 Base64 图片。
- 若需要保存扫码原文，另建普通 `varchar` 字段保存网址/编号，再把该值传给 `DataAppend.Code`。列表中的二维码列直接把该普通字段值渲染为二维码即可。
- 批量下载可在可信前端 V8 中调用 `await window.downloadQRCode(payloadList)`；每项 payload 与上例结构相同。文件名会自动移除 Windows 非法字符。
- 二维码只能承载内容，不会自动赋予访问权限。扫码后的 URL 仍必须执行正常登录、菜单、表和数据范围校验，禁止把 Token 或长期密钥写入二维码。

## 定制组件 DevComponent
>* 自定义定制开发的组件嵌入到表单中

## 弹出表格 OpenTable
>* 弹出数据列表，选择数据提交后触发事件

`Config.OpenTable.SelectionDisabledFields` 可配置多个占用字段，`SelectionDisabledField` 继续支持单字段。当任一字段有非空、非 `0/false` 的值时，候选行仍显示并置灰。所有配置字段均已返回且为空时，候选行可选。占用字段应随列表数据返回，即使它们无需作为展示列。小程序用 `SelectionDisabledText` 显示已占用原因，缺列时提示“关联状态暂不可用”。多字段配置需支持该选项的客户端，保存时仍由后端校验权限和并发占用。

```json
{"OpenTable":{"SelectionDisabledField":"OwnerId","SelectionDisabledFields":["OwnerId","ReservationId"],"SelectionDisabledText":"已关联设备","MultipleSelect":false}}
```

>* 弹出前V8引擎代码
```js
//设置查询条件，[V8.Field.XuanzeGLSP]为[弹出表格]控件的[字段名]
V8.OpenTableSetWhere(V8.Field.XuanzeGLSP, [
  ['ShangpinMC', 'Like', '商用直饮机']
]);
```
>* 提交V8事件引擎代码
::: details 展开查看 JavaScript 代码（38 行）
```js
//-------前端代码-------
var selectData = V8.TableRowSelected;//获取选中的数据
var selectIds = selectData.map(item => item.Id);//接口引擎只要Id
var result = await V8.ApiEngine.Run('add-gylx-rwz', {
    GongyiLCID: V8.Form.Id, //关联主表Id
    RenwuZIds: selectIds
});
if(result.Code == 1){
    V8.Tips('添加成功！');
    V8.TableRefresh(V8.Field.GongxuLB, {});//刷新子表
}else{
    V8.Tips('添加失败：' + result.Msg, false);
}

//-------接口引擎[add-gylx-rwz]代码-------
if(!V8.Param.GongyiLCID || !V8.Param.RenwuZIds || V8.Param.RenwuZIds.length == 0){
  return { Code : 0, Msg : '参数错误！' };
}
//先查询任务栈列表数据
var renwuzhanList = V8.FormEngine.GetTableData('diy_APSsczx', {
  Ids : V8.Param.RenwuZIds
});
if(renwuzhanList.Code != 1 || renwuzhanList.Data.length == 0){
  return { Code : 0, Msg : '未查询到任务栈列表数据！'  + (renwuzhanList.Msg || '') };
}
//循环插入
for(var i = 0; i < renwuzhanList.Data.length; i++){
  var item = renwuzhanList.Data[i];
  var addResult = V8.FormEngine.AddFormData('diy_APSgylxsczx', {
    ...item,
    Id : '', //重置子表Id
    GongyiLCID : V8.Param.GongyiLCID //关联主表Id
  }, V8.DbTrans);//带事务
  if(addResult.Code != 1){
    return addResult;//会自动回滚事务，因为Code != 1
  }
}
return { Code : 1 };//会自动提交事务，因为Code == 1
```
:::

## 关联表单 JoinForm
>* 一般用于自定表单模板

UniApp 原生关联快照完整换行展示字段名称和值；长编号、地址、周计划等自动占整行，短指标保留双列，可选择复制字段值。租户可通过 `getRelatedPresentation` 返回 `snapshotSections` 和 `snapshotNotes`，将重复口径集中到可展开的说明区；不截断遥测值，不改变单位、零值、脱敏及未确认状态。

PC 的前端 V8 按钮不会自动在小程序执行。需要小程序原生交互的按钮须接入受控适配，并读取后台字段移动端显隐、角色及只读配置；复杂计划编辑器应沿用原业务接口的能力与授权判断，不应因即时指令列表缺少该动作而丢弃入口。新增原生适配后需重新编译小程序。

## 代码编辑器 CodeEditor
>* 支持代码联想、代码缩进、语法高亮、代码折叠等等
>* 代码字段及其预览、对比统一保留原生 `vs-dark` 高对比暗色域，工具栏、AI 面板和模型下拉也独立配对，不随平台浅色／深色、主题色或玻璃材质改变；语法色由 Monaco 管理，不逐项覆盖代码 token。
>* `Config.CodeEditor.DisplayMode` 支持 `Inline`（表单内直接显示编辑器，默认兼容模式）和 `Dialog`（只显示 `编辑代码（N字）` 按钮，点击后打开平台统一大圆角代码弹层）。配置入口为【表单设计 → 控件配置 → 默认显示方式】。
>* 字段未配置时默认 `Inline`，模块设计也遵循同一配置。按钮模式可配置 `Config.CodeEditor.ButtonText`，默认为 `编辑代码（{{charCount}}字）`；例如 `当前{{charCount}}字代码、{{lineCount}}行代码`。字符数按 Unicode 字符计数，空代码为 0 行，CRLF 换行计作一次；文本只替换这两个变量，不执行表达式或 HTML。
>* 配置类长表单或同一 Tab 含多个代码字段时优先使用 `Dialog`，避免 Monaco 编辑器长期占满表单；代码密集型工作台可按字段显式使用 `Inline`。`CodeEditor.Height` 继续控制内联编辑器和弹层编辑区域的建议高度。

## 下拉树 SelectTree

数据量较大时，在【表单设计 → 选择父级等下拉树字段 → 控件配置】选择 SQL 数据源，开启“动态加载”，将“每页条数”设为 `50`。对应配置为 `Config.SelectTree.Lazy=true`、`Config.SelectTree.PageSize=50`；支持 1–200，0 保持原有行为。

- 根节点点击下拉框后才请求，使用“上一页 / 下一页”翻页；展开分支只加载直接子级，超过一页时点击“加载更多子级”。
- 开启“可搜索”后按显示字段搜索整个数据源，能找到尚未加载的分支。原有已选值按存储字段单独回填，不要求它位于当前页，也不会被插入根节点。
- `SelectSaveField`、`SelectLabel` 分别配置存储列、显示列，`SelectTree.ParentField` 配置父级列；数据源需要返回这三列。父级空值、空 GUID、空 ULID 表示根节点。
- 分页查询保留字段 SQL 的过滤条件、当前用户及 `$V8.Form.字段名$` 替换和元数据权限校验。SQL 应使用可作为子查询的 SELECT（需要复杂排序/CTE 时可封装为数据库视图）；分页按存储列稳定排序，不要在源 SQL 中截断全体分类。
- 分页多选逐项选择，不自动勾选尚未加载的子级。普通静态树、自定义 `LazyLoad` 回调和未启用分页的既有字段继续使用原有逻辑。
- SQL 字段接口继续使用 `GetDiyFieldSqlData`，支持 `_ParentValue`、`_PageIndex`、`_PageSize`、`_Keyword`，返回 `DataAppend.HasMore`；`_SelectTreeValues` 用于按存储列回填选中值，每次最多 200 项。

## JSON表格 JsonTable
>* 支持 JSON 数据的表格展示与编辑，字段值保存为结构化 JSON。
>* 配置来源为 `diy_field.Config.JsonTable`，事实源组件是 `Microi.Client/src/views/form-engine/diy-field-component/diy-jsontable.vue`。
>* 必须配置 `Columns`，否则前端只能显示空表。

常用根配置：

| 配置项 | 说明 |
| --- | --- |
| `Columns` | 列配置数组。 |
| `DataSource` | 批量导入/候选数据源类型：`KeyValue`、`Sql`、`DataSource`、`ApiEngine` 等。 |
| `Sql` | SQL 数据源语句；远程搜索时建议带 `$Keyword$` 和 `limit`。 |
| `DataSourceId` | 数据源引擎 Key/Id。 |
| `ApiEngineKey` / `DataSourceApiEngineKey` | 接口引擎 Key。根节点保存为 `ApiEngineKey`，列级配置可使用 `DataSourceApiEngineKey`。 |
| `SelectLabel` | 候选数据展示字段。 |
| `DataSourceSqlRemote` | 是否远程搜索。数据量大时必须启用。 |
| `KeyValueList` | 静态键值数据，格式为 `[{ "Key": "A", "Value": "选项A" }]`。 |

`Columns[]` 每列配置：

| 配置项 | 说明 |
| --- | --- |
| `Id` | 列唯一 Id。 |
| `Sort` | 列排序。 |
| `Label` | 列标题，必填。 |
| `Key` | JSON 行对象属性名，必填。 |
| `Component` | 列编辑控件，支持 `Text`、`Number`、`Textarea`、`Password`、`Select`、`MultipleSelect`、`Radio`、`Checkbox`、`Switch`、`Cascader`、`SelectTree`、`DateTime`、`Rate`、`ColorPicker`、`Progress`、`AutoNumber`、`Autocomplete`、`Address`、`Department`、`Map`、`ImgUpload`、`FileUpload`、`RichText`、`CodeEditor`、`Html`、`Fontawesome`、`Qrcode`、`Divider`、`Button`。 |
| `Width` / `MinWidth` | 固定宽度 / 最小宽度。 |
| `Required` | 是否必填。 |
| `Visible` | 是否显示。 |
| `DefaultValue` | 新增行默认值。 |
| `Placeholder` | 占位提示。 |
| `Readonly` | 是否只读。 |
| `Config` | 列级控件配置。选择类列常用 `DataSource`、`Sql`、`DataSourceId`、`DataSourceApiEngineKey`、`DataSourceSqlRemote`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`EnableSearch`。 |
| `Data` / `KeyValueList` | 列级静态选项。 |

配置示例：

```json
{
  "JsonTable": {
    "Columns": [
      {
        "Id": "col-material",
        "Sort": 1,
        "Label": "材料名称",
        "Key": "MaterialName",
        "Component": "Text",
        "MinWidth": 160,
        "Required": true,
        "Visible": true,
        "Placeholder": "请输入材料名称"
      },
      {
        "Id": "col-status",
        "Sort": 2,
        "Label": "状态",
        "Key": "Status",
        "Component": "Select",
        "MinWidth": 120,
        "Visible": true,
        "Config": {
          "DataSource": "KeyValue",
          "SelectLabel": "Value",
          "SelectSaveField": "Key",
          "SelectSaveFormat": "Text"
        },
        "KeyValueList": [
          { "Key": "draft", "Value": "草稿" },
          { "Key": "confirmed", "Value": "已确认" }
        ]
      }
    ]
  }
}
```

## 组件配置项补充表

| 组件 | 常用配置项 |
| --- | --- |
| Text / Textarea | `TextShowPassword`、`TextIcon`、`TextApend`、`Textarea.DefaultRows` |
| NumberText / Slider / Rate / Progress / ColorPicker | `NumberTextStep`、`NumberTextPrecision`、`NumberTextMath`、`NumberTextBtn`、`NumberTextBtnPosition`、滑块/评分/进度/颜色值配置 |
| Select / MultipleSelect / Radio / Checkbox | `DataSource`、`Data`、`Sql`、`DataSourceId`、`DataSourceApiEngineKey`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat` |
| Autocomplete / TagInput / Transfer | 联想数据源、`TagInput.Placeholder`、`TagInput.Options`、`TagInput.MaxCount`、`Transfer.LeftTitle`、`Transfer.RightTitle`、`Transfer.Filterable`、`Transfer.Options` |
| AutoNumber | `AutoNumberFixed`、`AutoNumberLength`、`AutoNumberFields`、`AutoNumber.DataRule`、`AutoNumber.CreateRule` |
| Button | `Button.Type`、`Button.Icon`、`Button.Size`、`Button.PreviewCanClick`、`Button.RefreshTableAfterClick` |
| Divider / CollapseGroup / Tabs / Alert / StaticText | `DividerPosition`、`Divider.Icon`、`CollapseGroup.*`、`FieldTabs.*`、`Alert.*`、`StaticText.Content` |
| ImgUpload / FileUpload | `Limit`、`Multiple`、`Tips`、`MaxCount`、`ShowFileList`、`Preview`、`MaxSize`、`Upload.*V8`；ImgUpload 另支持 `Crop.Enabled/Mode/Ratio/CustomWidth/CustomHeight/AllowZoom/AllowRotate/AllowFlip` |
| Cascader / SelectTree / Department / Address / TreeCheckbox | `Lazy`、`Filterable`、`Value`、`Label`、`Children`、`ParentField`、`ParentFields`、`Multiple`、`EmitPath`、`TreeCheckbox.*` |
| OpenTable / JoinForm / JoinTable | `OpenTable.BtnName`、`OpenTable.MultipleSelect`、`OpenTable.BeforeOpenV8`、`OpenTable.SubmitV8`、`JoinForm.*`、`JoinTable.*` |
| CodeEditor / JsonTable / Html | `CodeEditor.Height`、`CodeEditor.DisplayMode=Inline/Dialog`、`JsonTable.Columns`、`JsonTable.Columns[].Config`、JSON/HTML 内容配置 |
| RichText | `RichText.Height`（编辑区默认高度，单位 px，空值为自动）；`RichText.Limit`；`Image.Enabled/MaxSize/MaxCount/Preview/CompressMaxSize/CompressMaxWidth`；`Video.Enabled/MaxSize/MaxCount`；`File.Enabled/MaxSize/MaxCount/Accept` |
| Map / MapArea / Qrcode / FontAwesome / DevComponent | `MapCompany=System/AMap/Baidu/Tencent`（凭据只在“安全与服务接入”维护）；`Qrcode.DisplayWidth`、`Qrcode.ShowDownload`、`Qrcode.DownloadText`（二维码内容由 `DataAppend.Code` 提供）；图标类名；`DevComponentName`、`DevComponentPath` |

`ImgUpload.Preview` 新配置默认开启；未配置时后端也按开启处理。展示图默认约 `500 KB`、最长边 `1920 px`，原图会先保存到 HDFS 私有桶。只有明确需要原始画质且已评估页面性能时才应关闭，列表、卡片和商品图不应关闭。
