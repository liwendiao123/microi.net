import test from 'node:test';import assert from 'node:assert/strict';
import {createAssetTimeline} from '../src/asset-timeline.js';
const binding={assetId:'a',objectId:'o',sourceSha256:'b',session:'s',rulesSha256:'r',model:'m'};
const frame=(time,sequence)=>({...binding,time,sequence,accepted:true,valid:true,result:{time,sequence,people:[]}});
test('未来统计不提前展示；到原媒体时刻才能建立锚点',()=>{const cache=createAssetTimeline(),g=cache.reset(binding);assert.equal(cache.accept({...binding,frames:[frame(1,1),frame(2,2)]},g),true);assert.equal(cache.at(.5),null);assert.equal(cache.at(1).anchorEligible,true);assert.equal(cache.at(1.5).anchorEligible,false);assert.equal(cache.at(2).point.sequence,2);});
test('拖动只移动显示窗口；换源仍撤销旧回执',()=>{const cache=createAssetTimeline(),old=cache.reset(binding);cache.accept({...binding,frames:[frame(1,1)]},old);cache.seek(0);assert.equal(cache.at(0),null);assert.equal(cache.at(1).point.sequence,1);cache.reset({...binding,assetId:'new'});assert.equal(cache.accept({...binding,frames:[frame(2,2)]},old),false);});
test('错源/错模型/未经权威接收/伪造时间/重复序号改包均拒绝',()=>{const cache=createAssetTimeline(),g=cache.reset(binding);for(const value of [{...frame(1,1),assetId:'other'},{...frame(1,1),model:'other'},{...frame(1,1),accepted:false},{...frame(1,1),result:{time:3,sequence:1}}])assert.equal(cache.accept({...binding,frames:[value]},g),false);assert.equal(cache.accept({...binding,frames:[frame(1,1)]},g),true);assert.equal(cache.accept({...binding,frames:[frame(1.1,1)]},g),false);});
test('窗口与缓存有界；远未来不能堆积',()=>{const cache=createAssetTimeline({maxFrames:3}),g=cache.reset(binding);cache.at(0);assert.equal(cache.accept({...binding,frames:[frame(40,1)]},g),true);assert.equal(cache.diagnostics().frames,0);cache.accept({...binding,frames:[frame(1,1),frame(2,2),frame(3,3),frame(4,4)]},g);assert.equal(cache.diagnostics().frames,3);});
test('权威显示名可刷新但同序号的身份框时刻与统计不可改变',()=>{
 const cache=createAssetTimeline(),lease=cache.reset(binding),original=frame(1,1);
 original.result.people=[{subjectId:'employee',gallerySubjectId:'gallery',subjectName:'旧姓名',gallerySubjectName:'旧对象',identityQuality:'Qualified',box:{x:.1,y:.1,w:.2,h:.8}}];
 assert.equal(cache.accept({...binding,frames:[original]},lease),true);
 const renamed=structuredClone(original);renamed.result.people[0].subjectName='新姓名';renamed.result.people[0].gallerySubjectName='新对象';
 assert.equal(cache.accept({...binding,frames:[renamed]},lease),true);assert.equal(cache.at(1).point.result.people[0].subjectName,'新姓名');
 for(const mutate of [p=>p.result.people[0].subjectId='other',p=>p.result.people[0].box.x=.2,p=>p.result.people[0].identityQuality='Unknown',p=>p.time=1.1,p=>p.result.total=99]){
  const changed=structuredClone(renamed);mutate(changed);assert.equal(cache.accept({...binding,frames:[changed]},lease),false);
 }
});
test('准确率播放需要同序号连续区段，明确无效帧允许观看但不伪造有效',()=>{
 const cache=createAssetTimeline(),g=cache.reset(binding),a=frame(0,1),b=frame(1,2);b.valid=false;
 cache.accept({...binding,frames:[a]},g);assert.equal(cache.hasWindow(0),false);
 cache.accept({...binding,frames:[b]},g);assert.equal(cache.hasWindow(0),true);assert.equal(cache.at(1).point.valid,false);
 assert.equal(cache.hasWindow(1),false);assert.equal(cache.hasWindow(1.8,true),true);cache.seek(40);assert.equal(cache.hasWindow(0),false);
});
test('不足一秒录像的首PTS稍晚于0，分析结束后仍可从0开始观看',()=>{
 const cache=createAssetTimeline(),g=cache.reset(binding);cache.accept({...binding,frames:[frame(.04,1)]},g);
 assert.equal(cache.hasWindow(0),false);assert.equal(cache.hasWindow(0,true),true);assert.equal(cache.at(0),null);
});
