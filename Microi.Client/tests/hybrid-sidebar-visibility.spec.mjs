import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {reactive,computed,nextTick} from 'vue';
import {parse} from '@vue/compiler-sfc';
import {firstNavigationLeaf,navigationTarget,resolveHybridNavigation} from '../src/utils/hybrid-navigation.js';
import {resolveUserNavigationLayout} from '../src/utils/user-visual-preferences.js';
const descriptor=parse(fs.readFileSync(new URL('../src/layout/index.vue',import.meta.url),'utf8')).descriptor;
const sandbox={module:{exports:{}},firstNavigationLeaf,navigationTarget,resolveHybridNavigation,resolveUserNavigationLayout,DiyCommon:{getToken:()=>''}};
for(const name of ['RightPanel','MobileTabBar','PlatformReminderDialog','AppMain','Navbar','Sidebar','TagsView','ResizeMixin','PanelLayoutMixin','MciResizablePane'])sandbox[name]={};
vm.runInNewContext(descriptor.script.content.replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*/gm,'').replace('export default','module.exports ='),sandbox);
const layout=sandbox.module.exports,node=(path,children,extra={})=>({path,meta:{title:path},...(children?{children}:{}),...extra});
function instance(opened=true){
 const sidebar=reactive({opened}),raw={...layout.data(),diyStore:{IsPhoneView:false,GetCurrentUser:{NavigationLayout:'System',Id:'owner'}},SysConfig:{NavigationLayout:'TopSide'},ShowClassicLeft:1,ShowClassicTop:1,permission_routes:[node('/zero'),node('/one',[node('a')]),node('/two',[node('a'),node('b')])],$route:{path:'/zero',fullPath:'/zero',meta:{},matched:[]},sidebar,appStore:{sidebar},$router:{push:()=>Promise.resolve()},saved:[],savePanelLayout(value){this.saved.push(value);}};
 const context=reactive(raw),values={};for(const [key,getter]of Object.entries(layout.computed)){values[key]=computed(()=>getter.call(context));Object.defineProperty(raw,key,{get:()=>values[key].value,configurable:true});}for(const [key,method]of Object.entries(layout.methods))context[key]=method.bind(context);return context;
}
test('real layout computed hides TopSide zero/one choices and restores two without changing collapse preference',async()=>{
 for(const opened of [true,false]){const c=instance(opened);for(const [root,show,margin]of [['/zero',false,'0px'],['/one',false,'0px'],['/two',true,opened?'240px':'54px'],['/one',false,'0px'],['/two',true,opened?'240px':'54px']]){c.selectNavigationRoot(c.permission_routes.find(r=>r.path===root));await nextTick();assert.equal(c.showSidebar,show);assert.equal(c.GetMainContainerMicroiStyle().marginLeft,margin);assert.equal(c.sidebar.opened,opened);assert.equal(c.saved.length,0);}}
 assert.match(descriptor.template.content,/<MciResizablePane v-if="showSidebar"/);assert.match(descriptor.template.content,/:hybrid-has-sidebar="showSidebar"/);
});
test('permission/visibility refresh and nested groups react from actual leaf choices, not unfiltered array length',async()=>{
 const c=instance();c.selectedNavigationRoot='/two';c.permission_routes[2].children[1].hidden=true;await nextTick();assert.equal(c.showSidebar,false);
 c.permission_routes[2].children.push(node('numeric',undefined,{Display:0}),node('text',undefined,{Display:'0'}),{path:'no-meta'});await nextTick();assert.equal(c.showSidebar,false);
 c.permission_routes[2].children[1].hidden=false;await nextTick();assert.equal(c.showSidebar,true);
 c.permission_routes[2].children=[node('folder',[node('a'),node('b')])];await nextTick();assert.equal(c.showSidebar,true,'one folder must not make its second authorized leaf unreachable');c.permission_routes[2].children[0].children.pop();await nextTick();assert.equal(c.showSidebar,false);
});
test('Top/Side, mobile, anonymous shell and explicit classic-left controls retain existing boundaries',()=>{
 const c=instance();c.selectedNavigationRoot='/one';c.SysConfig.NavigationLayout='Side';assert.equal(c.showSidebar,true);c.SysConfig.NavigationLayout='Top';assert.equal(c.showSidebar,false);c.SysConfig.NavigationLayout='TopSide';assert.equal(c.showSidebar,false);
 c.selectedNavigationRoot='/two';assert.equal(c.showSidebar,true);c.diyStore.IsPhoneView=true;assert.equal(c.showSidebar,false);c.diyStore.IsPhoneView=false;c.ShowClassicLeft=0;assert.equal(c.showSidebar,false);c.ShowClassicLeft=1;c.$route.matched=[{meta:{hideShellForAnonymous:true}}];c.diyStore.GetCurrentUser.Id='';assert.equal(c.showSidebar,false);
});
