---
name: microi-left-right-layout
description: Microi 吾码模块引擎“树形+表格/表单”左右结构配置规范。用于通过 MCP、模块引擎或源码配置 `diy_LeftJoinRightView`，把项目、分类、组织等主数据作为左树，并用主外键过滤右侧列表；覆盖字段语义、初始化 V8、移动端自适应、幂等写入和回读验收。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi 左右树表配置规范

当需求是“左侧按项目/分类导航，右侧显示该节点的数据列表或表单”时，使用模块组件 `/diy/left-right/LeftTreeJoinRightForm`，配置表为 `diy_LeftJoinRightView`。不要为每个业务菜单复制定制 Vue 页面。

## 适用与禁用场景

- 适用：项目及其成品、用料、请购、提料、锁料、文档，分类及商品，组织及人员。
- 左侧必须是稳定的主数据；右侧必须能通过明确的主外键过滤。
- 左右两边没有关联字段、左侧仅是装饰性筛选，或数据量极大却没有分页/搜索方案时，不应直接套用。

## 模块配置

目标 `sys_menu` 必须配置：

```json
{
  "ComponentName": "树形+表格",
  "ComponentPath": "/diy/left-right/LeftTreeJoinRightForm"
}
```

同一菜单只能有一条有效的 `diy_LeftJoinRightView` 配置。创建前先按 `GuanlianCD Like 菜单Id` 回读并复用，禁止重复插入。

## `diy_LeftJoinRightView` 字段

| 字段 | 必填 | 含义与写法 |
| --- | --- | --- |
| `GuanlianCD` | 是 | 当前右侧业务菜单链，JSON 数组；末级必须是当前 `sys_menu.Id`。 |
| `ShuxingGLCD` | 是 | 左侧主数据菜单链，JSON 数组；末级对应左表模块。 |
| `GuanlianBD` | 是 | 左侧主表名，例如 `xiangmuguanli`。 |
| `FubiaoGLZD` | 是 | 左表参与关联的字段，通常为 `Id`。 |
| `ZibiaoGLZD` | 右表格必填 | 右表外键，例如 `XiangmuID`、`ProjectId`、`Guid`。必须以实时表结构为准。 |
| `GuanlianPPLJ` | 右表格必填 | 匹配操作符，普通主外键使用 `=`。 |
| `ZuobianZSZJ` | 是 | 左侧组件，通常为 `树形控件`。 |
| `YoubianZSZJ` | 是 | `表格`、`表单` 或 `表单/表格`。 |
| `ShuxianSZDM` | 是 | 左树显示字段，必须与初始化结果的属性名一致。 |
| `ChushiHDM` | 是 | 初始化 V8。必须读取 `V8.Form._PageIndex/_PageSize/inputText`，最终返回 `Data` 和 `DataCount`。 |
| `ZuoyouXSZB` | 否 | 24 栅格比例，例如 `6/18`、`4/20`，中间 `/` 必须保留。 |
| `ShubiaoT` | 否 | 左树标题，例如 `项目目录`。 |
| `ShumoHSS` | 否 | 模糊搜索开关。 |
| `ShuxiaLSS` | 否 | 搜索字段下拉开关。 |
| `ShusouSAN` | 否 | 搜索按钮开关。 |
| `ShushuaX` | 否 | 刷新按钮开关。 |
| `ShudingJXZ` | 否 | 是否允许新增顶级树节点。 |
| `ShuxinZ`、`ShubianJ`、`ShushanC` | 否 | 树节点新增、编辑、删除开关。只在业务允许时开启。 |
| `ShujieDDJSJ` | 否 | 节点点击 V8；可读取 `V8.Form`，异步结果写入 `V8.Result`。 |
| `YincangBSF` | 否 | 节点命中该字段时隐藏右侧区域。 |
| `TanchuangLX`、`TanchuangDX` | 否 | 树节点维护弹窗类型和尺寸。 |
| `LanjiaZ`、`LanjiaZDM` | 否 | 懒加载开关和代码；大树优先使用。 |
| `DefaultExpandLevel` | 否 | 左树默认展开层级。未配置、空值或 `0` 均不展开；`1` 展开一级节点，`2` 再展开二级节点，以此类推。 |

