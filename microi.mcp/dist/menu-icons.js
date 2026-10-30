/** 只使用主前端已注册的 Element Plus 图标；未知业务按名称稳定分散，重跑不换图标。 */
const semanticIcons = [
    [/客户|会员|用户|联系人|customer|member/i, 'UserFilled'], [/产品|商品|product|goods/i, 'Goods'],
    [/合同|contract/i, 'DocumentChecked'], [/回款|付款|余额|wallet|payment/i, 'Wallet'],
    [/报价|价格|quote|price/i, 'PriceTag'], [/订单|order/i, 'Tickets'],
    [/商机|机会|opportunity/i, 'Opportunity'], [/跟进|沟通|follow|chat/i, 'ChatDotRound'],
    [/地图|位置|map|location/i, 'MapLocation'], [/培训|课程|学习|school|course/i, 'Reading'],
    [/知识|文档|knowledge|document/i, 'Collection'], [/项目|交付|project|delivery/i, 'Flag'],
    [/活动|日程|预约|calendar|schedule/i, 'Calendar'], [/社区|企业|组织|community|company/i, 'OfficeBuilding'],
    [/机房|服务器|算力|server|compute/i, 'Cpu'], [/安全|权限|security|permission/i, 'Lock'],
    [/仓|库存|warehouse|stock/i, 'Box'], [/统计|看板|运营|报表|dashboard|report/i, 'DataAnalysis'],
    [/案例|场景|gallery|case/i, 'Picture'], [/设置|配置|setting|config/i, 'Setting'],
];
const fallbackIcons = ['Grid', 'Compass', 'Briefcase', 'Connection', 'Monitor', 'Management', 'Memo',
    'Guide', 'Star', 'FolderOpened', 'PieChart', 'DataLine', 'Bell', 'List', 'Aim', 'SetUp'];
function safeClass(value) {
    const text = String(value || '').trim();
    return text.length <= 160 && /^[A-Za-z][A-Za-z0-9_-]*(?: [A-Za-z][A-Za-z0-9_-]*)*$/.test(text) ? text : '';
}
export function resolveMenuIconClass(name, iconClass, legacyIcon) {
    const explicit = safeClass(iconClass);
    if (String(iconClass || '').trim() && !explicit)
        throw new Error('iconClass 必须是图标组件名或兼容 CSS 类，不能是 URL、HTML 或脚本。');
    if (explicit)
        return explicit;
    // 老工具把 CSS 图标放在 icon；图片 URL/附件 JSON 继续保留于独立的 Icon 字段。
    const legacy = safeClass(legacyIcon);
    if (legacy)
        return legacy;
    const semantic = semanticIcons.find(([pattern]) => pattern.test(name));
    if (semantic)
        return semantic[1];
    let hash = 2166136261;
    const input = String(name || 'menu');
    for (let i = 0; i < input.length; i++)
        hash = Math.imul(hash ^ input.charCodeAt(i), 16777619) >>> 0;
    return fallbackIcons[hash % fallbackIcons.length];
}
//# sourceMappingURL=menu-icons.js.map