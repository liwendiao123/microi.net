import test from 'node:test';
// v2 keeps unknown cloud ownership unresolved until the original provider receipt exists.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const task = path.resolve(import.meta.dirname, '..');
const eng = 'engines';
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
// Execute deployed code with only its deployment-specific authority replaced by fixtures.
const source = key => fs.readFileSync(path.join(task, eng, key + '.js'), 'utf8')
 .replace(/var chromiumAuthority = [^\r\n]*; \/\/ CHROMIUM_THREE_AUTHORITY_BINDING_V1/, 'var chromiumAuthority = null; // CHROMIUM_THREE_AUTHORITY_BINDING_V1')
 .replace(/var chromiumAuthorities = [^\r\n]*; \/\/ CHROMIUM_THREE_AUTHORITIES_BINDING_V1/, 'var chromiumAuthorities = null; // CHROMIUM_THREE_AUTHORITIES_BINDING_V1');
const overlay = source;
const clone = x => JSON.parse(JSON.stringify(x));
const objectKey = 'openclaw/chromium/chrome-win64-137.0.7151.68.zip';
const origin = 'https://hub.microi.net:1120', selector = 'https://api.microi.net/apiengine/mci-file-resource-chromium-download--OsClient--iTdos--';
const authority = { Contract:'ChromiumThreeOriginBinding/1',Platform:'win64', Tenant:'itdos', ObjectKey:objectKey, PublicBucket:'itdos',
    PrimaryBase:'https://file.microi.net', BackupOrigin:origin, FallbackUrl:'https://itdos.oss-cn-beijing.aliyuncs.com/'+objectKey, Size:171282620,
    VerifiedSha256:'a'.repeat(64), SourceRevision:'b'.repeat(64), TargetConfigHash:'c'.repeat(64), OriginRulesHash:sha('[]'), PrimaryRulesHash:sha('[]'), EvidenceSha256:'d'.repeat(64) };
const target = origin+'/itdos/_microi-hotspot/public/v3/itdos/'+'e'.repeat(64)+'/'+authority.SourceRevision+'/'+'f'.repeat(32)+'/'+objectKey;
function native() { return { Code:1, Data:{Protocol:'GenericPublicResourceRoutes/1',PrivateRoutingSupported:false,
    Binding:{StorageOwnerTenant:'itdos',PrimaryBase:authority.PrimaryBase,BackupOrigin:origin,PublicBucket:'itdos',TargetConfigHash:authority.TargetConfigHash},
    Routes:[{ObjectKey:objectKey,UseBackup:true,SourceRevision:authority.SourceRevision,TargetConfigHash:authority.TargetConfigHash,
        ResourceId:'e'.repeat(64),VerifiedSha256:authority.VerifiedSha256,VerifiedSize:authority.Size,ExpiresAtUtc:Math.floor(Date.now()/1000)+120,Url:target}]} }; }
