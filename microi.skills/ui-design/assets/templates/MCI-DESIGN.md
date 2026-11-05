# MCI-DESIGN

> 本文件同时保存精确 token 与设计理由。实现前先读完整文件；修改视觉结构时同步更新本文件、源码和验收截图。默认紧凑适度，不鼓励大标题、大圆角或大间距；只有用户明确视觉方向或实际可读/触控用途才扩大尺度并记录理由。示例为数据工作台起点，不是所有页面的固定模板。

```yaml
contract:
  version: 1
  project:
  mode: data-workspace
  intent:

tokens:
  color:
    canvas: var(--mci-bg-base)
    surface: var(--mci-bg-card)
    surfaceElevated: var(--mci-bg-elevated)
    textPrimary: var(--mci-text-primary)
    textSecondary: var(--mci-text-secondary)
    primary: var(--mci-color-primary)
    success: var(--mci-color-success)
    warning: var(--mci-color-warning)
    danger: var(--mci-color-danger)
  typography:
    display: { size: 26px, lineHeight: 1.2, weight: 700 }
    h1: { size: 20px, lineHeight: 1.3, weight: 650 }
    h2: { size: 15px, lineHeight: 1.4, weight: 600 }
    body: { size: 14px, lineHeight: 1.5, weight: 400 }
    meta: { size: 12px, lineHeight: 1.5, weight: 400 }
  spacing:
    micro: 4px
    compact: 8px
    control: 12px
    card: 16px
    section: 12px
    page: 12px
  shape:
    input: 6px
    panel: 8px
    card: 8px
    button: 6px
    dialog: 12px
  elevation:
    card: var(--mci-shadow-card)
    cardHover: var(--mci-shadow-card-hover)
    float: var(--mci-shadow-float)

layout:
  width: 100%
  maxWidth: none
  minHeight: var(--micro-app-available-height, 100dvh)
  scrollOwner: page
  breakpoints: container-width
  density: inherit-host

components:
  primaryButton:
    height: 32px
    touchTarget: 44px
    states:
      default: { background: "{tokens.color.primary}" }
      hover: { emphasizeBoundary: true }
      focus: { outline: "{tokens.color.primary}" }
      pressed: { scale: 0.98 }
      loading: { preserveWidth: true }
      disabled: { opacity: 0.56 }
  dataCard:
    background: "{tokens.color.surface}"
    radius: "{tokens.shape.card}"
    padding: "{tokens.spacing.card}"
    states:
      default: { elevation: "{tokens.elevation.card}" }
      hover: { border: "{tokens.color.primary}" }
      focus: { outline: "{tokens.color.primary}" }
      selected: { border: "{tokens.color.primary}" }

omissions: []
```

## 1. 产品概览与目标用户

- 首要用户：
- 首要任务：
- 用户进入后第一眼必须理解：
- 成功结果与衡量方式：
- 关键设备与使用环境：

## 2. 视觉性格与情绪目标

- 主情绪（只选一个）：
- 具体视觉隐喻：
- 辅助气质（最多两项）：
- 选择理由：
- 明确不采用的视觉语言：

## 3. 颜色

- 页面底色与表面关系：
- 主色只用于：
- 成功 / 警告 / 危险 / 信息色语义：
- 明亮与暗黑主题的对比策略：
- 透明表面的叠加底色：

## 4. 字体

| 角色 | 字号 / 行高 / 字重 | 用途 | 禁止 |
| --- | --- | --- | --- |
| Display |  |  |  |
| H1 |  |  |  |
| H2 |  |  |  |
| Body |  |  |  |
| Meta |  |  |  |

## 5. 布局与间距

- Desktop：宿主可用内容区 100%，默认不设整页 max-width；实际列数/最小可读宽度：
- 中等容器：按最小可读宽度调整列数（8 列栅格仅为可选组织方式），重排规则：
- 窄容器/移动：优先单列任务流（4 列仅为可选基础栅格），左右安全间距：
- 内部紧凑间距：
- 区域与页面留白（默认 12–16px；扩大尺度的任务理由）：
- 宿主内容区实际宽/高、滚动所有者：
- 按容器宽度的断点与侧栏收起规则：
- 标题/筛选/KPI 首屏高度预算、表格行高与图表高度：

## 6. 层级、材质与形状

- 深度来自：色调层 / 细边框 / 环境阴影 / 透明材质 / 实体投影
- 圆角或切角表达的性格：
- 页面 / 卡片 / 浮层的层级关系：
- 低性能与不支持透明效果时的降级：

## 7. 组件与状态

