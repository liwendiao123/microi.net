# 紧凑看板设计与渐进加载

适用于经营看板、业务分析和实时监控总览。视觉尺寸以[数据工作台密度规范](data-workspace-density.md)和实际宿主可用区域为基准。下面的比例、时长和页面构成是吾码起始配方，按数据、岗位与输入方式调整。

## 从案例吸收哪些设计

- 浅色案例的一帧可与 **Orbix Studio 的 Sociafy** 核对。原作以四个可比较的 KPI 建立阅读起点，再用趋势、受众结构、情感分布、明细和时间热力图回答不同问题。画面实际也把色彩用于少量交互和图例。吾码采用“中性表面占主导、按语义分配强调色”的做法。17 屏视频中其余作品的归属及整套开源源码未核实。原作者展示页列出 Figma 和 Jitter，可公开查看作品与配色。 [Dribbble 原作](https://dribbble.com/shots/27260587-Sociafy-Social-Media-Analytics-SaaS-Dashboard) · [Contra 项目](https://contra.com/p/qML6osBs-sociafy-or-social-media-analytics)
- 金融案例可见 Ilias、Kestrel 和断线提示，画面在连接中断时仍保留报表，并标识上次数据时间和重试入口。Ilias Miah 团队的 **Kestrel** 商品页列有 loading、connection lost 等状态，提供包含 41 个桌面界面的付费 Figma 套件，条款限制转售及以模板或 UI Kit 形式共享。原 X 帖及视频完整时序未核实，后文的加载节奏属于吾码实现建议。 [Kestrel 商品与许可](https://iliasconfidency.gumroad.com/l/kestrel-crypto-ui) · [作者的看板设计原则](https://beconfidency.agency/insights/saas-dashboard-design-principles)
- 可选外部参考各有定位。Google Stitch `design-md`（仓库 Apache-2.0）适合学习如何把跨屏规则写成 AI 能复用的契约，吾码继续使用 `MCI-DESIGN.md`。Vue Vben Admin（MIT）适合研究 Vue 后台组织。Carbon 的 Loading 指南适合研究等形骨架和渐进加载。这里仅吸收设计方法，交付使用吾码组件、语义 token 和自有内容。 [Stitch Skills](https://github.com/google-labs-code/stitch-skills) · [Vue Vben Admin](https://github.com/vbenjs/vue-vben-admin) · [Carbon Loading](https://www.carbondesignsystem.com/building-blocks/core/patterns/loading)

## 先给每个区块分配任务

| 区块 | 用户要回答的问题 | 交付总览示例 |
| --- | --- | --- |
| 标题与筛选 | 现在看到哪个团队、时间段和数据版本？ | 一行标题/更新时间，右侧周期和团队筛选，空间不足时换行 |
| KPI | 整体正常吗，哪里需要处理？ | 订单数、准时率、延期数。一个主指标，变化值写清比较基期 |
| 主分析和处置 | 问题何时发生，下一步做什么？ | 左侧一条交付趋势，右侧延期队列，队列项可打开授权明细 |
| 明细 | 哪些记录形成这个数字？ | 用同口径筛选进入明细，列包括单号、承诺时间、状态和负责人 |

- 同项目各路由共享标题基线、页边距、卡间距、圆角和数字对齐规则。变化来自区块宽度、数量、类型和顺序。在 `MCI-DESIGN.md` 的布局、页面模式及组件状态中记录这一约定。局部看板可先用上表确定布局，无需新增项目级契约文件。
- 默认使用一层中性画布和一层较清晰的数据表面。静态卡片可选极浅单层阴影或弱中性边界，输入、焦点和可交互边界保留可见反馈。圆角跟随宿主形态，暗色可用明度差与细边代替浅色投影。
- 保留可识别的主操作与键盘焦点。数据层通常选一个突出系列、一到两个低饱和对照系列，状态用文字加语义色。趋势用有明确时间轴的线图，排序比较优先条形或表格，构成图仅在占比是实际问题时出现。长数值、单位、负数、比较基期和更新时间必须读得清楚。
- 桌面可从 12 列开始，KPI 同行等宽，主分析/队列按 8/4 分栏，明细满宽。少量指标可并成摘要条，无数据来源或没有决策用途的区块从布局删除。把省下的空间留给真实内容、可读的图例和操作。

## 微服务与界面引擎落地

**Vue 微服务**使用 `MciFilterBar`、`MciMetricCard`、`MciSkeleton`、`MciDataState` 或同契约的项目组件。嵌入态沿用宿主主题和密度，将布局限制在当前 AppKey 根下。区块级封装共用几何，下面的 CSS 可放入 Vue `<style scoped>`。根元素使用 `mci-dashboard`，内部网格用 `mci-dashboard__grid`，KPI 行使用紧凑指标组，主趋势和处理队列用对应网格类，标题栏与明细使用 `mci-dashboard__full`。

```css
.mci-dashboard {
  container-type: inline-size;
  min-width: 0;
  box-sizing: border-box;
  width: 100%;
  max-width: none;
  padding: var(--mci-dashboard-padding, 16px);
  background: var(--mci-bg-page);
  color: var(--mci-text-primary);
}
.mci-dashboard__grid,
.mci-dashboard__metrics {
  display: grid;
  gap: var(--mci-dashboard-gap, 12px);
}
.mci-dashboard__grid { grid-template-columns: repeat(12, minmax(0, 1fr)); }
.mci-dashboard__grid > *,
.mci-dashboard__metrics > * { min-width: 0; }
.mci-dashboard__full,
.mci-dashboard__metrics { grid-column: 1 / -1; }
.mci-dashboard__metrics { grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); }
.mci-dashboard__trend { grid-column: span 8; }
.mci-dashboard__queue { grid-column: span 4; }
@container (max-width: 900px) {
  .mci-dashboard__trend,
  .mci-dashboard__queue { grid-column: 1 / -1; }
}
```

**界面引擎**从现有 [紧凑报表示例](../../page-engine/examples/compact-dashboard.json) 复制页面结构。4 个 KPI 用 `pannel` 各 `span:6`，3 个用 `span:8`，趋势与队列使用 `16/8`，明细 `24`。同级卡片使用统一间距，`formConfig.themeMode="system"`、`density="compact"`、`wrapperOption.heightMode="content"`。主题用平台 `--el-*` 变量。需要调整嵌套网格、布局断点或图形几何时，验证目标版本的原生 `scene` 的 `grid/metric/chart/table`、`responsive` 和数据绑定。用 `microi_build_page_design` 和 `microi_validate_page_design` 检查原生配置，经授权后保存并从原菜单回读和验证。独立区块状态机、离线快照或业务动作超出当前声明式能力时，改用微服务承载。

## 加载、刷新和断线

先确认趋势、队列、明细是否能独立返回。可并行的分区按真实结果就绪即展示。依赖同一结果的计数和图表随该结果一起更新，避免临时混用不同筛选周期。只有非首屏次要内容考虑按可见性加载。用真实请求驱动状态，快速返回直接显示内容，慢请求才显示持续骨架。

| 状态 | 内容区行为 | 用户反馈 |
| --- | --- | --- |
| 首次加载 | 标题和可用筛选先显示，KPI、主图、表头和单行轮廓按最终几何占位 | 区域 `aria-busy`，骨架 `aria-hidden`，不展示虚构数字或进度 |
| 部分完成 | 已完成的区域可以阅读和操作，慢区块保持原位 | 只有未完成的区块继续加载 |
| 同筛选刷新 | 保留已有值、筛选、滚动和焦点 | 局部标注“正在刷新”，新值到齐后原位替换 |
| 筛选改变 | 新请求使用新筛选口径，淘汰旧请求回包 | 新范围未就绪时显示局部占位。若保留对照值，明确标注此前范围 |
| 局部失败/断线 | 有同租户、用户、授权范围及筛选的有效内存快照时保留读数，过期快照标明时间。换账号、换租户或收到失权结果立即清除相关数据 | 显示可理解的失败范围、数据截至时间与重试。需新鲜数据的操作等待服务端核实 |
| 成功但无结果 | 真实零值仍显示 `0`，空集合使用空态 | 提供调整筛选或下一步；首次请求失败使用明确错误态 |

可选择 120–180ms 的局部不透明度过渡，内容一就绪即可读可操作。缓存返回、快速筛选、分页和减少动态效果场景直接替换，`prefers-reduced-motion` 下使用静态骨架。微服务 `afterhidden` 暂停轮询和动画，恢复时按数据新鲜度补抓并测量图表尺寸。重试针对读取或已确认幂等的操作。

## 验收实例

1. 在同一数据口径、实际内容尺寸和主题下对比参考与当前页。至少量测一处宽屏、窄宿主容器和目标移动宽度。浏览器截图保留宿主，检查标题基线、首屏 KPI 到主分析的阅读顺序、正文与图例可读性、卡片底部无多余空脚。
2. 用同一项目的总览与一个详情/次级报表验收共享栅格、表面和色彩语义。覆盖浅、暗、非默认主题色，以及长中文标题、异常值与真实零值。记录最影响阅读或操作的差异，修正后用同条件截图回看。
3. 先让 KPI 成功、趋势延迟、明细失败，再重试明细。已成功区块不消失，慢区块高度稳定，失败处可独立恢复。模拟同口径刷新失败和快速切换筛选，检查更新时间、旧值标记及迟到响应。测试无权限/租户切换和减少动态效果。
4. 核对数据、权限、视觉、原菜单回读四类结果。真实运行页和单独模板预览分别记录，标明实际使用的端和未覆盖状态。