const platforms=['win64','mac-x64','mac-arm64'];
const selectorKey=p=>'mci-file-resource-chromium-download'+(p==='win64'?'':'-'+p);
function fixtureAuthority(p){const a=clone(authority);a.Platform=p;a.ObjectKey=objectKey.replace('win64',p);a.FallbackUrl='https://itdos.oss-cn-beijing.aliyuncs.com/'+a.ObjectKey;a.Size=171282620+platforms.indexOf(p);return a;}
function fixtureNative(p){const r=native(),a=fixtureAuthority(p);r.Data.Routes[0].ObjectKey=a.ObjectKey;r.Data.Routes[0].VerifiedSize=a.Size;r.Data.Routes[0].Url=target.replace('/'+objectKey,'/'+a.ObjectKey);return r;}
function bind(code,a=authority){const all=Object.fromEntries(platforms.map(p=>[p,p==='win64'?a:fixtureAuthority(p)]));const which=code.match(/var chromiumPlatform = '([^']+)'/)?.[1]||'win64';return code.replace('var chromiumAuthority = null; // CHROMIUM_THREE_AUTHORITY_BINDING_V1','var chromiumAuthority = '+JSON.stringify(all[which])+'; // CHROMIUM_THREE_AUTHORITY_BINDING_V1').replace('var chromiumAuthorities = null; // CHROMIUM_THREE_AUTHORITIES_BINDING_V1','var chromiumAuthorities = '+JSON.stringify(all)+'; // CHROMIUM_THREE_AUTHORITIES_BINDING_V1');}
function setup(options={}) {
    options = { domain: 'file.microi.net', ...options };
    const db={mci_cdn_operation:new Map(),mci_cdn_setting:new Map()}, calls=[], events=[];
    let configs=clone(options.configs||[]), nextId=100, writes=0, throwAfterCloud=false, nativeResult=native(), nativeByPlatform=Object.fromEntries(platforms.filter(p=>p!=='win64').map(p=>[p,fixtureNative(p)])), admin=options.admin!==false;
    const lease={owner:'',until:0};
    function sql(text) {
        const values={}; const chain={AddInParameter(k,v){values[k]=v;return chain;},ExecuteNonQuery(){
            const row=db.mci_cdn_setting.get(values['@id']);
            if(text.includes('SET LeaseOwner')) { if(lease.until>=values['@now'])return 0;lease.owner=values['@owner'];lease.until=values['@until'];Object.assign(row,{LeaseOwner:lease.owner,LeaseUntil:lease.until});return 1; }
            if(text.includes('SET LeaseUntil=0')) { if(lease.owner!==values['@owner'])return 0;lease.until=0;Object.assign(row,{LeaseOwner:'',LeaseUntil:0});return 1; }
            if(text.includes('SET LeaseUntil=@until')) { if(lease.owner!==values['@owner']||lease.until<=values['@clock'])return 0;lease.until=values['@until'];row.LeaseUntil=lease.until;return 1; }
            throw Error('unexpected SQL');
        }}; return chain;
    }
    function request(req) {
        const u=new URL(req.Url), q=u.searchParams, action=q.get('Action'); calls.push(action);
        if(action==='DescribeCdnDomainConfigs') {
            if(options.failReadAfterWrite && writes>0){options.failReadAfterWrite=false;throw Error('fixture post-write read failed');}
            if(options.replaceAfterWrite && writes>0){options.replaceAfterWrite=false;configs[0].ConfigId='999';}
            assert.equal(u.hostname,'cdn.aliyuncs.com');assert.equal(q.get('DomainName'),options.domain||'static.itdos.com');
            return {StatusCode:200,Content:JSON.stringify(options.rawRead || {DomainConfigs:{DomainConfig:configs}})};
        }
        if(action==='BatchSetCdnDomainConfig') {
            assert.equal(q.get('DomainNames'),options.domain||'static.itdos.com');
            const pending=[...db.mci_cdn_operation.values()].find(x=>x.Status==='Running');
            assert(pending,'write-ahead operation must exist');assert.equal(JSON.parse(pending.ResultJson).CloudWriteStarted,true);
            writes++;events.push('cloud-write');
            const [f]=JSON.parse(q.get('Functions'));assert.equal(f.functionName,'host_redirect');assert.equal(f.ConfigId,undefined);
            configs.push({FunctionName:f.functionName,ConfigId:String(nextId++),Status:'success',ParentId:'-1',
                FunctionArgs:{FunctionArg:f.functionArgs.map(a=>({ArgName:a.argName,ArgValue:a.argValue}))}});
            if(throwAfterCloud)throw Error('fake network failure after accepted');
            return {StatusCode:200,Content:JSON.stringify(options.writeResponse || {RequestId:'fixture-request-'+nextId,DomainConfigList:{DomainConfigModel:[{FunctionName:'host_redirect',DomainName:options.domain||'static.itdos.com',ConfigId:String(nextId-1)}]}})};
        }
        if(action==='DeleteSpecificConfig') {
            writes++;events.push('cloud-remove');configs=configs.filter(x=>String(x.ConfigId)!==q.get('ConfigId'));
            return {StatusCode:200,Content:'{}'};
        }
        throw Error('unexpected cloud action '+action);
    }
    const base={
        OsClient:options.tenant||'iTdos', CurrentUser:{Account:'admin'},
        SysConfig:{ServerPrivateSettings:{}}, OsClientModel:{AlidnsKeyId:'fixture-id',AlidnsKeySecret:'fixture-secret'},
        Method:{GetSystemObservability:()=>({Code:admin?1:0}),NewGuid:()=>crypto.randomUUID(),HmacSha1Sign:()=> 'fixture-sign',
            GetPublicResourceBackupUrls:q=>{events.push('native');assert.equal(q.ObjectKeys.length,1);const p=platforms.find(p=>fixtureAuthority(p).ObjectKey===q.ObjectKeys[0]);assert(p);return clone(p==='win64'?nativeResult:nativeByPlatform[p]);}},
        EncryptHelper:{Sha256Hex:sha},
        Http:{GetResponse:request},
        Db:{FromSql:sql},
        FormEngine:{
            GetTableData(t,p){const rows=[...(db[t]||new Map()).values()].filter(r=>p._Where.every(([f,op,v])=>op==='Like'?String(r[f]||'').includes(v):r[f]===v));return {Code:1,Data:clone(rows.slice(0,p._PageSize)),DataCount:rows.length};},
            GetFormData(t,p) {let r=db[t]?.get(p.Id);return r&&r.Tenant===base.OsClient?{Code:1,Data:clone(r)}:{Code:2};},
            AddFormData(t,p) {db[t]??=new Map();if(db[t].has(p.Id))return{Code:0};db[t].set(p.Id,clone(p));events.push('add:'+t);return{Code:1,Data:clone(p)};},
            UptFormData(t,p) {const r=db[t]?.get(p.Id);if(!r||r.Tenant!==base.OsClient)return{Code:0};Object.assign(r,clone(p));events.push('update:'+r.Status);return{Code:1,Data:clone(r)};}
        }
    };
    function run(key,param={},override) {
        const code=override??(key.startsWith('mci-file-resource-chromium-download')||key==='mci-cdn-chromium-redirect'?overlay(key):source(key));
        const V8={...base,Param:clone(param)};
        V8.ApiEngine={Run:(k,p)=>run(k,p)};
        return new Function('V8',options.unbound?code:bind(code))(V8);
    }
    return {run,db,calls,events,get configs(){return configs},set configs(v){configs=clone(v)},get writes(){return writes},
        set unknown(v){throwAfterCloud=v},get nativeResult(){return nativeResult},set nativeResult(v){nativeResult=v},
        set admin(v){admin=v},nativeFor:p=>p==='win64'?nativeResult:nativeByPlatform[p],base,lease};
}
function preview(s,action='InstallChromiumRedirect',extra={}) {return s.run('mci-cdn-manager',{Action:'Preview',Command:{Action:action,...extra}});}
function submit(s,p,key='chromium-1') {return s.run('mci-cdn-manager',{Action:'Submit',Command:p.Command,BeforeHash:p.BeforeHash,ExpiresAt:p.ExpiresAt,PreviewToken:p.PreviewToken,RequestKey:key});}
function config(name,args,id='1',parent='-1') {return {FunctionName:name,ConfigId:id,Status:'success',ParentId:parent,FunctionArgs:{FunctionArg:Object.entries(args).map(([ArgName,ArgValue])=>({ArgName,ArgValue}))}};}