| 组件 | Default | Hover / Focus / Pressed | Loading | Empty / Error | Disabled | Selected / Success |
| --- | --- | --- | --- | --- | --- | --- |
| 主按钮 |  |  |  | - |  |  |
| 搜索 / 筛选 |  |  |  |  |  |  |
| 列表 / 数据卡片 |  |  |  |  | - |  |
| 表单 |  |  |  |  |  |  |
| 弹层 | 约 10–14px 适度圆角或宿主约束、居中；清楚业务标题；图标/眉题/副标题仅按语义需要 | 关闭按钮有可见底色；标题栏可拖动且四边留在视口 | 首个可操作控件获得焦点，Esc/关闭路径明确 | 拖动边界按真实尺寸钳制，窗口缩放后重新钳制 | 提交按钮显示进度并防重复 | 错误留在关联字段或底部操作区，可恢复 |

### 弹层

- 页头：适度字号的清楚业务标题，图标、眉题、副标题仅在增加语义时出现；右上关闭按钮有独立背景并垂直居中。
- 内容：使用连续柔和背景和整齐栅格，不把普通字段拆成小卡片。
- 页脚：右侧紧凑关闭与保存按钮，按鼠标/触控输入方式确定命中尺寸；不强制图标或额外占高。
- 行为：默认上下左右居中，PC 标题栏可拖动；按宿主与可见窗口交集限制四边，窗口/侧栏/密度变化后重算。Teleport 到 `body` 时同步应用根标识与主题 token。实际检查关闭按钮首命中，不能只检查层级或按浏览器宽度居中。

### 数据卡片

- 信息顺序：身份 → 标题/状态 → 关键字段 → 时间/辅助标签 → 操作。
- 缺图：40—44px 紧凑标记，不渲染大面积装饰占位图。
- 默认列数：以卡片最小可读宽度优先；桌面可从 4 列开始，中等容器 2—3、窄容器 1。侧树/筛选占宽后重新计算；显式业务配置和实际可读性优先。
- 操作：一个主动作、一至两个次动作，其余进入“更多”；危险动作降权。

## 8. 页面模式与信息架构

1. 首屏：
2. 核心任务：
3. 证据或数据：
4. 辅助内容：
5. 最终行动：

- 主模式：品牌叙事 / 真实产品流程 / 趋势构图 / 沉浸互动 / 动态首屏 / 数据工作台
- 辅助能力（最多两项）：

## 9. 动效与媒体

- 0—120ms：
- 120—360ms：
- 360—800ms：
- 循环动效存在理由：
- 图片比例与 `object-fit`：
- `prefers-reduced-motion` 与静态降级：

## 10. 响应式与安全区

| 实际内容容器宽度示例（按任务可替换） | 最小可读宽度与列数 | 导航 | 主操作 | 内容重排 |
| --- | --- | --- | --- | --- |
| 约 390 | 任务单列为起点 |  |  |  |
| 约 768 | 依卡片/表格最小宽度选择 |  |  |  |
| 约 1440 | 满宽工作区与有效数据列 |  |  |  |

## 11. 可访问性、性能与降级

- 键盘顺序与可见焦点：
- 正文、状态与交互对比度：
- 触控目标：移动端不小于 44px
- 首屏资源预算：
- 网络失败、媒体失败与离线策略：
- 骨架屏、空态、错误态与恢复路径：

## 12. 应当与禁止

### 应当

-

### 禁止

-

## 有意省略

| 规则 | 省略理由 | 替代方案 |
| --- | --- | --- |
|  |  |  |

## 验收清单

- [ ] 机器块能解析，核心章节顺序正确，无重复或近似拼写章节。
- [ ] 所有 `{路径}` 引用存在且无循环；无未说明的孤立 token。
- [ ] 首屏在 3 秒内说清产品、对象和主操作。
- [ ] 默认、加载、空、错误、禁用、权限、成功状态可验证。
- [ ] 记录真实 clientWidth/clientHeight，而非只记录请求 viewport；常见/宽桌面及窄宿主容器无额外居中空带、非预期横向滚动、遮挡或错位；支持移动端时另测约 390px。
- [ ] 已记录根与宿主矩形、page padding、标题/KPI 高度、正文字号与行高；没有用整体缩放或隐藏溢出伪装紧凑。
- [ ] 每个路由均有首屏、筛选/明细、加载/空/错误状态的验收结果，非仅首页；125%/200% 缩放可完成主要任务。
- [ ] 明亮、暗黑主题均有足够对比度。
- [ ] 所有可点击元素有 hover、focus、pressed 和真实结果。
- [ ] 动效尊重 `prefers-reduced-motion`。
- [ ] 契约差异与实现差异同时评审，没有意外删除或语义漂移。
- [ ] 所有图片、字体、模型和代码资产来源合法且可离线构建。
