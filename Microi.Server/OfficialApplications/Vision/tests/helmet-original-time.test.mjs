import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const source=fs.readFileSync(new URL('../src/pages/MonitorPage.vue',import.meta.url),'utf8').match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
const parsed=ts.createSourceFile('MonitorPage.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
const declaration=parsed.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='publicBehaviorMetric')
assert.ok(declaration)
const script=ts.transpileModule(declaration.getText(parsed),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText
function metric(packet){return vm.runInNewContext('(function(){'+script+';return publicBehaviorMetric("helmet")})()',{publicFrame:{value:packet},duration:n=>String(n),realtimeActive:{value:true}})}

test('asynchronous helmet candidate shows the original review time and keeps its candidate count',()=>{
 const value=metric({sourceTime:14,result:{valid:true,people:[{helmetCandidate:{state:'NoHelmet',sourceTime:12,score:.85}},{helmetCandidate:{state:'Unknown',sourceTime:14,reason:'NoHeadEvidence'}}]}})
 assert.equal(value.value,'1人疑似未戴');assert.equal(value.count,1)
 assert.equal(value.detail,'原帧 12 · 候选 · 部分未知')
})

test('an unknown-only helmet review retains its own original time without becoming normal',()=>{
 const value=metric({sourceTime:14,result:{valid:true,helmetReview:{sourceTime:12},people:[{helmetCandidate:{state:'Unknown',sourceTime:12,reason:'NoHeadEvidence'}}]}})
 assert.equal(value.value,'待判断');assert.equal(value.count,0)
 assert.equal(value.detail,'原帧 12 · 候选 · 头部细节不足')
})