test('current managed manager exposes bounded readonly state through real core and adapter',()=>{
    const s=setup(),r=s.run('mci-cdn-manager',{Action:'ChromiumRedirectState'});
    assert.equal(r.Code,1);assert.equal(r.Data.ReadComplete,true);assert.equal(r.Data.EffectiveObjectMappingVerified,false);
    assert.equal(r.Data.AutomaticAliasRoutingAuthorized,false);assert.equal(s.writes,0);
});
test('Chromium full write path shares a legacy natural-key lease row without duplicating it',()=>{
    const s=setup(),key='preserved-historical-lease';
    s.db.mci_cdn_setting.set(key,{Id:key,Tenant:'iTdos',Provider:'aliyun',Domain:'file.microi.net',LeaseUntil:0,LeaseOwner:'',ConfigJson:'{"Preserve":true}'});
    const result=submit(s,preview(s).Data,'legacy-lease');
    assert.equal(result.Code,1,result.Msg);
    assert.equal(result.Data.Status,'Succeeded');
    assert.equal(s.writes,1);
    assert.equal(s.db.mci_cdn_setting.size,1);
    assert.equal(s.db.mci_cdn_setting.get(key).ConfigJson,'{"Preserve":true}');
    assert.equal(s.db.mci_cdn_setting.get(key).LeaseOwner,'');
});
test('unbound authority cannot redirect or create preview',()=>{
    const s=setup({unbound:true});assert.equal(s.run('mci-file-resource-chromium-download').DataAppend.HttpResponse.StatusCode,503);
    assert.equal(preview(s).Code,0);assert.equal(s.writes,0);
});
test('actual native Routes epoch contract produces no-store GET and HEAD NAS302',()=>{
    const s=setup();
    for(const method of ['GET','HEAD']) {const h=s.run('mci-file-resource-chromium-download',{_HttpMethod:method,OsClient:'iTdos'}).DataAppend.HttpResponse;
        assert.equal(h.StatusCode,302);assert.equal(h.Headers.Location,target);assert.equal(h.Body,'');assert.match(h.Headers['Cache-Control'],/no-store/);}
    assert.equal(s.calls.length,0);
});
test('unready explicit false uses only separately verified unsigned source; unavailable binding503',()=>{
    const s=setup();s.nativeResult.Data.Routes=[{ObjectKey:objectKey,UseBackup:false}];
    let h=s.run('mci-file-resource-chromium-download').DataAppend.HttpResponse;assert.equal(h.Headers.Location,authority.FallbackUrl);assert(!h.Headers.Location.includes('static.'));
    s.nativeResult={Code:1,Data:{Protocol:'GenericPublicResourceRoutes/1',Routes:[],BindingUnavailable:true,PrivateRoutingSupported:false}};
    assert.equal(s.run('mci-file-resource-chromium-download').DataAppend.HttpResponse.StatusCode,503);
});
for(const field of ['SourceRevision','VerifiedSha256','VerifiedSize','ExpiresAtUtc','TargetConfigHash','Url']) test('native backup mismatch '+field+' fails closed',()=>{
    const s=setup();s.nativeResult.Data.Routes[0][field]=field==='ExpiresAtUtc'?1:field==='VerifiedSize'?1:'invalid';
    assert.equal(s.run('mci-file-resource-chromium-download').DataAppend.HttpResponse.StatusCode,503);
});
for(const patch of [{Url:'https://evil.invalid/a'}, {ObjectKey:'private/a'}, {Ready:true},{OsClient:'else'},{_HttpMethod:'POST'}]) test('selector request cannot override identity '+Object.keys(patch)[0],()=>{
    const s=setup(),h=s.run('mci-file-resource-chromium-download',patch).DataAppend.HttpResponse;
    assert([400,404,405].includes(h.StatusCode));assert.equal(h.Headers.Location,undefined);assert.equal(s.events.length,0);
});
test('wrong tenant/admin never cloud-write',()=>{
    for(const options of [{tenant:'other'},{admin:false}]){const s=setup(options);assert.equal(preview(s).Code,0);assert.equal(s.calls.length,0);assert.equal(s.writes,0);}
});
test('Preview does not write; Submit writes exact rule once and independent cloud readback succeeds',()=>{
    const s=setup(),p=preview(s);assert.equal(p.Code,1);assert.equal(s.writes,0);
    const r=submit(s,p.Data);assert.equal(r.Code,1);assert.equal(r.Data.Status,'Succeeded');assert.equal(s.writes,1);
    const args=Object.fromEntries(s.configs[0].FunctionArgs.FunctionArg.map(x=>[x.ArgName,x.ArgValue]));
    assert.deepEqual(args,{flag:'redirect',regex:'^/openclaw/chromium/chrome-win64-137\\.0\\.7151\\.68\\.zip$',replacement:selector,rewrite_method:'302',sequence:'1'});
});
test('uncertain accepted write stays Unknown without original ConfigId receipt, never blind resubmission',()=>{
    const s=setup(),p=preview(s).Data;s.unknown=true;const r=submit(s,p);assert.equal(r.Data.Status,'Unknown');assert.equal(s.writes,1);
    const re=s.run('mci-cdn-manager',{Action:'Reconcile',Id:r.Data.Id});assert.equal(re.Code,1);assert.equal(re.Data.Status,'Unknown');assert.equal(s.writes,1);
});
test('rollback deletes only ConfigId owned by successful original operation',()=>{
    const s=setup(),r=submit(s,preview(s).Data),p=preview(s,'RemoveChromiumRedirect',{OriginalOperationId:r.Data.Id});
    assert.equal(p.Code,1);const removed=submit(s,p.Data,'chromium-rollback');assert.equal(removed.Data.Status,'Succeeded');assert.equal(s.configs.length,0);assert.equal(s.writes,2);
});
test('exact but externally created rule cannot be adopted or removed',()=>{
    const s=setup(),r=submit(s,preview(s).Data);s.db.mci_cdn_operation.clear();
    assert.equal(preview(s).Code,0);assert.equal(preview(s,'RemoveChromiumRedirect',{OriginalOperationId:r.Data.Id}).Code,0);assert.equal(s.writes,1);
});
test('cloud baseline drift/unknown fields/conditions prevent write',()=>{
    for(const c of [config('condition',{rule:'contains private credential'},'2'),config('host_redirect',{regex:'^/.*',replacement:'https://example.org'},'3'),config('follow_302',{enable:'on'},'4')]){
        const s=setup({configs:[c]}),r=preview(s);assert.equal(r.Code,0);assert.equal(s.writes,0);
        const state=s.run('mci-cdn-manager',{Action:'ChromiumRedirectState'});assert(!JSON.stringify(state).includes('private credential'));}
});
test('read failure/missing collection never means empty configuration',()=>{
    for(const rawRead of [{},{DomainConfigs:{}},{DomainConfigs:{DomainConfig:[]},HasMore:true}]){
        const s=setup({rawRead}),r=s.run('mci-cdn-manager',{Action:'ChromiumRedirectState'});assert.equal(r.Code,0);assert.equal(s.writes,0);}
});
test('submit snapshot drift rejects before durable operation and cloud write',()=>{
    const s=setup(),p=preview(s).Data;s.configs=[config('set_req_host_header',{domain_name:'changed.example.com'})];
    const r=submit(s,p);assert.equal(r.Code,0);assert.equal(s.writes,0);assert.equal(s.db.mci_cdn_operation.size,0);
});
test('adapter rejects arbitrary Functions/domain and keeps generic SetConfigs closed',()=>{
    const s=setup();for(const patch of [{Functions:[]},{Domain:'evil.com'},{Endpoint:'https://evil.com'}]){
        assert.equal(s.run('mci-cdn-aliyun',{Action:'ChromiumRedirectRead',Provider:'aliyun',Domain:'static.itdos.com',...patch}).Code,0);}
    assert.equal(s.run('mci-cdn-aliyun',{Action:'SetConfigs',Domain:'static.itdos.com',Functions:[{functionName:'host_redirect'}]}).Code,0);assert.equal(s.writes,0);
});
test('readonly projection hashes every source/header rule without returning sensitive values',()=>{
    const raw=config('set_req_header',{key:'Authorization',value:'fixture-confidential-header'}),s=setup({configs:[raw]});
    const r=s.run('mci-cdn-manager',{Action:'ChromiumRedirectState'});assert.equal(r.Code,1);assert(!JSON.stringify(r).includes('fixture-confidential-header'));
    const before=r.Data.OtherRulesHash;raw.FunctionArgs.FunctionArg[1].ArgValue='other';s.configs=[raw];
    assert.notEqual(s.run('mci-cdn-manager',{Action:'ChromiumRedirectState'}).Data.OtherRulesHash,before);
});
test('submit repeat returns original operation after Ready expiry without new cloud read or write',()=>{
    const s=setup(),p=preview(s).Data,r=submit(s,p);s.nativeResult.Data.Routes[0].ExpiresAtUtc=1;
    const count=s.calls.length,again=submit(s,p);assert.equal(again.Data.Id,r.Data.Id);assert.equal(again.Data.Status,'Succeeded');
    assert.equal(s.calls.length,count);assert.equal(s.writes,1);
});
test('unknown submit repeat preserves unknown outcome and never retries write',()=>{
    const s=setup(),p=preview(s).Data;s.unknown=true;const r=submit(s,p),count=s.calls.length;
    assert.equal(submit(s,p).Data.Status,'Unknown');assert.equal(s.calls.length,count);assert.equal(s.writes,1);
    const bad={...p,Command:{Action:'RemoveChromiumRedirect',OriginalOperationId:r.Data.Id,Platform:'win64'}};
    assert.equal(submit(s,bad).Msg,'ChromiumRequestKeyConflict');assert.equal(s.writes,1);
});
test('raw adapter cannot bypass durable operation or domain lease',()=>{
    const s=setup(),state=s.run('mci-cdn-manager',{Action:'ChromiumRedirectState'}).Data;
    const r=s.run('mci-cdn-aliyun',{Action:'ChromiumRedirectInstall',Provider:'aliyun',Domain:'static.itdos.com',
        ExpectedSnapshotHash:state.SnapshotHash,ExpectedOtherRulesHash:state.OtherRulesHash,OriginalConfigId:''});
    assert.equal(r.Code,0);assert.equal(s.writes,0);
});
test('selector permits existing injected transport fields but not arbitrary underscored override',()=>{
    const s=setup();assert.equal(s.run('mci-file-resource-chromium-download',{ClientKey:'fixture',ActorKey:'fixture',UserId:'fixture',UserName:'fixture',_CurrentUser:{},TestParam1:''}).DataAppend.HttpResponse.StatusCode,302);
    assert.equal(s.run('mci-file-resource-chromium-download',{_Url:'https://evil.invalid'}).DataAppend.HttpResponse.StatusCode,400);
});
test('native malformed run segment or inserted path cannot redirect',()=>{
    for(const url of [target.replace('/'+'f'.repeat(32)+'/', '/extra/'+'f'.repeat(32)+'/'),target.replace('f'.repeat(32),'not-a-run')]) {
        const s=setup();s.nativeResult.Data.Routes[0].Url=url;assert.equal(s.run('mci-file-resource-chromium-download').DataAppend.HttpResponse.StatusCode,503);
    }
});
test('exact CDN regex cannot match other openclaw resources, versions, suffixes or directories',()=>{
    const s=setup();submit(s,preview(s).Data);const args=Object.fromEntries(s.configs[0].FunctionArgs.FunctionArg.map(x=>[x.ArgName,x.ArgValue]));
    const rule=new RegExp(args.regex);assert(rule.test('/openclaw/chromium/chrome-win64-137.0.7151.68.zip'));
    for(const other of ['/openclaw/node/node.zip','/openclaw/git/git.zip','/openclaw/python/python.zip','/openclaw/chromium/',
        '/openclaw/chromium/chrome-win64-138.0.7151.68.zip','/openclaw/chromium/chrome-win64-137.0.7151.68.zip.bak',
        '/a/openclaw/chromium/chrome-win64-137.0.7151.68.zip']) assert(!rule.test(other),other);
});
test('unknown query cannot change selector destination and fallback can never point back to static',()=>{
    const s=setup();assert.equal(s.run('mci-file-resource-chromium-download',{redirect:'https://static.itdos.com'}).DataAppend.HttpResponse.StatusCode,400);
    const bad={...authority,PrimaryBase:'https://static.itdos.com',FallbackUrl:'https://static.itdos.com/'+objectKey};
    assert.equal(s.run('mci-file-resource-chromium-download',{},bind(overlay('mci-file-resource-chromium-download'),bad)).DataAppend.HttpResponse.StatusCode,503);
});
// Three-platform regressions below execute the real managed manager/core/adapter/selector chain.
for(const p of platforms)test('exact '+p+' selector uses matching raw-verified native resource',()=>{const s=setup(),h=s.run(selectorKey(p),{_HttpMethod:'HEAD'}).DataAppend.HttpResponse;assert.equal(h.StatusCode,302);assert.equal(h.Headers.Location,s.nativeFor(p).Data.Routes[0].Url);assert.equal(h.Body,'');});
test('three rules install independently then rollback one preserves the other two',()=>{const s=setup(),ops={};for(const p of platforms){const pre=preview(s,'InstallChromiumRedirect',{Platform:p});assert.equal(pre.Code,1,pre.Msg);const r=submit(s,pre.Data,'install-'+p);assert.equal(r.Data.Status,'Succeeded');ops[p]=r.Data.Id;}assert.equal(s.configs.length,3);assert.equal(s.writes,3);const rollback=preview(s,'RemoveChromiumRedirect',{Platform:'mac-x64',OriginalOperationId:ops['mac-x64']});assert.equal(rollback.Code,1);assert.equal(submit(s,rollback.Data,'remove-mac-x64').Data.Status,'Succeeded');assert.equal(s.configs.length,2);const replacements=s.configs.map(x=>x.FunctionArgs.FunctionArg.find(a=>a.ArgName==='replacement').ArgValue);assert(replacements.some(x=>x.includes('mac-arm64')));assert(!replacements.some(x=>x.includes('mac-x64')));});
test('rollback cannot borrow another platform operation ownership',()=>{const s=setup(),r=submit(s,preview(s,'InstallChromiumRedirect',{Platform:'win64'}).Data);assert.equal(preview(s,'RemoveChromiumRedirect',{Platform:'mac-x64',OriginalOperationId:r.Data.Id}).Code,0);assert.equal(s.writes,1);});
test('externally identical sibling rule blocks new installation without durable owner',()=>{const s=setup();submit(s,preview(s).Data);s.db.mci_cdn_operation.clear();assert.equal(preview(s,'InstallChromiumRedirect',{Platform:'mac-x64'}).Code,0);assert.equal(s.writes,1);});
test('shared domain CAS catches sibling configuration after preview',()=>{const s=setup(),first=preview(s,'InstallChromiumRedirect',{Platform:'win64'}).Data;submit(s,preview(s,'InstallChromiumRedirect',{Platform:'mac-x64'}).Data,'first-mac');assert.equal(submit(s,first,'late-win').Code,0);assert.equal(s.writes,1);});
test('same RequestKey cannot be reused for another platform',()=>{const s=setup();submit(s,preview(s).Data,'same-request');const p=preview(s,'InstallChromiumRedirect',{Platform:'mac-x64'});assert.equal(p.Code,1);assert.equal(submit(s,p.Data,'same-request').Msg,'ChromiumRequestKeyConflict');assert.equal(s.writes,1);});
test('unknown platform and caller URL/regex overrides cannot widen fixed rules',()=>{const s=setup();for(const p of ['linux','mac','win32','../win64','https://evil.invalid'])assert.equal(preview(s,'InstallChromiumRedirect',{Platform:p}).Code,0);for(const x of [{Url:'https://evil.invalid'},{regex:'.*'},{ObjectKey:'private/a'}])assert.equal(preview(s,'InstallChromiumRedirect',{Platform:'mac-arm64',...x}).Code,0);assert.equal(s.writes,0);});
test('a not-ready Mac cannot install while Windows remains ready',()=>{const s=setup();s.nativeFor('mac-arm64').Data.Routes[0].UseBackup=false;assert.equal(preview(s,'InstallChromiumRedirect',{Platform:'mac-arm64'}).Code,0);assert.equal(preview(s,'InstallChromiumRedirect',{Platform:'win64'}).Code,1);assert.equal(s.writes,0);});
test('all exact platform regexes reject cross-platform paths and other resources',()=>{const s=setup();for(const p of platforms){assert.equal(submit(s,preview(s,'InstallChromiumRedirect',{Platform:p}).Data,'regex-'+p).Data.Status,'Succeeded');}for(const row of s.configs){const a=Object.fromEntries(row.FunctionArgs.FunctionArg.map(x=>[x.ArgName,x.ArgValue])),re=new RegExp(a.regex);const matched=platforms.filter(p=>re.test('/openclaw/chromium/chrome-'+p+'-137.0.7151.68.zip'));assert.equal(matched.length,1);for(const x of ['/openclaw/node/node.zip','/openclaw/chromium/','/openclaw/chromium/chrome-win64-137.0.7151.68.zip.bak'])assert(!re.test(x));}});

