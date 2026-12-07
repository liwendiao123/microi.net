# 表单生成质量规则

本页用于生成或修复业务表单。先确定字段的业务含义、保存值、显示值和依赖，再选控件；
不能把“存在一个外键字段”当作关联交互已完成。

## 每张表的字段契约

### 字段名称与真实目标库

新增物理字段使用 ASCII 标识符 `[A-Za-z_][A-Za-z0-9_]*`，绝对不得超过 64 个字符。
从后端 9.0.3 起，只有通过正式数据库解析器确认、且目标配置原始 `DbType` 为
`mysql/mysql5.7/mysql8` 的新增字段允许 31–64 字符；其它 provider（包含 OceanBase
兼容协议）保持 30 字符限制，未知配置仍拒绝。绑定了 `diy_table.DataBaseId` 时必须以
该外接库为准，不能从主库是 MySQL 推断外接库也支持长字段名。

MCP 对超过 64 字符报错，对 31–64 字符告警；规划和 dryRun 不连接目标库执行 DDL，
不能把零 errors 当作已可落地。先核对实际后端版本与真实目标库，再用正式新增字段接口，
写后独立回读元数据及物理列。现有字段不因本规则自动更名，不改元数据列容量、默认值或权限。

建模前为适用字段记录：名称与物理类型、控件、Config、数据源、显示键、保存键、
关联来源及回填目标、清空行为、默认值、精度/单位、权限和验收动作。
先回读当前表全部字段和来源表字段；已有负责人、联系方式、组织等列时，主动检查它们
是否应由选择器回填。只映射本业务确实需要且当前用户有权读取的字段，不复制整条来源记录。

| 控件族 | 必须决定的配置与行为 |
|---|---|
| Text、Guid | 编号/电话/证件号保留文本及前导零；Guid 是标识，不能用随机默认值覆盖编辑记录；插槽动作写 `SlotButtonV8Code` |
| Textarea | `Textarea.DefaultRows`、合理长度与整行宽度；不要拿它代替结构化明细 |
| NumberText | 数量/金额/比率的单位、小数位 `NumberTextPrecision` 和 `NumberTextStep`；物理精度匹配；电话不是数字计算字段 |
| DateTime | 明确日历日期、完整时间、钟点、年月、年、月日及多选；配置 `DateTimeType`，不能因不含年份或只含时间而退成 Text |
| Select、MultipleSelect、Radio、Checkbox、Autocomplete | 完整数据源、保存键/显示键、Text/Json、多选格式、搜索/分页、已选值回显；单选清空、数值 0、旧对象值均测试 |
| Switch | `int` 的 0/1；`Switch.NullValue=1` 仅表示空值显示开启，不回写旧值；默认值与只读/权限分开 |
| Rate、Progress、Slider | 分值上限、半星、0–100 进度、范围/步长及展示与录入区别；Slider.Range 保存数组时不能配 int |
| ColorPicker | 颜色格式、透明度和预设颜色；不把设计器临时 `PredefineText` 保存成运行配置 |
| AutoNumber | 前缀、位数、关联字段、DataRule/CreateRule；由可信后端生成，不用前端拼号替代并发唯一性 |
| Button | 行为、图标、预览可点击和 loading；提交业务调用授权接口，不能只生成外观按钮 |
| Divider、CollapseGroup、Tabs | Divider 标签/图标；折叠组范围和字段数；字段 Tabs 存 `FieldTabs`，表级 Tabs 存 `diy_table.Tabs`；不让分组吞掉必填字段 |
| Alert、StaticText、Html | 独立内容、主题、类型和显示来源；说明不是业务数据；HTML 需可信并净化 |
| RichText | `RichText.Height` 可选，使用 80–1200 的整数像素值；`RichText.Limit` 及媒体开关、大小、数量和压缩；私有正文保存稳定标识 |
| CodeEditor | `CodeEditor.Language/Height/DisplayMode/ButtonText`；语言按实际内容选择，长配置可用 Dialog；保留 V8 代码 |
| JsonTable | `JsonTable.Columns` 的 Key/Label/Component/Config、唯一列键、数据源、必填、只读和 JSON 存储；不能只生成空表控件 |
| ImgUpload、FileUpload | `mediumtext`、公私桶、单/多文件、数量与大小；图片压缩/裁剪、文件媒体类型/Office/角色权限；角色 Id 来自当前租户 |
| TagInput、Transfer | 候选项、键值、标题、过滤和数量；OptionsText 是设计器编辑中间值，持久化 Options |
| Cascader、Address、Department、SelectTree、TreeCheckbox | 节点值/显示/子节点/父键、路径还是末级、多选、懒加载、父子联动和权限；Department 路径末级才是部门 Id |
| OpenTable | 真实来源菜单/表、单/多选、固定筛选、BeforeOpenV8/SubmitV8；选择后用 `V8.TableRowSelected` 映射到当前表 |
| JoinTable、JoinForm、TableChild | 区分集合展示、嵌入一条表单和 1:N 明细；子表真实外键、隐藏菜单、索引、父记录隔离，按主 Skill 的关系门禁执行 |
| Map、MapArea | 供应商、点/区域结构和有效坐标；凭据只进入租户安全设置，字段不保存 Key/Secret |
| Qrcode、FontAwesome | 二维码数据用 `DataAppend.Code`；纯展示优先虚拟字段，不能把 PNG Base64 写短列；图标选允许值及清空回退 |
| DevComponent | 明确页面/稳定别名、输入输出、权限、只读与生命周期；先证明标准控件无法表达，复杂租户页面优先微服务 |

