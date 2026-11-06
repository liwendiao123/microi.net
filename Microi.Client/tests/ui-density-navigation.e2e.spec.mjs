import { expect, test } from '@playwright/test';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { compileString } from 'sass';
import { parse, compileScript } from '@vue/compiler-sfc';
import { buildUiDensityVariables } from '../src/utils/ui-density.js';

// Render the production styles, section-navigation template and tree toolbar;
// replace only business data and network calls. No dev server or tenant writes.
test.use({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const client = fileURLToPath(new URL('../', import.meta.url));
const output = path.resolve(client, '../.tmp/glass-ui-20261106/density');
const read = name => readFileSync(path.join(client, 'src', name), 'utf8');
const form = read('views/form-engine/diy-form.vue');
const left = read('views/form-engine/left-right/LeftView.vue');
const parent = parse(read('views/form-engine/left-right/LeftTreeJoinRightForm.vue')).descriptor.script.content;
const parentOptions = new Function('computed', 'defineAsyncComponent', 'useDiyStore', 'LeftView', 'RightView', 'MciResizablePane', 'PanelLayoutMixin', parent.replace(/^import .*?;\r?\n/gm, '').replace('export default', 'return'))(() => {}, () => ({}), () => ({}), {}, {}, {}, {});
const panelProps = String(parentOptions.computed.leftPanelProps);
const navigation = form.slice(form.indexOf('<aside v-if="ShowPresentationSectionNavigation"'), form.indexOf('<section class="diy-form-presentation-main">'));
const toolbar = left.slice(left.indexOf('<div class="left-tree-toolbar">'), left.indexOf('<!-- 树形控件容器 -->'));
const css = [
    readFileSync(path.join(client, 'node_modules/element-plus/dist/index.css'), 'utf8'),
    ...['styles/itdos.diy.scss', 'styles/mci-design.scss', 'styles/ui-density.scss', 'views/form-engine/styles/diy-form.scss', 'views/form-engine/styles/diy-form-full.global.scss'].map(name => compileString(read(name).replace(/^@use\s+[^;]+;\s*/gm, '').replace(/:deep\(([^)]+)\)/gu, '$1').replace(/:global\(([^)]+)\)/gu, '$1'), { url:pathToFileURL(path.join(client,'src',name)), logger: { warn() {}, debug() {} } }).css),
    parse(left).descriptor.styles.map(style => style.content).join('\n'),
    parse(read('components/MciResizablePane/index.vue')).descriptor.styles.map(style => style.content).join('\n')
].join('\n');
const fixture = await build({
    stdin: { contents: `import {createApp} from 'vue/dist/vue.esm-bundler.js';
        import {ElTabs,ElTabPane,ElButton,ElIcon} from 'element-plus';
        import Pane from './src/components/MciResizablePane/index.vue';
        const leftPanelProps = (${panelProps.replace(/^leftPanelProps\(/, 'function(')});
        window.mount = (navigation, toolbar) => {
            const LeftToolbar = {template:toolbar,components:{ElButton,ElIcon,Operation:{template:'<i>☷</i>'}},
                props:['ShowCollapseButton'], data:()=>({LeftTreeData:{ShubiaoT:'组织机构',ShushuaX:1},GetCurrentUser:{Level:9999}}),
                methods:{OpenPageConfig(){},OpenAnyForm(){},refreshTree(){window.refreshCount++}}};
            const app = createApp({components:{ElTabs,ElTabPane,ElButton,Pane,LeftToolbar},
                data:()=>({tab:'all',collapsed:false,isPhone:window.innerWidth<=768,FieldActiveTab:'account',ShowPresentationSectionNavigation:true,PresentationNavigationTitle:'表单分组',PresentationNavigationCountText:'3项',PresentationNavigationFooter:{Visible:false},PresentationSections:[{Key:'account',Title:'账号信息',DisplayValue:17,NavigationSubtitleHtml:'17项'},{Key:'more',Title:'更多信息',DisplayValue:23,NavigationSubtitleHtml:'23项'}]}),
                computed:{paneProps(){return leftPanelProps.call({isRoleTreeLayout:true,roleTreeWidthPreference:240,roleTreeCollapsedPreference:this.collapsed,$t:()=> '组织机构'})}},
                methods:{ActivatePresentationSection(section){this.FieldActiveTab=section.Key}},
                template:\`<div class="fixture"><el-tabs v-model="tab" class="table-rowlist-tabs mci-tabs mci-tabs--module"><el-tab-pane name="all"><template #label><span class="page-tab-label">全部 <b>482</b></span></template></el-tab-pane><el-tab-pane label="启用 303" name="enabled"/></el-tabs>
                <div class="itdos-diy-form diy-form--controlcenter"><div class="diy-form-presentation-layout is-control-center has-section-nav section-nav-top">\`+navigation+\`</div></div>
                <section class="diy-form-container el-dialog diy-form-modern-dialog"><header class="el-dialog__header"><div class="diy-form-dialog-title"><div class="diy-form-dialog-title__copy"><span class="diy-form-dialog-title__eyebrow">VIEW RECORD</span><div class="diy-form-dialog-title__heading"><span>查看 - 系统账号</span></div></div></div><div class="diy-form-dialog-actions diy-form-toolbar"><el-button type="primary">编辑</el-button><el-button>关闭</el-button></div></header></section>
                <div class="tree-parent"><Pane v-if="!isPhone" v-bind="paneProps" @update:collapsed="collapsed=$event"><div class="left-tree-card"><LeftToolbar :ShowCollapseButton="true" @collapse="collapsed=true"/></div></Pane><div v-else class="left-tree-card mobile-tree-content"><LeftToolbar :ShowCollapseButton="false"/></div><div v-if="!isPhone" class="tree-main">表格区域</div></div></div>\`});
            app.directive('safe-html',{mounted(el,b){el.innerHTML=b.value}}); app.component('fa-icon',{template:'<i>☷</i>'});
            app.config.globalProperties.$t=(_key,params)=>params?.label ? ((_key.includes('expand')?'展开':'收起')+params.label) : _key;
            window.refreshCount=0;window.vm=app.mount('#fixture');
        };`, resolveDir: client, loader: 'js' },
    bundle: true, write: false, format: 'iife', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' },
    plugins: [{ name:'vue-pane', setup(builder) { builder.onLoad({ filter:/\.vue$/ }, args => { const descriptor=parse(readFileSync(args.path,'utf8')).descriptor; return {contents:compileScript(descriptor,{id:'density-pane',inlineTemplate:true}).content,loader:'js',resolveDir:path.dirname(args.path)}; }); } }]
});