test('Unknown cannot adopt later identical ConfigId nor roll it back',()=>{
 const s=setup(),p=preview(s).Data;s.unknown=true;const r=submit(s,p);
 assert.equal(r.Data.Status,'Unknown');s.configs=s.configs.map(x=>({...x,ConfigId:'999'}));s.unknown=false;
 const again=s.run('mci-cdn-manager',{Action:'Reconcile',Id:r.Data.Id});
 assert.equal(again.Data.Status,'Unknown');const owned=JSON.parse(s.db.mci_cdn_operation.get(r.Data.Id).ResultJson);assert.equal(owned.CloudConfigId,null);
 assert.equal(owned.ErrorCode,'ChromiumCloudOwnershipUnproven');
 assert.equal(preview(s,'RemoveChromiumRedirect',{OriginalOperationId:r.Data.Id}).Code,0);
 assert.equal(s.writes,1);assert.equal(s.configs[0].ConfigId,'999');
});
test('known provider ConfigId receipt survives read timeout then exact read-only reconciliation',()=>{
 const s=setup({failReadAfterWrite:true}),r=submit(s,preview(s).Data);
 assert.equal(r.Data.Status,'Unknown');assert.equal(r.Data.CloudConfigId,'100');
 const stored=JSON.parse(s.db.mci_cdn_operation.get(r.Data.Id).ResultJson);
 assert.equal(stored.CloudWriteReceipt.ConfigId,'100');assert.equal(stored.CloudWriteReceipt.FunctionName,'host_redirect');
 const again=s.run('mci-cdn-manager',{Action:'Reconcile',Id:r.Data.Id});assert.equal(again.Data.Status,'Succeeded');assert.equal(s.writes,1);
});
test('known provider ConfigId cannot be replaced by identical external rule during readback',()=>{
 const s=setup({replaceAfterWrite:true}),r=submit(s,preview(s).Data);
 assert.equal(r.Data.Status,'Unknown');assert.equal(r.Data.CloudConfigId,'100');assert.equal(r.Data.ErrorCode,'ChromiumRuleOwnershipConflict');
 assert.equal(preview(s,'RemoveChromiumRedirect',{OriginalOperationId:r.Data.Id}).Code,0);assert.equal(s.configs[0].ConfigId,'999');assert.equal(s.writes,1);
});
for(const [name,response] of [
 ['missing config receipt',{}],
 ['wrong domain',{RequestId:'fixture-123',DomainConfigList:{DomainConfigModel:[{DomainName:'other.invalid',FunctionName:'host_redirect',ConfigId:'100'}]}}],
 ['wrong feature',{RequestId:'fixture-123',DomainConfigList:{DomainConfigModel:[{DomainName:'static.itdos.com',FunctionName:'set_req_header',ConfigId:'100'}]}}],
 ['zero id',{RequestId:'fixture-123',DomainConfigList:{DomainConfigModel:[{DomainName:'static.itdos.com',FunctionName:'host_redirect',ConfigId:0}]}}],
 ['unsafe numeric id',{RequestId:'fixture-123',DomainConfigList:{DomainConfigModel:[{DomainName:'static.itdos.com',FunctionName:'host_redirect',ConfigId:9007199254740992}]}}],
 ['missing request identity',{DomainConfigList:{DomainConfigModel:[{DomainName:'static.itdos.com',FunctionName:'host_redirect',ConfigId:'100'}]}}]
])test('successful HTTP without original exact ownership stays Unknown: '+name,()=>{
 const s=setup({writeResponse:response}),r=submit(s,preview(s).Data);assert.equal(r.Data.Status,'Unknown');
 const again=s.run('mci-cdn-manager',{Action:'Reconcile',Id:r.Data.Id});assert.equal(again.Data.Status,'Unknown');assert.equal(JSON.parse(s.db.mci_cdn_operation.get(r.Data.Id).ResultJson).CloudConfigId,null);assert.equal(s.writes,1);
});
test('rollback and sibling ownership reject legacy Succeeded row without direct provider receipt',()=>{
 const s=setup(),r=submit(s,preview(s).Data),row=s.db.mci_cdn_operation.get(r.Data.Id),receipt=JSON.parse(row.ResultJson);
 delete receipt.CloudWriteReceipt;row.ResultJson=JSON.stringify(receipt);
 assert.equal(preview(s,'RemoveChromiumRedirect',{OriginalOperationId:r.Data.Id}).Code,0);
 assert.equal(preview(s,'InstallChromiumRedirect',{Platform:'mac-x64'}).Code,0);assert.equal(s.writes,1);
});


