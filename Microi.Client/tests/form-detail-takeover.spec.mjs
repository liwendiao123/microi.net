import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDetailPageGuard } from '../src/views/form-engine/form-detail-takeover.js';
import { createRenderer, h } from 'vue';

const source = readFileSync(new URL('../src/views/form-engine/diy-form-full.vue', import.meta.url), 'utf8');
const start = source.indexOf('        async OpenDetailHandler(tableRowModel, formMode, isDefaultOpen, isOpenWorkFlowForm, wfParam) {');
const body = source.slice(start).split('// 确定打开方式')[0].split('\n').slice(1).join('\n');
const run = new Function('createDetailPageGuard', `return async function(tableRowModel, formMode, isDefaultOpen){${body}\nthis.nativeOpened++;};`)(createDetailPageGuard);
const tableSource=readFileSync(new URL('../src/views/form-engine/diy-table.vue',import.meta.url),'utf8');
const tableStart=tableSource.indexOf('        async OpenDetailHandler(tableRowModel, formMode, isDefaultOpen, isOpenWorkFlowForm, wfParam) {');
const tableBody=tableSource.slice(tableStart).split('            // 移动端模式下')[0].split('\n').slice(1).join('\n');
const runTable=new Function('createDetailPageGuard',`return async function(tableRowModel,formMode,isDefaultOpen){${tableBody}\nthis.nativeOpened++;};`)(createDetailPageGuard);
function context(code) {
    const ctx = { nativeOpened: 0, microOpened: 0, BtnLoading: true, TableRowId: 'row', FormMode: 'View', SysMenuModel: { DetailPageV8: code },
        SetV8DefaultValue() {}, FormSet() {}, GetDiyTableRow() {},
        DiyCommon: { IsNull: value => value == null || value === '', Tips() {},
            async InitV8Code(v8) { v8.OpenAppDialog = () => { ctx.microOpened++; }; return v8; } } };
    return ctx;
}
test('explicit cancellation prevents the native modal after an awaited detail event', async () => {
    for (const code of ['await Promise.resolve(); return false;', 'return {Code:0,Msg:"cancel"};', 'V8.Result=false;', 'V8.Result={Code:0};']) {
        const c = context(code); await run.call(c, { Id: 'row' }, 'View'); assert.equal(c.nativeOpened, 0);
        assert.equal(c.BtnLoading, false);
    }
});
test('a configured detail event replaces native details even for undefined or Code 1', async () => {
    for (const code of ['await Promise.resolve();', 'return {Code:1};']) {
        const c = context(code); await run.call(c, { Id: 'row' }, 'View'); assert.equal(c.nativeOpened, 0);
    }
});
test('ordinary details and editing stay native; explicit default opening bypasses the replacement once', async () => {
    for (const [code,mode,bypass] of [[null,'View',false],['V8.OpenAppDialog({});','Edit',false],['V8.OpenAppDialog({});','View',true]]) {
        const c=context(code);c.FormMode=mode;await run.call(c,{Id:'row'},mode,bypass);
        assert.equal(c.nativeOpened,1);assert.equal(c.microOpened,0);
    }
});
test('the current context OpenAppDialog takes over without an extra cancel flag', async () => {
    const c = context('await Promise.resolve(); V8.OpenAppDialog({AppKey:"example"});');
    await run.call(c, { Id: 'row' }, 'View'); assert.equal(c.microOpened, 1); assert.equal(c.nativeOpened, 0);
});
test('a slow hook opens no native shell while pending and rejects a late microservice after closing or switching', async () => {
    for (const mutate of [c => c.TableRowId = 'next', c => c._sysMenuCloseGeneration = 1, c => c._isDestroyed = true,
        c => c._formFullInitRequestToken = 2, c => c._fieldFormOpenToken = 2, c => c._openFormDialogToken = 2,
        c => c.TableChildAuth = {ParentRecordId:'another-parent'}]) {
        const c = context('await V8.wait; V8.OpenAppDialog({AppKey:"example"});'); let finish;
        const init = c.DiyCommon.InitV8Code;
        c.DiyCommon.InitV8Code = async v8 => { await init(v8); v8.wait = new Promise(r => finish = r); return v8; };
        const pending = run.call(c, { Id: 'row' }, 'View'); await new Promise(r => setImmediate(r));
        assert.equal(c.nativeOpened, 0); mutate(c); finish(); await pending;
        assert.equal(c.microOpened, 0); assert.equal(c.nativeOpened, 0);
    }
});
test('a failed detail event does not silently reveal the native fallback', async () => {
    const c = context('throw Error("denied");'); await run.call(c, { Id: 'row' }, 'View');
    assert.equal(c.nativeOpened, 0); assert.equal(c.BtnLoading, false);
});
test('guards are instance-local, retain parent ownership and reject a changed tenant or actor', () => {
    let actor='user', tenant='tenant'; const a = context(''), b = context('');
    a.DiyCommon.GetCurrentUser=()=>({Id:actor}); a.DiyCommon.GetOsClient=()=>tenant;
    const parent = { OpenAppDialog() {} }, open=parent.OpenAppDialog, v8={ParentV8:parent,OpenAppDialog:open};
    const ga=createDetailPageGuard(a), gb=createDetailPageGuard(b); ga.bind(v8);
    assert.equal(parent.OpenAppDialog,open); assert.equal(gb.isCurrent(),true);
    actor='other'; assert.equal(ga.isCurrent(),false); actor='user';tenant='other';assert.equal(ga.isCurrent(),false);
    assert.equal(gb.isCurrent(),true);
});
test('a real Vue 3 component unmount invalidates the event without Vue 2 private flags', () => {
    const renderer=createRenderer({ createElement:()=>({children:[]}), createText:()=>({}), createComment:()=>({}),
        insert(child,parent){parent.children.push(child);},remove(){},setElementText(){},setText(){},patchProp(){},parentNode:()=>null,nextSibling:()=>null });
    let guard;
    const app=renderer.createApp({data:()=>context(''),mounted(){guard=createDetailPageGuard(this);},render(){return h('div');}});
    app.mount({children:[]});assert.equal(guard.isCurrent(),true);app.unmount();assert.equal(guard.isCurrent(),false);
});
test('DiyTable keeps replacement semantics, carries the real row and parent, and offers explicit native escape',async()=>{
    const row={Id:'row'},parent={Form:{Id:'parent'}},c=context('V8.FormSet("Name","x"); V8.OpenAppDialog({});');
    c.ParentV8=parent;let received;
    c.FormSet=(name,value,actual)=>{received=actual;};await runTable.call(c,row,'View');
    assert.equal(received,row);assert.equal(c.microOpened,1);assert.equal(c.nativeOpened,0);
    for(const [code,mode,bypass]of [['await Promise.resolve();','View',false],['return {Code:1};','View',false],[null,'View',false],['V8.OpenAppDialog({});','View',true],['V8.OpenAppDialog({});','Edit',false],['V8.OpenAppDialog({});','Add',false]]){
        const c=context(code);c.FormMode=mode;await runTable.call(c,row,mode,bypass);
        assert.equal(c.nativeOpened,code&&!bypass&&mode==='View'?0:1);
    }
});
test('the existing V8.OpenForm escape is bound in both detail contexts and opens native exactly once without recursion',async()=>{
    for(const open of [run,runTable]){
        const c=context('await V8.OpenForm(V8.Form,"View");');let calls=0;
        c.OpenDetail=async(row,mode,bypass)=>{calls++;assert.equal(bypass,true);return open.call(c,row,mode,bypass);};
        await open.call(c,{Id:'row'},'View');assert.equal(calls,1);assert.equal(c.nativeOpened,1);assert.equal(c.microOpened,0);
    }
});