完整配置键、设计器标签、编辑器、选项和值域通过
`microi_get_form_component_catalog(component:"控件名")` 获取。无该工具的旧宿主查
[源码索引](component-config-index.md) 和当前客户端，不能编造键或退成文本框。
目录是 PC 静态证据，不代表小程序已经实现每个配置。

## 关联选择与回填

先区分三件事：选择器显示名称、保存稳定 Id、把其它业务列保存为关联快照。
`SelectLabel` 只负责显示，`SelectSaveField` 只决定当前字段保存值，它们不会自动写
负责人电话、岗位、组织等其它字段。`SelectedValueLookup` 只补显示名，也不等于业务回填。

1. 用实时 Schema 和 `microi_get_field_list` 确认来源/目标字段、原 Config 和既有事件。
2. 明确回填模式：历史单据通常保存选择时的快照；实时展示只读取，不在打开旧单据时
   自动改历史值。人工允许修改的快照需约定再次选择时是否覆盖。
3. 按“目标字段 → 来源字段”列出完整映射，包括已有 Id、名称、负责人、电话等适用列。
   来源表只有 `OwnerId` 而没有电话时，需要继续按 OwnerId 查授权人员资料或使用受控
   接口返回完整投影；不得从字段名猜手机号，也不得假设 `Project.Phone` 必然存在。
4. `Select` 的 `V8.ThisValue` 可能是字符串、数值、对象或旧 JSON 文本。按真实保存键解析，
   不无条件读取 `.Id`；空字符串/null 与数值 0 分开。Department 可能返回路径数组；
   多选必须明确数组、逐行明细或聚合规则，不能取第一条悄悄填到单值列。
5. 改选和清空时清理本选择器拥有的回填列及依赖候选/旧选择；不清无关手填列。
   重新选择后不能保留上一位负责人的电话和岗位。
6. 异步查询仅选所需字段，保留菜单/表/行/字段权限；失败显示原因。结果应用前核对
   表单、记录、依赖值和本次请求代次；A→B→A 也要丢弃第一次 A 的响应。
   自定义容器关闭、卸载和重开同记录还需取消请求或校验自己的打开代次。
7. 既有 V8 不得被模板覆盖；先合并事件。前端只提供体验，重要项目归属、人员资格、
   金额和组织权限必须由后端表单事件/接口引擎重新读取权威数据并校验。

### MCP 的单选回填构建器

`microi_build_field_config` 的既有数据源类型可附 `options.autoFill`：

```json
{
  "sourceType": "Sql",
  "options": {
    "sql": "select Id,Name from Biz_Project where IsDeleted=0 limit 0,20",
    "selectLabel": "Name",
    "selectSaveField": "Id",
    "autoFill": {
      "fieldName": "Project",
      "targetTable": "Biz_Project",
      "valueField": "Id",
      "mappings": {
        "ProjectId": "Id",
        "ProjectName": "Name",
        "OwnerId": "OwnerId",
        "OwnerPhone": "OwnerPhone"
      }
    }
  }
}
```

示例表/列必须替换成已回读的真实名称。当前选择字段 `Project` 保存来源 Id；目标
`ProjectId` 是业务外键，不是当前记录主键 `Id`。工具输出 `configJson` 和 `v8Code`，
包含清空与异步代次保护，使用正常 `V8.FormEngine.GetFormData` 读取当前用户有权资料。
它不会自动补来源 SQL 的业务资格条件；服务端仍需验证资格，不能把回填成功当成可提交。

Manifest 可在字段根部写同等 `autoFill`，省略 `fieldName`（生成器用当前字段名）：

```json
{
  "name": "Project", "label": "项目", "component": "Select", "type": "varchar(50)",
  "configSource": { "sourceType": "Sql", "sql": "select Id,Name from Biz_Project limit 0,20" },
  "autoFill": {
    "targetTable": "Biz_Project", "valueField": "Id",
    "mappings": { "ProjectId": "Id", "ProjectName": "Name", "OwnerId": "OwnerId" }
  }
}
```