test('MCP host route metadata stays inert while arbitrary cloud arguments remain denied',()=>{
 const s=setup({domain:'static.itdos.com'}),q={Action:'ChromiumRedirectRead',Provider:'aliyun',Domain:'static.itdos.com',Platform:'win64',ApiEngineKey:'mci-cdn-aliyun',ApiAddress:'/apiengine/mci-cdn-aliyun',_InvokeType:'Server',_Lang:'cn'};
 assert.equal(s.run('mci-cdn-aliyun',q).Code,1);
 assert.equal(s.run('mci-cdn-aliyun',{...q,Url:'https://example.invalid/'}).Code,0);
 assert.equal(s.writes,0);
});

test('legacy exact official redirects remain recognizable while new plans use the current API',()=>{
 const legacy=config('host_redirect',{regex:'^/openclaw/chromium/chrome-win64-137\\.0\\.7151\\.68\\.zip$',replacement:selector.replace('api.microi.net','api.itdos.com'),flag:'redirect',rewrite_method:'302',sequence:'1'});
 const s=setup({domain:'static.itdos.com',configs:[legacy]});
 const r=s.run('mci-cdn-aliyun',{Action:'ChromiumRedirectRead',Provider:'aliyun',Domain:'static.itdos.com',Platform:'win64'});
 assert.equal(r.Code,1,r.Msg);
 assert.equal(r.Data.OwnedRule.Exact,true);
 assert.equal(r.Data.FixedReplacement,selector);
 assert.equal(s.writes,0);
});

