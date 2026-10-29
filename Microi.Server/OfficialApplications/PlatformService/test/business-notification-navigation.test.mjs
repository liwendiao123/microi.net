import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {computed,ref,reactive,watch,nextTick,effectScope} from 'vue';
import {createNotificationConfigClient} from '../src/notification-config-api.js';

// 执行组件本身的 setup 代码和真实 Vue 响应式调度，不复制筛选/跳转实现。
const source=await readFile(new URL('../src/BusinessNotifications.vue',import.meta.url),'utf8');
const setup=source.match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm,'');
function fixture(initial={},reply=()=>({Code:1,Data:[],DataCount:0})){
 const props=reactive({view:'Business',scopeKey:'tenant-a',configId:'',...initial}),events=[],calls=[],cleanup=[];
 const scope=effectScope();
 const execute=new Function('computed','ref','watch','onBeforeUnmount','defineProps','defineEmits','defineExpose','createNotificationConfigClient','configureV8',setup+'\nreturn {openRule,viewRuleLogs,load,configFilter,ruleOptions,draft,rows,loading};');
 const state=scope.run(()=>execute(computed,ref,watch,fn=>cleanup.push(fn),()=>props,()=>((...args)=>events.push(args)),()=>{},createNotificationConfigClient,()=>({Http:{Post:async({PostParam:p})=>{calls.push(p);return reply(p)}}})));
 return {props,events,calls,state,close(){cleanup.forEach(fn=>fn());scope.stop()}};
}
async function flush(){await nextTick();await new Promise(resolve=>setImmediate(resolve));await nextTick()}

test('规则详情查看记录携带规则 Id，未保存编辑不会被丢弃',async()=>{
 const f=fixture({},p=>({Code:1,Data:p.Action==='Get'?{Id:'order-rule',Title:'订单审批',Key:'order',Type:[],Receivers:[],ReceiversRoles:[]}:[],DataCount:0}));
 try{await flush();await f.state.openRule({Id:'order-rule'});f.state.viewRuleLogs();assert.deepEqual(f.events.filter(x=>x[0]==='view-logs'),[['view-logs',{id:'order-rule'}]]);f.state.draft.value.Title='改名尚未保存';f.state.viewRuleLogs();assert.equal(f.events.filter(x=>x[0]==='view-logs').length,1);assert.match(f.events.at(-1)[1],/未保存/)}finally{f.close()}
});

test('日志规则筛选覆盖多页规则且筛选变化回到第一页',async()=>{
 const f=fixture({view:'Logs',configId:'order-rule'},p=>p.Action==='List'?{Code:1,Data:p.PageIndex===1?Array.from({length:100},(_,i)=>({Id:`r${i}`,Title:`规则${i}`,Key:`key${i}`})):[{Id:'order-rule',Title:'订单审批',Key:'order'}],DataCount:101}:{Code:1,Data:[],DataCount:0});
 try{await flush();assert.equal(f.state.ruleOptions.value.length,101);assert.equal(f.calls.find(p=>p.Action==='Logs').ConfigId,'order-rule');f.state.configFilter.value='r1';await f.state.load(1);assert.deepEqual(f.calls.at(-1),{Action:'Logs',Keyword:'',ChannelType:'',ConfigId:'r1',PageIndex:1,PageSize:50})}finally{f.close()}
});

test('切换租户时旧日志响应不能覆盖新租户页面',async()=>{
 let releaseOld;const old=new Promise(resolve=>releaseOld=resolve);let first=true;
 const f=fixture({view:'Logs'},p=>p.Action==='Logs'&&first?(first=false,old):{Code:1,Data:p.Action==='Logs'?[{Id:'new-tenant-log'}]:[],DataCount:1});
 try{f.props.scopeKey='tenant-b';f.props.configId='';await flush();releaseOld({Code:1,Data:[{Id:'old-tenant-log'}],DataCount:1});await flush();assert.equal(f.state.rows.value[0].Id,'new-tenant-log')}finally{f.close()}
});
