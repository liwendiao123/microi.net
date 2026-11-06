# 吾码内置 GoView：发现、JSON 生成与验收

## 先发现真实引擎

GoView 已集成在 `Microi.Client/src/views/go-view/`，复用吾码 Vue、Pinia、DiyToken 和租户上下文，不要求单独运行 GoView 容器、3000/9527 端口或其原项目后端。`数据大屏` 菜单名称不包含 GoView 也不能作为未集成的证据。不要安装另一套 GoView 或拿 PageEngine/Vue 整页替代原生大屏 JSON。

1. 调用 `microi_codex profiles` 选定实际 `ApiBase/OsClient`，`microi_get_status` 检查连通与权限。
2. `microi_get_go_view_schema` 返回本机集成组件的真实 `key/chartKey/conKey/package/category/chartFrame`、原生协议和路由；可传 `component:"LineCommon"` 精确读取。目录由实际组件元数据生成，不能凭名称臆造组件。
3. `microi_list_go_view_projects` 分页盘点现有大屏；`microi_get_go_view_project {projectId}` 完整读取要修改的大屏及 `ContentHash`。旧 MCP 未提供 GoView 工具时先升级 MCP/CLI；允许使用已有同源 FormEngine/受保护管理员工具读取实时 `mic_data_dashboard`，不能因工具缺失声称产品无此功能。

存储表是 `mic_data_dashboard`，名称字段 `ProjectName`，设计字段 `ContentData`（JSON 字符串），其余常见字段 `IndexImage/State/Remarks` 以实时 Schema 为准。设计路由 `/mic/data-dashboard/design/:Id`，预览 `/mic/data-dashboard/preview/:Id`。PC 地址把 `ApiBase/OsClient` 放 `#` 前，例如 `http://localhost:61500/?ApiBase=https%3A%2F%2Fapi.example.com&OsClient=tenant#/mic/data-dashboard/preview/{Id}`。

## 原生 JSON 根与节点

根对象必须同时包含 `editCanvasConfig`（画布）、`componentList`（图层）和 `requestGlobalConfig`（全局请求）。先取 schema.root 作为最小根，1920×1080 示例可直接读取：

- [制造数字化运营平台完整 JSON](../examples/go-view-operations.json)：交付、安全/人员、仓储、设备、质量、进度六区域，折线、数字翻牌、可编辑边框/标题/表格。
- [采购信息看板完整 JSON](../examples/go-view-procurement.json)：双环形指标、原生仪表盘、供应商表与多指标趋势。

这些是可编辑原生组件，所有数值在画布及 Remarks 明确标为**参考图静态示例，非真实经营指标**。可用于排版起点，不可声称已接通客户业务。

```json
{
  "editCanvasConfig":{"projectName":"示例","width":1920,"height":1080,"background":"#1e2128","selectColor":true,"chartThemeColor":"dark","previewScaleType":"fit"},
  "requestGlobalConfig":{"requestDataPond":[],"requestOriginUrl":"","requestInterval":30,"requestIntervalUnit":"second","requestParams":{"Body":{},"Header":{},"Params":{}}},
  "componentList":[]
}
```

节点不可只写 ECharts option：还要有 `id/key/isGroup/attr/styles/preview/status/chartConfig/option/request/events`。以 schema.componentShape 或完整示例节点为骨架，组件身份必须来自真实目录。`attr` 使用设计画布坐标 `x/y/w/h`，`w/h>0`；`id` 在所有分组内外全局唯一，不能复制模板时沿用 Id。分组 `isGroup:true` 使用 `groupList`，深度最多8、总节点最多500。底层装饰先入列表，设置合理 `zIndex`，文字/数据置上层。

文字 `TextCommon.option.dataset` 是纯文本；设置 `fontSize/fontColor/textAlign/fontWeight/paddingX/paddingY/letterSpacing`。不使用大段 HTML，更不能把截图设为全屏背景伪装成可编辑组件。边框 `Border06/Border07` 的 `option.colors` 与 `backgroundColor` 控制科技边框及透明底色；标题可用 `Decorates06` 和独立 TextCommon，长分隔线用 `Decorates05`。

## 图表、表格与数据格式

