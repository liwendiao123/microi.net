import test from 'node:test'
import assert from 'node:assert/strict'
import {evaluateAccuracy,REQUIRED_CAPABILITIES} from '../src/accuracy-gate.js'
function fixture(){return {protocol:'VisionAccuracy/1',split:'holdout',independentLabels:true,cases:REQUIRED_CAPABILITIES.flatMap(capability=>Array.from({length:120},(_,i)=>({id:capability+i,capability,sourceSha256:'a'.repeat(64),group:'scene'+i%3,expected:i%2===0,predicted:i%2===0})))}}
test('空集或只有置信分数不能证明90%以上',()=>{assert.equal(evaluateAccuracy({}).passed,false);const d=fixture();d.cases.forEach(r=>{r.predicted=null;r.confidence=.99});assert.equal(evaluateAccuracy(d).passed,false)})
test('每类独立正反例、各项超过90%才通过',()=>{assert.equal(evaluateAccuracy(fixture()).passed,true);const d=fixture();d.cases=d.cases.filter(r=>r.capability!=='photography');assert.equal(evaluateAccuracy(d).passed,false)})
test('未知和漏检不能从分母排除，恰好90%也不通过',()=>{const d=fixture();d.cases.filter(r=>r.capability==='person'&&r.expected).slice(0,6).forEach(r=>r.predicted=null);const r=evaluateAccuracy(d);assert.equal(r.metrics.person.recall,.9);assert.equal(r.passed,false)})
test('类别不平衡、重复样本、训练集和伪造分组均失败',()=>{for(const change of [d=>d.cases.forEach(r=>r.expected=false),d=>d.cases.push({...d.cases[0]}),d=>d.split='train',d=>d.cases.forEach(r=>r.group='same')]){const d=fixture();change(d);assert.equal(evaluateAccuracy(d).passed,false)}})
