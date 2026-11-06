import { createHash } from 'node:crypto';
import catalog from './go-view-catalog.json' with { type: 'json' };
export const goViewCatalog = catalog.components;
const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const goViewHash = (content) => createHash('sha256').update(content).digest('hex');
/** 原生GoView协议，与mic_page.JsonObj完全分离；默认只收声明式数据，不替AI执行SQL/事件代码。 */
export function normalizeGoViewDesign(input) {
    const errors = [], warnings = [];
    let value = input;
    try {
        if (typeof value === 'string')
            value = JSON.parse(value);
        if (object(value) && 'ContentData' in value)
            value = typeof value.ContentData === 'string' ? JSON.parse(value.ContentData) : value.ContentData;
    }
    catch {
        return { ok: false, errors: ['ContentData必须是合法JSON。'], warnings };
    }
    if (!object(value))
        return { ok: false, errors: ['GoView设计必须为JSON对象。'], warnings };
    if (!object(value.editCanvasConfig) || !Array.isArray(value.componentList) || !object(value.requestGlobalConfig))
        return { ok: false, errors: ['需要editCanvasConfig、componentList、requestGlobalConfig；不是PageEngine的formData/widgetList。'], warnings };
    const canvas = value.editCanvasConfig;
    for (const k of ['width', 'height'])
        if (!Number.isFinite(canvas[k]) || canvas[k] < 100 || canvas[k] > 16384)
            errors.push(`editCanvasConfig.${k}须为100–16384的有限像素数。`);
    const seen = new Set();
    let count = 0;
    function walk(list, depth = 0) {
        if (depth > 8) {
            errors.push('分组深度不得超过8。');
            return;
        }
        for (const c of list) {
            count++;
            if (!object(c)) {
                errors.push('组件必须为对象。');
                continue;
            }
            if (typeof c.id !== 'string' || !c.id.trim() || seen.has(c.id))
                errors.push('组件Id不能为空且必须在分组内外全局唯一。');
            else
                seen.add(c.id);
            if (!object(c.attr) || !['x', 'y', 'w', 'h'].every(k => Number.isFinite(c.attr[k])) || c.attr.w <= 0 || c.attr.h <= 0)
                errors.push(`组件${c.id || '?'} attr须包含有限x/y与正数w/h。`);
            if (c.isGroup) {
                if (!Array.isArray(c.groupList))
                    errors.push('分组须含groupList。');
                else
                    walk(c.groupList, depth + 1);
                continue;
            }
            const entry = goViewCatalog.find(x => x.key === c.chartConfig?.key);
            if (!entry)
                errors.push(`未知本机集成组件${c.chartConfig?.key || '?'}，先读取GoView组件目录。`);
            else
                for (const key of ['chartKey', 'conKey', 'category', 'package', 'chartFrame'])
                    if (c.chartConfig[key] !== entry[key])
                        errors.push(`${entry.key}.${key}与实际集成目录不一致。`);
            if (c.key !== c.chartConfig?.key)
                errors.push(`组件${c.id}的key必须与chartConfig.key一致。`);
            if (!object(c.option))
                errors.push(`组件${c.id}缺少option。`);
            if (c.filter)
                errors.push('AI声明式设计不接收可执行filter，请在有权限的接口引擎返回最终数据。');
            if (c.request?.requestContentType === 1 || c.request?.requestSQLContent?.sql?.trim())
                errors.push('禁止由大屏前端提交SQL；改用固定接口引擎。');
            const eventCode = (v) => typeof v === 'string' ? !!v.trim() : Array.isArray(v) ? v.some(eventCode) : object(v) ? Object.values(v).some(eventCode) : false;
            if (eventCode(c.events?.baseEvent) || eventCode(c.events?.advancedEvents))
                errors.push('AI声明式设计不接收事件源码。');
        }
    }
    walk(value.componentList);
    if (count > 500)
        errors.push('单屏组件总数不得超过500。');
    const text = JSON.stringify(value);
    if (Buffer.byteLength(text) > 4 * 1024 * 1024)
        errors.push('JSON超过4MiB，请将图片/大文件放HDFS/CDN。');
    if (/data:(?:image|video|audio)\//i.test(text))
        errors.push('请引用已授权HDFS/CDN资源，不把二进制Base64写入大屏JSON。');
    function security(v) { if (!object(v) && !Array.isArray(v))
        return; for (const [k, x] of Object.entries(v)) {
        if (['__proto__', 'prototype', 'constructor'].includes(k))
            errors.push('禁止原型键。');
        if (typeof x === 'string' && /^(?:javascript|vbscript):/i.test(x.trim()))
            errors.push('禁止脚本URL。');
        if (k === 'Header' && object(x) && Object.keys(x).some(h => /authorization|diytoken|api.?key|cookie|secret/i.test(h)))
            errors.push('不得在JSON持久化Token/秘密请求头。');
        if (k === 'requestSQLContent' && object(x) && String(x.sql || '').trim())
            errors.push('不接受前端SQL。');
        security(x);
    } }
    security(value);
    if (canvas.backgroundImage && !/^https?:\/\//i.test(canvas.backgroundImage))
        errors.push('背景图片必须是可信HTTP(S)资源地址。');
    return { ok: errors.length === 0, errors: [...new Set(errors)], warnings, value: errors.length ? undefined : value, json: errors.length ? undefined : text, sha256: errors.length ? undefined : goViewHash(text), componentCount: count };
}
export function goViewSchema() { return { engine: 'Microi integrated GoView', table: 'mic_data_dashboard', nameField: 'ProjectName', contentField: 'ContentData', requiresSeparateContainer: false, designerRoute: '/mic/data-dashboard/design/:Id', previewRoute: '/mic/data-dashboard/preview/:Id', root: { editCanvasConfig: { projectName: '示例', width: 1920, height: 1080, background: '#1e2128', selectColor: true, chartThemeColor: 'dark', previewScaleType: 'fit' }, requestGlobalConfig: { requestDataPond: [], requestOriginUrl: '', requestInterval: 30, requestIntervalUnit: 'second', requestParams: { Body: { 'form-data': {}, 'x-www-form-urlencoded': {}, json: '', xml: '' }, Header: {}, Params: {} } }, componentList: [] }, componentShape: { id: 'screen1-title', key: 'TextCommon', isGroup: false, attr: { x: 20, y: 20, w: 500, h: 60, zIndex: 1, offsetX: 0, offsetY: 0 }, styles: { opacity: 1, animations: [] }, preview: { overFlowHidden: false }, status: { lock: false, hide: false }, chartConfig: goViewCatalog.find(x => x.key === 'TextCommon'), option: { dataset: '标题', fontSize: 28, fontColor: '#d1f1ff', paddingX: 0, paddingY: 0, textAlign: 'center', fontWeight: 'bold', letterSpacing: 0, backgroundColor: '#00000000' }, request: { requestDataType: 0, requestHttpType: 'get', requestUrl: '', requestContentType: 0, requestParamsBodyType: 'none', requestParams: { Body: {}, Header: {}, Params: {} } } }, dataRules: { LineCommon: 'option.dataset={dimensions:["month","value"],source:[{month:"2026-01",value:10}]};option.series=[{type:"line",encode:{x:"month",y:"value"}}]', PieCommon: 'option.type="ring";dataset同上；series.type="pie", encode:{itemName:"name",value:"value"}, radius:["65%","80%"]', TableScrollBoard: 'option.header=[...];option.dataset=[[...],...];rowNum/headerHeight/headerBGC/oddRowBGC/evenRowBGC配置表格', TextCommon: 'option.dataset为纯文本；fontSize/fontColor/paddingX/paddingY/textAlign/fontWeight', Border06: 'option.colors=[边框色,光晕色];backgroundColor透明，作为底层可编辑组件' }, security: '示例静态数据必须标注；实际业务改用当前租户授权接口引擎。禁止前端SQL、凭据、可执行事件源码。' }; }
/** 供AI脚手架/模板使用的原生可编辑节点，身份只取当前安装目录。 */
export function createGoViewComponent(key, id, attr, option) {
    const config = goViewCatalog.find(c => c.key === key);
    if (!config)
        throw new Error(`Unknown GoView component: ${key}`);
    const { source, sourceSha256, ...chartConfig } = config;
    return { id, key, isGroup: false, attr: { x: 0, y: 0, w: 300, h: 200, offsetX: 0, offsetY: 0, zIndex: 1, ...attr }, styles: { filterShow: false, hueRotate: 0, saturate: 1, contrast: 1, brightness: 1, opacity: 1, rotateZ: 0, rotateX: 0, rotateY: 0, skewX: 0, skewY: 0, blendMode: 'normal', animations: [] }, preview: { overFlowHidden: false }, status: { lock: false, hide: false }, request: { requestDataType: 0, requestHttpType: 'get', requestUrl: '', requestIntervalUnit: 'second', requestContentType: 0, requestParamsBodyType: 'none', requestParams: { Body: { 'form-data': {}, 'x-www-form-urlencoded': {}, json: '', xml: '' }, Header: {}, Params: {} } }, events: { baseEvent: {}, advancedEvents: {}, interactEvents: [] }, chartConfig, option };
}
//# sourceMappingURL=go-view-design.js.map