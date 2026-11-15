import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const tableName='sys_osclients';
const definitions=[
  {name:'SearchEngineConsoleUrl',label:'搜索引擎控制台地址',route:'/search-engine-management',url:'/mic-search-engine'},
  {name:'MinIOConsoleUrl',label:'MinIO控制台地址',route:'/object-storage-management',url:'/mic-object-storage'},
];
const fieldKeys=['Id','TableId','Name','Label','Component','Type','Sort','Visible','AppVisible','Readonly','FormWidth','TableWidth','TableAlign','Data','Config','V8Code','KeyupV8Code','V8TmpEngineTable','V8TmpEngineForm'];
const menuKeys=['Id','Name','ParentId','Url','Sort','Icon','IconClass','Display','AppDisplay','HasChild','IsDeleted','Description'];
const choose=(row,keys)=>Object.fromEntries(keys.filter(key=>Object.hasOwn(row,key)).map(key=>[key,structuredClone(row[key])]));
const unique=(rows,predicate,label)=>{const matches=rows.filter(predicate);assert.equal(matches.length,1,`${label} 必须唯一`);return matches[0];};

// 官方母版只交付字段/菜单定义；控制台URL值继续归租户，不读取或生成配置数据行。
// 页面绑定来自本次已验证运行包的路由快照，不猜页面Id，也不修改其它包的业务资源。
export function ensureSystemEngineManagementResources(pkg,{fields,menus,parentId}={}) {
  const destination=pkg;
  pkg=structuredClone(pkg);
  assert.equal(pkg.PackageInfo?.AppId,'app.microi.saas-engine','资源必须由SaaS引擎责任包交付');
  assert.ok(Array.isArray(fields)&&Array.isArray(menus)&&typeof parentId==='string'&&parentId,'必须提供已回读母版字段/菜单与父菜单');
  const table=unique(pkg.DiyTables||[],row=>row.Name===tableName,'SaaS配置表');
  let tabs=table.Tabs; if(typeof tabs==='string')tabs=JSON.parse(tabs);
  const tab=unique(tabs||[],row=>row.Name==='后端运行配置','后端运行配置Tab');
  const bundle=unique(pkg.ApplicationBundles||[],row=>row.Application?.AppKey==='microi-platform-service','平台微服务运行包');
  assert.ok(bundle.MicroService?.Id,'运行包缺少服务Id');
  pkg.DiyFields||=[];pkg.PhysicalColumns||=[];pkg.SysMenus||=[];
  unique(pkg.SysMenus,row=>row.Id===parentId,'系统引擎父菜单');
  const before=JSON.stringify(pkg);
  const changed=[];
  for(const definition of definitions){
    const motherField=unique(fields,row=>row.Name===definition.name,'母版字段 '+definition.name);
    assert.equal(motherField.TableId,table.Id,'字段须属于当前责任表');
    assert.equal(motherField.Type?.toLowerCase(),'varchar(2000)','控制台地址字段类型必须保持母版定义');
    assert.equal(motherField.Component,'Text','控制台地址字段须为普通文本');
    assert.ok(motherField.Id,'母版字段缺少稳定Id');
    const incoming={...choose(motherField,fieldKeys),TableName:tableName,Tab:tab.Id,FormWidth:null};
    const existing=pkg.DiyFields.filter(row=>row.TableId===table.Id&&row.Name===definition.name);
    assert.ok(existing.length<=1,'字段身份重复');
    const collision=pkg.DiyFields.find(row=>row.Id===incoming.Id&&!(row.TableId===table.Id&&row.Name===definition.name));
    assert.equal(collision,undefined,'母版字段Id被其它资源占用');
    if(existing.length){assert.equal(existing[0].Id,incoming.Id,'母版与候选字段身份不同，须先审查');Object.assign(existing[0],incoming);}
    else pkg.DiyFields.push(incoming);
    const column=pkg.PhysicalColumns.filter(row=>row.TABLE_NAME===tableName&&row.COLUMN_NAME===definition.name);
    assert.ok(column.length<=1,'物理列身份重复');
    if(column.length){
      assert.equal(column[0].COLUMN_TYPE.toLowerCase(),'varchar(2000)','不得默默修改既有物理列类型');
    }else{
      const ordinal=Math.max(0,...pkg.PhysicalColumns.filter(row=>row.TABLE_NAME===tableName).map(row=>Number(row.ORDINAL_POSITION)||0))+1;
      pkg.PhysicalColumns.push({TABLE_NAME:tableName,COLUMN_NAME:definition.name,COLUMN_TYPE:'varchar(2000)',DATA_TYPE:'varchar',IS_NULLABLE:'YES',COLUMN_DEFAULT:null,COLUMN_COMMENT:motherField.Label||definition.label,COLUMN_KEY:'',EXTRA:'',ORDINAL_POSITION:ordinal});
    }
    const motherMenu=unique(menus,row=>row.Url===definition.url,'母版菜单 '+definition.url);
    assert.ok(motherMenu.Id,'母版菜单缺少稳定Id');
    assert.equal(motherMenu.ParentId,parentId,'菜单必须位于实际系统引擎父菜单');
    const route=unique(bundle.Routes||[],row=>row.RoutePath===definition.route,'已提交运行路由 '+definition.route);
    assert.ok(route.Id,'运行路由缺少页面Id');
    const nextMenu={...choose(motherMenu,menuKeys),OpenType:'MicroService',ComponentPath:'/micro-app/host',ComponentName:'MicroService',IsMicroiService:1,MicroServiceKey:'microi-platform-service',MsKey:'microi-platform-service',MicroServiceRoutePath:definition.route,MicroServiceId:bundle.MicroService.Id,MicroServicePageId:route.Id,Display:1,AppDisplay:1,HasChild:0,IsDeleted:0};
    const prior=pkg.SysMenus.filter(row=>row.Url===definition.url||row.Id===nextMenu.Id);
    assert.ok(prior.length<=1,'菜单Id/URL存在歧义');
    if(prior.length){assert.equal(prior[0].Id,nextMenu.Id,'现有URL的母版菜单身份不同');Object.assign(prior[0],nextMenu);}
    else pkg.SysMenus.push(nextMenu);
    changed.push({field:definition.name,fieldId:motherField.Id,menu:definition.url,menuId:motherMenu.Id,route:definition.route,pageId:route.Id});
  }
  Object.assign(pkg.PackageInfo,{FieldCount:pkg.DiyFields.length,PhysicalColumnCount:pkg.PhysicalColumns.length,MenuCount:pkg.SysMenus.length});
  const result={changed:JSON.stringify(pkg)!==before,resources:changed,packageVersion:pkg.PackageInfo.Version};
  Object.assign(destination,pkg);
  return result;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const argument=name=>{const values=process.argv.slice(2).filter(value=>value.startsWith(name+'='));assert.equal(values.length,1,`${name} 必须提供唯一绝对文件路径`);const value=values[0].slice(name.length+1);assert.ok(path.isAbsolute(value),`${name} 必须是绝对路径`);return value;};
  const packageFile=argument('--package'),motherFile=argument('--mother');
  const pkg=JSON.parse(await fs.readFile(packageFile,'utf8')),mother=JSON.parse(await fs.readFile(motherFile,'utf8'));
  const result=ensureSystemEngineManagementResources(pkg,mother);
  if(process.argv.includes('--verify-only'))assert.equal(result.changed,false,'SaaS管理入口声明尚未同步');
  else if(result.changed)await fs.writeFile(packageFile,JSON.stringify(pkg,null,2)+'\n');
  console.log(JSON.stringify({...result,verified:process.argv.includes('--verify-only')}));
}
