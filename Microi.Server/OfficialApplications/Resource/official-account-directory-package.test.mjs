import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {configureOfficialAccountDirectoryPackage,ACCOUNT_MENU_ID,ACCOUNT_TREE_ID} from './configure-official-account-directory-resource.mjs';
import {MATERIAL_RELEASE_TITLE,MATERIAL_RELEASE_TIME,MATERIAL_RELEASE_CONTENT} from './configure-theme-material-resource.mjs';

const read = file => JSON.parse(fs.readFileSync(new URL(file,import.meta.url),'utf8'));
const source = read('./official-account-directory.definition.json');
const pkg = read('./app.microi.sys_user.json');

test('账号目录投影保留身份安全动作和偏好接口，跨端卡片及依赖完整', () => {
    const before=structuredClone(pkg), result=configureOfficialAccountDirectoryPackage(pkg,source,'sys_user').model;
    assert.deepEqual(pkg,before,'生成不能修改调用方输入');
    const oldMenu=before.SysMenus.find(item=>item.Id===ACCOUNT_MENU_ID),menu=result.SysMenus.find(item=>item.Id===ACCOUNT_MENU_ID);
    for(const key of ['MoreBtns','FormBtns','PageBtns','PageTabs','SqlWhere','FieldPermissions']) assert.deepEqual(menu[key],oldMenu[key],key);
    assert.deepEqual(result.SysApiEngines,before.SysApiEngines);
    assert.equal(menu.ComponentName,'搜索+卡片');
    assert.equal(menu.ComponentPath,'/diy/left-right/LeftTreeJoinRightForm');
    assert.equal(menu.DiyTableName,'sys_user');
    const card=JSON.parse(menu.ViewSchema).Views.find(item=>item.Scene==='Card');
    assert.equal(card.Device,'All');
    assert.equal(card.Layout.Card.TitleField,'Name');
    for(const name of ['DeptName','RoleIds','Jobs']) assert.ok(card.Layout.Card.Fields.some(item=>item.Name===name));
    const selected=JSON.parse(menu.SelectFields).map(item=>item.Name);
    for(const name of ['Avatar','Name','Account','State','DeptId','DeptIds','DeptName','RoleIds','Jobs','No','CreateTime','Email']) assert.ok(selected.includes(name),name);
    assert.ok(!selected.some(name=>/pwd|password|token|secret|apikey/i.test(name)));
});

test('组织树按主部门或兼职路径匹配，保留分组并避免相似Id和空Id混入', () => {
    const row=source.DataSets[0].Rows[0];
    assert.equal(row.Id,ACCOUNT_TREE_ID);
    assert.equal(row.GuanlianBD,'sys_dept');
    const V8={Form:{Id:'department-1'}};
    vm.runInNewContext(row.ShujieDDJSJ,{V8});
    const conditions=JSON.parse(JSON.stringify(V8.Result.PropsWhere));
    assert.deepEqual(conditions,[{Name:'DeptId',Type:'=',Value:'department-1',GroupStart:true},{AndOr:'OR',Name:'DeptIds',Type:'Like',Value:'"department-1"',GroupEnd:true}]);
    const matches=row=>row.DeptId===conditions[0].Value || String(row.DeptIds||'').includes(conditions[1].Value);
    assert.equal(matches({DeptId:'department-1'}),true);
    assert.equal(matches({DeptId:'other',DeptIds:'[["root","department-1"]]'}),true);
    assert.equal(matches({DeptId:'other',DeptIds:'["department-10"]'}),false);
    assert.equal(matches({DeptId:null,DeptIds:null}),false);
});

test('唯一配置种子具备完整物理闭包，不携带账号/部门业务行；重跑与同批不重复升版', () => {
    const result=configureOfficialAccountDirectoryPackage(pkg,source,'sys_user').model;
    const table=result.DiyTables.find(item=>item.Name.toLowerCase()==='diy_leftjoinrightview');
    assert.ok(table);
    assert.ok(result.DDLStatements.some(item=>item.TableName.toLowerCase()==='diy_leftjoinrightview' && /^CREATE TABLE/i.test(item.DDL)));
    const set=result.DataSets.find(item=>item.Rows.some(row=>row.Id===ACCOUNT_TREE_ID));
    assert.equal(set.ConflictPolicy,'UpsertById');
    assert.equal(set.Rows.filter(row=>row.Id===ACCOUNT_TREE_ID).length,1);
    for(const name of Object.keys(set.Rows.find(row=>row.Id===ACCOUNT_TREE_ID))) {
        assert.ok(result.PhysicalColumns.some(item=>item.TABLE_NAME.toLowerCase()==='diy_leftjoinrightview' && item.COLUMN_NAME.toLowerCase()===name.toLowerCase()),name);
    }
    assert.ok(!result.DataSets.some(item=>['sys_user','sys_dept'].includes(item.TableName.toLowerCase())));
    assert.deepEqual(configureOfficialAccountDirectoryPackage(result,source,'sys_user'),{model:result,changed:false});
    const sameBatch=structuredClone(pkg);
    sameBatch.PackageInfo.ChangeLog={Title:MATERIAL_RELEASE_TITLE,Content:MATERIAL_RELEASE_CONTENT.sys_user,ReleaseTime:MATERIAL_RELEASE_TIME};
    assert.equal(configureOfficialAccountDirectoryPackage(sameBatch,source,'sys_user').model.PackageInfo.Version,pkg.PackageInfo.Version);
});

test('SaaS配置投影保留全部角色树和其它种子，账号菜单仍只由系统账号责任包交付', () => {
    const original=read('./app.microi.saas-engine.json'),result=configureOfficialAccountDirectoryPackage(original,source,'saas-engine').model;
    assert.deepEqual(result.SysMenus,original.SysMenus);
    const beforeRows=original.DataSets.flatMap(item=>item.Rows||[]),afterRows=result.DataSets.flatMap(item=>item.Rows||[]);
    for(const row of beforeRows) assert.deepEqual(afterRows.find(item=>item.Id===row.Id),row);
    assert.equal(afterRows.filter(item=>item.Id===ACCOUNT_TREE_ID).length,1);
});
