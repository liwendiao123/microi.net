import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const definition=JSON.parse(fs.readFileSync(new URL('./official-digital-human-menu.definition.json',import.meta.url),'utf8'));
const folder=definition.menus.find(menu=>menu.Name==='数字人直播');
const ai=definition.menus.find(menu=>menu.Name==='AI应用');
const studio=definition.menus.find(menu=>menu.Name==='数字人工作台');
const source=fs.readFileSync(new URL('../../../Microi.Client/src/views/system/menu-children-grid.vue',import.meta.url),'utf8');
const script=source.split('<script setup>')[1].split('</script>')[0]
    .replace(/^import .*;\r?\n/gm,'').replace(/defineOptions\(\{[\s\S]*?\}\);/,'');
function grid({sourceId=folder.Id,metaId=folder.Id,path=folder.Url,allowedChildIds=null}={}) {
    const children=definition.menus.filter(menu=>menu.ParentId===folder.Id && (!allowedChildIds || allowedChildIds.includes(menu.Id))).map(menu=>({Id:menu.Id,path:menu.Url,Display:menu.Display,meta:{Id:menu.Id,title:menu.Name}}));
    const current={Id:folder.Id,path:folder.Url,Display:1,meta:{Id:folder.Id,title:folder.Name},children};
    const route={path,meta:{Id:metaId,title:folder.Name},matched:[{meta:{Id:ai.Id,title:ai.Name}},{meta:{SourceMenuId:sourceId,title:folder.Name}}]};
    const pushed=[];
    const context={computed:fn=>({get value(){return fn();}}),useRoute:()=>route,useRouter:()=>({push:p=>{pushed.push(p);return Promise.resolve();}}),usePermissionStore:()=>({addRoutes:[{Id:ai.Id,path:ai.Url,children:[current]}]}),isExternal:()=>false};
    vm.runInNewContext(script+'\nglobalThis.result={sourceMenuId,currentMenu,visibleChildren,currentTitle,isLanding,goMenu};',context);
    return {result:context.result,children,pushed};
}

test('目录修复使用已存在的菜单网格而非无表绑定的DiyTable，保留稳定入口和四个孩子',()=>{
    assert.equal(definition.before.ComponentPath,'/diy/diy-table-rowlist');
    assert.ok(!definition.before.DiyTableId);
    assert.equal(folder.Id,definition.before.Id);
    assert.equal(folder.Url,definition.before.Url);
    assert.equal(folder.ComponentPath,'/system/menu-children-grid');
    assert.equal(folder.OpenType,'SecondMenu');
    assert.equal(folder.ParentId,ai.Id);
    assert.equal(definition.menus.filter(menu=>menu.ParentId===folder.Id).length,4);
    assert.equal(definition.menus.length,6,'不应将其它AI应用孩子打进数字人包');
});

test('网格以路由SourceMenuId读取目录，不需要额外FolderId/ParentId查询参数',()=>{
    const {result,children,pushed}=grid({metaId:'unrelated-leaf'});
    assert.equal(result.sourceMenuId.value,folder.Id);
    assert.equal(result.currentTitle.value,'数字人直播');
    assert.equal(result.isLanding.value,true);
    assert.equal(result.visibleChildren.value.length,4);
    result.goMenu(children.find(item=>item.Id===studio.Id));
    assert.deepEqual(pushed,[studio.Url]);
    const fallback=grid({sourceId:'',metaId:folder.Id}).result;
    assert.equal(fallback.sourceMenuId.value,folder.Id);
    assert.equal(fallback.visibleChildren.value.length,4);
});

test('数字人工作台继续使用已提交的服务/页面/路由，子页面不会被父网格覆盖',()=>{
    assert.equal(studio.OpenType,'MicroService');
    assert.equal(studio.ComponentPath,'/micro-app/host');
    assert.ok(studio.MicroServiceId);
    assert.ok(studio.MicroServicePageId);
    assert.equal(studio.MicroServiceRoutePath,'/');
    assert.equal(grid({path:studio.Url}).result.isLanding.value,false);
});

test('父目录授权不推导子菜单权限，真实菜单树补齐四项授权后网格才显示四入口',()=>{
    assert.equal(grid({allowedChildIds:[]}).result.visibleChildren.value.length,0);
    const authorized=definition.menus.filter(menu=>menu.ParentId===folder.Id).map(menu=>menu.Id);
    assert.equal(grid({allowedChildIds:authorized}).result.visibleChildren.value.length,4);
    assert.equal(grid({allowedChildIds:[studio.Id]}).result.visibleChildren.value.length,1);
});
