import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {compileString} from 'sass';
import {build} from 'esbuild';

test.use({channel:process.platform==='win32'?'msedge':undefined});
const client=fileURLToPath(new URL('../',import.meta.url));
const read=name=>readFileSync(path.join(client,'src',name),'utf8');
// 与生产层级一起渲染；表面是否透明由生产样式决定，夹具只定义布局与底景。
const styles=[readFileSync(path.join(client,'node_modules/element-plus/dist/index.css'),'utf8'),
 ...['styles/itdos.diy.scss','styles/mci-design.scss','styles/ui-density.scss','styles/framework-appearance.scss','styles/diy-table.scss','views/form-engine/styles/diy-form-full.global.scss','styles/theme-material.scss'].map(name=>compileString(read(name).replace(/:deep\(([^)]+)\)/gu,'$1'),{url:pathToFileURL(path.join(client,'src',name)),logger:{warn(){},debug(){}}}).css)
].join('\n');
const bundle=await build({stdin:{resolveDir:client,loader:'js',contents:`
 import {createApp,nextTick} from 'vue/dist/vue.esm-bundler.js';
 import {ElTable,ElTableColumn,ElCard,ElPagination,ElTree,ElInput,ElButton,ElDialog,ElCheckbox,ElDatePicker} from 'element-plus';
 import {applyFrameworkAppearance} from './src/utils/framework-appearance.js';
 import {observeMaterialTableClipping} from './src/utils/material-table-clipping.js';
 window.mountGlassFixture=(material,mode)=>{
  const store={GetCurrentUser:{Id:'isolated-component-fixture',ThemeMaterial:material,ThemeMode:mode,ThemeColor:'#409EFF',UiDensityScale:100},SysConfig:{},ApiBase:'https://fixture.invalid',OsClient:'fixture'};
  const app=createApp({components:{ElTable,ElTableColumn,ElCard,ElPagination,ElTree,ElInput,ElButton,ElDialog,ElCheckbox,ElDatePicker},
   data:()=>({dialog:false,viewClicks:0,checked:true,date:'2026-11-06',rows:Array.from({length:4},(_,i)=>({title:'条目 '+(i+1),status:'正常',notes:'说明 '+(i+1)})),tree:[{id:1,label:'目录',children:[{id:2,label:'子目录'}]}]}),
   template:\`<div id="app-microi"><div class="mci-material-backdrop"/><div class="app-wrapper-microi"><aside class="sidebar-container-microi"><el-tree :data="tree" default-expand-all/></aside><div class="main-container-microi"><div id="tags-view-container-microi" class="tags-view-container-microi"><div class="mci-route-view-host"><div class="diy-table pluginPage"><el-card class="box-card box-card-table-row-list"><el-table :data="rows" height="420" class="table-data" border stripe><el-table-column prop="title" label="标题" width="360"/><el-table-column prop="notes" label="说明" width="600"/><el-table-column prop="status" label="状态" width="320"/><el-table-column label="操作" fixed="right" width="120"><template #default><el-button @click="viewClicks++">查看</el-button></template></el-table-column></el-table><el-pagination :total="4" layout="total,prev,pager,next"/></el-card><el-card class="box-card card-redesign"><strong>账号信息</strong><el-input placeholder="输入内容"/><el-button @click="dialog=true">打开详情</el-button><el-button type="primary" class="fixture-primary"><span><span>主要操作</span></span></el-button><el-checkbox v-model="checked">启用</el-checkbox><el-date-picker v-model="date" type="date" value-format="YYYY-MM-DD"/></el-card></div></div></div></div></div><el-dialog v-model="dialog" class="diy-form-container diy-form-modern-dialog" title="详情" width="600" append-to-body><section class="diy-form-presentation-main fixture-form-surface"><label>字段</label><el-input placeholder="输入内容"/></section></el-dialog></div>\`});
  window.fixture=app.mount('#fixture');applyFrameworkAppearance(store,{});const stopClipping=observeMaterialTableClipping(document);window.destroyGlassFixture=()=>{stopClipping();app.unmount();};window.previewGlass=()=>applyFrameworkAppearance(store,{});return nextTick();
 };`},bundle:true,write:false,format:'iife',logLevel:'silent',define:{'process.env.NODE_ENV':'"production"',__VUE_OPTIONS_API__:'true',__VUE_PROD_DEVTOOLS__:'false',__VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false'}});

const wallpaper=(inverted)=>`<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="${inverted?'#f8f8f8':'#080808'}"/><path d="M-100 0H500C750 300 500 700 800 1080H-100ZM1350-50H2100V1150H1500C1700 700 1200 300 1350-50Z" fill="${inverted?'#080808':'#f8f8f8'}"/></svg>`;
async function setWallpaper(page,inverted){const value=`url("data:image/svg+xml;base64,${Buffer.from(wallpaper(inverted)).toString('base64')}")`;await page.locator('.mci-material-backdrop').evaluate((e,value)=>{e.style.backgroundImage=value;},value);await page.waitForTimeout(350);}
async function sample(page,points){const shot=await page.screenshot();return page.evaluate(async({image,points})=>{const i=new Image();i.src=image;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(i,0,0);return points.map(p=>{const d=x.getImageData(p.x-2,p.y-2,5,5).data;const rgb=[0,0,0];for(let k=0;k<d.length;k+=4)for(let q=0;q<3;q++)rgb[q]+=d[k+q]/25;return {...p,rgb};});},{image:'data:image/png;base64,'+shot.toString('base64'),points});}
async function mount(page,material,mode){await page.setViewportSize({width:1440,height:900});await page.setContent(`<style>${styles}</style><style>.el-button--primary span{color:white!important}html,body{margin:0;width:100%;height:100%}#app-microi{min-height:100vh}.sidebar-container-microi{position:fixed;width:200px;inset:0 auto 0 0}.main-container-microi{margin-left:220px;padding:16px}.box-card.card-redesign{margin-top:16px;padding:16px}.el-pagination{width:100%;height:36px}.fixture-form-surface{min-height:180px;padding:20px}.mci-material-backdrop{background-size:cover}</style><div id="fixture"></div>`);await page.addScriptTag({content:bundle.outputFiles[0].text});await page.evaluate(({material,mode})=>window.mountGlassFixture(material,mode),{material,mode});await page.locator('.el-table__body-wrapper tbody tr').first().waitFor({state:'visible'});}

test.afterEach(async({page})=>{await page.evaluate(()=>window.destroyGlassFixture?.());});

for(const material of ['Glass','Frosted','Liquid'])for(const mode of ['light','dark']){
 test(`${material}/${mode}真实组件表格、分页、树与Dialog可透到底图而非只声明blur`,async({page},info)=>{
  await mount(page,material,mode);
  const nestedColors=await page.locator('.fixture-primary').evaluate(e=>({button:getComputedStyle(e).color,spans:[...e.querySelectorAll('span')].map(s=>getComputedStyle(s).color)}));
  for(const color of nestedColors.spans)expect(color,'历史白字规则不能覆盖主按钮嵌套文字的成对前景').toBe(nestedColors.button);
  const checkbox=page.getByRole('checkbox',{name:'启用',exact:true});await expect(checkbox).toBeChecked();await page.locator('.el-checkbox').click();await expect(checkbox).not.toBeChecked();await page.locator('.el-checkbox').click();
  await page.locator('.el-date-editor input').click();const selected=page.locator('.el-date-table td.current .el-date-table-cell__text');await expect(selected).toBeVisible();
  const selectedState=await selected.evaluate(e=>{const parse=color=>{const c=document.createElement('canvas').getContext('2d');c.fillStyle=color;c.fillRect(0,0,1,1);return [...c.getImageData(0,0,1,1).data];};return {foreground:parse(getComputedStyle(e).color),background:parse(getComputedStyle(e).backgroundColor),floatBackground:parse(getComputedStyle(e.closest('.el-popper')).backgroundColor)};});
  const luminance=rgb=>rgb.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
  for(const underlying of [0,255]){const bg=selectedState.background.slice(0,3).map(v=>v*selectedState.background[3]/255+underlying*(1-selectedState.background[3]/255));const a=luminance(selectedState.foreground.slice(0,3)),b=luminance(bg);expect((Math.max(a,b)+.05)/(Math.min(a,b)+.05),'真实日期选中态在极端底景均有清楚文字').toBeGreaterThanOrEqual(4.5);}
  const expectedFloatAlpha={Glass:.78,Frosted:.80,Liquid:.80}[material];expect(selectedState.floatBackground[3]/255,'浮层独立隔离业务正文，不把大表面加厚').toBeCloseTo(expectedFloatAlpha,2);await page.keyboard.press('Escape');
  const points=await page.evaluate(()=>{const b=s=>document.querySelector(s).getBoundingClientRect(),table=b('.el-table__body-wrapper'),pager=b('.el-pagination'),tree=b('.sidebar-container-microi');return [{name:'table-empty',x:Math.round(table.x+table.width*.6),y:Math.round(table.bottom-25)},{name:'pager-empty',x:Math.round(pager.x+pager.width*.7),y:Math.round(pager.y+pager.height/2)},{name:'tree-empty',x:Math.round(tree.x+tree.width*.5),y:Math.round(tree.y+tree.height*.7)}];});
  await setWallpaper(page,false);const a=await sample(page,points);await setWallpaper(page,true);const b=await sample(page,points);
  const result=a.map((p,i)=>({name:p.name,a:p.rgb,b:b[i].rgb,delta:p.rgb.map((v,k)=>Math.abs(v-b[i].rgb[k]))}));
  await info.attach('actual-pixels',{body:JSON.stringify(result),contentType:'application/json'});
  for(const p of result)expect(Math.min(...p.delta),`${p.name}三个通道均应至少改变10级`).toBeGreaterThanOrEqual(10);
  // 直接比较固定列的真实绘制，而非只检查clip-path字符串；背景不变时滚动不得透出后方文字。
  const fixedGeometry=await page.evaluate(()=>{const h=document.querySelector('th.el-table-fixed-column--right').getBoundingClientRect(),c=document.querySelector('td.el-table-fixed-column--right').getBoundingClientRect(),w=document.querySelector('.el-table__body-wrapper .el-scrollbar__wrap');return {max:w.scrollWidth-w.clientWidth,clip:{x:Math.ceil(c.x+9),y:Math.ceil(h.y+2),width:Math.floor(c.width-11),height:Math.floor(Math.min(160,innerHeight-h.y-8))}};});
  expect(fixedGeometry.max,'夹具必须真的产生横向滚动').toBeGreaterThan(0);
  const fixedImages=[];
  for(const left of [0,Math.round(fixedGeometry.max/2),fixedGeometry.max]){await page.locator('.el-table__body-wrapper .el-scrollbar__wrap').evaluate((e,left)=>{e.scrollLeft=left;e.dispatchEvent(new Event('scroll'));},left);await page.waitForTimeout(150);fixedImages.push((await page.screenshot({clip:fixedGeometry.clip,animations:'disabled'})).toString('base64'));}
  const fixedDifferences=await page.evaluate(async images=>{const arrays=[];for(const data of images){const i=new Image();i.src='data:image/png;base64,'+data;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(i,0,0);arrays.push(x.getImageData(0,0,c.width,c.height).data);}return arrays.slice(1).map(a=>{let changed=0;for(let p=0;p<a.length;p+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(a[p+k]-arrays[0][p+k])))>3)changed++;return changed/(a.length/4);});},fixedImages);
  await info.attach('fixed-column-scroll-pixels',{body:JSON.stringify({maxScroll:fixedGeometry.max,differences:fixedDifferences}),contentType:'application/json'});
  for(const fraction of fixedDifferences)expect(fraction,'固定列不能随下方滚动文字而改变').toBeLessThan(.002);
  await page.getByRole('button',{name:'查看',exact:true}).first().click();expect(await page.evaluate(()=>window.fixture.viewClicks),'裁剪不得阻断原生操作按钮').toBe(1);
  await page.getByRole('button',{name:'打开详情',exact:true}).click();await page.locator('.fixture-form-surface').waitFor({state:'visible'});
  const point=await page.locator('.fixture-form-surface').evaluate(e=>{const b=e.getBoundingClientRect();return [{name:'form-empty',x:Math.round(b.x+b.width*.7),y:Math.round(b.bottom-25)}];});
  await setWallpaper(page,false);const formA=await sample(page,point);await setWallpaper(page,true);const formB=await sample(page,point);
  const formDelta=formA[0].rgb.map((v,k)=>Math.abs(v-formB[0].rgb[k]));await info.attach('dialog-pixels',{body:JSON.stringify({a:formA,b:formB,delta:formDelta}),contentType:'application/json'});
  expect(Math.min(...formDelta),'Dialog中的实际表单空白也应跟随背景').toBeGreaterThanOrEqual(10);
 });
}
