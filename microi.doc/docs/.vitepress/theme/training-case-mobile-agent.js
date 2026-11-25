const base = 'https://file.microi.net/itdos/docs/cases/2026-11-25/202611/'

const original = (fileName, objectName, alt, bytes, sha256) => ({
  fileName, url: base + objectName, alt, bytes, sha256,
  mimeType: fileName.endsWith('.png') ? 'image/png' : 'image/jpeg',
})

export const agentOriginals = [
  original('business-relationships.png', 'business-relationships-01M88YFJWF444ATX4W2WXWDFTB.png', '本体工程 · 业务关系星图', 2793091, '4806cac735583c770e5d50e6c7258c1846631481c67f5d24d0921b88ab853252'),
  original('data-lineage.png', 'data-lineage-01M88YFK3SMQ5EJM87HDMDYPD3.png', '本体工程 · 数据血缘与来源证据', 760230, '32bfd9179bbd11bc75d9cd5f6f9fe9f3f274a1e98a6b3bc9cdd1ebc98df2a259'),
  original('agent-mobile-assistant.png', 'agent-mobile-assistant-01M88YFKKAHR2PZ8DZFCQFY6GD.png', '移动 AI 助手 · 模型通道与权限范围', 895158, '18ec2434ab4bc7f714f954cd9e19336841b34f43dcd32c84d109fa410b3fc072'),
  original('sales-activity-breakdown.jpg', 'sales-activity-breakdown-01M88YGR38KWG2HR5TRC9MNNXJ.jpg', 'AI经营分析 · 销售活跃度和跟进质量', 141222, '053cbe0862dddba44b77ed9bb2e0bca31d751058e39650a894318b9ae3b477a5'),
  original('customer-activity-analysis.jpg', 'customer-activity-analysis-01M88YGRSKF9BGZQAEETF7YSN3.jpg', 'AI经营分析 · 客户跟进与关键人触达', 121044, '49416b9bee3db9664fd124c1222583a1ffb7d1c07a887f6cf486d2e049b6dde6'),
  original('monthly-business-analysis.jpg', 'monthly-business-analysis-01M88YGS4ZMARH582PSCB9GZ32.jpg', 'AI助手 · 本月经营数据概览', 121546, '7d258adf58357d6fdc4f5602aff06d590461100f7460b265ff157f9f047510aa'),
]

export const mobileOriginals = [
  original('mobile-workspace.png', 'mobile-workspace-01M88YHZPXBBXB2TZZBEPA6865.png', 'PC 移动适配 · 手机工作台', 1736253, '990247667a981e749fbcdda37f614ddc0a71c675c9488b5a4891e7994975b02b'),
  original('mobile-scan.png', 'mobile-scan-01M88YJ0NASVH8R2G549CTX2SP.png', '现场快捷报工 · 扫码与拍照识别', 1036555, 'e3a3e5acb4266aa869d7df8a2fab8d5c3a1386af0be39f8207c9bea4894b6b9a'),
  original('mobile-printer.png', 'mobile-printer-01M88YJ08XGASFPJNMDXB0PN0T.png', '报工箱码 · 蓝牙设备连接', 701240, '1d30f9daf252c6ea5275d5731527b51fd83b8dba4c86f435f5b281d41bd34a8c'),
  original('mobile-label.png', 'mobile-label-01M88YJX2NRWGEC7ZS0QWM87DN.png', '生产托码 · 移动端标签规格选择', 966638, '56f46caa7476abf86860a4771ee471e3ecac79af6dcfd35299bd89495344b615'),
  original('mobile-customer.jpg', 'mobile-customer-01M88YJWXNC663ZFNDA6EZK3R9.jpg', '小程序 CRM · 客户详情与合同金额', 855261, '9fab26825a48d08a0697cfae28aa5f7df5dd169068e039511ba4deb89dcfb823'),
  original('mobile-crm.jpg', 'mobile-crm-01M88YJWXR4FTS3VC2B3T0PBAE.jpg', '小程序 CRM · 客户管理和经营统计', 893504, '3601bcd4311ac7267c2148871334d2c6c00a381813cc53f4fdf71b288f775c6a'),
  original('mobile-order.jpg', 'mobile-order-01M88YKQNWKW7BZQY3CCZNVZMW.jpg', '小程序 CRM · 客户订单和合同状态', 871628, '0abd082cbdf20bc497c810733221aa2c199316cc953bcfd42f9f9447de0e448b'),
  original('flutter-ios-workspace.png', 'flutter-ios-workspace-01M88YKQGWV92GWEK8RF0DY7Y2.png', 'Flutter · iOS 模拟器中的吾码 CRM 工作台', 538427, '6c705d53dd2c9ff984b183c17d02719dfe143e5a3a37579eeca3f302fc3568c3'),
]
