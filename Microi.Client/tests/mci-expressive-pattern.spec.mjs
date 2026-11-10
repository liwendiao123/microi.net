import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../../microi.skills/ui-design/assets/pattern-showcase/scenario-state.js',import.meta.url),'utf8');
function model(){const context=vm.createContext({});vm.runInContext(source,context);return context.MciPatternScenario;}
const ids=rows=>Array.from(rows,row=>row.id);

test('member categories filter actual scenario records and preserve the input state',()=>{
  const m=model(),initial=m.lifeInitial(),filtered=m.lifeReduce(initial,{type:'category',value:'travel'});
  assert.equal(initial.category,'all');assert.deepEqual(ids(m.lifeVisible(filtered)),['city']);
  assert.equal(m.lifeReduce(filtered,{type:'category',value:'unknown'}),filtered);
});
test('claim is idempotent; benefits view shows only claimed records rather than a decorative count',()=>{
  const m=model(),initial=m.lifeInitial();assert.equal(m.lifeVisible(m.lifeReduce(initial,{type:'view',value:'benefits'})).length,0);
  const claimed=m.lifeReduce(initial,{type:'claim',id:'city'}),replayed=m.lifeReduce(claimed,{type:'claim',id:'city'});
  assert.deepEqual(Array.from(replayed.claimed),['city']);assert.equal(initial.claimed.length,0);
  assert.deepEqual(ids(m.lifeVisible(m.lifeReduce(replayed,{type:'view',value:'benefits'}))),['city']);
  assert.equal(m.lifeReduce(replayed,{type:'claim',id:'unregistered'}),replayed);
});
test('date and priority scopes affect the action queue with stable ordering',()=>{
  const m=model(),initial=m.workInitial();assert.deepEqual(ids(m.workRows(initial)),['reply','visit']);
  const allDays=m.workReduce(initial,{type:'day',value:'all'});assert.deepEqual(ids(m.workRows(allDays)),['reply','visit','info']);
  assert.deepEqual(ids(m.workRows(m.workReduce(allDays,{type:'filter',value:'risk'}))),['reply']);
  assert.equal(m.workRows(m.workReduce(allDays,{type:'filter',value:'all'})).length,4);
});
test('completion updates queue and all-record counts exactly once; unknown ids cannot create tasks',()=>{
  const m=model(),initial=m.workInitial(),completed=m.workReduce(initial,{type:'complete',id:'reply'}),replayed=m.workReduce(completed,{type:'complete',id:'reply'});
  assert.deepEqual(ids(m.workRows(completed)),['visit']);assert.equal(m.workCounts(completed).open,2);assert.equal(m.workCounts(completed).done,2);
  assert.equal(replayed.completed.length,1);assert.equal(initial.completed.length,0);assert.equal(m.workReduce(initial,{type:'complete',id:'external'}),initial);
  assert.equal(m.workRows(m.workReduce(completed,{type:'filter',value:'risk'})).length,0);
});
