import test from 'node:test';
import assert from 'node:assert/strict';
import {createTimelinePlayback} from '../src/timeline-playback.js';

test('准确率优先只在相邻已分析帧齐备后释放播放，边界前自动等待',()=>{
 const gate=createTimelinePlayback();gate.start();
 assert.equal(gate.decide(0,false).action,'pause');
 gate.progress({through:0,acceptedCount:1});assert.equal(gate.decide(0,true).waiting,true);
 gate.progress({through:1,acceptedCount:2});assert.equal(gate.decide(0,true).action,'play');
 assert.equal(gate.decide(.94,false).action,'pause');
 gate.progress({through:2,acceptedCount:3});assert.equal(gate.decide(.94,true).action,'play');
});
test('用户暂停后新结果或模式切换都不能自动重开，源代次撤销迟到play',()=>{
 const gate=createTimelinePlayback(),lease=gate.start();gate.decide(0,false);gate.intent(false);
 gate.progress({through:5,acceptedCount:6});gate.setMode('preview');assert.equal(gate.decide(0,true).action,'none');assert.equal(gate.current(lease),false);
 gate.intent(true);assert.equal(gate.decide(0,true).action,'play');const next=gate.start();gate.reset();assert.equal(gate.current(next),false);
});
test('明确流畅预览允许观看未知时段，改回准确率优先再次等待',()=>{
 const gate=createTimelinePlayback();gate.start('preview');assert.equal(gate.decide(100,true).action,'play');
 gate.setMode('accurate');assert.equal(gate.decide(100,false).action,'pause');
});
test('已接受的无效帧可观看但门不伪造valid或统计；末尾不足一秒不永久卡住',()=>{
 const gate=createTimelinePlayback();gate.start();gate.progress({through:1,acceptedCount:2,valid:false});
 assert.equal(gate.decide(0,true).action,'play');assert.equal('valid' in gate.diagnostics(),false);
 gate.progress({through:1,acceptedCount:2,ended:true});assert.equal(gate.decide(1.7,true).action,'play');
});
test('进度不倒退，零帧结束不能冒出可播放的分析区段',()=>{
 const gate=createTimelinePlayback();gate.start();gate.progress({through:-1,acceptedCount:0,ended:true});assert.equal(gate.decide(0,true).waiting,true);
 gate.progress({through:10,acceptedCount:11});gate.progress({through:2,acceptedCount:3});assert.equal(gate.diagnostics().through,10);assert.equal(gate.diagnostics().count,11);
});
test('拖回已分析位置也必须等显示帧回读，历史进度本身不放行播放',()=>{
 const gate=createTimelinePlayback();gate.start();gate.progress({through:30,acceptedCount:31});
 assert.equal(gate.decide(2,true,false).waiting,true);assert.equal(gate.decide(2,true,true).action,'play');
});
