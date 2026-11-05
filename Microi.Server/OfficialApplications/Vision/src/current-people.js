import {FOLLOW_LIMITS} from './visual-follow.js';
import {contains} from './monitoring-rules.js';
// 当前定位只服务当前画面；不能拿它生成历史考勤、人员身份或违规结论。
export function projectCurrentPeople(frame,following,time){
  if(!frame?.valid||!Number.isFinite(time))return null;
  if(time>=frame.time&&time-frame.time<FOLLOW_LIMITS.freshSeconds)return {people:frame.people.map(p=>({...p,displayBox:p.box})),count:frame.people.length};
  if(following?.sequence!==frame.sequence||Math.abs(time-following.time)>=FOLLOW_LIMITS.freshSeconds||time<frame.time)return null;
  return {people:following.people,count:following.complete?following.people.length:null};
}
export function currentZonePresence(location,zone){
  if(!location||!zone||zone.personId||!Array.isArray(zone.points)||zone.points.length<3)return null;
  const present=location.people.some(person=>{const box=person.displayBox;return box&&contains(zone.points,box.x+box.w/2,box.y+box.h)});
  return present?true:location.count===null?null:false;
}