## 初始化 V8 与分页契约

左树按数据表对待，默认每页 20 条，允许 10/20/50/100 条切换。无论当前只有多少数据，都不能用 `_PageSize:500` 一次拉完整主表。搜索时把页码重置为 1，并在服务端按关键字过滤后返回真实总数。

当初始化 V8 使用 `V8.FormEngine.GetTableTree/GetTableDataTree` 时，左侧来源 `diy_table.IsTree` 必须为 `1`，并显式配置真实存在的 `TreeParentField`（通常是 `ParentId`）；否则接口会成功返回 `Code=0`，页面只显示“暂无数据”。应用包必须同时携带这两项表元数据，并在发布前通过真实树接口回读，不能只验收 `diy_LeftJoinRightView` 配置行。

```js
var form = V8.Form || {};
var pageIndex = Math.max(1, parseInt(form._PageIndex || 1, 10));
var pageSize = Math.min(100, Math.max(1, parseInt(form._PageSize || 20, 10)));
var keyword = String(form.inputText || '').trim();
var query = {
    _SelectFields: ['Id', 'Code', 'Name'],
    _OrderBy: 'CreateTime',
    _OrderByType: 'DESC',
    _PageIndex: pageIndex,
    _PageSize: pageSize
};

if (keyword) {
    query._Where = [
        ['Code', 'Like', keyword],
        ['OR', 'Name', 'Like', keyword]
    ];
}

var result = await V8.FormEngine.GetTableData('xiangmuguanli', query);

if (result.Code !== 1) {
    V8.Result = result;
    return;
}

V8.Result = {
    Code: 1,
    Data: (result.Data || []).map(function (item) {
        return {
            Id: item.Id,
            TreeTitle: [item.Code, item.Name].filter(Boolean).join(' '),
            Code: item.Code,
            Name: item.Name
        };
    }),
    DataCount: Number(result.DataCount || 0),
    PageIndex: pageIndex,
    PageSize: pageSize
};
```

对应配置为 `ShuxianSZDM=TreeTitle`、`FubiaoGLZD=Id`。右侧新增时，组件会通过 `ParentDataAppend` 把父节点、父键和 `ZibiaoGLZD` 传给表格；业务字段仍需由表单事件兜底校验。

### 节点事件返回复合筛选

普通主外键继续使用 `ZibiaoGLZD/GuanlianPPLJ`。确需多个关系字段时，在已授权的配置
`ShujieDDJSJ` 节点 V8 返回 `{ PropsWhere: [...] }`，例如主部门或兼职部门同时匹配：

```js
var id = String(V8.Form.Id || '');
V8.Result = { PropsWhere: [
    { Name: 'DeptId', Type: '=', Value: id, GroupStart: true },
    { AndOr: 'OR', Name: 'DeptIds', Type: 'Like', Value: '"' + id + '"', GroupEnd: true }
] };
```

`GroupStart/GroupEnd` 使用布尔值。字段名、关系及存储格式必须先通过实时 Schema 回读，
示例不能用于任意业务表。这里只传结构化条件和值，禁止由前端传 SQL；服务端仍校验菜单、表和数据范围。
运行时只接受非数组对象中的 `PropsWhere` 数组并深复制；明确 `[]` 清空节点条件，未返回或类型非法
继续原单关联筛选。慢节点事件返回前再次核对节点代次，切节点后的旧结果不能覆盖当前筛选。

