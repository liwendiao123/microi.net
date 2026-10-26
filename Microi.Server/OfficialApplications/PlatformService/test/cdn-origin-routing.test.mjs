import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sources=Object.fromEntries(['manager','core','aliyun'].map(x=>[x,readFileSync(process.env.MICROI_CDN_ENGINE_TEST_ROOT ? process.env.MICROI_CDN_ENGINE_TEST_ROOT+'/mci-cdn-'+x+'.js' : new URL('../engines/mci-cdn-'+x+'.js',import.meta.url),'utf8')]));
const functions=['set_req_host_header','origin_host','back_to_origin_url_rewrite','host_redirect','advanced_origin','origin_dns_host','condition','source_group','edge_function','edgeroutine','set_req_header','origin_request_header','back_to_origin_argument_rewrite','forward_scheme','ali_origin_port_scheme'];
const req={Action:'OriginRouting',Provider:'aliyun',Domain:'file.microi.net'};
const empty=()=>({RequestId:'fixture-request',DomainConfigs:{DomainConfig:[]}});
const rule=(name,id,args={},parent=null,status='success')=>({FunctionName:name,ConfigId:String(id),ParentId:parent,Status:status,FunctionArgs:{FunctionArg:Object.entries(args).map(([ArgName,ArgValue])=>({ArgName,ArgValue}))}});
function run(params=req,options={}){
 const requests=[],calls=[],writes=[],logs=[],settings=options.settings||{'Integration.Cdn.Aliyun.AccessKeyId':'fixture-tenant-id','Integration.Cdn.Aliyun.AccessKeySecret':'fixture-tenant-secret'};
 const methods={GetSystemObservability:()=>options.auth||{Code:1},NewGuid:()=> 'fixture-guid',HmacSha1Sign:()=> 'fixture-signature'};
 const http={GetResponse:p=>{requests.push(p);if(options.throwHttp)throw Error('URL?Signature=fixture-hidden-signature&AccessKeyId=fixture-private-id');return {StatusCode:options.httpStatus||200,Content:JSON.stringify(options.body??empty())}},PostResponse:()=>{writes.push('post');throw Error('write forbidden')}};
 const form=new Proxy({}, {get:()=>()=>{writes.push('form');throw Error('database access forbidden')}});
 const exec=(kind,p)=>{
   const V8={Param:p,OsClient:'tenant-a',CurrentUser:{Account:'admin'},SysConfig:{ServerPrivateSettings:settings},OsClientModel:options.saas||{},Method:methods,Http:http,FormEngine:form,ApiEngine:{Run:(key,args)=>{calls.push({key,params:structuredClone(args)});return exec(key.replace('mci-cdn-',''),args)}}};
   return new Function('V8','console',sources[kind])(V8,{log:(...v)=>logs.push(v)});
 };
 const result=exec(options.entry||'manager',params);
 return {result,requests,calls,writes,logs};
}
const data=r=>{assert.equal(r.result.Code,1,r.result.Msg);return r.result.Data};
const values=row=>Object.fromEntries(row.Arguments.filter(x=>!x.Redacted).map(x=>[x.Name,x.Value]));
test('real manager/core/adapter entry reads one fixed domain and exact fixed feature selection',()=>{
 const r=run();const d=data(r);assert.equal(r.requests.length,1);const u=new URL(r.requests[0].Url);
 assert.equal(u.origin,'https://cdn.aliyuncs.com');assert.equal(u.searchParams.get('Action'),'DescribeCdnDomainConfigs');
 assert.equal(u.searchParams.get('Version'),'2018-05-10');assert.equal(u.searchParams.get('DomainName'),'file.microi.net');
 assert.deepEqual(u.searchParams.get('FunctionNames').split(','),functions);assert.equal(r.requests[0].RequireSsrfProtection,true);
 assert.equal(d.Protocol,'CdnOriginRouting/1');assert.equal(d.ConfigurationReadComplete,true);assert.equal(d.Features.length,15);assert(d.Features.every(x=>x.Absent&&x.ReadStatus==='Read'));
 assert.equal(d.EffectiveObjectMappingVerified,false);assert.equal(d.AutomaticAliasRoutingAuthorized,false);assert.deepEqual(r.writes,[]);assert.deepEqual(r.logs,[]);
});
test('non-admin returns original denial before reading cloud or internal engines',()=>{
 const denied={Code:0,Msg:'fixture-admin-denied'};const r=run(req,{auth:denied});assert.deepEqual(r.result,denied);assert.equal(r.calls.length,0);assert.equal(r.requests.length,0);
});
test('tenant credential pair stays server-private and cannot mix sources',()=>{
 const r=run();assert.equal(new URL(r.requests[0].Url).searchParams.get('AccessKeyId'),'fixture-tenant-id');assert(!JSON.stringify(r.result).includes('fixture-tenant'));
 const half=run(req,{settings:{'Integration.Cdn.Aliyun.AccessKeyId':'half'},saas:{AlidnsKeyId:'other',AlidnsKeySecret:'other-secret'}});
 assert.equal(half.result.Code,0);assert.equal(half.requests.length,0);assert(!JSON.stringify(half.result).includes('other-secret'));
});
test('untrusted cloud/function/credential/pagination parameters are rejected at manager and adapter',()=>{
 for(const entry of ['manager','core','aliyun'])for(const key of ['FunctionNames','FunctionName','Functions','Endpoint','AccessKeyId','AccessKeySecret','CloudAction','ApiAction','ConfigId','Domains','Search','Page','PageSize','PageNumber','MaxResults','Marker','NextMarker','NextToken','Config','Url','URL']){
  const r=run({...req,[key]:'forbidden'}, {entry});assert.equal(r.result.Code,0,entry+'/'+key);assert.equal(r.requests.length,0,entry+'/'+key);
 }
});
test('invalid provider/domain and numeric host cannot trigger cloud reads',()=>{
 for(const patch of [{Provider:'other'},{Domain:''},{Domain:'https://file.microi.net'},{Domain:'file.microi.net/other'},{Domain:'file.microi.net?x=y'},{Domain:'file.microi.net,other.example'},{Domain:'192.0.2.10'}]){
 const r=run({...req,...patch});assert.equal(r.result.Code,0);assert.equal(r.requests.length,0);}
});
test('extra caller identity/fields cannot reach cloud selection and CLR-like input is not mutated',()=>{
 const p=new Proxy({...req,OsClient:'tenant-b',ActorAccount:'forged',RandomField:'random'}, {set(){throw Error('immutable')}});const r=run(p);assert.equal(r.result.Code,1);const u=new URL(r.requests[0].Url);assert(!u.search.includes('tenant-b'));assert(!u.search.includes('forged'));assert(!u.search.includes('RandomField'));
});
test('Host and URI rules preserve distinct identity, order, scope and sequence without granting a route',()=>{
 const rows=[rule('origin_host',11,{origin:'all',host:'itdos.oss-cn-beijing.aliyuncs.com'}),rule('back_to_origin_url_rewrite',13,{source_url:'^/a/(.*)$',target_url:'/assets/$1',flag:'break',sequence:'8'}),rule('host_redirect',12,{regex:'^/old/(.*)$',replacement:'/new/$1',flag:'enhance_break',sequence:'2'})];
 const d=data(run(req,{body:{...empty(),DomainConfigs:{DomainConfig:rows}}}));assert.deepEqual(d.Rules.map(x=>x.ConfigId),['11','13','12']);assert.deepEqual(d.Rules.map(x=>x.Index),[0,1,2]);assert.equal(values(d.Rules[1]).sequence,8);assert.equal(values(d.Rules[2]).sequence,2);assert.equal(values(d.Rules[0]).host,'itdos.oss-cn-beijing.aliyuncs.com');assert.equal(d.EffectiveObjectMappingVerified,false);
});
test('conditions/EdgeScript/EdgeRoutine and source groups remain opaque review-required evidence',()=>{
 const rows=[rule('condition',10,{rule:'secret-cookie-value',sequence:'1'}),rule('origin_dns_host',11,{ali_origin_dns_host:'itdos.oss-cn-beijing.aliyuncs.com'},'10'),rule('edge_function',12,{rule:'secret edge script',enable:'on',pri:'2'}),rule('edgeroutine',13,{}),rule('source_group',14,{source_info:'192.0.2.20_10_100_80'})];
 const d=data(run(req,{body:{...empty(),DomainConfigs:{DomainConfig:rows}}}));assert(d.Issues.includes('ConditionalOrExecutableRoutingPresent'));assert(!d.Issues.includes('UnresolvedParentCondition'));assert(d.ReviewRequired);assert(!JSON.stringify(d).includes('secret'));assert(!JSON.stringify(d).includes('192.0.2.20'));assert.equal(d.Rules[1].ParentId,'10');
});
test('missing parent and testing/failed/configuring status are not stable proof',()=>{
 for(const status of ['testing','failed','configuring']){
 const d=data(run(req,{body:{...empty(),DomainConfigs:{DomainConfig:[rule('origin_host',1,{host:'example.com'},'99',status)]}}}));assert(d.Issues.includes('UnresolvedParentCondition'));assert(d.Issues.includes('ConfigurationNotStable'));assert.equal(d.Rules[0].Status,status);
 }
});
test('signed URLs/header secrets/raw IPv4 and IPv6/query values never leave adapter',()=>{
 const rows=[rule('set_req_header',1,{key:'Authorization',value:'fixture-password'}),rule('origin_request_header',2,{header_name:'Host',header_value:'192.0.2.10',header_source:'[2001:db8::1]',header_destination:'fixture-password',header_operation_type:'rewrite'}),rule('back_to_origin_url_rewrite',3,{source_url:'^/a$',target_url:'/x?Signature=fixture-password'}),rule('back_to_origin_argument_rewrite',4,{enable:'on',add_argument:'token=fixture-password'}),rule('advanced_origin',5,{origin:'[2001:db8::1]',value:'fixture-cookie'})];
 const d=data(run(req,{body:{...empty(),DomainConfigs:{DomainConfig:rows}}}));const s=JSON.stringify(d);for(const v of ['fixture-password','192.0.2.10','2001:db8','fixture-cookie','Signature='])assert(!s.includes(v));assert(d.Issues.includes('RedactedConfiguration'));
});
test('host custom headers expose only safe Host and operation',()=>{
 const d=data(run(req,{body:{...empty(),DomainConfigs:{DomainConfig:[rule('set_req_header',1,{key:'HOST',value:'itdos.oss-cn-beijing.aliyuncs.com'}),rule('origin_request_header',2,{header_name:'host',header_value:'itdos.oss-cn-beijing.aliyuncs.com',header_operation_type:'modify'})]}}}));assert.deepEqual(values(d.Rules[0]),{key:'Host',value:'itdos.oss-cn-beijing.aliyuncs.com'});assert.equal(values(d.Rules[1]).header_value,'itdos.oss-cn-beijing.aliyuncs.com');
});
test('unknown names and prototype arguments cannot leak or silently authorize',()=>{
 const c=rule('origin_host',1,{host:'example.com'});c.FunctionArgs.FunctionArg.push({ArgName:'__proto__',ArgValue:{polluted:'secret'}},{ArgName:'unknown-secret-name',ArgValue:'secret'});const d=data(run(req,{body:{...empty(),DomainConfigs:{DomainConfig:[c]}}}));assert.equal(d.Rules[0].UnknownArgumentCount,2);assert(d.Issues.includes('UnknownArgument'));assert(!JSON.stringify(d).includes('secret'));assert.equal({}.polluted,undefined);
});
test('duplicate args are retained as uncertainty and duplicate configuration IDs rejected',()=>{
 const c=rule('origin_host',1,{host:'a.example'});c.FunctionArgs.FunctionArg.push({ArgName:'host',ArgValue:'b.example'});assert(data(run(req,{body:{...empty(),DomainConfigs:{DomainConfig:[c]}}})).Issues.includes('DuplicateArgument'));
 const r=run(req,{body:{...empty(),DomainConfigs:{DomainConfig:[c,c]}}});assert.equal(r.result.Code,0);assert.equal(r.result.Data.ConfigurationReadComplete,false);
});
test('missing/malformed collections are not treated as zero rules',()=>{
 for(const body of [{},{DomainConfigs:{}},{DomainConfigs:{DomainConfig:null}},{DomainConfigs:{DomainConfig:'bad'}},{DomainConfigs:{DomainConfig:{length:-1}}},{DomainConfigs:{DomainConfig:[{}]}},{DomainConfigs:{DomainConfig:Array(501).fill(rule('origin_host',1,{}))}}]){
  const r=run(req,{body});assert.equal(r.result.Code,0);assert.equal(r.result.Data.ConfigurationReadComplete,false);assert.equal(r.result.Data.Features.length,0);
 }
});
test('explicit incomplete markers prevent absence claims',()=>{
 for(const patch of [{HasMore:true},{HasMore:'true'},{IsTruncated:true},{NextToken:'opaque'},{NextMarker:'opaque'},{TotalCount:1}]){
  const r=run(req,{body:{...empty(),...patch}});assert.equal(r.result.Code,0);assert.equal(r.result.Data.ConfigurationReadComplete,false);
 }
});
test('cloud denial or unsupported function is unknown, not absence or success',()=>{
 for(const cloudCode of ['Forbidden','InvalidFunctionName.ValueNotSupported']){
  const r=run(req,{httpStatus:400,body:{Code:cloudCode,RequestId:'request'}});assert.equal(r.result.Code,0);assert.equal(r.result.Data.ConfigurationReadComplete,false);assert.equal(r.result.Data.Features.length,0);assert(!JSON.stringify(r.result).includes('fixture-tenant'));
 }
});
test('transport/signing exception returns fixed sanitized failure without URL/query/credential',()=>{
 const r=run(req,{throwHttp:true});assert.equal(r.result.Code,0);assert(!JSON.stringify(r.result).includes('fixture-hidden'));assert(!JSON.stringify(r.result).includes('fixture-private'));assert.equal(r.logs.length,0);
});
test('existing Configs query and domain pagination retain exact old contracts',()=>{
 let r=run({Action:'Configs',Provider:'aliyun',Domain:'file.microi.net'});assert.equal(r.result.Code,1);assert.equal(new URL(r.requests[0].Url).searchParams.get('FunctionNames'),'ip_black_list_set,ip_allow_list_set,limit_rate,referer_black_list_set,referer_white_list_set');
 r=run({Action:'Domains',Provider:'aliyun',Search:'file.microi.net',Page:2,PageSize:25});const u=new URL(r.requests[0].Url);assert.equal(u.searchParams.get('PageNumber'),'2');assert.equal(u.searchParams.get('PageSize'),'25');assert.equal(u.searchParams.get('Action'),'DescribeUserDomains');
});
test('Capabilities advertises only read action without querying cloud',()=>{
 const r=run({Action:'Capabilities',Provider:'aliyun'});assert.equal(r.result.Code,1);assert.equal(r.result.Data.Providers[0].Features.OriginRouting,true);assert.equal(r.requests.length,0);
});

