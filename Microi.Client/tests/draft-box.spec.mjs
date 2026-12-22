import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {parse as parseSfc} from '@vue/compiler-sfc';
import {parse} from '@babel/parser';
import {createRenderer,h,nextTick} from 'vue';

const base=new URL('../src/views/form-engine/',import.meta.url);
const read=name=>fs.readFileSync(new URL(name,base),'utf8');
function load(text){const context={};vm.runInNewContext(text.replace(/^import[^\n]+\n/gm,'').replace('export default','globalThis.subject ='),context);return context.subject;}
const state = load(read('mixins/diy-form-full-state.mixin.js'));
const drafts = load(read('mixins/diy-form-drafts.mixin.js').replace('export const formDraftsMixin =','export default'));
const methods = drafts.methods;
const script=parseSfc(read('diy-form.vue')).descriptor.script.content;
const methodNodes=parse(script,{sourceType:'module'}).program.body.find(n=>n.type==='ExportDefaultDeclaration').declaration.properties.find(n=>n.key.name==='methods').value.properties;
const fieldMethods=Object.fromEntries(['GetDraftData','ApplyVersionData'].map(name=>{const n=methodNodes.find(n=>n.key.name===name);return [name,vm.runInNewContext('({'+script.slice(n.start,n.end)+'})')[name]];}));
const renderer=createRenderer({createElement:tag=>({tag,children:[]}),createText:text=>({text}),createComment:()=>({}),setText(){},setElementText(){},patchProp(){},insert(child,parent){(parent.children??=[]).push(child);},remove(){},parentNode:()=>null,nextSibling:()=>null});
function setup(t){
 const io={api:'https://api.example.test',tenant:'tenant',calls:[],tips:[],saved:[],callback:null,rows:[]};
 const child={props:['TableRowId'],data:()=>({FormDiyTableModel:{Id:'row-a',Name:'unsaved',Amount:0,Enabled:false,Notes:'',Tags:[]},DiyFieldList:['Name','Amount','Enabled','Notes','Tags'].map(Name=>({Name}))}),methods:fieldMethods,render:()=>h('div')};
 const app=renderer.createApp({
  data(){return {...state.data.call(this),...drafts.data(),TableId:'table-a',TableName:'table_a',TableRowId:'row-a',SysMenuId:'menu-a',FormMode:'Edit',OpenDiyFormWorkFlowType:{},GetCurrentUser:{Id:'user-a'},
   DiyCommon:{IsNull:v=>v==null||v==='',GetApiBase:()=>io.api,GetOsClient:()=>io.tenant,Result:r=>r?.Code===1,Tips:(...x)=>io.tips.push(x),
    FormEngine:{GetTableData(query,done){io.calls.push(query);io.callback=done;},async AddFormData(table,payload){io.saved.push({table,payload});return {Code:1,Data:{Id:'draft-new'}};}}}
  };},
  methods:{...state.methods,...methods},
  watch:{TableId:state.watch.TableId,TableRowId:state.watch.TableRowId,SysMenuId:state.watch.SysMenuId},
  render(){return h(child,{ref:'fieldForm',TableRowId:this.TableRowId,onCallbackSetFormData:value=>{this.CurrentRowModel=value;}});}
 });
 const instance=app.mount({children:[]});t.after(()=>app.unmount());return {io,c:instance,field:instance.$refs.fieldForm};
}
const draft=(extra={})=>({Id:'draft-a',DraftName:'draft',UserId:'user-a',SourceTableId:'table-a',Status:'Draft',TableRowId:'row-a',FormMode:'Edit',Data:'{"Id":"row-a","Name":"draft-name","Amount":0,"Enabled":false,"Notes":"","Tags":[]}',...extra});
const plain=value=>JSON.parse(JSON.stringify(value));