配置复用 `microi_get_module`、`microi_get_field_list` 和标准 `microi_admin_table_data`
读取/更新 `diy_LeftJoinRightView`，不新增通用 SQL 接口。系统账号、角色管理和部门管理按
`sys_user`、`sys_role`、`sys_dept` 表名共同使用现有 `RoleTreeWidth/RoleTreeCollapsed` 个人偏好，
默认宽 240px，支持桌面拖拽；其它业务树保留各自比例。

加载请求期间必须显示明确的“正在加载项目...”状态，不能先渲染“暂无数据”；多次搜索或翻页并发返回时，只应用最后一次请求，防止旧结果覆盖新页。

## 角色和部门成员

系统账号、角色管理使用一致的“组织机构”树初始化、展开层级和搜索。角色按 `DeptIds`
筛选数据范围，账号按主部门和兼职部门筛选。维护 `diy_LeftJoinRightView` 后同步核对
SaaS 引擎、独立角色管理应用与开库布局，避免重装恢复为平铺列表。

列表与编辑页的“管理成员”使用 `DirectoryMembers` 和 `platform-directory-members`。
SaaS 引擎 v9.5.14 起，筛选树复用系统账号的 LeftView 和组织树配置。只传 `FilterDeptId`，由服务端调用 `platform-left-tree-scope` 复核范围，按主部门及兼职路径取并集。部门、关键词、翻页与全选使用同一条件，核对 `DataAppend.FilterDeptId` 后再勾选。手动选择跨页保留，全选按筛选结果替换。
通过 `microi_run_engine` 按 `Kind=Role/Department`、`TargetId`、
`Action=List` 分页发现已授权人员，跨页使用人员 Id 去重。变更先核对 `Users:[{Id,DeptId}]`，
按 `Add/Remove/SetPrimary` 预演 `DryRun:true`，有授权才提交，逐批回读。角色变更保留
其他角色并重算级别。加入部门默认保留既有主部门，移除只影响兼职。主部门变更需明确选择。
保护当前用户、管理员和组织边界。客户端不能提供角色级别或覆盖完整用户资料。

## MCP 实施顺序

1. 调用实时 Schema/模块查询，确认左右表、菜单 Id、主键、外键和已有配置。
2. 读取一个已正常运行的左右结构作为基线，只复用结构，不复制租户或业务字段。
3. 按当前菜单回读 `diy_LeftJoinRightView`；有记录则更新，无记录才新增。
4. 更新模块 `ComponentName`、`ComponentPath`，随后回读模块和配置行。
5. 验证“全部”、单节点切换、右表筛选、右侧新增自动关联、刷新和搜索。

## 移动端要求

- `<=767px` 时不在列表上方直接堆放左树。右侧业务列表占满宽度，顶部显示当前项目和“项目目录”按钮。
- 点击“项目目录”后，从左向右打开全高抽屉；推荐宽度 `88%`，保留一段遮罩用于快速关闭。抽屉必须支持关闭按钮、点击遮罩和 Esc 关闭。
- 左树在抽屉内独立滚动，搜索、分页和每页条数选择都必须可操作；关闭抽屉后右表筛选状态不得丢失。
- 右表与页面使用正常纵向滚动，禁止祖先容器 `overflow:hidden` 截断内容。
- 右侧卡片、表格 Tab、列表卡片在移动端必须使用 `height:auto` 和 `overflow:visible`；底部操作栏不得盖住最后一条数据。
- 至少验收桌面 1440x900、手机 390x844；在手机上分别滚动左树和整页到末尾。

## 验收清单

