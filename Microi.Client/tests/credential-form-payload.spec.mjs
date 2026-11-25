import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {projectCredentialFormPayload} from '../src/views/form-engine/credential-form-payload.mjs';
const req=createRequire(process.env.CREDENTIAL_FORM_PACKAGE_JSON || new URL('../package.json',import.meta.url));
const sfc=req('@vue/compiler-sfc'),babel=req('@babel/parser');
const text=fs.readFileSync(process.env.CREDENTIAL_FORM_SOURCE || new URL('../src/views/form-engine/diy-form.vue',import.meta.url),'utf8');
const addUrl = '/api/FormEngine/AddFormData';
const editUrl = '/api/FormEngine/UptFormData';
const {descriptor,errors}=sfc.parse(text);assert.deepEqual(errors,[]);
const script=descriptor.script.content,ast=babel.parse(script,{sourceType:'module'});
const component=ast.program.body.find(n=>n.type==='ExportDefaultDeclaration').declaration;
const method=component.properties.find(n=>n.key?.name==='methods').value.properties.find(n=>n.key?.name==='FormSubmitFuncton');
assert.equal(method.type,'ObjectMethod');
const actualSubmit=vm.runInNewContext('({'+script.slice(method.start,method.end)+'}).FormSubmitFuncton',{projectCredentialFormPayload});
async function submit(row,{table='sys_user',tableFallback='',mode='Edit',denied=[],lateDraft=false,channel='normal'}={}){
  const posts=[],result=[],events=[],completions=[];let callbackPromise;
  const self={TableRowId:'owned-user',TableName:tableFallback,TableId:'original-table-id',SysMenuId:'original-menu-id',TableChildAuth:null,
    DiyTableModel:{Name:table,ApiReplace:{},EnableDataLog:false},DiyFieldList:[],ApiReplace:{},NotSaveField:[],EventReplace:{},
    DiyApi:{AddDiyTableRow:addUrl,UptDiyTableRow:editUrl},
    DiyCommon:{IsNull:x=>x===undefined||x===null||x==='',RepalceUrlKey:x=>x,ForRowModelHandler(){},ConvertRowModel:x=>({...x}),
      PrepareCodeEditorTransport:()=>null,Result:r=>r.Code===1,Tips(){},Post:(url,p,done)=>{posts.push({url,p});const completion=done({Code:1,Data:{Id:'owned-user'}});completions.push(completion);return completion;}},
    FlushPendingFieldValues:async()=>true,RestoreBusinessDataTranslations(){},FormSubmitAction:async action=>{events.push(action);},
    GetFormDataAndCheck:cb=>{callbackPromise=cb(row);},GetModuleFieldAccess:key=>({editable:!denied.includes(key)}),CheckChildTable:async()=>true,
    CreateRecordActivityPlan:()=>({current:()=>true}),HasRecordActivityEvents:(_p,phase)=>lateDraft&&phase==='BeforeClient',
    RunRecordActivityBefore: async () => ({ Code: 1 }),
    ApplyRecordActivityDrafts: (_plan, param) => Object.assign(param._FormData, {
      pWdEnCoDe: 'draft-format',
      PWDREVISION: 0,
      PWDCHANGEREQUIRED: 0,
      ENTERPRISEDIRECTORYONLY: 0
    }),
    RunRecordActivityAfter:async()=>{},BuildChildTableSaveOperations:()=>null,FormOutAction:async()=>({}),SubmitChildTable:async()=>{},$t:x=>x,$nextTick(){}};
  const form={FormMode:mode,TableRowId:'owned-user',SavedType:'Close'};
  if(channel==='replace')self.EventReplace.Submit=async(_v,p,done)=>{posts.push({url:'replace',p});await done({Code:1,Data:{Id:'owned-user'}});};
  if(channel==='replace'){self.DiyCommon.InitV8Code=async()=>({});self.SetV8DefaultValue=()=>{};}
  if(channel==='alternate')form._AlternateSubmit=(_url,p,done)=>{posts.push({url:'alternate',p});const completion=done({Code:1,Data:{Id:'owned-user'}});completions.push(completion);return completion;};
  await actualSubmit.call(self,form,ok=>result.push(ok));await callbackPromise;await Promise.all(completions);
  assert.equal(posts.length,1);assert.deepEqual(result,[true]);
  return{post:posts[0],events};
}
const reserved = () => ({
  Id: 'owned-user',
  Name: 'updated-name',
  Pwd: 'new-password-through-original-controlled-path',
  PwdEncode: 'DES',
  PwdRevision: 7,
  PwdChangeRequired: 1,
  EnterpriseDirectoryOnly: 1,
  RoleIds: ['original-role']
});
const nativeAccountKeys = ['pwdencode', 'pwdrevision', 'pwdchangerequired', 'enterprisedirectoryonly'];
function assertNoNativeKeys(row) {
  for (const key of Object.keys(row)) assert.equal(nativeAccountKeys.includes(key.toLowerCase()), false, key);
}
test('actual SFC script and template remain compilable',()=>{const compiled=sfc.compileScript(descriptor,{id:'credential-submit'});const template=sfc.compileTemplate({source:descriptor.template.content,filename:'diy-form.vue',id:'credential-submit',compilerOptions:{bindingMetadata:compiled.bindings}});assert.deepEqual(template.errors,[]);});
for (const mode of ['Edit', 'Add']) {
  test(`actual ${mode} sends normal account fields and omits native state`, async () => {
    const row = { ...reserved(), EnterpriseDirectoryOnly: mode === 'Add' ? '0' : 1 };
    if (mode === 'Edit') delete row.Pwd;
    const original = structuredClone(row);
    const { post } = await submit(row, { mode });
    assert.equal(post.url, mode === 'Add' ? addUrl : editUrl);
    assertNoNativeKeys(post.p._FormData);
    assert.equal(post.p._FormData.Name, row.Name);
    assert.equal(Object.hasOwn(post.p._FormData, 'Pwd'), mode === 'Add');
    assert.equal(post.p._FormData.Pwd, row.Pwd);
    assert.equal(post.p._SysMenuId, 'original-menu-id');
    assert.equal(post.p._TableId, 'original-table-id');
    assert.deepEqual(row, original);
  });
}
test('mixed-case sys_user keys and metadata name fallback are projected', async () => {
  const { post } = await submit({
    Id: 'owned-user',
    pwdencode: 'draft-format',
    PWDREVISION: 0,
    pWdChAnGeReQuIrEd: false,
    eNtErPrIsEdIrEcToRyOnLy: null
  }, { table: '', tableFallback: ' Sys_User ' });
  assertNoNativeKeys(post.p._FormData);
});
test('existing module field restrictions are still enforced',async()=>{const f=await submit(reserved(),{denied:['RoleIds']});assertNoNativeKeys(f.post.p._FormData);assert.equal('RoleIds' in f.post.p._FormData,false);});
test('late record-activity drafts cannot reintroduce protected keys in the network copy', async () => {
  const { post } = await submit({ Id: 'owned-user', Name: 'updated-name' }, { lateDraft: true });
  assertNoNativeKeys(post.p._FormData);
});
for(const channel of ['replace','alternate'])test('actual '+channel+' receives the same projected transport',async()=>{const f=await submit(reserved(),{channel});assertNoNativeKeys(f.post.p._FormData);assert.equal(f.post.url,channel);});
test('unrelated tables with same business field names are unchanged',async()=>{const row=reserved(),f=await submit(row,{table:'other_business_table'});assert.deepEqual({...f.post.p._FormData},row);});
test('pure projection copies sys_user and leaves unknown tables and original object untouched',()=>{const row=reserved(),projected=projectCredentialFormPayload('sys_user',row);assert.notEqual(projected,row);assertNoNativeKeys(projected);assert.equal(row.PwdEncode,'DES');for(const t of ['table-id','sys_users','sys_user_archive',null])assert.equal(projectCredentialFormPayload(t,row),row);});