对应目标列必须存在于当前表。`v8Code`/`V8Code` 在生成时同时写入根列与
`Config.V8Code`；两处不一致、已有事件与 autoFill 冲突时停止并合并。
多跳依赖、树路径、多选汇总或接口专属资格规则自行写可维护的事件/接口，不冒用单记录模板。

配套新版 PC 的 `FormSet` 会绑定启动事件的表单对象、记录与加载代次，切记录或重新加载后
丢弃旧回写；旧 PC 没有此兜底。直接修改 `V8.Form`、自定义容器和其它异步副作用仍需自己的
实例/打开代次检查，不能只更新 CLI 就宣称所有客户端已具备同等保护。

OpenTable 使用 `Config.OpenTable.SubmitV8` 和 `V8.TableRowSelected`。单选为行对象，
多选为数组；明确写入每个目标字段，再关闭弹层。不能把 SubmitV8 写到字段 V8Code。

## 日期、钟点、月日与时长

| 业务含义 | 控件 Config.DateTimeType | 前端显示/保存格式 |
|---|---|---|
| 日期 | `date` | `YYYY-MM-DD` |
| 日期与秒 | `datetime` | `YYYY-MM-DD HH:mm:ss` |
| 日期与分钟 | `datetime_HHmm` | `YYYY-MM-DD HH:mm` |
| 日期与小时（兼容） | `datetime_HH` | `YYYY-MM-DD HH` |
| 仅钟点 | `HH:mm` / `HH:mm:ss` | 同名格式 |
| 仅年月/年 | `month` / `year` | `YYYY-MM` / `YYYY` |
| 每年纪念日、生日月日 | `MM-dd` | Day.js `MM-DD`，例如 `11-04` |
| 年周 | `week` | `YYYY 第 ww 周`，按实际业务核对周定义 |
| 多选天/月/年 | `dates` / `months` / `years` | 对应字符串数组，物理列需容量支持序列化数组 |

`MM` 是月份，`mm` 是分钟；`MM-dd` 是字段协议，前端 Day.js 日号用 `DD`。
`MM-dd` 不是任意自由格式扩展，也不是 Element 的 picker type。旧 PC 需升级后才可使用。
月日没有年份，普通字典序区间不能表达跨年范围；跨年生日筛选需明确 OR/业务查询。
时长超过 24 小时、用时分钟数等使用数值和单位，不能误用日历/钟点控件。

Manifest 可声明 `valueKind:date/datetime/time/monthDay/month/year`。
若配了 Text，预检拒绝；DateTime 未给 DateTimeType 时按语义补齐。未声明语义时，
名称只能作为提示，不能按 `Time` 子串粗暴改写已有类型。单值日期通常用 `varchar(25)`，
多值日期用足够长的 varchar/mediumtext；不用数据库 datetime/date/time 类型。

## 生成、修复与验收

- PC 原生表单以字段 `NotEmpty` 标识必填，点击保存时校验当前可编辑的字段，包含其它页签和收起分组中的字段。回归覆盖首次打开、选择后清空、保存失败、补齐、关闭重开以及隐藏和只读字段。业务条件仍由后端表单事件或接口引擎校验。
- 对全部字段检查上述契约，不能只检查 Select 和 DateTime。构建器通用控件接受
  `sourceType:"Slider", options:{config:{Slider:{Min:0,Max:100,Step:1}}}`；完整 Config
  路径不能省成 `{Min:0}`。错误 JSON、非法格式和明显错误数值在写前拒绝。
- 缺少数据源/列定义等静态信息可能由运行事件动态提供：预检告警时须检查完整事件；
  未证明动态实现就不能当作可用表单交付。预检不是后端权限、运行 UI 或完整业务验收。
- 修改原字段先取完整 Config 再合并；保留 false、0、空字符串、NULL 与省略的区别，
  不把全目录默认配置一次性写入字段。保存后回读全部事件/Config/Data、刷新缓存。
- 至少验证：新增 A→改选 B→清空、快速 A→B→A、0 值、空/无权限/失败、
  编辑保存重开、只读历史快照、多选格式、导入/直接 HTTP 提交与后端校验。
  已授权开发/验收记录可用 `microi_add_form_data`、`microi_update_form_data` 验证直接提交，
  再用 `microi_get_table_data` 按准确 Id 回读；这些动作仍服从当前租户与写入授权。
- PC 与所承诺移动端分别验收。小程序不能执行任意前端 V8，须按当前原生白名单
  ActionSchema 或后端表单事件实现同等规则；PC V8 测试不能冒充小程序联动通过。