- 当前菜单只匹配一条配置，模块路径正确。
- 使用树接口的左表已启用 `IsTree=1`，`TreeParentField` 与物理父级字段一致。
- 左树标题无 `undefined`、`{}`、空白重复项。
- 点击“全部”清空右侧外键条件；点击节点只显示该节点数据。
- 后端 `_HasChild=true` 表示可展开，Element Plus 的 `isLeaf` 必须映射为独立 `_IsLeaf=!_HasChild`，不得把 `_HasChild` 直接当叶子标记。
- `DefaultExpandLevel` 未配置时必须保持全部折叠；只展开有子节点且深度不超过配置值的节点，不能把平台默认值改成一级展开。
- 页面初始已处于“全部”时，再次点击“全部”不得先清空已加载列表；只清除树节点外键条件并避免重复请求。
- 右侧新增数据自动写入正确外键，切换节点后不会串数据。
- 普通用户不出现仅管理员可用的“页面配置”。
- 桌面左树每页默认 20 条，可翻页并切换 10/20/50/100；加载时不出现错误的空状态。
- 手机初始不显示树，抽屉打开/节点选择自动关闭/遮罩关闭均正常；列表与操作区可滚动到底，无横向挤压和固定高度裁切。

## 右侧加载子级（9.0.5 配套能力）

RightLoadDescendants 默认0，缺失/NULL/false保持原单节点且无新范围请求；官方账号/角色可启用，其它配置保留。platform-left-tree-scope 只收 SysMenuId/SelectedId，从真实tenant/user和唯一末级菜单配置派生左菜单/树表，逐页100条走普通Client权限，完整有界≤10000节点。重复/缺页/计数变化/循环/超限拒绝；按Sort+Id稳定遍历，不跨不可读中间节点；右表仍执行原菜单/角色/租户数据权限交集。

自定义节点事件显式消费 V8.TreeScope.Values 并返回 TreeScopeApplied:true、PropsWhere；禁止只加确认标记却仍只筛单节点。官方账号保持主/兼职部门OR，角色保持DeptIds JSON值关系；所有部门左树初始化按Sort ASC。旧事件必须fresh完整合并，不能覆盖客户定制。失败隐藏旧右表，不回退全部；旧请求/事件不覆盖新节点，保留全部/新增关联/手机抽屉。真实角色与桌面/手机仍需上线验收。

### 应用更新与重复配置排查

- 后端存在 `platform-left-tree-scope` 不代表元数据已安装。须同时回读 `RightLoadDescendants` 字段、真实物理列、账号/角色配置的开关及完整节点事件。新租户的 SaaS 包和存量租户的系统账号包都应从官方母版标准导出树表闭包与各自拥有的种子，不能只发布接口。
- 返回“当前菜单的左右结构配置必须唯一”时，以 `GuanlianCD` 的末级菜单 Id 精确核对全部未删除记录。先保存完整自定义初始化/事件及原 Id，再按已授权范围合并到稳定配置并可逆退役重复项；禁止任取第一条、清空客户定制或让下一次安装重新制造重复。
- 节点事件是可执行脚本，须核验真实 `ShujieDDJSJ` 物理列为大文本；字段元数据声明 `mediumtext` 不能证明数据库已同步。出现 `Data too long` 时走标准字段/应用升级修复，并把真实物理定义纳入包，不能截断脚本后假报成功。
- 系统账号树需要先取得有权限的完整组织快照。`GetTableTree` 会在大组织自动切换为懒加载，返回的 `_HasChild` 只表示还能展开。初始化通过原部门菜单的 `GetTableData` 按 `Sort, Id` 分页取平铺节点，再按 `ParentId` 组树。升级复测要覆盖超过 1,000 条的存量组织、后页子节点、不可读中间节点和关键词搜索。
- 系统账号呈现规则通过 `platform-account-directory-tree-options`（Managed、登录后HTTP）调用 `platform-account-directory-tree-hook`（CreateIfMissing、StopHttp=1）。Hook阶段固定 `ReadPresentationOptions`，仅返回 `Data.ExcludedNodeIds`（最多100个稳定Id）和 `Data.IncludeInactive`（boolean）；默认无定制。原定制隐藏规则迁入租户Hook，再可逆退役重复配置，并真实执行同版本重装证明Hook与唯一活动配置保留。账号初始化须同时检查 `ChushiHDM` 真实大文本列，保留祖先搜索与服务端分页完整性；导航隐藏不能缩窄或扩大右表授权范围。
