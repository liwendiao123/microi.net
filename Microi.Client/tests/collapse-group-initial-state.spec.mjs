import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../src/views/form-engine/mixins/diy-form-state.mixin.js',import.meta.url),'utf8');
const box={formTrace(){},isAdvancedFieldLayoutRuntimeEnabled:()=>true};
vm.runInNewContext(source.replace(/^import[\s\S]*?;\r?\n/gm,'').replace('export default','globalThis.subject ='),box);
const methods=box.subject.methods;
const group=(id,closed)=>({Id:id,Name:id,Component:'CollapseGroup',_baseIsShow:true,Config:{CollapseGroup:closed===undefined?{}:{DefaultCollapsed:closed}}});
const field=id=>({Id:id,Name:id,Component:'Text',_baseIsShow:true});
function form(){const c={...methods,LoadMode:'View',FormMode:'View',TableId:'table',TableRowId:'row',FieldActiveTab:'a',CollapseGroupState:{},FieldTabsState:{},SetFieldRuntimeValue(f,k,v){f[k]=v;},ApplyBaseFieldRuntimeState(){},ShouldUseAdvancedFieldLayoutRuntime:()=>true,ScheduleRefreshDiyFieldRuntimeState(){}};
 c.apply=(fields,key)=>{c.DiyFieldList=fields;c.DiyFieldListGrouped={[key]:fields};c.RefreshDiyFieldRuntimeState(key);};return c;}
test('missing or false collapsed configuration starts expanded in Add/Edit/View',()=>{
 for(const mode of ['Add','Edit','View'])for(const setting of [undefined,null,false,0,'false']){const c=form();c.FormMode=mode;const g=group('g',setting),f=field('value');c.apply([g,f],'a');assert.equal(g._collapseCollapsed,false);assert.equal(f._isShow,true);}
});
test('the initially empty active tab opens its first visible nonempty group once',()=>{
 const c=form(),a=group('a1',true),b=group('a2',true),af=field('af'),bf=field('bf');const fields=[a,af,b,bf];
 c.apply(fields,'a');assert.equal(a._collapseCollapsed,false);assert.equal(af._isShow,true);assert.equal(b._collapseCollapsed,true);
 c.handleGroupCollapseChange(a,true);c.apply(fields,'a');assert.equal(a._collapseCollapsed,true);assert.equal(af._isShow,false);
});
test('explicit collapse is preserved when standalone content is visible',()=>{
 const c=form(),g=group('g',true);c.apply([field('authorization'),g,field('name')],'a');assert.equal(g._collapseCollapsed,true);
});
test('manual state does not leak to another record or form mode',()=>{
 const c=form(),g=group('g',false),fields=[g,field('name')];c.apply(fields,'a');c.handleGroupCollapseChange(g,true);c.apply(fields,'a');assert.equal(g._collapseCollapsed,true);
 c.TableRowId='other';c.apply(fields,'a');assert.equal(g._collapseCollapsed,false);c.handleGroupCollapseChange(g,true);c.FormMode='Edit';c.apply(fields,'a');assert.equal(g._collapseCollapsed,false);
});
test('inactive tabs are not initialized early and hidden or empty groups are never chosen',()=>{
 const c=form(),hidden=group('hidden',true),empty=group('empty',true),visible=group('visible',true);hidden._baseIsShow=false;
 const fields=[hidden,empty,visible,field('data')];c.apply(fields,'b');assert.equal(visible._collapseCollapsed,true);
 c.FieldActiveTab='b';c.apply(fields,'b');assert.equal(visible._collapseCollapsed,false);assert.equal(hidden._collapseCollapsed,true);assert.equal(empty._collapseCollapsed,true);
});
test('each field Tab pane initializes visible groups independently and preserves a manual collapse when returning',()=>{
 const c=form(),tabs={Id:'tabs',Component:'Tabs',Config:{FieldTabs:{DefaultActiveKey:'p1',Tabs:[{Key:'p1',FieldCount:2},{Key:'p2',FieldCount:2}]}}};
 const a=group('first',true),b=group('second',true),fields=[tabs,a,field('one'),b,field('two')];
 c.apply(fields,'a');assert.equal(a._collapseCollapsed,false);assert.equal(b._collapseCollapsed,true);assert.equal(b._isShow,false);
 c.handleGroupCollapseChange(a,true);c.FieldTabsState.tabs='p2';c.apply(fields,'a');assert.equal(b._collapseCollapsed,false);assert.equal(a._isShow,false);
 c.FieldTabsState.tabs='p1';c.apply(fields,'a');assert.equal(a._collapseCollapsed,true);
});
test('real active-Tab watcher schedules the state refresh even when content was already rendered',()=>{
 const c=form();let scheduled=0;c.ScheduleRefreshDiyFieldRuntimeState=()=>scheduled++;c.$nextTick=callback=>callback();
 box.subject.watch.FieldActiveTab.call(c,'b');assert.equal(scheduled,1);
});
