import test from 'node:test'
import assert from 'node:assert/strict'
import {evaluateAccuracy,REQUIRED_CAPABILITIES} from '../src/accuracy-gate.js'
const digest=value=>value.toString(16).padStart(64,'0')
function fixture(){
 const cases=REQUIRED_CAPABILITIES.flatMap(capability=>Array.from({length:120},(_,i)=>({id:capability+i,capability,sourceSha256:digest(i+1),group:'scene'+i%3,expected:i%2===0,predicted:i%2===0})))
 return {protocol:'VisionAccuracy/1',split:'holdout',independentLabels:true,cases,provenance:{protocol:'VisionAccuracyProvenance/1',annotationSha256:digest(10000),reviewReceiptSha256:digest(10001),exposureReceiptSha256:digest(10002),independentHumanReview:true,developmentRecordingSha256:[digest(9000)],holdoutRecordingSha256:[0,1,2].map(i=>digest(1000+i)),exposure:[0,1,2].map(i=>({recordingSha256:digest(1000+i),developmentSeen:false,predictionsSeen:false,labelsSeenByDeveloper:false})),sourceManifest:cases.map((row,i)=>({...Object.fromEntries(['id','capability','sourceSha256','group','expected'].map(key=>[key,row[key]])),recordingSha256:digest(1000+i%120%3)}))}}
}
test('空集或只有置信分数不能证明90%以上',()=>{assert.equal(evaluateAccuracy({}).passed,false);const d=fixture();d.cases.forEach(r=>{r.predicted=null;r.confidence=.99});assert.equal(evaluateAccuracy(d).passed,false)})
test('每类独立正反例、各项超过90%才通过',()=>{assert.equal(evaluateAccuracy(fixture()).passed,true);const d=fixture();d.cases=d.cases.filter(r=>r.capability!=='photography');assert.equal(evaluateAccuracy(d).passed,false)})
test('未知和漏检不能从分母排除，恰好90%也不通过',()=>{const d=fixture();d.cases.filter(r=>r.capability==='person'&&r.expected).slice(0,6).forEach(r=>r.predicted=null);const r=evaluateAccuracy(d);assert.equal(r.metrics.person.recall,.9);assert.equal(r.passed,false)})
test('类别不平衡、重复样本、训练集和伪造分组均失败',()=>{for(const change of [d=>d.cases.forEach(r=>r.expected=false),d=>d.cases.push({...d.cases[0]}),d=>d.split='train',d=>d.cases.forEach(r=>r.group='same')]){const d=fixture();change(d);assert.equal(evaluateAccuracy(d).passed,false)}})
test('同一图片可跨能力复用，但同能力不同编号重复SHA不能凑样本',()=>{
 const d=fixture();assert.equal(evaluateAccuracy(d).passed,true)
 d.cases[2].sourceSha256=d.cases[0].sourceSha256;d.provenance.sourceManifest[2].sourceSha256=d.cases[0].sourceSha256
 assert.equal(evaluateAccuracy(d).passed,false)
})
test('自称holdout和独立标注但没有来源与曝光证据不能通过',()=>{const d=fixture();delete d.provenance;assert.equal(evaluateAccuracy(d).passed,false)})
test('冻结清单必须逐例绑定图SHA、标签和场景，且不能缺样或多样',()=>{
 for(const change of [d=>d.provenance.sourceManifest[0].sourceSha256=digest(8000),d=>d.provenance.sourceManifest[0].group='invented',d=>d.provenance.sourceManifest[0].expected=false,d=>d.provenance.sourceManifest.pop(),d=>d.provenance.sourceManifest.push({...d.provenance.sourceManifest[0]})]){const d=fixture();change(d);assert.equal(evaluateAccuracy(d).passed,false)}
})
test('开发与留出原片摘要交叉时，即使派生图摘要不同也拒绝独立声明',()=>{const d=fixture();d.provenance.developmentRecordingSha256.push(d.provenance.holdoutRecordingSha256[0]);assert.equal(evaluateAccuracy(d).passed,false)})
test('每份留出原片必须有完整未曝光记录，已看预测或标签不能继续称盲集',()=>{
 for(const change of [d=>d.provenance.exposure.pop(),d=>d.provenance.exposure[0].developmentSeen=true,d=>d.provenance.exposure[0].predictionsSeen=true,d=>delete d.provenance.exposure[0].labelsSeenByDeveloper]){const d=fixture();change(d);assert.equal(evaluateAccuracy(d).passed,false)}
})
test('同一原片不能靠手填多个场景凑三组，缺独立复核回执摘要也拒绝',()=>{
 for(const change of [d=>d.provenance.sourceManifest.forEach(r=>r.recordingSha256=d.provenance.holdoutRecordingSha256[0]),d=>d.provenance.independentHumanReview=false,d=>d.provenance.reviewReceiptSha256='missing',d=>delete d.provenance.exposureReceiptSha256]){const d=fixture();change(d);assert.equal(evaluateAccuracy(d).passed,false)}
})
