const casePath = 'https://file.microi.net/itdos/docs/cases/2026-11-23/202611/'

const original = (fileName, objectName, alt, width, height, bytes, sha256) => ({
  fileName, url: casePath + objectName, alt, width, height, bytes, sha256, mimeType: 'image/png',
})

export const monthlyOvertime = original(
  'monthly-overtime.png', 'monthly-overtime-01M83T6S5YA6T1Y94VTG4YDTRZ.png',
  '月度加班录入微应用 · 加班日历、日期模板、员工查询与录入', 3494, 2094, 544384,
  '38f5178f0cda3dd4c3e9bb67730098c0122241d9ab1399a1912c586a5845089c',
)

export const salesOrders = original(
  'sales-orders.png', 'sales-orders-01M83T755YN5Y3V1KSF0V00ZKX.png',
  '销售订单 · 业务关闭、主单关闭与出库进度', 2880, 1600, 660206,
  'e1c07762529555142b0c789545df5e9c4d3cf7b3b9de366bc1f529a4f890c7a8',
)

export const shortDramaOriginals = [
  original('short-drama-canvas.png', 'short-drama-canvas-01M83T7J9J6BA5835DTJYKNJ94.png',
    '分镜画布 · 角色参考、镜头、视频节点与导演对话', 3828, 1962, 1528431,
    '32a030be975f75bca7a8dd25173ae9116adbfafa10cf1afb8fd95e7b99f3af3a'),
  original('short-drama-work.png', 'short-drama-work-01M83T7ZC1TF7W1M4JHRG3GVHF.png',
    '作品详情 · 成片播放、字幕与历史工作流', 3828, 1962, 4819104,
    '25e3b3c907d966fab7ba02fe04239f5a4eca030be8860c99a041aa6373852a5c'),
  original('short-drama-portal.png', 'short-drama-portal-01M83T8EM1GAWKX04H8HV3F393.png',
    '创作门户 · 新建画布、创作工具与公开作品', 3828, 1962, 2846769,
    '26f898b5f46b2df2197f87f05c84c079deb5ad385ec6dd62a196eecff1d3a832'),
  original('short-drama-operations.png', 'short-drama-operations-01M83T8VBDKAK6Y64PPCW12T2P.png',
    '运营后台 · 创作总览、统一队列与算力监控', 3828, 1962, 485733,
    '442fdbbd8c6615722cdc850d71098ee352c3bbb276bdf93a04be9251ba2fdf48'),
]
