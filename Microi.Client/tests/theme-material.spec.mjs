import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {THEME_MATERIALS,normalizeThemeMaterial,resolveThemeMaterial,applyThemeMaterial,materialWallpaper,cssWallpaperValue,materialMenuColors} from '../src/utils/theme-material.js';
import {getContrastRatio,mixColors} from '../src/utils/theme-color.js';
import {THEME_MATERIAL_PALETTE_KEYS,buildThemeMaterialPalette} from '../src/utils/theme-material-palette.js';
import postcss from 'postcss';
import {APPEARANCE_RESET,applyFrameworkAppearance,saveLocalAppearance,getAppearanceWatchValues} from '../src/utils/framework-appearance.js';
import {getLoginAppearanceUser,rememberLoginAppearance,loginAppearanceStorageKey} from '../src/utils/login-appearance.js';
import {parse,compileScript,compileTemplate,compileStyleAsync} from '@vue/compiler-sfc';
import {computed,ref,reactive} from 'vue';
import {getWallpaperRuntime,prepareFrameworkWallpaper,previewRuntimeWallpaper,preloadWallpaper} from '../src/utils/wallpaper-runtime.js';
import {normalizeLoginWallpapers} from '../src/utils/login-wallpaper.js';
import {resolveLoginResourceUrl} from '../src/utils/login-branding.js';
import * as sass from 'sass';

