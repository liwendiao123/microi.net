---
name: v8-table-event
description: Microi V8 表单事件开发。用于表单进入/提交/数据处理，以及日志、评论、数据版本各四阶段写入事件的源码发现、事务、幂等回执和验收。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi V8 表单事件开发

你正在开发 Microi 吾码平台的 V8 表单事件。事件绑定在表单引擎的表上，在数据操作的不同阶段自动触发。

<!-- microi-progressive:begin -->
<!-- microi-progressive:chunk id=v8-table-event-000 sha256=2550fa4a7329b46ccee98d24e0bb1975e99a85b0b78aefd7d96be36505c82cd8 -->
## 本地优先与版本头（必做）

AI 本地开发表单 V8 事件时，优先修改 `microi-v8-engine/<租户>/<项目>/表单引擎/.../<事件Label>（<EventType>）.js` 本地文件，再通过 MCP 或 VS Code 插件同步到数据库。文件中文名必须取 `diy_table` 对应 `diy_field.Label`，其中 `SubmitFormV8` 为 `前端表单提交前V8事件（SubmitFormV8）.js`，`OutFormV8` 为 `前端表单提交后V8事件（OutFormV8）.js`。若插件显示“本地和远端不一致”，先读取本地与远端并合并有效差异，不能直接覆盖。

每一次修改、上传、推送 `InFormV8.js`、`SubmitFormV8.js`、`SubmitBeforeServerV8.js`、`SubmitAfterServerV8.js`、`OutFormV8.js`、`DataFilterV8.js` 等事件文件，都必须维护顶部版本区域。版本号从 `v1.0.0` 开始；每次上传/推送/修改递增 1；补丁位和次版本位最大为 9 并向前进位（`v1.0.9 -> v1.1.0`、`v1.9.9 -> v2.0.0`、`v9.9.9 -> v10.0.0`）。代码头只写完整功能说明，不写修改历史、时间戳或 ChangeLog。

```javascript
/*
 * V8 Event
 * TableKey: 示例表Key
 * EventType: SubmitBeforeServerV8
 * Version: v1.0.0
 * 功能说明：
 * - 完整说明该事件的触发时机、校验/加工逻辑、读写字段和阻止提交条件。
 */
```

同步流程：`读取远端 -> 修改本地并递增语义版本头 -> JS 语法检查 -> 保存远端 -> 回读远端确认版本头一致 -> 查询 mic_data_version 确认形成新版本 -> 执行触发该事件的最小表单操作验证`。表单设计器保存和 MCP 保存共用服务端代码版本链路；只有代码真实变化才新增版本，普通布局/字段属性保存不得产生代码版本。修改记录不得写进事件代码头。

使用 MCP 时，先调用 `microi_list_events` 发现事件，再用
`microi_get_event_code` 读取目标源码；修改后通过 `microi_save_event_code`
保存并回读。不要把接口引擎的保存工具用于表单事件，也不要在未读取远端
版本时直接覆盖。

生成 V8 事件代码时，代码内容本身（文件头、普通注释、`console.log`、返回 `Msg` 等）不要包含 `Microi`、`吾码` 等平台品牌文字，除非业务数据或字段值本身必须如此。生成代码要有可维护注释：每个 `function` 前写清用途、关键参数和返回值；提交前校验、提交后联动、字段显隐、数据脱敏、跨表写入、复杂条件判断等代码段前写短注释说明业务原因；避免“给变量赋值”这类无信息量注释。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=v8-table-event-001 sha256=f2517369ec5221c06950d05088793270a53f92cb7b96587d859a264a46c2c6d2 -->
## 事件类型

