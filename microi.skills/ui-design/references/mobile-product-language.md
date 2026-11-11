# 移动产品设计语言与可执行视觉门禁

图片、图集与鼠标增强效果同时执行 [媒体比例、响应式与指针效果门禁](media-geometry-and-pointer.md)。手机检查扩至实际 320/360/390/430 CSS px、平板及手机横屏，并核对媒体等比绘制、主体裁切、安全区、导航和表单键盘可达性；桌面无溢出或截图文件存在不能替代这些验收。

适用于 UniApp、H5、App 与小程序的整站设计和重设计。先固定业务路由、权限、状态与交互，再改视觉；参考页只提供设计依据，不授权复制品牌、照片、业务秘密或外部脚本。

## 先选择产品表达，避免把后台密度套给手机

在 `MCI-DESIGN.md` 同时写清用户任务、主情绪、产品对象、视觉表达强度、动效强度和信息密度。消费会员、生活商城与品牌服务允许更鲜明的构图、具有识别度的产品插画、适度圆角及层次；频繁录入和金融确认保持稳定清楚。用户已明确要求表现性设计时，不得用“默认紧凑”把所有页面降成同色白卡。

- 一套产品使用一套语义 token、控件、图标与状态语言；页面按首页、发现/商城、资产、会员、表单、记录、聊天等任务形成不同构图，而非同一张卡片模板重复。
- 首屏以真实产品对象或核心任务建立识别：业务对象插画、可靠媒体、身份资产或搜索分类。装饰不能伪造优惠、销量、实时状态或经营成果。
- 字体建立可辨认的标题、正文、辅助与金额层级。手机正文通常 14–16px；辅助文字不承担主任务。金额使用等宽数字，单位弱一级；同一行不混入不必要的标签和英文眉题。
- 通过色调、版面与有限材质区分品牌首屏、功能入口、商品、资产和表单。保留空/错/无权/禁用/成功状态与焦点，不用渐变和阴影掩盖结构不足。
- 系统原生控件的交互惯例与返回行为优先；原生导航、触控及安全区原则可吸收，SwiftUI/Compose/React Native 示例不能直接粘贴到 UniApp。

## 参考图要转译为构图，不只提取配色

用户给出有个性的参考时，先识别主对象占比、标题/正文尺度、图像裁切、色块的语义、留白节奏和主要动作位置，再对应到本业务。人物服务图可启发身份与行动关系，时间表可启发状态轨道；行业照片、名称、数据和交易步骤不能无条件移植。明确哪些是用户审美偏好、哪些只是参考图所属行业。