test('查看、对比两个草稿均只读，保留未保存输入，识别空值、零和布尔值', t => {
    const { c, field, io } = setup(t);
    const before = plain(field.FormDiyTableModel);
    const first = draft();
    const second = draft({ Id: 'draft-b', Data: { Name: 'draft-name', Amount: 1, Enabled: true, Notes: '', Tags: [] } });
    c.DraftList = [first, second];
    c.CurrentDraftId = 'draft-b';
    field.DiyFieldList.push({ Name: 'Password', Component: 'Password' });
    const preview = c.GetDraftReviewRows(first);
    assert.equal(preview.find(row => row.Name === 'Amount').VersionDisplay, '0');
    assert.equal(preview.find(row => row.Name === 'Enabled').VersionDisplay, 'false');
    assert.equal(preview.some(row => row.Name === 'Id'), false);
    assert.deepEqual(plain(c.GetDraftReviewRows(first, 'current').map(row => row.Name)), ['Name']);
    assert.deepEqual(plain(c.GetDraftReviewRows(first, 'draft-b').map(row => row.Name)), ['Amount', 'Enabled']);
    assert.deepEqual(plain(field.FormDiyTableModel), before);
    assert.equal(c.CurrentDraftId, 'draft-b');
    assert.equal(c.TableRowId, 'row-a');
    assert.equal(io.saved.length, 0);
});

test('预览拒绝错属、损坏快照和失效的比较版本，隐藏无权展示的字段', t => {
    const { c, field } = setup(t);
    field.DiyFieldList.push({ Name: 'Password', Component: 'Password' }, { Name: 'Hidden', Visible: 0 });
    const own = draft({ Data: { Name: 'draft-name', Password: 'private', Hidden: 'private', Unknown: 4 } });
    c.DraftList = [own, draft({ Id: 'foreign', UserId: 'someone-else' })];
    assert.deepEqual(plain(c.GetDraftReviewRows(own).map(row => row.Name)), ['Name']);
    assert.equal(c.GetDraftReviewRows(own, 'foreign'), null);
    assert.equal(c.GetDraftReviewRows(own, 'removed'), null);
    assert.equal(c.GetDraftReviewRows(draft({ Data: 'bad json' })), null);
    assert.equal(c.GetDraftReviewRows(draft({ UserId: 'other' })), null);
});

test('actual Vue form instance lists persisted owner-audited drafts and always settles loading',t=>{
 const {c,io}=setup(t);c.LoadDraftList(true);const query=io.calls[0];
 const persisted=draft(),invalid=query._Where.find(([name])=>!Object.hasOwn(persisted,name));
 io.callback(invalid?{Code:0,Msg:'missing field metadata'}:{Code:1,Data:[persisted]});
 assert.equal(c.DraftList.length,1);assert.equal(c.DraftList[0].Id,'draft-a');assert.equal(c.DraftListLoading,false);assert.equal(c.ShowDraftDialog,true);
 assert.deepEqual(plain(query._Where),[['SourceTableId','=','table-a'],['Status','=','Draft'],['UserId','=','user-a']]);
 assert.equal(Number.isSafeInteger(c.DraftLoadToken),true);
});

test('missing owner identity never issues an unscoped draft query',t=>{const {c,io}=setup(t);c.GetCurrentUser={};c.LoadDraftList(true);assert.equal(io.calls.length,0);assert.equal(c.DraftListLoading,false);assert.equal(c.DraftList.length,0);});

test('an absent or invalid instance counter starts a finite generation and can finish',t=>{
 const {c,io}=setup(t);for(const value of [undefined,NaN]){c.DraftLoadToken=value;c.LoadDraftList(false);io.callback({Code:1,Data:[draft()]});assert.equal(c.DraftLoadToken,1);assert.equal(c.DraftList.length,1);assert.equal(c.DraftListLoading,false);}
});