| 事件 | 运行端 | V8.EventName | 触发时机 | 用途 |
|------|--------|-------------|---------|------|
| `InFormV8.js` | **前端** | `FormIn` | 表单打开时 | 初始化字段显隐、默认值 |
| `SubmitFormV8.js` | **前端** | `FormSubmitBefore` | 表单提交时 | 前端校验、数据预处理 |
| `OutFormV8.js` | **前端** | `FormOut` | 表单提交后离开时 | 刷新列表、跳转 |
| `SubmitBeforeServerV8.js` | **后端** | `FormSubmitBefore` | 数据写入 DB 之前 | 服务端校验、数据加工 |
| `SubmitAfterServerV8.js` | **后端** | `FormSubmitAfter` | 数据写入 DB 之后 | 触发通知、同步其它表、日志 |
| `DataFilterV8.js` | **后端** | `DataFilter` | 获取列表/表单数据后 | 每行数据加工、脱敏、补充字段 |

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=v8-table-event-002 sha256=ac76bc3314e35835ddfbc25821f4d34063e435d019037d604e2436d1082e8d50 -->
## 事件触发规则

- 后端 V8 事件 / 接口引擎中调用 `V8.FormEngine` 增删改 → **不触发**表单 V8 事件
- 传入 `_InvokeType: 'Client'` → **触发**表单 V8 事件
- Postman 等直接调用接口 → 前端事件**不执行**，后端事件**仍执行**
- 外部 Client 请求不能通过 `_RunV8Event: '0'/'false'` 关闭服务端提交前/后事件；该开关仅供真实可信服务端上下文使用。`_InvokeType`、可信标记和原生元数据标记不能由请求 JSON 建立信任。原生 AddDiyField 的嵌套字段元数据插入有单独的内部标记以避免重复 DDL，该标记不授予管理员权限，也不能用于修改、删除或普通业务表。
- 服务器端提交前/后 V8 事件在**同一事务**中执行
- 普通提交的`V8.Form`也可能仅含`Id + 修改字段`，不能假定具有完整`OsClient`或其它归属列。
  需要配置刷新目标时，按当前已授权行Id在同一`V8.DbTrans`回读真实值，校验Form/OldForm身份一致；
  不从调用参数或当前租户猜测记录归属。`ReloadOsClient`等运行配置刷新仍登记到事务提交后，
  缺记录、身份矛盾或缺可信事务时拒绝，不能提前对外发布未提交配置。
- `diy_table.V8Limit` 是表后端提交前、提交后和数据处理 V8 的正向开关：缺失、`null`、`0/false` 均不设置 Jint 单次超时、语句、函数递归和累计分配预算，只有 `1/true` 才启用这些限制。旧 `V8Unlimited` 仅在新字段不存在时反向推断，新的 MCP、Manifest 和应用资源只写 `V8Limit`。进程常驻内存、取消、并发、接口嵌套深度、权限和数据库保护始终生效。

### 日志、评论、数据版本的 12 个写入事件

事件仍是顶层 `diy_table` 属性，不属于 `sys_menu`、字段 Config 或临时接口。
设计器中统一归入已有“事件”Tab，按日志、评论、数据版本以三个元数据 Divider 分区；不得把十二项留在基础信息，也不得给分隔标题创建物理业务列。
`microi_list_events/get_event_code/save_event_code` 与 Manifest `events[]` 使用相同名称。
`V8.EventName` 等于属性名去掉末尾 `V8`。

| 属性/EventType | 中文名称 |
|---|---|
| `DataLogBeforeClientV8` | 前端数据日志写入前V8事件 |
| `DataLogBeforeServerV8` | 后端数据日志写入前V8事件 |
| `DataLogAfterServerV8` | 后端数据日志写入后V8事件 |
| `DataLogAfterClientV8` | 前端数据日志写入后V8事件 |
| `DataCommentBeforeClientV8` | 前端数据评论写入前V8事件 |
| `DataCommentBeforeServerV8` | 后端数据评论写入前V8事件 |
| `DataCommentAfterServerV8` | 后端数据评论写入后V8事件 |
| `DataCommentAfterClientV8` | 前端数据评论写入后V8事件 |
| `DataVersionBeforeClientV8` | 前端数据版本写入前V8事件 |
| `DataVersionBeforeServerV8` | 后端数据版本写入前V8事件 |
| `DataVersionAfterServerV8` | 后端数据版本写入后V8事件 |
| `DataVersionAfterClientV8` | 前端数据版本写入后V8事件 |