| 原生组件 | 必需格式与注意事项 |
|---|---|
| `LineCommon` | `option.dataset={dimensions:["month","value"],source:[{month:"2026-01",value:10}]}`；`series:[{type:"line",encode:{x:"month",y:"value"}}]`，多指标每个系列明确 encode，xAxis.category/yAxis.value。该组件注册折线，不可把 gauge/pie 塞进来代替对应组件。 |
| `PieCommon` | 普通/环形饼图用 dimensions/source，`series.type:"pie"`、`encode:{itemName:"name",value:"value"}`；环形半径 `radius:["65%","80%"]`。 |
| `PieCircle` | 指标环：`option.dataset` 为0–1的小数（0.96表示96%）；保留原生 `title`、两个 `series.data[].value` 数组形状，组件会更新它们。直接复用采购示例，不把96作为小数输入。 |
| `Dial` | 原生仪表盘，`option.dataset` 数字，`series:[{type:"gauge",min:0,max:30,data:[{value:4}]}]`，量程/单位必须与真实口径一致。 |
| `FlipperNumber` | `dataset` 数值，`flipperLength` 位数，`flipperWidth/flipperHeight/flipperGap/fontSize` 控制翻牌；以实际组件 config 字段为准。 |
| `TableScrollBoard` | `header:["供应商","评级"]`、`dataset:[["供应商A","一级"],...]`，不是对象行；`index/columnWidth/align/rowNum/headerHeight/headerBGC/oddRowBGC/evenRowBGC` 控制表格。列宽总和与组件宽度相符。 |

ECharts 显式设置 `grid/legend/tooltip/xAxis/yAxis/series` 及字体色；画布全局 `chartThemeSetting` 会合并部分主题。按参考图先拆解面板比例、坐标、层级、颜色、标题与空态，再生成所有节点，禁止用随机数、无来源 KPI 或图表占位声称完成。

实际业务改用**当前租户已有固定接口引擎**批量聚合，服务端执行参数化查询、角色/部门/行级数据范围和时间口径；前端只传日期、维度等业务参数，绝不传 SQL。设计 JSON 不保存 DiyToken、Cookie、ApiKey、数据库密码、可执行 filter/事件源码、内嵌二进制 Base64。图片使用已授权 HDFS/CDN 地址，原始私有文件需经过现有权限流程。JSON 最大4MiB。

## 保存、回读与真实验收

先 `microi_validate_go_view_design {json}`。`microi_save_go_view_design` 参数为 `title/json`，可带 `projectId/remarks`；更新必须传刚读取的 `expectedContentHash`，创建建议预先指定稳定 `projectId`。默认预演；真实写入传 `confirmExecution` 等于 title。普通用户遵守原表权限；只有真实平台管理员可显式 `administrative:true`，后端再次独立校验 Level，不得用管理员参数给普通用户绕权。

内容哈希检查是客户端写前检查，**不是数据库原子CAS**，协作编辑要再次回读合并，不能声称可阻止所有并发覆盖。保存后工具独立回读同一 Id 并校验内容。传输超时/结果未知先回读该 Id；禁止盲目重试新建出重复大屏。

验收必须包含：

1. 官方 MCP 独立回读名称、完整 ContentData、组件数量和哈希；检查原有大屏未被覆盖。
2. 用真实登录用户在目标 ApiBase/OsClient 打开原生预览，1920×1080 检查全部面板/图表/表格、字体可读及参考图构图，捕获相关 JS/网络失败。不能把 JSON 校验、接口200或图片截图当成页面已渲染。
3. 打开原生设计器，确认各组件/图层可选择、属性面板可编辑，重开数据仍一致；实际数据源另验时间/筛选/权限/失败与真实明细对账。
4. 区分布局相似度与真实业务接入。没有合法 Logo/背景素材不复制品牌；保留可编辑组件并如实说明差异，不声称逐像素一致。

开发 MCP 目录时运行 `node microi.mcp/scripts/generate-go-view-catalog.mjs --check`，组件源变动后重新生成目录。新增组件必须同时维护原生渲染器、目录、示例/Skills、校验和真实预览，不能只新增工具名称或提示词。