function fixture() {
    const values=new Map(),attrs=new Map(),styles=new Map();
    globalThis.localStorage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
    globalThis.document={documentElement:{setAttribute:(key,value)=>attrs.set(key,value),getAttribute:key=>attrs.get(key)??null,style:{setProperty:(key,value)=>styles.set(key,value),getPropertyValue:key=>styles.get(key)||'',removeProperty:key=>styles.delete(key)},dataset:{},classList:{add(){},remove(){}}}};
    globalThis.getComputedStyle=()=>({getPropertyValue:key=>styles.get(key)||''});
    const store={ApiBase:'https://api.example',OsClient:'tenant',Token:'fixture',GetCurrentUser:{Id:'u1'},SysConfig:{},setThemeColor(value){this.themeColor=value;}};
    return {store,values,attrs,styles};
}
test('only four material effects; empty, legacy, malformed values inherit safe solid defaults',()=>{
    assert.deepEqual(THEME_MATERIALS,['Solid','Glass','Frosted','Liquid']);
    assert.equal(normalizeThemeMaterial(' frosted '),'Frosted');
    for(const value of [null,'','System','dark','#fff',{},[]]) assert.equal(normalizeThemeMaterial(value),'System');
    assert.equal(resolveThemeMaterial({Id:'u',ThemeMaterial:'System'},{ThemeMaterial:'Liquid'},{ThemeMaterial:'Glass'}),'Liquid');
    assert.equal(resolveThemeMaterial({Id:'u',ThemeMaterial:null},{ThemeMaterial:'Frosted'},{ThemeMaterial:'Glass'}),'Frosted');
    assert.equal(resolveThemeMaterial({Id:'u',ThemeMaterial:'Solid'},{ThemeMaterial:'Frosted'}),'Solid');
    assert.equal(resolveThemeMaterial({Id:'u'},{ThemeMaterial:'Frosted'},{ThemeMaterial:'Glass'}),'Glass');
    assert.equal(resolveThemeMaterial({},{}),'Solid');
    assert.equal(resolveThemeMaterial({}, {ThemeMaterial:'invalid'}),'Solid');
});
test('real framework resolver reacts to material without mutating mode, color or stored preference',()=>{
    const {store,values,attrs}=fixture();
    store.GetCurrentUser={Id:'u1',ThemeMaterial:null,ThemeMode:'dark',ThemeColor:'#16a34a'};
    store.SysConfig={ThemeMaterial:'Frosted'};
    applyFrameworkAppearance(store);
    assert.equal(attrs.get('data-mci-material'),'frosted');assert.equal(attrs.get('data-theme'),'dark');
    assert.equal(store.themeMaterial,'Frosted');assert.equal(values.size,0);
    assert.ok(getAppearanceWatchValues(store).includes('Frosted'));
    store.GetCurrentUser.ThemeMaterial='Liquid';applyFrameworkAppearance(store);
    assert.equal(attrs.get('data-mci-material'),'liquid');assert.equal(store.GetCurrentUser.ThemeColor,'#16a34a');
    assert.equal(APPEARANCE_RESET.ThemeMaterial,'System');
    applyThemeMaterial('unknown',document.documentElement);assert.equal(attrs.get('data-mci-material'),'solid');
});
test('old tenant device material updates immediately but cannot leak across tenant or account',()=>{
    const {store,attrs}=fixture();
    saveLocalAppearance(store,{ThemeMaterial:'Glass',LoginWallpaper:'known'});applyFrameworkAppearance(store);
    assert.equal(store.themeMaterial,'Glass');assert.equal(store.materialWallpaperId,'known');
    store.OsClient='another';applyFrameworkAppearance(store);assert.equal(attrs.get('data-mci-material'),'solid');
    store.OsClient='tenant';store.GetCurrentUser={Id:'u2'};applyFrameworkAppearance(store);assert.equal(store.themeMaterial,'Solid');
});
test('last successful appearance and anonymous preview contain material but no credentials and never persist preview',()=>{
    const {store,values,attrs}=fixture();
    store.GetCurrentUser={Id:'u1',ThemeMaterial:'Frosted',Pwd:'secret',_RoleLimits:{admin:true}};
    rememberLoginAppearance(store,store.GetCurrentUser);const before=values.get(loginAppearanceStorageKey(store));
    assert.ok(!before.includes('secret'));assert.ok(!before.includes('_RoleLimits'));
    store.Token='';store.GetCurrentUser={};applyFrameworkAppearance(store);assert.equal(attrs.get('data-mci-material'),'frosted');
    store.loginAppearancePreview={ThemeMaterial:'Liquid'};applyFrameworkAppearance(store);
    assert.equal(getLoginAppearanceUser(store).ThemeMaterial,'Liquid');assert.equal(attrs.get('data-mci-material'),'liquid');
    assert.equal(values.get(loginAppearanceStorageKey(store)),before);
    store.ApiBase='https://other.example';store.loginAppearancePreview={};applyFrameworkAppearance(store);assert.equal(store.themeMaterial,'Solid');
});
test('wallpaper follows validated catalog ID or tenant background; css url escapes without additional declarations',()=>{
    const resolve=value=>value==='global'?'/files/background.jpg':'';
    const rows=[{Id:'safe',Url:'https://files.example/wallpaper.jpg'}];
    assert.equal(materialWallpaper(rows,'safe','global',resolve),rows[0].Url);
    assert.equal(materialWallpaper(rows,'https://untrusted.example/a','global',resolve),'/files/background.jpg');
    assert.equal(materialWallpaper(rows,'missing',null,resolve),'');
    assert.equal(cssWallpaperValue(''),'none');
    const malicious='a\"); color:red; /*';
    assert.equal(cssWallpaperValue(malicious),`url(${JSON.stringify(malicious)})`);
});
test('glass menu owns its readable surface and keeps hover/active light over that same surface',()=>{
    for(const background of ['#409EFF','#F8FAFC','#111827','#16A34A','#D9A23A','#B51220']) for(const text of ['#FFFFFF','#111827']) {
        const colors=materialMenuColors(background,text);
        assert.match(colors.veil,/, 0\)$/,'不再给壁纸覆盖全屏雾');
        const base=colors.surface.match(/rgba\((\d+), (\d+), (\d+), (0\.\d+)\)/);
        const baseHex='#'+base.slice(1,4).map(value=>Number(value).toString(16).padStart(2,'0')).join('');
        assert.ok(Number(base[4])>=.45 && Number(base[4])<=.82);
        for(const key of ['surface','hover','active']) {
            const channels=colors[key].match(/rgba\((\d+), (\d+), (\d+), (0\.\d+)\)/);
            const hex='#'+channels.slice(1,4).map(value=>Number(value).toString(16).padStart(2,'0')).join('');
            assert.ok(Number(channels[4])<.9,'导航保留实际背景透射');
            if(key!=='surface')assert.ok(Number(channels[4])<=.14,'hover不能再叠一层完整外壳');
            for(const behind of ['#000000','#FFFFFF']) {
                const pane=mixColors(behind,baseHex,Number(base[4]));
                const rendered=key==='surface'?pane:mixColors(pane,hex,Number(channels[4]));
                assert.ok(getContrastRatio(text,rendered)>=4.5,`${background}/${text}/${key}/${behind}`);
            }
        }
    }
});
test('backdrop component compiles and styles preserve real menu surface/fallback/print without per-cell blur',async()=>{
    const filename=new URL('../src/components/MciMaterialBackdrop/index.vue',import.meta.url);
    const {descriptor,errors}=parse(readFileSync(filename,'utf8'),{filename:filename.pathname});assert.deepEqual(errors,[]);
    const script=compileScript(descriptor,{id:'theme-material'});
    const template=compileTemplate({source:descriptor.template.content,filename:filename.pathname,id:'theme-material',compilerOptions:{bindingMetadata:script.bindings}});
    assert.deepEqual(template.errors,[]);
    const css=sass.compile(fileURLToPath(new URL('../src/styles/theme-material.scss',import.meta.url)),{silenceDeprecations:['legacy-js-api']}).css;
    assert.match(css,/prefers-reduced-transparency: reduce/);assert.match(css,/forced-colors: active/);assert.match(css,/@media print/);
    assert.match(css,/mci-sidebar-compact-flyout/);assert.match(css,/navbar-microi/);assert.match(css,/diy-form-section-nav/);
    const popupRules=[];postcss.parse(css).walkRules(rule=>{if(rule.selector.includes('.el-popper'))popupRules.push(rule);});
    assert.ok(popupRules.some(rule=>rule.nodes.some(node=>node.prop==='background'&&node.value.includes('--mci-material-overlay'))&&rule.nodes.some(node=>node.prop==='color'&&node.value.includes('--mci-material-text'))),'所有提示气泡玻璃表面与前景必须一起替换');
    assert.doesNotMatch(css,/\.el-table__cell[^}]*backdrop-filter/s);
    const theme=parse(readFileSync(new URL('../src/layout/components/ThemeSelect.vue',import.meta.url),'utf8')).descriptor;
    for(const style of theme.styles){const result=await compileStyleAsync({source:style.content,filename:'ThemeSelect.vue',id:'material-panel',scoped:style.scoped,preprocessLang:style.lang});assert.deepEqual(result.errors,[]);}
});