// 主域也会重定向时，回退必须离开两个入口域名；固定公共 OSS 源仍执行原 ACL。
for(const p of platforms)test('primary domain exact '+p+' redirect uses durable own lease and non-looping fallback',()=>{
 const s=setup({domain:'file.microi.net'}),pre=preview(s,'InstallChromiumRedirect',{Domain:'file.microi.net',Platform:p});
 assert.equal(pre.Code,1,pre.Msg);assert.equal(pre.Data.Command.Domain,'file.microi.net');
 const r=submit(s,pre.Data,'primary-'+p);assert.equal(r.Data.Status,'Succeeded');
 assert.equal(s.db.mci_cdn_operation.get(r.Data.Id).Domain,'file.microi.net');
 s.nativeFor(p).Data.Routes=[{ObjectKey:fixtureAuthority(p).ObjectKey,UseBackup:false}];
 const h=s.run(selectorKey(p)).DataAppend.HttpResponse;assert.equal(h.StatusCode,302);
 assert.equal(new URL(h.Headers.Location).hostname,'itdos.oss-cn-beijing.aliyuncs.com');
 assert(!['file.microi.net','static.itdos.com'].includes(new URL(h.Headers.Location).hostname));
 const rollback=preview(s,'RemoveChromiumRedirect',{Domain:'file.microi.net',Platform:p,OriginalOperationId:r.Data.Id});
 assert.equal(rollback.Code,1,rollback.Msg);assert.equal(submit(s,rollback.Data,'primary-remove-'+p).Data.Status,'Succeeded');
 assert.equal(s.configs.length,0);
});
test('same path on another domain cannot borrow operation ownership or widen target',()=>{
 const s=setup(),r=submit(s,preview(s).Data),row=s.db.mci_cdn_operation.get(r.Data.Id);
 row.Domain='static.itdos.com';
 assert.equal(preview(s,'RemoveChromiumRedirect',{OriginalOperationId:r.Data.Id}).Code,0);
 for(const d of ['file.itdos.com','example.com','FILE.microi.net','file.microi.net:443','file.microi.net/path'])
  assert.equal(preview(s,'InstallChromiumRedirect',{Domain:d}).Code,0);
 assert.equal(s.writes,1);
});
for(const p of platforms)test('fallback rejects incoming primary CDN even with valid native public binding '+p,()=>{
 const s=setup(),bad=fixtureAuthority(p);bad.FallbackUrl=bad.PrimaryBase+'/'+bad.ObjectKey;
 const code=bind(overlay(selectorKey(p)),p==='win64'?bad:authority).replace(JSON.stringify(fixtureAuthority(p)),JSON.stringify(bad));
 s.nativeFor(p).Data.Routes=[{ObjectKey:bad.ObjectKey,UseBackup:false}];
 assert.equal(s.run(selectorKey(p),{},code).DataAppend.HttpResponse.StatusCode,503);
});