顺序为前端 BeforeClient → 后端 BeforeServer → 写活动 → 后端 AfterServer → 提交 → 前端 AfterClient。
该类功能启用且四个事件中至少一项非空时，执行已配置的事件。只需开启 `EnableDataLog` 即可记录修改，
四个日志事件都留空时仍会记录。后端在同一事务中复用旧值，按实际更新列比对数据库保存前后的值。
普通批量修改分块写入日志，配置日志事件后逐行处理实际变更。无浏览器调用只执行后端阶段，
读取、计数、预览不触发。后端失败或异常向外传播并回滚父事务。跨不同 writer/辅助库无法共享事务时
必须拒绝并回滚，不能静默拆成两个事务。AfterServer 仍在提交前。

- `V8.Form` 是活动行的白名单增量，不是父业务整行；`V8.OldForm` 为适用的旧活动或空。
  `V8.Activity={Kind,Action,ParentTableId,ParentTableName,ParentRecordId,RequestId}`；
  `V8.Param` 只含 Activity 与 Form 的副本。
- 后端 `TableModel` 是权威父表，`CurrentUser` 来自真实会话，`DbTrans` 共享父事务。
  不信任前端传来的表模型、后端脚本、用户或绕过标志，不向普通客户端返回六个 Server 事件源码。
- 客户端 `_ActivityData` 只提交 `DataVersion.Remark`。评论通过评论接口传入 `Content` 和 `ParentCommentId`。
  后端忽略 HTTP 或 V8 传入的 `_DataLog` 和 `_ActivityData.DataLog`，根据真实变更生成日志标题和内容，
  并根据实际记录重建版本快照。前端日志提交前事件可以阻止请求。其 `Content` 为兼容旧脚本的空数组字符串，
  修改本地标题或正文不会改写日志。
- `DataAppend.RecordActivities` 仅包含实际新写活动的类型、动作、Id 等元数据，不含内容或代码；
  无差异、无操作、幂等重放不触发 AfterClient。客户端提交后拿到的是本地合法草稿、回执元数据
  和正常 Result，不是数据库最终权威快照；前端失败不能撤销已提交记录，也不能诱导自动重放。
- 通过标准保存工具维护版本头、回读代码并确认 `mic_data_version`；父行/菜单/活动权限、
  幂等、事件防递归与租户隔离仍需同时满足。
- 清空事件必须真正保存空字符串，不补一段只有版本头的空脚本，否则仍会被视为已配置事件。
  清空动作仍由原代码版本链记录；本地空代码不生成事件文件。
- 新评论管线在事件加工前，由服务器对规范化原始 Content + ParentCommentId 计算
  `diy_comment.RequestHash`（varchar(64)、可空、隐藏只读），与 RequestId 一起核验重试；
  BeforeServer 修改 Content 不改变原请求摘要。客户端和事件不能提交或覆盖该摘要。
  老记录摘要为空时沿用原内容/父评论匹配；新评论事件启用而缺少物理摘要列时必须明确提示升级，
  不得静默退化或使用临时修复接口。


<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=v8-table-event-003 sha256=233cfaa83e2ec99359719ad7bbf9b8c718ceffae466dd6c6303b335324c42221 -->
## ⚠️ 关键陷阱（必读）

### 1. 设计模式保护（前端事件必加）

```javascript
// 防止【表单设计器】中编辑字段时误触发事件
if (V8.LoadMode === 'Design') return;
```

### 2. 死循环禁忌