test('an older request cannot finish loading or replace a newer request',t=>{
 const {c,io}=setup(t);c.LoadDraftList(true);const old=io.callback;c.LoadDraftList(true);const current=io.callback;
 old({Code:1,Data:[draft({Id:'old'})]});assert.equal(c.DraftListLoading,true);assert.equal(c.DraftList.length,0);
 current({Code:1,Data:[draft({Id:'new'})]});assert.equal(c.DraftListLoading,false);assert.equal(c.DraftList[0].Id,'new');
});

for(const changed of ['user','tenant','api','table','reopen'])test('late draft response cannot cross '+changed,async t=>{
 const {c,io}=setup(t);c.LoadDraftList(true);const done=io.callback;
 if(changed==='user')c.GetCurrentUser={Id:'other-user'};if(changed==='tenant')io.tenant='other-tenant';if(changed==='api')io.api='https://other.example.test';if(changed==='table')c.TableId='table-b';if(changed==='reopen')c.ResetFormRelatedData();
 await nextTick();done({Code:1,Data:[draft()]});assert.equal(c.DraftList.length,0);assert.equal(c.DraftListLoading,false);
});

test('draft list failure and transport rejection stop loading without publishing foreign content',async t=>{
 const {c,io}=setup(t);c.LoadDraftList(true);io.callback({Code:0});assert.equal(c.DraftListLoading,false);assert.equal(c.DraftList.length,0);
 c.DiyCommon.FormEngine.GetTableData=()=>Promise.reject(Error('offline'));c.LoadDraftList(false);await nextTick();await Promise.resolve();assert.equal(c.DraftListLoading,false);
});

test('saving a draft retains server-owned audit fields and reloads this owners table only',async t=>{
 const {c,io}=setup(t);await c.AddDraftData('draft');assert.equal(io.saved.length,1);assert.equal(io.saved[0].table,'mci_drafts');assert.equal(io.saved[0].payload.SourceTableId,'table-a');assert.equal(Object.hasOwn(io.saved[0].payload,'UserId'),false);
 assert.equal(c.CurrentDraftId,'draft-new');assert.equal(io.calls[0]._Where.some(([name])=>name==='UserId'),true);const snapshot=JSON.parse(io.saved[0].payload.Data);assert.equal(snapshot.Amount,0);assert.equal(snapshot.Enabled,false);assert.equal(snapshot.Notes,'');assert.deepEqual(snapshot.Tags,[]);
});

test('a completed save cannot attach its draft identity to a different user or reopened form',async t=>{
 const {c,io}=setup(t);let done;c.DiyCommon.FormEngine.AddFormData=()=>new Promise(resolve=>{done=resolve;});
 const pending=c.AddDraftData('draft');c.GetCurrentUser={Id:'other-user'};c.ResetFormRelatedData();done({Code:1,Data:{Id:'old-user-draft'}});await pending;
 assert.equal(c.CurrentDraftId,'');assert.equal(io.calls.length,0);
});

test('actual field SFC draft snapshot and restoration preserve false, zero, blank and arrays',async t=>{
 const {c,field}=setup(t);const captured=field.GetDraftData();captured.Name='changed';assert.equal(field.FormDiyTableModel.Name,'unsaved');
 c.LoadDraftToForm(draft());await nextTick();assert.equal(field.FormDiyTableModel.Name,'draft-name');assert.equal(field.FormDiyTableModel.Amount,0);assert.equal(field.FormDiyTableModel.Enabled,false);assert.equal(field.FormDiyTableModel.Notes,'');assert.deepEqual(plain(field.FormDiyTableModel.Tags),[]);assert.equal(c.CurrentRowModel.Name,'draft-name');
});

test('draft from another owner or source table is never applied to the current form',async t=>{
 const {c,field}=setup(t);for(const item of [draft({UserId:'other-user'}),draft({SourceTableId:'other-table'})]){c.LoadDraftToForm(item);await nextTick();assert.equal(field.FormDiyTableModel.Name,'unsaved');assert.equal(c.CurrentDraftId,'');}
});

