# 视觉引擎驾驶舱设计契约

## 产品概览与目标用户
面向车间巡检与手机现场观察。首屏任务是看清真实画面、开始或暂停识别、读取六项指标；不是展示宣传数字。

## 视觉性格与情绪目标
主模式：数据工作台。隐喻：夜间发光仪表舱，辅以清晰的工业控制面板。视频居中，HUD 青蓝，异常琥珀/红；独立入口采用全视口深黑蓝指挥舱，不跟随操作系统浅色偏好；嵌入吾码时仍尊重宿主主题与可用边界。

## 颜色
以下机器块是本次新增语义变量的唯一取值来源。`src/pages/monitor-theme.css` 从它生成；嵌入宿主的主按钮继续复用平台 `--vision-primary/--vision-on-primary`；独立入口使用驾驶舱青蓝主色，不改租户主题配置。

```json
{
  "version": 1,
  "mode": "data-workspace",
  "tokens": {
    "shared": {
      "--mci-vision-frame": "#030b15",
      "--mci-vision-frame-raised": "#0b1c2b",
      "--mci-vision-frame-line": "#345b75",
      "--mci-vision-frame-text": "#e7f7ff",
      "--mci-vision-frame-muted": "#a2c1d3",
      "--mci-vision-hud": "#71e6f2",
      "--mci-vision-hud-good": "#9affd9",
      "--mci-vision-hud-warning": "#ffd18a",
      "--mci-vision-hud-danger": "#ffb0bb",
      "--mci-vision-frame-warning": "#392c1b",
      "--mci-vision-frame-danger": "#39202b",
      "--mci-vision-radius-panel": "6px",
      "--mci-vision-radius-control": "5px"
    },
    "light": {
      "--mci-vision-canvas": "#e9f0f7",
      "--mci-vision-panel": "#f8fcff",
      "--mci-vision-soft": "#dde9f3",
      "--mci-vision-line": "#a8bfd2",
      "--mci-vision-ink": "#142c43",
      "--mci-vision-muted": "#4b6379",
      "--mci-vision-accent": "#116a85",
      "--mci-vision-good": "#146750",
      "--mci-vision-warning": "#825008",
      "--mci-vision-warning-surface": "#fff1da",
      "--mci-vision-danger": "#ac293c",
      "--mci-vision-danger-surface": "#fff0f1",
      "--mci-vision-shadow": "#132f4914"
    },
    "dark": {
      "--mci-vision-canvas": "#030912",
      "--mci-vision-panel": "#0b1b2c",
      "--mci-vision-soft": "#12283c",
      "--mci-vision-line": "#385a75",
      "--mci-vision-ink": "#e7f7ff",
      "--mci-vision-muted": "#a5bed2",
      "--mci-vision-accent": "#82e4f3",
      "--mci-vision-good": "#97f3cd",
      "--mci-vision-warning": "#ffd18a",
      "--mci-vision-warning-surface": "#392c1b",
      "--mci-vision-danger": "#ffb0bb",
      "--mci-vision-danger-surface": "#39202b",
      "--mci-vision-shadow": "#00000038"
    }
  }
}
```

## 字体
复用系统中文字体，不下载字体。标题 15–18px，指标 18–36px，正文 12–14px；小屏说明 9–11px，关键操作文字与数字不使用渐变透明字。数字采用 tabular-nums，时间用系统等宽字体。

## 布局与间距
桌面：44px 紧凑舱头、48px 主操作条、全宽大视频舱、底部六列读数与记录入口。手机竖屏：44px 舱头、单行主操作、伸展视频、3×2 读数、44px 底部入口；短横屏视频与 250px 仪表并排。整页以可用视口划分，不靠卡片内容撑高。4/6/8/12/16px 间距体系。

## 层级、材质与形状
三层：独立运行时深黑蓝全屏机身、深色仪器表面、沉浸视频窗。嵌入态的机身/表单保留宿主明暗；独立态统一深色。画面与六项读数在浅色宿主下也形成一体暗色驾驶舱；图片采集和结果分析使用同样的仪器表面，设置和表单继续跟随宿主明暗。结构感由细边界、静态角标、分区编号 01–06、网格和明确留白构成；不使用大面积毛玻璃、模糊光球、彩色包边。圆角仅两种 token，画面角标是独立直线，不绕圆角包边。

## 组件与状态
主动作默认使用租户主题色，hover 加深表面、focus 明确轮廓、pressed 1px 位移、disabled 降对比并保留文案。空态保持取景窗几何；服务探测/上传显示真实处理中；错误保留可读原因。指标未知显示待判断/未配置，成功与告警仅来自既有真实字段，不生成数值。

## 页面模式与信息架构
视频是唯一视觉中心。工位状态、在岗/占用率、手机、安全帽、离岗次数、离岗时长六项可见。拍摄提醒和记录为次级操作。复杂设置与历史明细沿用原流程，镜头切换保留独立图标和 aria-label。

## 动效与媒体
仅 180ms 一次入场和 140ms 按压/状态过渡；无持续动画、扫描光、雷达、Canvas 装饰、随机趋势或背景视频。已有真实视频与跟随采样逻辑不改。

## 响应式与安全区
目标 320×568、390×844、844×390、1440×900，均需明暗实际浏览器验收。主控制触摸区至少 44px，安全区由已有宿主容器和 env 管理，不估计浏览器工具栏。320×568 起主流程保持一屏，独立入口使用 100dvh 与真实安全区；嵌入高度仍使用宿主合同。极小键盘视口以内部单一滚动保留可达性。历史记录、设置和录像列表只在抽屉内滚动，不推高主体。

## 可访问性、性能与降级
普通文字 ≥4.5:1，HUD 与暗底高对比；图片/图标为本地 SVG。支持键盘焦点和 reduced-motion；无 GPU 常驻新任务。CSS/组件测试不能代替截图、真实触控与真机温度验收。

## 应当与禁止
应当让真实画面与异常一眼可见；应当在无模型/无画面时坦诚显示未知；应当保留明暗与小屏一致结构。禁止假准确率、假在线灯、装饰性信号强度、示例人数、自动播放声音与持续高耗电动画。