- ❌ **禁止** 在 `SubmitFormV8.js` 中调 `V8.FormSubmit()` —— 无限递归
- ❌ **禁止** 在 `FieldValueChange` 中 `V8.FormSet(同字段, ...)` —— 循环触发
- ❌ **禁止** 在后端提交前/后事件中再次写当前表；即使默认 Server 调用不递归，也可能覆盖本次增量数据、引发死锁或重复副作用。确需跨表联动时使用同一 `V8.DbTrans`，且不要传 `_InvokeType:'Client'`

### 3. 阻止提交（后端）

后端事件返回 `{ Code: 0, Msg: '错误' }` 平台自动回滚事务并阻止提交：

```javascript
if (V8.Form.Money > 100000 && V8.CurrentUser.RoleName.indexOf('总经理') === -1) {
  return { Code: 0, Msg: '金额超过 10 万必须总经理提交' };
}
```

### 4. 共享事务操作其它表

提交前与提交后事件可能在同一 Jint 全局环境依次运行。两个事件复用生成库时，顶层初始化变量使用可重复声明的 `var`，或放入各事件独立函数作用域；不要在两段代码里重复声明同名顶层 `let/const`。验收须真实新增/更新走完 Before → After，并验证提交后回读及审计；分别做语法检查不能发现跨事件重复声明。

```javascript
// 在 SubmitBeforeServerV8 / SubmitAfterServerV8 中
V8.FormEngine.UptFormData('OtherTable', { Id: 'x', Field: 'v' }, V8.DbTrans);
V8.ApiEngine.Run('other-engine', { Form: V8.Form }, V8.DbTrans);
// 不传 V8.DbTrans 会导致并行事务、可能死锁或脏读
```

### 5. 模板引擎与 DataFilterV8 的区别

- 数据**加工**（计算字段、脱敏、查关联表名）→ 用 `DataFilterV8`（后端，每行执行，可用 `V8.CacheData` 防 N+1）
- 数据**渲染**（颜色徽章、HTML、图片）→ 用【表格 V8 模板引擎】，详见 `v8-template-engine/SKILL.md`

### 6. 新增主键与跨表引用

- 原生新增管线先独立确定真实主键；`SubmitBeforeServerV8` 中的 `V8.Form.Id` 可能尚未提供。不得自行给 `V8.Form.Id` 补一个 GUID，并把它当作最终插入主键去创建条码、明细、关系或审计。
- 依赖最终主键的附属记录放在 `SubmitAfterServerV8`，核验 `V8.Form.Id` 后在同一 `V8.DbTrans` 中回读主记录，再创建附属记录。After 仍在提交前，任一附属写入失败必须返回失败并回滚主表；外部消息仍走 outbox。
- 原生删除事件的权威删除前记录由 `V8.Form` 提供，`V8.OldForm` 可能为空；删除审计、关系清理应按 `FormSubmitAction` 选择上下文。原生删除的 `Form.Version` 来自数据库快照，不能把它当作客户端最后看到的版本。需要拒绝过期删除时，通过受控接口接收期望版本、锁定主库记录并验证，再在同一事务执行删除。
- 回归必须比较“新增接口返回 Id、主表实际 Id、附属外键、审计 RowId”四者一致，并覆盖唯一冲突时主表及附属记录同时回滚，不能只断言新增接口 `Code=1`。

### 7. 读取事件的显式拒绝与旧节点兼容

- `ServerDataV8`（`DataFilterV8` 别名）读取授权必须覆盖详情和两种列表分支，缺少归属字段的投影也要失败关闭。列表 `SqlWhere` 不能代替详情或写入授权。
- 包含读取结果传播修复的后端会把事件显式返回的非 `1` `Code` 作为拒绝，清空数据并终止整个读取；`Code:1`、不含 `Code` 的普通加工返回值保留原行为。脚本正常执行的外层 `Code:1` 不能覆盖脚本自己的 `Code:0`。
- 历史节点可能忽略读取事件的 `return {Code:0}`。没有真实确认后端修复已部署时，拒绝路径使用 `throw new Error('无权访问此记录')`；不要用管理员 MCP 运行、元数据回读或只测列表声称已授权安全。提交前事件的返回拒绝语义保持独立。
- 回归使用真实普通会话，至少验证本人允许、他人详情拒绝、只选 Id/名称而缺少归属时拒绝、列表范围、修改/删除和附件上下文；拒绝响应不得携带当前行或已经处理的部分列表。

