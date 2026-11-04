import test from 'node:test';
import assert from 'node:assert/strict';
import {projectCurrentPeople,currentZonePresence} from '../src/current-people.js';
const person={id:'p',box:{x:.1,y:.1,w:.2,h:.5}};
test('当前定位不要求历史时间轴赶上；原帧短窗口可直接绘制',()=>{
 const frame={time:900,sequence:1,valid:true,people:[person]};const projected=projectCurrentPeople(frame,null,900.1);assert.equal(projected.count,1);assert.deepEqual(projected.people[0].displayBox,person.box);assert.equal(projectCurrentPeople(frame,null,901),null);
});
test('迟到结果只有真实当前纹理跟随才能继续显示；丢失目标不得报少人或无人',()=>{
 const frame={time:900,sequence:1,valid:true,people:[person]},following={time:902,sequence:1,complete:true,people:[{...person,displayBox:{...person.box,x:.2}}]};
 assert.equal(projectCurrentPeople(frame,following,902).count,1);assert.equal(projectCurrentPeople(frame,{...following,sequence:2},902),null);assert.equal(projectCurrentPeople(frame,{...following,complete:false},902).count,null);assert.equal(projectCurrentPeople(frame,following,903),null);
});
test('无效图片和未来/过去的原帧都不能宣布无人',()=>{
 const frame={time:900,sequence:1,valid:true,people:[]};assert.equal(projectCurrentPeople(frame,null,900.1).count,0);assert.equal(projectCurrentPeople({...frame,valid:false},null,900.1),null);assert.equal(projectCurrentPeople(frame,null,899),null);assert.equal(projectCurrentPeople(frame,null,901),null);
});
test('当前匿名工位脚点判断不冒充指定员工考勤；跟随不完整时不能宣布空岗',()=>{
 const zone={points:[{x:0,y:0},{x:.5,y:0},{x:.5,y:1},{x:0,y:1}]},person={displayBox:{x:.1,y:.1,w:.2,h:.5}};
 assert.equal(currentZonePresence({people:[person],count:1},zone),true);
 assert.equal(currentZonePresence({people:[person],count:1},{...zone,personId:'employee'}),null);
 assert.equal(currentZonePresence({people:[],count:null},zone),null);
 assert.equal(currentZonePresence({people:[],count:0},zone),false);
 assert.equal(currentZonePresence({people:[{displayBox:{x:.7,y:.1,w:.1,h:.4}}],count:1},zone),false);
});