test('actual framework installs the complete palette once and retires every material token on Solid or tenant switch',()=>{
    const {store,styles}=fixture();
    store.GetCurrentUser={Id:'u1',ThemeMaterial:'Glass',ThemeMode:'dark',ThemeColor:'#B51220',MenuTextColor:'Auto'};
    applyFrameworkAppearance(store);
    for(const name of THEME_MATERIAL_PALETTE_KEYS) assert.ok(styles.has(name),name);
    assert.equal(styles.get('--mci-material-surface'),buildThemeMaterialPalette({material:'Glass',mode:'dark'})['--mci-material-surface']);
    assert.equal(styles.get('--mci-material-veil'),'rgba(0, 0, 0, 0)');
    const first=Object.fromEntries(THEME_MATERIAL_PALETTE_KEYS.map(name=>[name,styles.get(name)]));applyFrameworkAppearance(store);
    assert.deepEqual(Object.fromEntries(THEME_MATERIAL_PALETTE_KEYS.map(name=>[name,styles.get(name)])),first,'反复应用不能读回自己的语义色而漂移');
    store.GetCurrentUser.ThemeMaterial='Solid';applyFrameworkAppearance(store);
    for(const name of THEME_MATERIAL_PALETTE_KEYS) assert.equal(styles.has(name),false,name);
    assert.equal(store.GetCurrentUser.ThemeColor,'#B51220');assert.equal(store.GetCurrentUser.ThemeMode,'dark');
    store.GetCurrentUser.ThemeMaterial='Liquid';applyFrameworkAppearance(store);store.OsClient='other';store.GetCurrentUser={};store.Token='';applyFrameworkAppearance(store);
    for(const name of THEME_MATERIAL_PALETTE_KEYS) assert.equal(styles.has(name),false,name);
});