---

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=v8-table-event-004 sha256=b3e59588ccfe532602d8f103f3c7b69beb800dc2092aeb8202616b4050324555 -->
## 前端事件特有 API

```javascript
// 普通 diy-form 中设置字段值（触发目标字段值变更事件）
// diy-table 列表上下文只更新当前行和模板，不递归触发目标字段 V8
V8.FormSet('FieldName', 'value');
V8.FormSet('DropdownField', { Id: 1, Name: '选项' }); // 下拉框

// 设置字段属性
V8.FieldSet('FieldName', 'Visible', false);     // 隐藏字段
V8.FieldSet('FieldName', 'Readonly', true);      // 只读字段
V8.FieldSet('FieldName', 'Required', true);      // 必填
V8.FieldSet('FieldName', 'Data', [{Id:1, Name:'选项'}]); // 动态设置数据源

// 访问字段属性
var isReadonly = V8.Field.UserName.Readonly;
// 属性：Name, Label, Config, Data, Readonly, Visible, Placeholder 等

// 前端提示
V8.Tips('操作成功', true);    // 成功提示（1秒消失）
V8.Tips('操作失败', false);   // 错误提示（5秒消失）

// 确认框
V8.ConfirmTips('确定删除？', function() { /* 确定 */ }, function() { /* 取消 */ });
// content 使用 HTML 模式渲染；只能传固定文案或已转义内容，复杂交互用 OpenAppDialog

// 前端 HTTP 请求
V8.Post('/api/xxx', { key: 'value' }, function(res) { });
V8.Get('/api/xxx', {}, function(res) { });

// 前端调用接口引擎
var result = await V8.ApiEngine.Run('engineKey', { param1: 'value' });

// 当前表单模式
V8.FormMode      // 'Add' / 'Edit' / 'View'
V8.FormOutAction // 'Insert' / 'Update' / 'Close' / 'Delete'

// 刷新表格
V8.RefreshTable({ _PageIndex: 1 });  // -1 = 最后一页

// 表单操作
V8.FormSubmit({ CloseForm: true });   // 提交表单（不能在提交前事件中调用）
V8.FormClose();                        // 关闭表单
V8.ReloadForm({ Id: 'xxx' }, 'Edit'); // 重新加载

// 按钮和Tab控制
V8.HideFormBtn('Update');  // 隐藏按钮：'Delete' / 'Save' / 'Update'
V8.HideFormTab('tabName'); // 隐藏Tab
V8.ShowFormTab('tabName'); // 显示Tab
V8.ClickFormTab('tabName'); // 选中Tab
```

<!-- /microi-progressive:chunk -->
## 详细参考路由（渐进披露）

仅在当前任务涉及对应主题时读取；下列文件合计保留了原 SKILL.md 的全部详细知识。

- [references/progressive-01-informv8-js-表单打开事件.md](references/progressive-01-informv8-js-表单打开事件.md)：InFormV8.js — 表单打开事件；SubmitFormV8.js — 前端提交校验；SubmitBeforeServerV8.js — 服务端提交前；SubmitAfterServerV8.js — 服务端提交后；DataFilterV8.js — 服务端数据处理事件；事件上下文变量
- [references/progressive-02-前端事件名-v8-eventname-可能的值.md](references/progressive-02-前端事件名-v8-eventname-可能的值.md)：前端事件名（V8.EventName 可能的值）；注意事项
<!-- microi-progressive:end -->