async function mount(page, density=90, width=1440) {
    await page.setViewportSize({width,height:900});
    await page.setContent(`<style>${css}</style><style>body{margin:0;padding:12px}.fixture{width:100%;font-family:'Microsoft YaHei',sans-serif}.el-dialog{margin:12px 0;width:100%}.tree-parent{display:flex;width:900px;max-width:100%;height:260px;gap:10px}.left-tree-card{padding:10px;border:1px solid #ddd;height:100%;box-sizing:border-box}.tree-main{flex:1;min-width:0}.mobile-tree-content{width:100%}.diy-form-presentation-layout{margin-top:10px}</style><div id="fixture"></div>`);
    await page.evaluate(({density,variables})=>{document.documentElement.dataset.mciUiDensity=String(density);for(const [name,value] of Object.entries(variables))document.documentElement.style.setProperty(name,value,'important');},{density,variables:buildUiDensityVariables(density)});
    await page.addScriptTag({content:fixture.outputFiles[0].text});
    await page.evaluate(({navigation,toolbar})=>window.mount(navigation,toolbar),{navigation,toolbar});
    await expect(page.locator('.el-tabs__item').first()).toBeVisible();
}

test('小密度同时压缩模块Tab、分组导航、弹层标题，普通密度自然递增且标签不裁剪', async({page})=>{
    const measurements=[];
    for(const density of [90,95,100,110]){
        await mount(page,density);
        const geometry=await page.evaluate(()=>{const height=s=>document.querySelector(s).getBoundingClientRect().height;return {tabs:height('.el-tabs__item'),nav:height('.diy-form-section-nav'),header:height('.el-dialog__header'),item:height('.diy-form-section-nav__item'),clipped:[...document.querySelectorAll('.diy-form-section-nav__copy b,.page-tab-label')].some(n=>n.scrollHeight>n.clientHeight+1)}});
        measurements.push({density,...geometry});
        expect(geometry.clipped).toBe(false);
        if(density<100){expect(geometry.tabs).toBeLessThanOrEqual(28);expect(geometry.nav).toBeLessThanOrEqual(48);expect(geometry.header).toBeLessThanOrEqual(50);}
        mkdirSync(output,{recursive:true});await page.screenshot({path:path.join(output,`density-${density}.png`)});
        await page.getByRole('button',{name:/更多信息/}).click();await expect(page.getByRole('button',{name:/更多信息/})).toHaveAttribute('aria-current','page');
    }
    expect(measurements[0].nav).toBeLessThan(measurements[2].nav);
    expect(measurements[2].header).toBeLessThan(measurements[3].header);
    writeFileSync(path.join(output,'geometry.json'),JSON.stringify(measurements,null,2));
    await test.info().attach('geometry',{body:JSON.stringify(measurements,null,2),contentType:'application/json'});
});

test('左树收起按钮与刷新同一工具栏且不覆盖；展开与刷新保持可用',async({page})=>{
    await mount(page);
    const refresh=page.getByRole('button',{name:'刷新',exact:true});
    const collapse=page.getByRole('button',{name:'收起组织机构',exact:true});
    await expect(collapse).toBeVisible();
    const r=await refresh.boundingBox(),c=await collapse.boundingBox();
    expect(c.x).toBeGreaterThanOrEqual(r.x+r.width+3);expect(Math.abs(c.y+c.height/2-r.y-r.height/2)).toBeLessThanOrEqual(1);
    await refresh.click();expect(await page.evaluate(()=>window.refreshCount)).toBe(1);
    await collapse.click();await expect(page.locator('.mci-resizable-pane')).toHaveClass(/is-collapsed/);
    await page.getByRole('button',{name:'展开组织机构',exact:true}).click();await expect(refresh).toBeVisible();
    await refresh.click();expect(await page.evaluate(()=>window.refreshCount)).toBe(2);
    mkdirSync(output,{recursive:true});await page.screenshot({path:path.join(output,'tree-toolbar.png')});
});

test('手机小密度Tab与分组仍至少44px，窄容器工具栏可换行且动作可命中',async({page})=>{
    await mount(page,90,390);
    expect((await page.locator('.el-tabs__item').first().boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect((await page.locator('.diy-form-section-nav__item').first().boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.getByRole('button',{name:/更多信息/}).click();
    await page.getByRole('button',{name:'刷新',exact:true}).click();expect(await page.evaluate(()=>window.refreshCount)).toBe(1);
    expect((await page.getByRole('button',{name:'刷新',exact:true}).boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.getByRole('button',{name:'页面配置',exact:true}).evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
    mkdirSync(output,{recursive:true});await page.screenshot({path:path.join(output,'density-mobile.png')});
});
