// 唯一受审定义同时注入本地发行门禁与官方 V8 发布控制面；仅声明完整新包，历史版本不得提前携带接口。
export function validateEnterpriseDirectoryContract(name, model, digest) {
  if (name !== 'app.microi.sys_user.json') return [];
  var info = model.PackageInfo || {}, engines = model.SysApiEngines || [], capabilities = info.RequiredPlatformCapabilities || [];
  function version(value) { var s = String(value || '').replace(/^v/i, '').split('.'); return Number(s[0] || 0)*1000000+Number(s[1] || 0)*1000+Number(s[2] || 0); }
  var domainSwitch = capabilities.indexOf('EnterpriseDirectory/DomainSwitch') >= 0;
  var packageVersion = version(info.Version);
  var lifecycle = capabilities.indexOf('EnterpriseDirectory/Lifecycle2') >= 0;
  var localCredentialFallback = packageVersion >= 8007023;
  var directAdoption = packageVersion >= 8007022;
  var definitions = [
    {key:'platform-enterprise-directory',id:'01M7JZVY16T2TBWWNB27VVR1XB',
      version:packageVersion>=8007029?'v1.0.9':lifecycle?'v1.0.8':localCredentialFallback?'v1.0.7':directAdoption?'v1.0.6':domainSwitch?'v1.0.5':'v1.0.4',
      sha:packageVersion>=8007029?'ae685d391d151f88c38e062738813786a595beea9d07f7332fcae51766d81ff1':lifecycle?'dba933718ac6d78885323a419784cead76afee51ae171aeb60e1706fde8c313a'
        :localCredentialFallback?'4133b68aeaf5433e7a74a93099c65e877848a1b288436ce9730fda2987a6612d'
        :directAdoption?'d806dc433585b4a148de3c596f0528408c6e7a4730f8b51e9783c0edfc59e2af'
        :domainSwitch?'74119fe9f60b08e2b42077d7511ad0fb05dbf7ed46b8f2042e2f7764bdbc887f'
        :'a576b5a148580c801c73c4781b832a9b93fe883c12f697276ac13207e9c9c324',name:'企业统一目录管理',stop:0},
    {key:'platform-enterprise-directory-worker',id:'01M7JZWPQ5Y53TWECTA3DAQZKS',version:'v1.0.3',sha:'486dd331fd9306a15b24b519dffdbff12d67c773a57eaf71637737a16bbe9d94',name:'企业目录持久同步工作器',stop:1},
    {key:'platform-enterprise-session',id:'01M7JZWAEKBZAA4EPMQKKDHC12',version:domainSwitch?'v1.0.4':'v1.0.3',sha:domainSwitch?'554d06871bff9aa8fa515ce273ae3767eb4e1561253e9c82437624caf6b69d21':'e761eaacc9e182dace4db880be308acd3ed776d488014f57e43a5d00dd7e6a13',name:'企业系统会话切换',stop:0,anonymous:domainSwitch?1:0}
  ];
  var present = engines.filter(function(e) {return definitions.some(function(d) {return String(e.ApiEngineKey || '').toLowerCase()===d.key;});});
  var declared = version(info.Version)>=8007019;
  if (!declared && !present.length) return [];
  if (!declared || present.length!==3 || version(info.ServerMinVersion)<9001010 || version(info.ClientMinVersion)<9001010)
    throw new Error('EnterpriseDirectoryPackageContract: premature owner, incomplete closure, or minimum version mismatch');
  if (domainSwitch && (version(info.Version)<8007020 || version(info.ServerMinVersion)<9001018 || version(info.ClientMinVersion)<9001018))
    throw new Error('EnterpriseDirectoryPackageContract: domain switch requires the matching platform version');
  if (packageVersion >= 8007029 && (!lifecycle || version(info.ServerMinVersion)<9005009))
    throw new Error('EnterpriseDirectoryPackageContract: paging requires lifecycle and server 9.5.9');
  if (lifecycle && (packageVersion <= 8007024 || !domainSwitch))
    throw new Error('EnterpriseDirectoryPackageContract: lifecycle requires a new system account package');
  ['EnterpriseDirectory/1','V8.Method.EnterpriseDirectoryAtom','V8.Method.EnterpriseDirectorySessionAtom'].forEach(function(c) {
    if (capabilities.filter(function(x){return x===c;}).length!==1) throw new Error('EnterpriseDirectoryPackageContract: capability missing or duplicate');
  });
  var tableNames=['audit','job_grant','change','membership','link','plan','tenant'].map(function(x){return 'mci_enterprise_directory_'+x;});
  var tables=(model.DiyTables || []).filter(function(t){return String(t.Name || '').toLowerCase().indexOf('mci_enterprise_directory_')===0;});
  if (tables.length!==7 || tableNames.some(function(n){return tables.filter(function(t){return t.Name===n;}).length!==1;}))
    throw new Error('EnterpriseDirectoryPackageContract: incomplete protocol tables');
  (model.DataSets || []).forEach(function(set){ if(tableNames.indexOf(String(set.TableName || '').toLowerCase())>=0 && (set.Rows || set.Data || []).length) throw new Error('EnterpriseDirectoryPackageContract: tenant data prohibited'); });
  return definitions.map(function(d){
    var rows=present.filter(function(e){return e.ApiEngineKey===d.key;}), e=rows[0];
    var policy=model.ResourcePolicies && model.ResourcePolicies.ApiEngines && model.ResourcePolicies.ApiEngines[d.key];
    if(rows.length!==1 || e.Id!==d.id || e.Version!==d.version || e.ApiName!==d.name || e.ApiAddress!=='/apiengine/'+d.key || e.ApiRoutes!==''
      || e.IsEnable!==1 || e.IsDeleted!==0 || e.AllowAnonymous!==(d.anonymous||0) || e.StopHttp!==d.stop || e.EnableLog!==0
      || e.ApiRole!==(d.anonymous?'[]':'[{"Id":"$authenticated","Name":"已登录用户"}]') || e.V8Limit!==0 || e.V8Unlimited!==1 || e.ResponseType!=='JSON'
      || e.ResponseFile!==0 || e.Lock!==0 || e.LimitRecursion!==5000 || e.LimitMemory!==2048 || e.MaxStatements!==100000000 || e.Timeout!==600
      || !policy || policy.Ownership!=='Platform' || policy.UpgradePolicy!=='Managed' || typeof e.ApiV8Code!=='string' || digest(e.ApiV8Code)!==d.sha)
      throw new Error('EnterpriseDirectoryPackageContract: exact source/identity/execution/policy mismatch '+d.key);
    return d.key;
  });
}