在 `MCI-DESIGN.md` 记录项目设计签名及页面族构图表，按 [项目设计签名与场景配方](design-pattern-library.md#项目设计签名与场景配方) 落地。首页、目录、券包、记录、资料与聊天应共享视觉语法，同时围绕各自任务形成不同阅读顺序；不能47条路由都套同一标题、图标和白卡列表后宣称整站重设计。

- 先用主对象和关键任务建立记忆点；可以是有来源的场景图、票券/通行证、资产刻度、服务时间轨道或编辑式内容组合。不是每一页都需要大 Hero、英文眉题、照片或多色背景。
- 一个主表面与次表面通过面积、色调、排版或材质产生主次，避免每项内容大小相同、白底相同、阴影相同。可比较的同类记录仍保持稳定几何，不能随机排布破坏扫读。
- 参考里的大标题与留白只有在主任务仍可触达、中文换行稳定时才成立。中文正文/数字/标签分别定义角色，不使用全部加粗或所有字号相近来假装层次。
- 浮动底部导航可作为一种有业务依据的结构选择，保留文字、图标、选中态、焦点及所有原入口。正文只预留一次导航实测总高度与偏移，弹层/键盘/横屏时检查遮挡；无需中央主动作时不为了造型增加加号。
- 动效沿用户动作和业务对象建立连续性；入场结束后页面仍应有清楚节奏。图片和插画不能只证明“有图”，应核对来源、主体裁切、真实加载与失败态；通用图形不能冒充不存在的商品实拍。

## 图标、Tab 与排序控件必须量测

图标加文字统一使用独立节点和 `inline-flex/flex`：`align-items:center; justify-content:center; gap:6px~10px`。图标设置稳定宽高和 `flex-shrink:0`；标签给明确行高。禁止把 `⌄/∨/→` 紧贴业务文案充当唯一图标，禁止靠空格或单个 `padding-top` 修正所有平台。

Tab/分段项必须显式设置 `box-sizing:border-box`、触控高度和上下左右居中；不能只增加 `min-height`，保留旧 padding 后就称修复。选择态不能改变边框总厚度、文字基线或触控矩形。滚动分类保留水平可达性，手机不显示桌面风格粗滚动条；不得用 `overflow:hidden` 隐藏无法触达的分类。

实际 H5 几何断言至少包括：

| 对象 | 可重复检查 |
|---|---|
| 图标与文字 | 中心线偏差通常不超过 2 CSS px，真实间距不小于 6px；长文案不推走图标 |
| 选择/未选择 Tab | 文字行框相对背景上下余量相称，中心偏差通常不超过 2px；触控区至少 44×44px |
| 分类与排序 | 分类首末项可达，排序触摸区无遮挡，切换实际影响服务端请求及结果 |
| 全页面 | 375/390/430px 与相关横屏，无页面级横向溢出、孤字标题、重叠和底栏遮挡 |

数值为常规基线；字体光学校正例外必须有真实截图和理由，不能把所有偏差都解释为字体问题。

## 动效必须被看到，也必须可停

- 提交/选择/展开/返回用短反馈说明状态变化；页面入场可用一次 300–450ms 的小位移与透明度。先渲染内容，不等待整段入场才能操作。
- 用户要求有动效的消费产品，除骨架外至少实现一个与产品对象有关、幅度有限的停留动效；例如连接对象轻浮动。无需在每张卡片上循环，不让正在输入的表单持续跳动。
- 只动画 `transform/opacity`；不循环改变尺寸、边距、阴影或大面积模糊。隐藏页面、微服务 `afterhidden` 与原生 `onHide` 暂停，恢复不叠加计时器。`prefers-reduced-motion` 和用户 reduced 偏好同时有效。
- 自动化读取实际动画/计算样式，在两个时间点确认位移或透明度发生变化，再检查暂停及 reduced 时静止。源码存在 `@keyframes`、只有 loading 动起来或截图文件存在，均不足以证明动效验收。

## 桌面手机预览与宿主嵌入要保持同一构图

呈现目的与是否嵌入是两个维度：声明 `mobile-preview` 或 `workspace`，禁止把 `embedded=true` 等同于“内容拉满桌面”。移动产品预览的外画布填满宿主，内屏仍保持设计手机宽度、移动排版与底栏；真正业务工作台才使用满宽布局。

独立与原菜单入口在同一实际 CSS 视口比较内屏宽高、首屏分区、字体、内容、底栏和滚动所有者。使用宿主可用尺寸，不用浏览器外窗减固定常数；iframe 沙箱不能依赖独立 HTML 的 body 规则。覆盖同名原菜单点击、刷新和来回切换，保留 Id/URL/权限。

记录请求 viewport、实际 `innerWidth/innerHeight/devicePixelRatio`；宿主 DPI 或浏览器缩放可能使请求值与 CSS 像素不同。以实测矩形验收，不能拿 170px 的页面截图冒充 390px 手机。

## 视觉通过与功能通过分别判定

按全部路由登记共享壳与页面模式；每类至少检查真实长数据、空态和错误。主要 Tab、详情、表单、资产、设置、聊天覆盖亮/暗及非默认主色；逐页截图后列出并修正最明显的问题。截图必须匹配当前页面标题/身份、等待加载骨架消失、真实内容和媒体出现以及入场动画结束，不能把骨架或半透明入场帧计为已验。业务测试、对比度、几何检查与人工视觉批判共同构成门禁；“无 JS 错误”不能替代设计质量。

对明显重设计，在相同视口与内容下保存前后对比，说明主要对象、阅读顺序和不同页面族如何变化。临时忽略品牌色后仍只有同样的卡片墙，说明只是换肤；几何检查通过而构图仍同质时继续记录视觉缺口，不用更多自动化数量关闭它。可运行的原创场景见 [模式实验室](../assets/pattern-showcase/index.html#expressive)。

## 方法来源与适用边界

2026-11-09 检索 GitHub 与 Gitee。下表为本次核验的设计相关仓库按 GitHub 仓库 star 排序的前五，并非全球完整排名或单个移动 Skill 的 star。Gitee 命中主要为镜像/分支，不把 fork 与原仓 star 相加；技术栈专属内容只吸收可迁移的设计方法。此文为结合吾码容器、UniApp 和真实交付缺陷的原创规则，不分发外部 Skill 正文、命令、资产或默认技术栈。

| 原始仓库 | 核验 star | 吸收的方法与边界 |
|---|---:|---|
| [Anthropic frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) | 190079 | 围绕真实产品建立明确视觉意图，渲染后批判；该子 Skill 相邻许可 Apache-2.0 |
| [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | 147127 | 触控、状态、响应式与设计系统检查；MIT，不执行其外部安装命令 |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill) | 112256 | 构图、层级及可见交互反馈；MIT，主要针对 Web，不能冒称 UniApp 原生组件能力 |
| [Impeccable](https://github.com/pbakaus/impeccable) | 106507 | 按页面任务选择表达强度、保留业务事实、实际尺寸批判；Apache-2.0 |
| [wshobson UI Design](https://github.com/wshobson/agents/tree/main/plugins/ui-design/skills) | 42343 | iOS/Android 的层次、主题与适应式布局；MIT，保留吾码自身栈与权限 |

补充核验 [Expo design-system/native-ui](https://github.com/expo/skills)（4098 star、MIT）的单一 token 事实源与平台原生惯例；它是移动专项补充，不因名次较低而遗漏。Gitee 可核对 [UI UX Pro Max 镜像](https://gitee.com/llm_4/ui-ux-pro-max-skill)。star 是当次查询快照，不能证明 Skill 必然产出好设计；仍以本页可执行门禁判断结果。

### 2026-11-10 的场景与源码补充

研究按“页面任务 → 视觉方法 → 实际可运行示例 → 许可、维护和端适配”筛选，不把高星当作安装建议。下表是原创规则的研究来源；没有把第三方组件、截图、照片或脚本加入吾码分发。代码许可、示例资产许可和维护状态分别核对，聚合组件库的总许可不能覆盖每个上游。

| 原始来源 | 可迁移的方法 | 使用边界 |
|---|---|---|
| [Magic UI BentoGrid](https://github.com/magicuidesign/magicui/blob/main/apps/www/registry/magicui/bento-grid.tsx) 与 Dock | 背景媒体、内容与 CTA 分层；格子跨列有大小语义；触屏动作常显 | MIT正文已核；React/Tailwind实现不直接移入uni-app，hover只能增强不能承载唯一动作 |
| [Motion Primitives](https://github.com/ibelick/motion-primitives) 的 animated-background、transition-panel | 选中项与背景分开，内容切换保持方向和上下文 | API标记MIT但本轮未找到根许可正文，仅归纳方法，不分发源码 |
| [ColorUI](https://github.com/weilanwl/coloruicss) 与 [Gitee uv-ui](https://gitee.com/climblee/uv-ui) | 原生移动目录、卡片/时间线及固定导航等高占位、安全区 | MIT正文已核；旧语法、示例照片、营销数值不继承；底栏高度、gap与安全区按自己的容器实测 |
| [TDesign UniApp](https://github.com/Tencent/tdesign-miniprogram/tree/develop/packages/uniapp-components) | 圆形/标签导航、图标可访问名称、触控基础 | MIT已核；只是控件基础，不能代替产品构图，也不因可用图标就默认去掉导航文字 |
| [Flutter Responsive Admin](https://github.com/abuanwar072/Flutter-Responsive-Admin-Panel-or-Dashboard) 与 [Tremor](https://github.com/tremorlabs/tremor) | 主工作区与辅助分析分工，移动侧区归入正常信息流，图表数据/图例/尺度各有职责 | 前者MIT、后者Apache-2.0正文已核且部分组件另有MIT说明；只迁移结构和语义，不复用演示统计或把Flutter改成Vue语法 |
| [Cult UI](https://github.com/nolly-studio/cult-ui) 与 [Kokonut UI](https://github.com/kokonut-labs/kokonutui) | 浮动区域保留触发位置，模块尺寸编码内容层级，动效可减弱 | MIT正文已核；只研究免费公开源码，不复制付费图片/区块，拖动仍要有键盘替代 |
| [Vue Bits](https://github.com/DavidHDev/vue-bits) / [React Bits](https://github.com/DavidHDev/react-bits)、[Vaul](https://github.com/emilkowalski/vaul)、[Flutter商城示例](https://github.com/abuanwar072/E-commerce-Complete-Flutter-UI) | 表现性媒介、抽屉边界与多章节构图可供批判性比较 | Bits为MIT+Commons Clause，组件/模板/移植再分发受限；Vaul许可MIT但明确未维护；商城未发现LICENSE。这些不是吾码公共组件的拷贝源或默认依赖 |

公众号或作品展示不可访问时，只依据已提供并实际看到的截图讨论构图，不声称读完文章；设计者署名不代表素材授权。每次新研究保留实际查询日期、URL与许可事实，失效链接和未取得的正文如实标注，不能编造全量阅读或“全球前五”。
