import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureSystemEngineManagementResources} from './system-engine-management-resources.mjs';

function fixture(){
  const fields=[['SearchEngineConsoleUrl','搜索引擎控制台地址'],['MinIOConsoleUrl','MinIO控制台地址']].map(([Name,Label],index)=>({Id:'mother-field-'+index,TableId:'saas-table',Name,Label,Component:'Text',Type:'varchar(2000)',Visible:1,AppVisible:1,FormWidth:null,Sort:9991+index}));
  const menus=[['/mic-search-engine','搜索引擎'],['/mic-object-storage','对象存储']].map(([Url,Name],index)=>({Id:'mother-menu-'+index,ParentId:'system-parent',Url,Name,Sort:220+index}));
  const pkg={PackageInfo:{AppId:'app.microi.saas-engine',Version:'v8.8.32'},DiyTables:[{Id:'saas-table',Name:'sys_osclients',Tabs:JSON.stringify([{Id:'runtime-tab',Name:'后端运行配置'}])}],DiyFields:[{Id:'existing-field',TableId:'saas-table',Name:'OtherSetting'}],PhysicalColumns:[],SysMenus:[{Id:'system-parent',Name:'系统引擎'},{Id:'other-menu',Name:'原菜单'}],DataSets:[{TableName:'unrelated',Rows:[{Id:'preserved-value',Value:'kept'}]}],ApplicationBundles:[{Application:{AppKey:'microi-platform-service'},MicroService:{Id:'runtime-service'},Routes:[{Id:'actual-runtime-page-search',RoutePath:'/search-engine-management'},{Id:'actual-runtime-page-storage',RoutePath:'/object-storage-management'}]}]};
  return {pkg,metadata:{fields,menus,parentId:'system-parent'}};
}

test('SaaS package takes mother identities and runtime page bindings without tenant config rows',()=>{
  const {pkg,metadata}=fixture(),seeds=structuredClone(pkg.DataSets);
  metadata.menus[0].IconClass='Search';
  metadata.menus[1].IconClass='FolderOpened';
  const result=ensureSystemEngineManagementResources(pkg,metadata);
  assert.equal(result.changed,true);
  assert.equal(pkg.PackageInfo.Version,'v8.8.32');
  assert.deepEqual(pkg.DataSets,seeds);
  assert.deepEqual(pkg.DiyFields.map(f=>f.Name),['OtherSetting','SearchEngineConsoleUrl','MinIOConsoleUrl']);
  assert.equal(pkg.DiyFields[1].Tab,'runtime-tab');
  assert.equal(pkg.DiyFields[1].FormWidth,null);
  assert.equal(pkg.PhysicalColumns.length,2);
  assert.equal(pkg.PhysicalColumns[0].COLUMN_DEFAULT,null);
  assert.equal(pkg.SysMenus[2].Id,'mother-menu-0');
  assert.equal(pkg.SysMenus[2].IconClass,'Search');
  assert.equal(pkg.SysMenus[3].IconClass,'FolderOpened');
  assert.equal(pkg.SysMenus[2].MicroServicePageId,'actual-runtime-page-search');
  assert.equal(pkg.SysMenus[3].MicroServicePageId,'actual-runtime-page-storage');
  assert.equal(pkg.SysMenus[2].MicroServiceId,'runtime-service');
  assert.equal(pkg.SysMenus[2].Display,1);assert.equal(pkg.SysMenus[2].AppDisplay,1);
  const after=JSON.stringify(pkg);
  assert.equal(ensureSystemEngineManagementResources(pkg,metadata).changed,false);
  assert.equal(JSON.stringify(pkg),after);
});

test('missing or ambiguous committed route rejects the package without partial mutation',()=>{
  for(const duplicate of [false,true]){
    const {pkg,metadata}=fixture();
    if(duplicate)pkg.ApplicationBundles[0].Routes.push({...pkg.ApplicationBundles[0].Routes[1]});
    else pkg.ApplicationBundles[0].Routes.pop();
    const before=JSON.stringify(pkg);
    assert.throws(()=>ensureSystemEngineManagementResources(pkg,metadata),/已提交运行路由/);
    assert.equal(JSON.stringify(pkg),before);
  }
});

test('mother field or menu identity drift fails closed and preserves prior business metadata',()=>{
  for(const mutate of [
    f=>{f.metadata.fields[0].TableId='another-table';},
    f=>{f.metadata.fields[0].Type='mediumtext';},
    f=>{f.metadata.menus[0].ParentId='another-parent';},
    f=>{f.pkg.DiyFields.push({Id:'collision',TableId:'saas-table',Name:'SearchEngineConsoleUrl'});},
    f=>{f.pkg.SysMenus.push({Id:'prior-menu-id',Url:'/mic-search-engine'});},
  ]){
    const value=fixture();mutate(value);const before=JSON.stringify(value.pkg);
    assert.throws(()=>ensureSystemEngineManagementResources(value.pkg,value.metadata));
    assert.equal(JSON.stringify(value.pkg),before);
  }
});