function workflow(t, starting = false) {
 const context = setup(t);
 const {c, field} = context;
 const handler = {
  CurrentStartType: starting ? 'StartWork' : 'SendWork',
  CurrentFlowDesignId: 'design-a', CurrentNodeId: 'node-a', CurrentNodeModel: {Id:'node-a'},
  CurrentFlowId: 'flow-a', CurrentWorkModel: {Id:'work-a'}, CurrentTableRowId: 'row-a',
  CurrentApprovalIdea:'初稿意见', CurrentApprovalType:'Agree'
 };
 c.OpenDiyFormWorkFlowType = {WorkType: starting ? 'StartWork' : 'DoWork'};
 if (starting) c.FormMode = 'Add';
 c.GetActiveWfWorkHandler = () => handler;
 field.GetBaseFieldIsShow = item => item.Name !== 'Notes';
 field.GetFieldReadOnly = item => item.Name === 'Amount';
 return {...context, handler};
}

test('办理草稿隔离待办和普通表单，按当前权限恢复字段与意见', async t => {
 const {c, field, io, handler} = workflow(t);
 await c.AddDraftData('节点草稿');
 const saved = draft(io.saved[0].payload);
 assert.ok(saved.Remark.startsWith('wf:'));
 assert.ok(io.calls[0]._Where.some(([k,,v]) => k === 'Remark' && v === saved.Remark));
 const data = JSON.parse(saved.Data);
 assert.equal(data.Amount, undefined);
 assert.equal(data.Notes, undefined);
 assert.equal(data.Id, undefined);
 field.FormDiyTableModel.Name = '新值';
 handler.CurrentApprovalIdea = '修改后';
 handler.CurrentApprovalType = 'Disagree';
 assert.equal(c.GetDraftReviewRows(saved, 'current').length, 2);
 assert.equal(handler.CurrentApprovalIdea, '修改后');
 for (const key of ['CurrentFlowId','CurrentNodeId','CurrentFlowDesignId']) {
  const old = handler[key];
  handler[key] = 'other';
  assert.equal(c.IsCurrentUserDraft(saved), false);
  handler[key] = old;
 }
 handler.CurrentWorkModel.Id = 'work-b';
 assert.equal(c.IsCurrentUserDraft(saved), false);
 handler.CurrentWorkModel.Id = 'work-a';
 c.LoadDraftToForm({...saved,Data: JSON.stringify({...data,Amount:99,Notes:'改写',Id:'row-b'})});
 await nextTick();
 assert.equal(field.FormDiyTableModel.Name, 'unsaved');
 assert.equal(field.FormDiyTableModel.Amount, 0);
 assert.equal(field.FormDiyTableModel.Notes, '');
 assert.equal(c.TableRowId, 'row-a');
 assert.equal(handler.CurrentApprovalIdea, '初稿意见');
 assert.equal(handler.CurrentApprovalType, 'Disagree');
 c.FormMode = 'View';
 assert.equal(c.IsCurrentUserDraft(saved), false);
 c.OpenDiyFormWorkFlowType = {};
 assert.equal(c.IsCurrentUserDraft(saved), false);
});

test('新发起的草稿可跨次打开，新表单沿用本次预分配编号，节点未就绪时停止',async t=>{
 const {c,io,handler,field} = workflow(t,true);
 await c.AddDraftData('发起');
 const saved = draft(io.saved[0].payload);
 c.TableRowId = handler.CurrentTableRowId = 'row-new';
 field.FormDiyTableModel.Id = 'row-new';
 await nextTick();
 field.FormDiyTableModel.Name = '再次打开';
 c.LoadDraftToForm(saved);
 await nextTick();
 assert.equal(c.TableRowId,'row-new');
 assert.equal(field.FormDiyTableModel.Id,'row-new');
 assert.equal(field.FormDiyTableModel.Name,'unsaved');
 handler.CurrentNodeModel = {};
 await c.AddDraftData('未就绪');
 assert.equal(io.saved.length,1);
 assert.equal(c.IsCurrentUserDraft(saved),false);
});
