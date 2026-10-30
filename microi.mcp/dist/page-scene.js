export const pageSceneNodeTypes = ['block', 'grid', 'flex', 'text', 'icon', 'image', 'link', 'button', 'badge', 'metric', 'progress', 'chart', 'table', 'sparkline', 'divider'];
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
const isDataPath = (value) => typeof value === 'string' && /^\$?[\w]+(?:\.[\w]+)*$/.test(value) && !value.split('.').some(key => ['__proto__', 'constructor', 'prototype'].includes(key));
/** 原生场景只保存白名单节点和数据路径，不将任意 HTML/脚本误报为界面引擎能力。 */
export function validatePageScene(value, path = 'scene') {
    const errors = [];
    let count = 0;
    const visit = (value, path, depth) => {
        if (++count > 5000) {
            if (count === 5001)
                errors.push(`${path}: scene exceeds 5000 design nodes.`);
            return;
        }
        if (depth > 24) {
            errors.push(`${path}: scene depth exceeds 24.`);
            return;
        }
        const node = record(value);
        if (!pageSceneNodeTypes.includes(String(node.type)))
            errors.push(`${path}.type must be a native scene node type.`);
        for (const key of Object.keys(node))
            if (/^(?:html|innerHTML|outerHTML|script|events|on[A-Z].*|__proto__|constructor|prototype)$/.test(key))
                errors.push(`${path}.${key}: executable or prototype fields are not supported.`);
        if (node.repeat !== undefined && node.repeat !== '' && !isDataPath(node.repeat))
            errors.push(`${path}.repeat must be a safe data path.`);
        if (node.repeatKey !== undefined && node.repeatKey !== '' && !isDataPath(node.repeatKey))
            errors.push(`${path}.repeatKey must be a safe item identity path.`);
        if (node.responsiveReference !== undefined && !['content', 'scrollport'].includes(String(node.responsiveReference)))
            errors.push(`${path}.responsiveReference only supports content or scrollport.`);
        if (node.action !== undefined && !['refresh', 'fullscreen', ''].includes(String(node.action)))
            errors.push(`${path}.action only supports refresh or fullscreen.`);
        if (node.children !== undefined && !Array.isArray(node.children))
            errors.push(`${path}.children must be an array.`);
        if (Array.isArray(node.children))
            node.children.forEach((child, index) => visit(child, `${path}.children[${index}]`, depth + 1));
        for (const styleKey of ['style', 'darkStyle', 'tabletStyle', 'mobileStyle']) {
            for (const [key, val] of Object.entries(record(node[styleKey])))
                if (typeof val === 'string' && /url\s*\(|expression\s*\(|javascript:|@import|[<>;]/i.test(val))
                    errors.push(`${path}.${styleKey}.${key}: URL or executable CSS is not supported; use an image node for media.`);
        }
    };
    visit(value, path, 0);
    return errors;
}
export function buildScenePage(scene, dataApi = '', themeMode = 'system') {
    const page = {
        formConfig: { themeMode, density: 'comfortable', gutter: 0, mask: false, drag: false, hover: false, shadow: false, link: true, watermark: false, autoRefresh: 0, dynamicStyle: { padding: '0px' } },
        wrapperList: [{ type: 'pannel', label: '原生场景', wrapperOption: { number: 10001, span: 24, heightMode: 'content', surface: 'transparent', margin: '0px', dynamicStyle: { padding: '0px' }, titleOption: { hidden: true, title: '', dynamicStyle: {}, moreOption: { hidden: true, refresh: '0', datetime: '0', dynamicStyle: {} } } }, widgetList: [{ type: 'scene', label: '原生视觉场景', category: 0, widgetOption: { number: 20001, wrapperNumber: 10001, span: 24, height: 0, dynamicStyle: { padding: '0px' } }, widgetParams: [{ sort: 0, label: '数据来源', type: 'textarea', value: dataApi, typeOptions: { dataJson: {} } }, { sort: 1, label: '场景布局与样式', type: 'scene', value: scene }] }] }],
    };
    const wrappers = page.wrapperList;
    const widgets = wrappers[0].widgetList;
    // 保存工具可以先于客户 PC 升级，保留现有组件能显示的升级说明，避免旧端得到空白页。
    widgets.unshift({ type: 'html', label: '原生场景兼容提示', category: 0, widgetOption: { number: 20000, wrapperNumber: 10001, span: 24, height: 100, fallbackFor: ['scene'], dynamicStyle: { padding: '0px' } }, widgetParams: [{ sort: 0, label: '兼容提示', type: 'textarea', value: '', typeOptions: { dataJson: {}, dataHtml: '<section role="status" style="padding:20px;color:var(--el-text-color-primary);background:var(--el-bg-color);border:1px solid var(--el-border-color);border-radius:12px"><h2 style="font-size:18px;margin:0 0 8px">此页面需要升级吾码 PC 前端</h2><p style="margin:0">请更新至支持原生视觉场景 scene 组件的 PC 前端后重新打开。页面设计和业务数据仍保留。</p></section>' } }] });
    return page;
}
//# sourceMappingURL=page-scene.js.map