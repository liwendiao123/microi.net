import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from '@playwright/test';

test('真实角色组件支持全局三Tab、lazy重挂载、共享草稿和只读/切角色/新角色',async()=>{
    const browser=await chromium.launch({headless:true}),page=await browser.newPage({viewport:{width:1400,height:900}});
    const origin=process.env.MICROI_TEST_VITE_URL||'http://localhost:61500',url=new URL('/__mci_role_sections__',origin).href;
    const css=readFileSync(new URL('../node_modules/element-plus/dist/index.css',import.meta.url),'utf8'),errors=[],network=[],mcpCalls=[];
    page.on('pageerror',error=>errors.push(error.message));
    try{
        await page.route('**/*',route=>{const req=route.request();if(new URL(req.url()).pathname==='/apiengine/platform-sys-role'){
            const param=req.postDataJSON();mcpCalls.push({Action:param.Action,RoleId:param.RoleId});assert.equal(param.Action,'GetMcpRolePermissions','only mocked reads are allowed');
            return route.fulfill({contentType:'application/json',body:JSON.stringify({Code:1,Data:[{Id:param.RoleId,Name:'本地验收角色',Level:100,Policy:{Enabled:false,Scope:'Role',CanWrite:false,CanDelete:false},Version:`v-${param.RoleId}`}],DataCount:1})});
        }if(!['GET','HEAD'].includes(req.method())||/\/api(?:engine)?\//i.test(req.url())){network.push({method:req.method(),path:new URL(req.url()).pathname});return route.abort('blockedbyclient');}return route.fallback();});
        await page.route(url,route=>route.fulfill({contentType:'text/html',body:`<html><head><style>${css}body{margin:0;padding:20px;color:#172033;background:#f5f7fb}#fixture{max-width:1320px}</style></head><body><div id="fixture"></div></body></html>`}));
        await page.goto(url);
        await page.evaluate(async()=>{
            const [{createApp,h,reactive,ref,nextTick},{default:ElementPlus,ElTabs,ElTabPane},{default:Role},{default:pinia,useDiyStore},{default:DevComponent},{default:formUtils},{buildFormPresentationSections},{createI18n}]=await Promise.all([import('/node_modules/.vite/deps/vue.js'),import('/node_modules/.vite/deps/element-plus.js'),import('/src/views/system/components/sysrole-permission-field.vue'),import('/src/pinia/index.js'),import('/src/views/form-engine/diy-field-component/diy-devcomponent.vue'),import('/src/views/form-engine/mixins/form-utils.mixin.js'),import('/src/views/form-engine/form-presentation-runtime.js'),import('/node_modules/.vite/deps/vue-i18n.js')]);
            const form=reactive({Id:'r1',Name:'本地验收角色',Level:100,RolePermissionDetails:''}),active=ref('Menu'),mode=ref('Edit'),legacy=ref(false),vms={},events=[],calls=[];
            const mock={IsNull:value=>value===undefined||value===null||value==='',Tips(){},GetOsClient:()=> 'fixture-only',GetApiBase:()=>location.origin,ForConvertSysMenu(){},PostAsync:async(url)=>url.includes('GetDirectTableGrantPolicies')?{Code:1,Data:[]}:{Code:1,Data:[{Id:'menu1',Name:'业务菜单',_Child:[]}]},FormEngine:{GetTableData:async(table,param)=>{
                if(table==='sys_rolelimit')return {Code:1,Data:[{FkId:'menu1',Type:'Menu',Permission:'["Read"]'},{FkId:`t-${form.Id||'new'}`,Type:'Table',Permission:'["Read"]'}]};
                const ids=param.Ids||['t-r1','t-r2'];return {Code:1,Data:ids.map(Id=>({Id,Name:`diy_${Id.replaceAll('-','_')}`,Description:`业务表 ${Id}`}))};
            }}};
            const field=section=>({Name:section==='Menu'?'RolePermissionDetails':`Role${section}PermissionSection`,Type:section==='Menu'?'text':'',Component:section==='Menu'?'DevComponent':'Divider',Config:{DevComponentName:'SysrolePermissionField',DevComponentPath:'@/views/system/components/sysrole-permission-field.vue',ParamData:legacy.value?{}:{PermissionSection:section}}});
            for(const section of ['Menu','Mcp','Table']){
                if(formUtils.methods.GetFieldComponent.call({DiyCommon:mock,FormMode:'Edit'},field(section))!=='DiyDevComponent')throw Error('metadata host did not resolve the real DevComponent');
                if(buildFormPresentationSections({table:{},config:{},tabs:[{Id:'host',Name:'host'}],groupedFields:{host:[field(section)]}})[0].FieldCount!==1)throw Error('metadata custom editor host count differs from rendering');
            }
            const app=createApp({setup:()=>()=>h(ElTabs,{modelValue:active.value,'onUpdate:modelValue':value=>active.value=value},{default:()=>['Menu','Mcp','Table'].map(section=>h(ElTabPane,{label:section,name:section,lazy:true},{default:()=>active.value===section?h(DevComponent,{key:`${form.Id}-${section}-${legacy.value}`,ref:value=>vms[section]=value,FormData:form,FormMode:mode.value,field:field(section),DevComponents:{SysrolePermissionField:{Path:'@/views/system/components/sysrole-permission-field.vue'}},'onUpdate:modelValue':value=>{form.RolePermissionDetails=value;},onParentFormSet:(name,value)=>{form[name]=value;events.push({name});},onCallbackFormValueChange:()=>events.push({dirty:true})}):null}))})});
            app.use(pinia);useDiyStore(pinia).CurrentUser={Id:'local-admin',Level:9999};app.use(ElementPlus);app.use(createI18n({legacy:false,locale:'zh-CN',messages:{'zh-CN':{}}}));app.component('SysrolePermissionField',Role);app.config.globalProperties.DiyCommon=mock;app.config.globalProperties.DiyApi={GetRolePermissionTree:()=>'/local/GetRolePermissionTree'};app.mount('#fixture');
            window.roleFixture={app,form,active,mode,legacy,vms,events,calls,nextTick,payload:()=>JSON.parse(form.RolePermissionDetails||'{}')};
        });
        await page.locator('.mci-role-permission-field__tree').waitFor();
        assert.equal(await page.locator('.mci-role-permission-field .el-tabs__header').count(),0,'modern Menu has no inner Tab headings');
        await page.getByRole('tab',{name:'Table',exact:true}).click();
        await page.locator('.mci-table-permission .el-table__row').waitFor();
        await page.locator('.mci-table-permission .el-checkbox').filter({hasText:'改'}).click();
        assert.deepEqual(await page.evaluate(()=>JSON.parse(window.roleFixture.payload().Table[0].Permission)),['Read','Edit']);
        await page.getByRole('tab',{name:'Mcp',exact:true}).click();
        await page.locator('.mcp-role-table .el-switch').waitFor();await page.locator('.mcp-role-table .el-switch').click();
        assert.equal(await page.evaluate(()=>window.roleFixture.payload().Mcp.Policy.Enabled),true);
        await page.getByRole('tab',{name:'Menu',exact:true}).click();await page.locator('.mci-role-permission-field__tree').waitFor();
        await page.locator('.perm-cb').filter({hasText:'新增'}).locator('input').check();
        assert.equal(await page.evaluate(()=>window.roleFixture.vms.Menu.FlushPendingValue()),true);
        const payload=await page.evaluate(()=>window.roleFixture.payload());
        assert.deepEqual(JSON.parse(payload.Table[0].Permission),['Read','Edit']);assert.equal(payload.Mcp.Policy.Enabled,true);assert.ok(JSON.parse(payload.Menu[0].Permission).includes('Add'));
        await page.getByRole('tab',{name:'Mcp',exact:true}).click();await page.locator('.mcp-role-table .el-switch').waitFor();
        assert.equal(await page.getByRole('switch').getAttribute('aria-checked'),'true','MCP draft survives component remount');
        assert.equal(mcpCalls.filter(x=>x.Action==='GetMcpRolePermissions'&&x.RoleId==='r1').length,1,'remount uses draft rather than re-reading old server policy');
        await page.getByRole('tab',{name:'Table',exact:true}).click();await page.locator('.mci-table-permission .el-table__row').waitFor();
        assert.equal(await page.locator('.mci-table-permission .el-checkbox').filter({hasText:'改'}).locator('input').isChecked(),true);
        await page.evaluate(()=>{const f=window.roleFixture;f.form.Id='r2';f.form.Name='另一个验收角色';f.form.RolePermissionDetails='';});
        await page.waitForFunction(()=>window.roleFixture.payload().Table?.[0]?.Id==='t-r2');
        await page.getByRole('tab',{name:'Mcp',exact:true}).click();await page.waitForFunction(()=>window.roleFixture.payload().Mcp?.Version==='v-r2');
        assert.equal(await page.getByRole('switch').getAttribute('aria-checked'),'false');
        await page.evaluate(()=>window.roleFixture.mode.value='View');assert.equal(await page.getByRole('switch').isDisabled(),true);
        await page.evaluate(()=>{const f=window.roleFixture;f.mode.value='Add';f.form.Id='';f.form.Name='新角色';f.form.RolePermissionDetails='';});
        await page.waitForFunction(()=>window.roleFixture.payload().Mcp?.Version==='none');
        assert.equal(await page.locator('.mcp-role-table .el-table__row').count(),1);
        assert.equal(mcpCalls.some(x=>x.RoleId===''),false,'new role does not query the full role directory');
        await page.getByRole('tab',{name:'Menu',exact:true}).click();await page.evaluate(()=>window.roleFixture.legacy.value=true);
        await page.locator('.mci-role-permission-field .el-tabs__header').waitFor();
        assert.equal(await page.locator('.mci-role-permission-field .el-tabs__item').count(),3,'legacy metadata retains its existing inner Tabs');
        assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
        if(process.env.MICROI_ROLE_RECEIPT)writeFileSync(process.env.MICROI_ROLE_RECEIPT,JSON.stringify({checks:['global three Tabs','no duplicated inner headings','cross-section aggregation','lazy remount','MCP draft restores without reload','save flush','role switch','readonly','new role','legacy compatibility'],errors,network,backendWrites:0},null,2));
    }catch(error){
        if(process.env.MICROI_ROLE_RECEIPT)writeFileSync(process.env.MICROI_ROLE_RECEIPT.replace(/\.json$/,'.failure.json'),JSON.stringify({error:error.message,errors,network,text:await page.locator('body').innerText()},null,2));
        throw error;
    }finally{await page.close();await browser.close();}
});
