import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = process.env.MICROI_SANITIZER_TEST_SOURCE
  ? fs.readFileSync(process.env.MICROI_SANITIZER_TEST_SOURCE,'utf8')
  : JSON.parse(fs.readFileSync(new URL('./app.microi.saas-engine.json',import.meta.url),'utf8'))
    .SysApiEngines.find(e=>e.ApiEngineKey==='admin_get_empty_database_sanitization_sql').ApiV8Code;
const classifier=source.slice(source.indexOf('var corePlatformApplicationKeys ='),source.indexOf('\nfunction collectPackageTableNames'));

test('完整官方空库保留全部平台应用，不按启动白名单误删通知、角色与首页接口',()=>{
  const ctx=vm.createContext({text:x=>String(x??'').trim()});
  vm.runInContext(classifier,ctx);
  for(const key of ['app.microi.message-notification','app.microi.sys-role','app.microi.index-ai-chat',
    'app.microi.saas-engine','app.microi.ai-engine','app.microi.page-engine','microi-wechat-content-security']) {
    assert.equal(ctx.isCorePlatformApp({AppKey:key,ApplicationType:'Platform'}),true,key);
  }
  assert.equal(ctx.isCorePlatformApp({AppKey:'app.microi.business',ApplicationType:'Web'}),false);
  assert.equal(ctx.isCorePlatformApp({AppKey:'customer-app',ApplicationType:'MicroService'}),false);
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