test('actual backdrop discards old tenant and unmounted catalog replies and does not request catalogs for solid mode',async()=>{
    const source=parse(readFileSync(new URL('../src/components/MciMaterialBackdrop/index.vue',import.meta.url),'utf8')).descriptor.scriptSetup.content.replace(/^import[\s\S]*?from ['"][^'"]+['"];?\s*/gm,'');
    let load,unmount;const requests=[];
    const store=reactive({ApiBase:'https://a.example',OsClient:'a',themeMaterial:'Frosted',SysConfig:{LoginBgImgRandom:1},GetCurrentUser:{Id:'u'}});
    const api={PostAsync(options){return new Promise(resolve=>requests.push({options,resolve}));},GetServerPath:value=>value};
    const boot=new Function('bindings',`const {computed,watch,onBeforeUnmount,onMounted,useDiyStore,DiyCommon,getLoginAppearanceUser,cssWallpaperValue,resolveLoginResourceUrl,getWallpaperRuntime,prepareFrameworkWallpaper,previewRuntimeWallpaper,preloadWallpaper}=bindings;${source};return {runtime,backdropStyle};`);
    const current=boot({computed,watch:(_read,callback)=>{load=callback;},onMounted(){},onBeforeUnmount:callback=>{unmount=callback;},useDiyStore:()=>store,DiyCommon:api,getLoginAppearanceUser,cssWallpaperValue,resolveLoginResourceUrl,getWallpaperRuntime,prepareFrameworkWallpaper,previewRuntimeWallpaper,preloadWallpaper});
    await load([store.ApiBase,store.OsClient,false]);assert.equal(requests.length,0);
    const first=load([store.ApiBase,store.OsClient,true,'login']);await new Promise(resolve=>setImmediate(resolve));assert.equal(requests[0].options.skipAuthorization,true);
    store.ApiBase='https://b.example';store.OsClient='b';const second=load([store.ApiBase,store.OsClient,true,'login']);await new Promise(resolve=>setImmediate(resolve));
    requests[1].resolve({Code:1,Data:[{Id:'b',Url:'https://b.example/b.jpg'}]});await second;assert.equal(current.runtime.value.rows[0].Id,'b');
    requests[0].resolve({Code:1,Data:[{Id:'a',Url:'https://a.example/a.jpg'}]});await first;assert.equal(current.runtime.value.rows[0].Id,'b');
    store.materialWallpaperId='b';await load([store.ApiBase,store.OsClient,true,'login','b']);assert.equal(requests.length,2,'切换已知壁纸复用同document目录');
    store.ApiBase='https://c.example';store.OsClient='c';store.materialWallpaperId='';const pending=load([store.ApiBase,store.OsClient,true,'login']);await new Promise(resolve=>setImmediate(resolve));unmount();
    requests[2].resolve({Code:1,Data:[{Id:'late',Url:'https://c.example/late.jpg'}]});await pending;
    assert.equal(current.runtime.value.loginUrl,'','卸载的consumer不能把迟到目录当成人工选图；共享session缓存仍可供同文档消费者复用');
    store.ApiBase='https://d.example';store.OsClient='d';const failed=load([store.ApiBase,store.OsClient,true,'login']);await new Promise(resolve=>setImmediate(resolve));requests[3].resolve({Code:0,Msg:'failed'});await failed;assert.deepEqual(current.runtime.value.rows,[]);
});
