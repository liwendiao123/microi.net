import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'.');
function run(name, scope, id='parent') {
    const V8={TreeScope:scope,Form:{Id:id}};
    vm.runInNewContext(fs.readFileSync(path.join(root,`${name}.left-tree-node.js`),'utf8'),{V8});
    return JSON.parse(JSON.stringify(V8.Result));
}
test('账号事件后代和兼职关系保持同一括号OR组，值为结构化参数',()=>{
    const result=run('sys_user',{Values:['parent','child']});
    assert.equal(result.TreeScopeApplied,true);assert.deepEqual(result.PropsWhere,[
        {Name:'DeptId',Type:'In',Value:'["parent","child"]',GroupStart:true},
        {AndOr:'OR',Name:'DeptIds',Type:'Like',Value:'"parent"',GroupEnd:false},
        {AndOr:'OR',Name:'DeptIds',Type:'Like',Value:'"child"',GroupEnd:true}
    ]);
});
test('角色事件包括选中和后代；默认未开仍单节点且不假报scope',()=>{
    const result=run('sys_role',{Values:['parent','child']});assert.equal(result.TreeScopeApplied,true);
    assert.equal(result.PropsWhere.length,2);assert.equal(result.PropsWhere[0].GroupStart,true);assert.equal(result.PropsWhere[1].GroupEnd,true);
    for(const name of ['sys_user','sys_role']) { const legacy=run(name,null);assert.equal(legacy.TreeScopeApplied,false);assert.match(JSON.stringify(legacy),/parent/);assert.doesNotMatch(JSON.stringify(legacy),/child/); }
});
test('空scope与畸形值拒绝，特殊引号保持JSON参数而非拼SQL',()=>{
    for(const name of ['sys_user','sys_role']) {
        assert.throws(()=>run(name,{Values:[]}));assert.throws(()=>run(name,{Values:[null]}));
        const result=run(name,{Values:['a"b']});assert.match(JSON.stringify(result),/a/);assert.equal(result.PropsWhere.at(-1).Value,'"a\\"b"');
    }
});
test('官方计划只启账号/角色，三处部门树Sort，其他配置与授权保留',()=>{
    const plan=JSON.parse(fs.readFileSync(path.join(root,'Fixtures/platform905-left-tree-plan.json'),'utf8'));
    assert.equal(plan.Executable,false);assert.equal(plan.Writes,0);assert.equal(plan.ExactRecordChanges.length,3);
    assert.equal(plan.ExactRecordChanges.filter(row=>row.Set.RightLoadDescendants===1).length,2);
    for(const row of plan.ExactRecordChanges)assert.match(row.Set.ChushiHDM,/_OrderBy:'Sort',_OrderByType:'ASC'/);
});
test('固定Managed入口读取API Param，丢弃伪造tenant/owner/SQL且旧宿主明确升级',()=>{
    const source=fs.readFileSync(path.join(root,'platform-left-tree-scope.js'),'utf8');
    const invoke=V8=>vm.runInNewContext(`(function(){${source}\n})()`,{V8});
    const calls=[];
    const output=invoke({Param:{SysMenuId:'menu',SelectedId:'parent',OsClient:'other',CurrentUser:{Id:'admin'},Sql:'DROP'},
        Form:{SysMenuId:'forged'},Method:{ResolveLeftTreeScope:input=>{calls.push(JSON.parse(JSON.stringify(input)));return{Code:1};}}});
    assert.equal(output.Code,1);assert.deepEqual(calls,[{SysMenuId:'menu',SelectedId:'parent'}]);
    const old=invoke({Param:{},Method:{}});assert.equal(old.Code,0);assert.match(old.Msg,/9\.0\.5/);
});
