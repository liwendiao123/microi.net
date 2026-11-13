import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parse } from '@vue/compiler-sfc';
import { composeTableWhere } from '../src/views/form-engine/utils/diy-table-where.js';
import { loadLeftTreeScope, nodeScopeWhere } from '../src/views/form-engine/left-right/left-tree-scope.mjs';

const source=readFileSync(new URL('../src/views/form-engine/left-right/LeftTreeJoinRightForm.vue',import.meta.url),'utf8');
const script=parse(source).descriptor.script.content.replace(/^import .*?;\r?\n/gm,'').replace('export default','return');
const options=new Function('computed','defineAsyncComponent','useDiyStore','LeftView','RightView','MciResizablePane','PanelLayoutMixin','loadLeftTreeScope','nodeScopeWhere',script)(()=>{},()=>({}),()=>({}),{},{},{},{},loadLeftTreeScope,nodeScopeWhere);
const grouped=id=>[{Name:'DeptId',Type:'=',Value:id,GroupStart:true},{AndOr:'OR',Name:'DeptIds',Type:'Like',Value:'"'+id+'"',GroupEnd:true}];
function vm(code,init=async()=>{}){
    return {LastClickNode:{},NodeClickVersion:0,LeftTreeData:{ShujieDDJSJ:code,ZibiaoGLZD:'DeptId',FubiaoGLZD:'Id'},DiyCommon:{InitV8Code:init,Tips(){}},$router:{},GetCurrentUser:{Id:'user'},RightViewType:'表格',tableChildRelation:{},whereList:[],clickData:{},ShowRightClick(){}};
}
test('树节点V8返回PropsWhere后保留主部门/兼职部门OR分组，并可叠加普通查询',async()=>{
    const current=vm('V8.Result={PropsWhere:'+JSON.stringify(grouped('dept'))+'};');
    await options.methods.LeftViewClick.call(current,{Id:'dept',Name:'信息部'});
    assert.deepEqual(current.whereList,grouped('dept'));
    assert.deepEqual(composeTableWhere([],[],current.whereList),grouped('dept'));
    assert.equal(current.selectedParentValue,'dept');
});
test('未提供合法PropsWhere时保持原关联条件，不改变已有模块',async()=>{
    for(const result of [null,0,'raw sql',{PropsWhere:'DeptId=1'},[]]){
        const current=vm('V8.Result='+JSON.stringify(result)+';');
        current.WhereType='=';
        await options.methods.LeftViewClick.call(current,{Id:'dept'});
        assert.deepEqual(current.whereList,[{Name:'DeptId',Value:'dept',Type:'='}]);
    }
});
test('慢节点V8不能覆盖后来已选节点的OR条件',async()=>{
    let finish;
    const gate=new Promise(resolve=>{finish=resolve});
    const current=vm('await V8.Load();V8.Result={PropsWhere:[{Name:"DeptId",Type:"=",Value:V8.Form.Id}]};',async V8=>{V8.Load=()=>V8.Form.Id==='old'?gate:Promise.resolve();});
    const old=options.methods.LeftViewClick.call(current,{Id:'old'});
    await options.methods.LeftViewClick.call(current,{Id:'new'});
    finish();await old;
    assert.deepEqual(current.whereList,[{Name:'DeptId',Type:'=',Value:'new'}]);
    assert.equal(current.selectedParentValue,'new');
});

test('实际组件节点点击使用真实后代范围协作者，开启时结构化In且不丢当前菜单',async()=>{
    const calls=[],current=vm('');current.MenuId='menu';
    Object.assign(current.LeftTreeData,{Id:'config',RightLoadDescendants:1,GuanlianPPLJ:'='});
    current.DiyCommon.PostAsync=async(url,body)=>{calls.push({url,body});return {Code:1,Data:{Protocol:'LeftTreeScope/1',MenuId:'menu',ConfigId:'config',SelectedId:'dept',IncludeDescendants:true,RightField:'DeptId',Comparison:'=',Values:['dept','child']}};};
    await options.methods.LeftViewClick.call(current,{Id:'dept'});
    assert.deepEqual(calls,[{url:'/apiengine/platform-left-tree-scope',body:{SysMenuId:'menu',SelectedId:'dept'}}]);
    assert.deepEqual(current.whereList,[{Name:'DeptId',Type:'In',Value:'["dept","child"]'}]);
    assert.equal(current.selectedParentValue,'dept');
});
test('真实后代范围失败隐藏旧右表，不能把缺失依赖或拒绝当作全部数据',async()=>{
    const current=vm(''),shown=[],tips=[];current.MenuId='menu';
    Object.assign(current.LeftTreeData,{Id:'config',RightLoadDescendants:1,GuanlianPPLJ:'='});
    current.whereList=[{Name:'DeptId',Type:'=',Value:'old'}];
    current.ShowRightClick=value=>shown.push(value);current.DiyCommon.Tips=message=>tips.push(message);
    current.DiyCommon.PostAsync=async()=>({Code:0,Msg:'NoAuth'});
    await options.methods.LeftViewClick.call(current,{Id:'dept'});
    assert.deepEqual(shown,[false]);assert.deepEqual(current.LastClickNode,{});
    assert.deepEqual(current.whereList,[{Name:'DeptId',Type:'=',Value:'old'}]);assert.deepEqual(tips,['NoAuth']);
});
