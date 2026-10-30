import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = process.env.MICROI_SANITIZER_TEST_SOURCE
  ? fs.readFileSync(process.env.MICROI_SANITIZER_TEST_SOURCE,'utf8')
  : JSON.parse(fs.readFileSync(new URL('./app.microi.saas-engine.json',import.meta.url),'utf8'))
    .SysApiEngines.find(e=>e.ApiEngineKey==='admin_get_empty_database_sanitization_sql').ApiV8Code;
const classifier=source.slice(source.indexOf('var corePlatformApplicationKeys ='),source.indexOf('\nfunction collectPackageTableNames'));

test('新空库品牌图片不能继续引用未随安装分发的官方上传文件',()=>{
  assert.match(source,/EMPTY_DATABASE_PORTABLE_BRANDING_V[12]/);
  for(const field of ['FaviconIco','DesktopBgImg','AppLoginBgImg','LoginBgImg','AppIndexSlideshow','AppWorkSlideshow'])
    assert.ok(source.includes(`${field}=''`),field);
});

test('空库为移动页头提供可移植官方Logo，不触发缺失静态SVG回退',()=>{
  assert.match(source,/EMPTY_DATABASE_PORTABLE_BRANDING_V2/);
  assert.ok(source.includes("SysLogo='https://file.microi.net/itdos/img/202608/microi-red-256-1785693404.png'"));
});

test('分发 SaaS 包不含官方空库发行按钮，模板清理也显式删除该入口',()=>{
  const pkg=JSON.parse(fs.readFileSync(new URL('./app.microi.saas-engine.json',import.meta.url),'utf8'));
  for(const menu of pkg.SysMenus||[])for(const field of ['PageBtns','MoreBtns','FormBtns'])
    assert.ok(!JSON.stringify(menu[field]||'').includes('admin-build-sanitized-empty-database-page-btn'));
  assert.match(source,/JSON_REMOVE\(PageBtns,[\s\S]*admin-build-sanitized-empty-database-page-btn/);
});

test('完整官方空库保留全部平台应用，不按启动白名单误删通知、角色与首页接口',()=>{
  const ctx=vm.createContext({text:x=>String(x??'').trim()});
  vm.runInContext(classifier,ctx);
  for(const key of ['app.microi.message-notification','app.microi.sys-role','app.microi.index-ai-chat',
    'app.microi.saas-engine','app.microi.ai-engine','app.microi.page-engine','microi-wechat-content-security']) {
    assert.equal(ctx.isCorePlatformApp({AppKey:key,ApplicationType:'Platform',IsApprove:1}),true,key);
  }
  assert.equal(ctx.isCorePlatformApp({AppKey:'app.microi.business',ApplicationType:'Web'}),false);
  assert.equal(ctx.isCorePlatformApp({AppKey:'customer-app',ApplicationType:'MicroService'}),false);
  assert.equal(ctx.isCorePlatformApp({AppKey:'app.microi.sys-monitor',ApplicationType:'Platform',IsApprove:0}),false);
  assert.match(source,/COALESCE\(IsApprove,0\)=1/);
});

test('首页是平台定义，不能被通用运行数据清理清空；未知运行表仍须清空',()=>{
  const start=source.indexOf('var portableSeedTableMap = {}');
  const end=source.indexOf('var cleanupOperationalResidueSql =',start);
  const ctx=vm.createContext({applicationTableMap:{},operationalResidueTableNames:[],
    allPhysicalTableMap:{mic_page:'mic_page',mic_print:'mic_print',wf_flowdesign:'wf_flowdesign',
      wf_node:'wf_node',wf_line:'wf_line',customer_runtime:'customer_runtime'}});
  vm.runInContext(source.slice(start,end),ctx);
  assert.ok(!ctx.operationalResidueTableNames.includes('mic_page'));
  for(const name of ['customer_runtime','mic_print','wf_flowdesign','wf_node','wf_line'])
    assert.ok(ctx.operationalResidueTableNames.includes(name),name);
});

test('软删除但仍已审批的旧平台包不能进入完整空库保留分类',()=>{
  const ctx=vm.createContext({text:x=>String(x??'').trim()});
  vm.runInContext(classifier,ctx);
  assert.equal(ctx.isCorePlatformApp({AppKey:'app.microi.vision',ApplicationType:'Platform',IsApprove:1,IsDeleted:1}),false);
  assert.equal(ctx.isCorePlatformApp({AppKey:'app.microi.vision',ApplicationType:'Platform',IsApprove:1,IsDeleted:0}),true);
  // 物理盘点必须保留删除状态，且 SQL 生成阶段按相同条件清理旧包。
  assert.match(source,/SELECT Id, AppId, AppKey, AppVersion, ApplicationType, AppType, IsApprove, IsDeleted/);
  assert.match(source,/COALESCE\(IsApprove,0\)=1 AND COALESCE\(IsDeleted,0\)=0/);
});

test('空库不保留已失去绑定表的旧隐藏页面组件菜单，且清理不触碰可见或有子项的菜单',()=>{
  const start=source.indexOf('-- EMPTY_DATABASE_UNUSED_HIDDEN_COMPONENT_MENU_V1');
  assert.ok(start>=0,'Known obsolete hidden component binding needs an explicit scoped cleanup');
  const sql=source.slice(start,source.indexOf(';',start)+1);
  assert.match(sql,/m\.Id='d0c3530c-20df-48a8-9e42-c221c4200ac0'/);
  assert.match(sql,/m\.DiyTableId='3e5e8d3d-8463-4352-bb35-4bf528f944ef'/);
  assert.match(sql,/m\.Url='\/yemianzujian'/);
  assert.match(sql,/COALESCE\(m\.Display,0\)=0/);
  assert.match(sql,/COALESCE\(m\.HasChild,0\)=0/);
  assert.match(sql,/t\.Id IS NULL/);
  assert.match(sql,/LEFT JOIN sys_menu child ON child\.ParentId=m\.Id/);
  assert.match(sql,/child\.Id IS NULL/);
  assert.match(sql,/DELETE m, rl FROM sys_menu m/);
  assert.match(sql,/LEFT JOIN sys_rolelimit rl ON rl\.FkId=m\.Id/);
  assert.ok(start>source.indexOf('DELETE f FROM diy_field f LEFT JOIN diy_table'));
});
