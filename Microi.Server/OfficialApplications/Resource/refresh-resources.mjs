#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { validatePaymentMetadataContract } from './configure-payment-channel-metadata-resource.mjs';
import { validateOfficialLeftTreeOptionsPackage } from './configure-official-left-tree-resource.mjs';
import { validateGeneratorAiTrialPackage } from './ai-trial-generator-contract.mjs';
import { planConvergedReplicaBaseRepair, planPublishedControlCommonBaseRepair } from './resource-replica-base-repair.mjs';
import {
  advanceOfficialPackageVersion,
  canonicalizeResource,
  hasExactResourceContentDrift,
  hasPlatformServiceBundleChanged,
  isTemporaryOfficialResourceFailure,
  mergeResource,
  normalizeOfficialPackageExecutionLimits,
  planOfficialResourcePublishBatches,
  selectOfficialPackageMergeBase,
  validateOfficialPackageInstallContracts,
  validateOfficialPackageChangeLog,
  validateOfficialResourceEngineCandidate,
  getMessageNotificationContractKeys,
  validateReadableOfficialResource,
  verifyOfflineReleaseSafety,
} from './resource-sync-core.mjs';
import {
  applicationStoreReplicaMappings,
  applicationStorePackageName,
  assertApplicationStoreEnginesSynchronized,
  choosePublishablePackageVersion,
  compareSemanticVersions,
  getEmbeddedEngineSource,
  mergeApplicationStoreReplicas,
  publishedApplicationStoreReplicaMappings,
  synchronizeApplicationStoreEngines,
} from './application-store-replica-sync.mjs';
import {
  publishResourcesViaConfiguredMcp,
  readResourcesViaConfiguredMcp,
  reconcilePublishedApiEnginesViaConfiguredMcp,
  exportOfficialPackageViaConfiguredMcp,
} from './mcp-resource-publisher.mjs';
import { accountPackageFile, verifyAccountButtonPositions } from './official-account-button-positions.mjs';

const resourceNames = [
  'export-package.js',
  'import-package.js',
  'ai-app-publish-store.js',
  'official-resource-api.js',
  'app.microi.form-engine.json',
  'app.microi.module-engine.json',
  'app.microi.saas-engine.json',
  'app.microi.sso.json',
  'app.microi.store.json',
  'app.microi.sys_user.json',
  'app.microi.sys-config.json',
  'app.microi.message-notification.json',
  'app.microi.ai-engine.json',
  'app.microi.sys-log.json',
];
// 系统日志为独立商城应用；启动接口投影仍由既有九个基础包拥有，不能扩大启动写库范围。
const officialApplicationResourceNames = resourceNames.filter(name => name.endsWith('.json') && name !== 'app.microi.sys-log.json');
const publishedApplicationStoreReplicaNames = new Set(
  publishedApplicationStoreReplicaMappings.map(mapping => mapping.resourceName),
);
const endpoint = process.env.MICROI_UPGRADE_RESOURCE_API
  || 'https://api.microi.net/apiengine/get-microi-upgrade-resource?OsClient=iTdos';
const publishEndpoint = process.env.MICROI_UPGRADE_RESOURCE_PUBLISH_API
  || 'https://api.microi.net/apiengine/get-microi-upgrade-resource--OsClient--iTdos--';
const outputDirectory = dirname(fileURLToPath(import.meta.url));
const baseDirectory = resolve(outputDirectory, '.resource-sync-base');
const execFileAsync = promisify(execFile);

async function verifyPlatformServiceReleaseSource() {
  const verifierPath = resolve(outputDirectory, 'embed-platform-service-bundle.mjs');
  try {
    const result = await execFileAsync(
      process.execPath,
      [verifierPath, '--verify-only', '--require-clean-source'],
      {
      cwd: resolve(outputDirectory, '../../..'),
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
      timeout: 60_000,
      windowsHide: true,
      },
    );
    const summary = JSON.parse(String(result.stdout || '{}'));
    process.stdout.write(
      `microi-platform-service\t唯一源码与共享运行包一致\t${summary.version || ''}\t${summary.runtimeManifestHash || ''}\n`,
    );
  } catch (error) {
    const detail = String(error?.stderr || error?.stdout || error?.message || error).trim();
    throw new Error(`正式发布已阻止：平台内置微服务唯一源码、dist、路由或共享运行包存在漂移。${detail ? `\n${detail}` : ''}`);
  }
}

function validateReleaseCandidate(name, content) {
  // 本地与官方控制面使用同一受审接口闭包。
  function validateEnterpriseDirectoryContract(name, model, digest) {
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

  if (!content.trim()) throw new Error(`${name} 内容为空`);
  validateOfficialPackageChangeLog(name, content);
  validateOfficialPackageInstallContracts(name, content);
  if (name === 'import-package.js') {
    if (!content.includes('import-microi-store-package')) {
      throw new Error(`${name} 缺少 import-microi-store-package`);
    }
    const versionMatch = content.match(/Version\s*:\s*v?(\d+)\.(\d+)\.(\d+)/i);
    const versionNumber = versionMatch
      ? Number(versionMatch[1]) * 1_000_000 + Number(versionMatch[2]) * 1_000 + Number(versionMatch[3])
      : 0;
    if (versionNumber < 2_007_004
      || !content.includes('preserve_interface_engine_pagetabs_')
      || !content.includes('System.DateTime.Now.ToString')
      || !content.includes('OwnerUserId')
      || !content.includes('MicroServiceMenusPreserved')
      || !content.includes('sourceExpected')
      || !content.includes('validationSourceExpected')
      || !content.includes('stableMenuUrl')
      || !content.includes('normalizeRouteMeta')
      || !content.includes('recoverBoundMicroserviceMenus')
      || !content.includes('preservedLegacyUrl')
      || !content.includes("upsertApplicationRow('sys_microistore'")
      || !content.includes('official_marketplace_install_stat')
      || !content.includes('SKIP_MOVE_FOR_REUSED_BUILD_V1')
      || !content.includes('MICRO_APP_PUBLIC_HDFS_PATH_V1')
      || !content.includes('DB_RUNTIME_BUILD_ASSETS_V1')
      || !content.includes('PRUNE_ASSET_IDS_WITH_DELFORM_V1')
      || !content.includes('BACKGROUND_TASK_BOOTSTRAP_READINESS_V1')
      || !content.includes('BACKGROUND_TASK_RUNTIME_SCOPE_V1')
      || !content.includes('SCHEMA_BACKGROUND_CHUNKS_V1')
      || !content.includes('APPLICATION_ASSET_BACKGROUND_CHUNKS_V1')
      || !content.includes('REMOTE_ZIP_SINGLE_ASSET_SLICE_V1')
      || !content.includes('SharedPublicRuntime')
      || !content.includes('ASSET_METADATA_WITHOUT_SECOND_DECODE_V1')
      || !content.includes('DATASET_INSERT_IF_MISSING_V1')
      || !content.includes('PACKAGE_API_ENGINE_READBACK_V1')
      || !content.includes('API_ENGINE_RESOURCE_BASELINE_V1')
      || !content.includes('MARKETPLACE_INSTALL_STAT_NON_BLOCKING_V2')
      || !content.includes('SKIP_INSTALL_COUNT_WITHOUT_MARKETPLACE_ID_V1')
      || !content.includes('LEGACY_INSTALL_VERSION_IDENTITY_FALLBACK_V1')
      || !content.includes('BACKGROUND_TASK_BOUNDED_PACKAGE_SLICES_V1')
      || !content.includes('MYSQL_ROW_SIZE_OFFPAGE_FALLBACK_V1')
      || !content.includes('MYSQL_EXISTING_ROW_BUDGET_V1')
      || !content.includes('LEGACY_SWITCH_BOOLEAN_TEXT_V1')
      || !content.includes('JSON_SWITCH_LITERAL_UNQUOTE_V1')
      || !content.includes('MYSQL_BIT_NUMERIC_COMPAT_V1')
      || !content.includes('ADMIN_MENU_PERMISSION_V1')
      || !content.includes('ADMIN_MENU_PERMISSION_PHYSICAL_FALLBACK_V1')
      || !content.includes('ADMIN_MENU_PERMISSION_DB_TIME_V1')
      || !content.includes('ADMIN_ROLE_BOOTSTRAP_PHYSICAL_V1')
      || !content.includes('PACKAGE_DECLARED_IDENTIFIER_STORAGE_V1')
      || !content.includes('UNUSED_WORKFLOW_PHYSICAL_SCHEMA_V1')
      || !content.includes('MYSQL_IDENTIFIER_FOREIGN_KEY_SCOPE_V1')
      || !content.includes('PHYSICAL_NOT_NULL_TENANT_BACKFILL_V1')
      || !content.includes('MARKETPLACE_CHANGELOG_TENANT_COLLISION_REPAIR_V1')
      || !content.includes('PAGE_ENGINE_OPTIONAL_REFERENCE_V1')
      || !content.includes('TRUSTED_OFFICIAL_PLATFORM_PACKAGE_V1')
      || !content.includes('TRUSTED_EMBEDDED_OFFICIAL_PACKAGE_V1')
      || !content.includes('V8.Method.RequireManagedProtocolContext')
      || !content.includes('PACKAGE_MANAGED_OVERWRITE_V2')
      || !content.includes('PACKAGE_API_ENGINE_IDENTITY_RECONCILIATION_V2')
      || !content.includes('PACKAGE_API_ENGINE_ROUTE_RECLAIM_V1')
      || !content.includes('GENERATED_ENTITY_PHYSICAL_BOOTSTRAP_V1')
      || !content.includes('GENERATED_ENTITY_PHYSICAL_BOOTSTRAP_BATCH_V1')
      || !content.includes('GENERATED_ENTITY_PHYSICAL_BOOTSTRAP_CHECKPOINT_V1')
      || !content.includes('DATABASE_ONLY_BUILD_ASSETS_V1')
      || !content.includes('MARKETPLACE_PACKAGE_IDENTITY_BINDING_V1')
      || !content.includes('ApplicationAssetDownloadUrls')
      || !content.includes('BACKGROUND_TASK_MONOTONIC_PROGRESS_V1')
      || !content.includes('BACKGROUND_TASK_PERSISTED_PROGRESS_FLOOR_V1')
      || !content.includes('PACKAGE_REPLAY_VERSION_GUARD_V2')
      || !content.includes('SQLSERVER_PHYSICAL_SCHEMA_DIALECT_V1')
      || !content.includes('SQLSERVER_PHYSICAL_FIELD_CHANGE_V1')
      || !content.includes('OBJECT_STORAGE_FORBIDDEN')) {
      throw new Error(`${name} 低于 v2.7.4 或缺少 SQL Server 物理结构及字段变更方言、更新日志租户回填唯一键修复、目标租户 NOT NULL 回填、PageEngine 显式可选引用、生成实体物理前置列自愈、跨分片累计结果、不可变共享公共运行时、远程 ZIP 单资产安全分片、跨数据库权限时间、共享任务进度下限、旧租户权限物理表兼容、单调后台进度、对象存储可行动诊断、受限数据库内联运行、宿主可信内置官方包重放、Managed 包资源覆盖升级及统一应用商城能力，拒绝降级本地基线`);
    }
  }
  if (name === 'ai-app-publish-store.js') {
    const versionMatch = content.match(/Version\s*:\s*v?(\d+)\.(\d+)\.(\d+)/i);
    const versionNumber = versionMatch
      ? Number(versionMatch[1]) * 1_000_000 + Number(versionMatch[2]) * 1_000 + Number(versionMatch[3])
      : 0;
    if (!content.includes('ai_app_publish_store')
      || versionNumber < 1_009_016
      || !content.includes('MARKETPLACE_IMMUTABLE_INSTALL_SNAPSHOT_V1')
      || !content.includes('MARKETPLACE_CURRENT_PACKAGE_REPAIR_CAS_V1')
      || !content.includes('selectionValues(existingStore.SelectTable')
      || !content.includes('selectionValues(existingStore.SelectApiEngine')
      || !content.includes('IncludeSource: includeSource')
      || !content.includes("action === 'PackageOnly'")
      || !content.includes('ReturnPackageModel')
      || !content.includes("GetFormData('sys_microistore'")
      || !content.includes('ApplicationType || app.AppType')
      || !content.includes('PublishHdfsPath')
      || !content.includes("Source: 'CompiledAssets'")
      || !content.includes('SOURCE_BUILD_ARCHIVE_ROOTS_V1')
      || !content.includes('buildApiEngineResourcePolicies')
      || !content.includes('OFFICIAL_PLATFORM_API_ENGINE_OWNERSHIP_V1')
      || !content.includes('SharedPublicRuntime')
      || !content.includes('MARKETPLACE_SOURCE_DEFAULT_PRIVATE_V1')
      || !content.includes("Build: storeVisibility ? 'PublicHdfs' : 'PrivateHdfs'")) {
      throw new Error(`${name} 缺少 v1.7.8 不可变共享公共运行时、官方平台接口引擎所有权、统一应用商城、历史 BuildLog 兼容入口、严格源码/编译分根目录及自包含 PackageOnly 能力`);
    }
  }
  if (name === 'official-resource-api.js') {
    validateOfficialResourceEngineCandidate(content);
  }
  if (name.endsWith('.json')) {
    const packageModel = JSON.parse(content);
    const expectedNames = {
      'app.microi.form-engine.json': '表单引擎',
      'app.microi.module-engine.json': '模块引擎',
      'app.microi.saas-engine.json': 'SaaS引擎',
      'app.microi.sso.json': 'SSO 身份联邦',
      'app.microi.store.json': '应用商城',
      'app.microi.sys_user.json': '系统账号',
      'app.microi.sys-config.json': '系统设置',
      'app.microi.message-notification.json': '消息通知',
      'app.microi.ai-engine.json': 'AI助手',
      'app.microi.sys-log.json': '系统日志/监控',
    };
    if (packageModel?.PackageInfo?.Name !== expectedNames[name]) {
      throw new Error(`${name} 的 PackageInfo.Name 不正确`);
    }
    const packageEngines = Array.isArray(packageModel.SysApiEngines) ? packageModel.SysApiEngines : [];
    const packageEngineMap = new Map(packageEngines.map(engine => [String(engine.ApiEngineKey || ''), engine]));
function validatePlatform905ManagedPackageContract(name, packageModel, digest) {
  // PLATFORM905_MANAGED_PACKAGE_CONTRACT_V1: exact approved source-contract identities, never arbitrary extra engines.
  var contracts = {
  "app.microi.sys_user.json": {
    "key": "platform-first-password-change",
    "packageMin": "v8.7.17",
    "id": "d8237f5e-08be-59cc-8ca6-953253ddc6f9",
    "sha": "d40c727fc8bddc652ae30646810bacf3a41711d991a558dfec401c35e15b45cd",
    "anonymous": 1,
    "capability": "V8.Method.ManageFirstPasswordChange",
    "name": "首次登录可信改密"
  },
  "app.microi.module-engine.json": {
    "key": "platform-left-tree-scope",
    "packageMin": "v8.4.12",
    "id": "64da8e72-f402-508a-b5a4-72641d1c1896",
    "sha": "54b336f899f401c2df61cbe44c4ea769fbd3436af37792452d8189b14634dcad",
    "anonymous": 0,
    "capability": "V8.Method.ResolveLeftTreeScope",
    "name": "当前菜单授权树范围"
  }
};
  var contract = contracts[name];
  if (!contract) return '';
  var info = packageModel.PackageInfo || {};
  var engines = Array.isArray(packageModel.SysApiEngines) ? packageModel.SysApiEngines : [];
  var capabilities = Array.isArray(info.RequiredPlatformCapabilities) ? info.RequiredPlatformCapabilities : [];
  function versionAtLeast(left, right) {
    if (typeof left !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(left)) return false;
    var a=left.replace(/^v/,'').split('.').map(Number),b=right.replace(/^v/,'').split('.').map(Number);
    for(var n=0;n<3;n++)if(a[n]!==b[n])return a[n]>b[n];
    return true;
  }
  var matches=engines.filter(function(e){return String(e.ApiEngineKey||'').toLowerCase()===contract.key;});
  var engineCapability='ApiEngine:'+contract.key+'@v1.0.0';
  if(!versionAtLeast(info.Version,contract.packageMin)) {
    if(matches.length || capabilities.indexOf(engineCapability)>=0 || capabilities.indexOf(contract.capability)>=0)
      throw new Error('Platform905ManagedPackageContract: premature owner/version declaration '+name);
    return '';
  }
  var engine=matches[0],policy=packageModel.ResourcePolicies && packageModel.ResourcePolicies.ApiEngines && packageModel.ResourcePolicies.ApiEngines[contract.key];
  if(matches.length!==1 || !versionAtLeast(info.ServerMinVersion,'9.0.5') || !engine
      || engine.Id!==contract.id || engine.ApiEngineKey!==contract.key || engine.Version!=='v1.0.0'
      || engine.ApiName!==contract.name || engine.ApiAddress!=='/apiengine/'+contract.key || engine.ApiRoutes!==null
      || engine.IsEnable!==1 || engine.IsDeleted!==0 || engine.AllowAnonymous!==contract.anonymous
      || engine.EnableLog!==0 || engine.StopHttp!==0 || engine.ApiRole!=='[]'
      || engine.Timeout!==30 || engine.LimitMemory!==128 || engine.LimitRecursion!==5000 || engine.MaxStatements!==100000
      || engine.Lock!==0 || engine.ResponseFile!==0 || engine.V8Unlimited!==0
      || engine.LogParam!=null && engine.LogParam!==0 || engine.LogResult!=null && engine.LogResult!==0
      || !policy || policy.Ownership!=='Platform' || policy.UpgradePolicy!=='Managed'
      || typeof engine.ApiV8Code!=='string' || digest(engine.ApiV8Code)!==contract.sha
      || capabilities.indexOf(engineCapability)<0 || capabilities.indexOf(contract.capability)<0)
    throw new Error('Platform905ManagedPackageContract: exact source/identity/policy/minimum mismatch '+name);
  if(name==='app.microi.module-engine.json') {
    var actual=engines.map(function(e){return e.ApiEngineKey;}).sort();
    var expected=['mci-tree-drag-sort',contract.key];
    // 新版本必须包含完整的按钮授权能力。历史包继续按原两项所有权校验。
    if (versionAtLeast(info.Version,'v8.4.16')) {
      var actionKey='platform-module-actions';
      var action=engines.filter(function(item){return item.ApiEngineKey===actionKey;})[0];
      var actionPolicy=packageModel.ResourcePolicies.ApiEngines[actionKey];
      if (!action || action.Id!=='69997af0-a33a-4064-a6df-55b6e5fbc178' || action.Version!=='v1.0.0'
          || action.ApiAddress!=='/apiengine/'+actionKey || action.ApiRoutes!==null || action.AllowAnonymous!==0
          || action.StopHttp!==0 || action.IsEnable!==1 || action.ApiRole!=='["$authenticated"]' || action.EnableLog!==0
          || !actionPolicy || actionPolicy.Ownership!=='Platform' || actionPolicy.UpgradePolicy!=='Managed'
          || !versionAtLeast(info.ServerMinVersion,'9.6.1') || capabilities.indexOf('V8.Method.ResolveModuleActions')<0
          || capabilities.indexOf('ApiEngine:'+actionKey+'@v1.0.0')<0 || digest(action.ApiV8Code)!=='ac3783f2056c7e0a42936b704765e06713f2144ff505f3120c74e8f3292769a9')
        throw new Error('Platform905ManagedPackageContract: module action ownership mismatch');
      expected.push(actionKey);
    }
    if(JSON.stringify(actual)!==JSON.stringify(expected.sort()))
      throw new Error('Platform905ManagedPackageContract: module exact owner closure mismatch');
  }
  return contract.key;
}
function validateFrameworkStatusPackageContract(name, packageModel) {
function text(value) {
  if (value === null || value === undefined) {
    return "";
  }
  return value.toString();
}

function compareVersions(left, right) {
  var leftParts = text(left).replace(/^v/i, "").split(".");
  var rightParts = text(right).replace(/^v/i, "").split(".");
  for (var index = 0; index < 3; index++) {
    var leftValue = Number(leftParts[index] || 0);
    var rightValue = Number(rightParts[index] || 0);
    if (leftValue !== rightValue) return leftValue > rightValue ? 1 : -1;
  }
  return 0;
}

function asArray(value) {
  return value && typeof value.length === "number" ? value : [];
}

function rowName(row, fieldName) {
  return text(row && row[fieldName]).toLowerCase();
}

function sha256(value) { return createHash('sha256').update(text(value),'utf8').digest('hex'); }
  // WIDGETS_EXACT_OFFICIAL_PACKAGE_CONTRACT_V1：仅这次真实导出的固定字段/三接口；旧闭包和其它Hook不放宽。
  var owner = name === 'app.microi.sys-config.json';
  if (!owner && name !== 'app.microi.saas-engine.json') return [];
  var info = packageModel.PackageInfo || {}, engines = asArray(packageModel.SysApiEngines);
  var capabilities = asArray(info.RequiredPlatformCapabilities), fieldName = 'FrameworkStatusWidgets';
  var tableId = 'c8570fa6-c10f-4014-8cb4-4b046e7ba69c', fieldId = '01M79GW09MXP91ZHQFPRNZ4PS8';
  var definitions = [
    {Key:'platform-framework-status',Id:'01M79H8MV3T5GSB1QXQZ63KW6W',Sha:'11be6035bece16664efcada98bb47e597b3c41e49a869188e95339373a4c3e7e',Name:'框架运行状态',Stop:0,Response:'JSON'},
    {Key:'platform-framework-status-live',Id:'01M79HQ6K5R9H475R2HYMPZBHC',Sha:'4d16128b0e2901db595cb83c4ef1b6f870e548ac786fc68632134ce53a1092d5',Name:'框架状态实时通道',Stop:0,Response:'SignalR'},
    {Key:'platform-framework-status-custom-hook',Id:'01M79JBG86K4K2R93F846VMMJR',Sha:'46f4a3bd6df305435fd0a6837d54163c00a55d8d71601f8f2ea582a9c7722f6d',Name:'框架状态租户扩展',Stop:1,Response:'JSON'}
  ];
  // 新包只接纳本轮真实MCP导出并已验证的修复正文；旧版不可变包仍按原摘要校验，不放宽为任意源码。
  if (owner && compareVersions(info.Version, 'v8.6.19') >= 0) {
    definitions[1].Version = 'v1.0.2';
    definitions[1].Sha = '8861a212d6e4588427d4c4aef54a72f64d6f505b766e986f24afcc5c4170ab71';
  }
  if (owner && compareVersions(info.Version, 'v8.6.20') >= 0) {
    definitions[0].Version = 'v1.0.2';
    definitions[0].Sha = 'bbf1c38c9aa8d0a0e67edd339506e03cc38923db32a10e8ab006e7bd3916642a';
  }
  // 多设备目录与Mongo读入口只接受本次标准MCP完整导出的正文；旧版本保持原不可变摘要。
  if (owner && compareVersions(info.Version, 'v8.6.21') >= 0) {
    definitions[0].Version = 'v1.0.3';
    definitions[0].Sha = 'bc7de02b767453dfc4479c83461a7567710dbbed85cfa3addae3e2e03d9ce33c';
  }
  var fields = asArray(packageModel.DiyFields).filter(function(f) {return rowName(f,'Name') === fieldName.toLowerCase();});
  var columns = asArray(packageModel.PhysicalColumns).filter(function(c) {return rowName(c,'TABLE_NAME') === 'sys_config' && rowName(c,'COLUMN_NAME') === fieldName.toLowerCase();});
  var selected = engines.filter(function(e) {return definitions.some(function(d) {return rowName(e,'ApiEngineKey') === d.Key;});});
  var minimum = owner ? 'v8.6.18' : 'v8.8.28';
  var declared = compareVersions(info.Version,minimum) >= 0 || fields.length || columns.length || selected.length
    || capabilities.some(function(c) {return /FrameworkStatus|platform-framework-status/.test(text(c));});
  if (!declared) return [];
  if (compareVersions(info.Version,minimum) < 0 || text(info.AppId) !== name.replace(/\.json$/,''))
    throw new Error('FrameworkStatusPackageContract: premature version or wrong owner');
  var tables = asArray(packageModel.DiyTables).filter(function(t) {return rowName(t,'Name') === 'sys_config' || text(t.Id) === tableId;});
  if (tables.length !== 1 || tables[0].Id !== tableId || rowName(tables[0],'Name') !== 'sys_config'
      || fields.length !== 1 || fields[0].Id !== fieldId || fields[0].TableId !== tableId
      || fields[0].Name !== fieldName || fields[0].Type !== 'longtext'
      || fields[0].Readonly !== 1 || fields[0].Visible !== 0 || fields[0].AppVisible !== 0
      || fields[0].DefaultValue != null && fields[0].DefaultValue !== ''
      || columns.length !== 1 || columns[0].COLUMN_NAME !== fieldName || columns[0].DATA_TYPE !== 'longtext'
      || columns[0].COLUMN_TYPE !== 'longtext' || columns[0].IS_NULLABLE !== 'YES' || columns[0].COLUMN_DEFAULT !== null
      || !/^v?\d+\.\d+\.\d+(?:\.\d+)?$/.test(text(info.ServerMinVersion)) || compareVersions(info.ServerMinVersion,'9.0.6') < 0)
    throw new Error('FrameworkStatusPackageContract: exact hidden field, physical column or native minimum mismatch');
  var required = ['ServerField:sys_config.FrameworkStatusWidgets'];
  if (owner) required = required.concat(['V8.Method.ManageFrameworkStatus'].concat(definitions.map(function(d) {return 'ApiEngine:'+d.Key+'@'+(d.Version||'v1.0.1');})));
  required.forEach(function(c) {if (capabilities.indexOf(c) < 0 || capabilities.indexOf(c) !== capabilities.lastIndexOf(c)) throw new Error('FrameworkStatusPackageContract: missing or duplicate capability');});
  asArray(packageModel.DataSets).forEach(function(s) {
    if (rowName(s,'TableName') !== 'sys_config') return;
    asArray(s.Rows).forEach(function(r) {if (Object.keys(r || {}).some(function(k) {return k.toLowerCase() === fieldName.toLowerCase();})) throw new Error('FrameworkStatusPackageContract: tenant runtime value is not distributable');});
  });
  if (!owner) {if (selected.length) throw new Error('FrameworkStatusPackageContract: duplicate managed owner in SaaS');return [];}
  if (selected.length !== 3) throw new Error('FrameworkStatusPackageContract: incomplete or duplicate interface closure');
  return definitions.map(function(d) {
    var rows = selected.filter(function(e) {return rowName(e,'ApiEngineKey') === d.Key;}), e = rows[0];
    var policy = packageModel.ResourcePolicies && packageModel.ResourcePolicies.ApiEngines && packageModel.ResourcePolicies.ApiEngines[d.Key];
    if (rows.length !== 1 || e.ApiEngineKey !== d.Key || e.Id !== d.Id || e.Version !== (d.Version||'v1.0.1') || e.ApiName !== d.Name
        || typeof e.ApiV8Code !== 'string' || sha256(e.ApiV8Code) !== d.Sha || e.ApiAddress !== '/apiengine/'+d.Key
        || e.ApiRoutes != null && e.ApiRoutes !== '' || e.IsEnable !== 1 || e.IsDeleted !== 0
        || e.AllowAnonymous !== 0 || e.EnableLog !== 0 || e.StopHttp !== d.Stop || e.ResponseType !== d.Response
        || e.ApiRole !== '["$authenticated"]' || e.V8Limit !== 1 || e.V8Unlimited !== 0 || e.Lock !== 0
        || e.Timeout !== 600 || e.MaxStatements !== 50000000 || e.LimitMemory !== 2048 || e.LimitRecursion !== 2000
        || e.LockKey != null && e.LockKey !== '' || e.ResponseFile != null && e.ResponseFile !== 0
        || e.LogParam != null && e.LogParam !== 0 || e.LogResult != null && e.LogResult !== 0
        || e.DataSourceType != null && e.DataSourceType !== ''
        || !policy || policy.Ownership !== (d.Stop ? 'Tenant' : 'Platform') || policy.UpgradePolicy !== (d.Stop ? 'CreateIfMissing' : 'Managed'))
      throw new Error('FrameworkStatusPackageContract: exact source, identity, execution metadata or ownership mismatch');
    return d.Key;
  });
}

    const frameworkStatusKeys = validateFrameworkStatusPackageContract(name, packageModel);
    const managed905Key=validatePlatform905ManagedPackageContract(name,packageModel,value=>createHash('sha256').update(value,'utf8').digest('hex'));
    const treeOptionKeys = name === 'app.microi.sys_user.json' ? validateOfficialLeftTreeOptionsPackage(packageModel) : [];
    const enterpriseKeys = validateEnterpriseDirectoryContract(name, packageModel, value => createHash('sha256').update(value, 'utf8').digest('hex'));
    const trialKeys = name === 'app.microi.ai-engine.json' ? validateGeneratorAiTrialPackage(packageModel) : [];
    if (packageEngineMap.size !== packageEngines.length) {
      throw new Error(`${name} 存在重复 ApiEngineKey。`);
    }
    const semanticNumber = value => {
      const parts = String(value || '').replace(/^v/i, '').split('.').map(item => Number(item) || 0);
      return (parts[0] || 0) * 1_000_000 + (parts[1] || 0) * 1_000 + (parts[2] || 0);
    };
    const packageContracts = {
      'app.microi.sys_user.json': {
        minimumVersion: 7_006_005,
        exactKeys: ['platform-user-update-preferences', 'user-module-table-preference', 'sys-user-security-action', 'platform-user-update-profile', 'platform-sys-user-admin', 'platform-user-access-key', 'platform-home-overview', 'platform-user-custom-hook', 'official_account_invitations', ...(semanticNumber(packageModel?.PackageInfo?.Version) >= 8_007_013 ? ['platform-directory-batch-delete'] : []), ...(managed905Key ? [managed905Key] : []), ...treeOptionKeys, ...enterpriseKeys],
        tenantHooks: ['platform-user-custom-hook', ...treeOptionKeys.filter(key => key.endsWith('-hook'))],
      },
      'app.microi.sys-config.json': {
        minimumVersion: 6_004_005,
        exactKeys: ['platform-tenant-system-settings', 'platform-system-settings-custom-hook', 'platform-hdfs-upload', 'platform-hdfs-upload-hook', ...(name === 'app.microi.sys-config.json' && validatePaymentMetadataContract(packageModel) ? ['platform-payment-channel-metadata'] : []), ...frameworkStatusKeys],
        tenantHooks: ['platform-system-settings-custom-hook', 'platform-hdfs-upload-hook', ...frameworkStatusKeys.filter(key => key === 'platform-framework-status-custom-hook')],
      },
      'app.microi.message-notification.json': {
        minimumVersion: 1_000_011,
        exactKeys: getMessageNotificationContractKeys(packageModel),
        tenantHooks: ['platform-message-notification-custom-hook'],
      },
      'app.microi.ai-engine.json': {
        minimumVersion: 6_003_006,
        // 会话归档从9.0.6才归AI包所有；旧包仍保留四接口闭包，不能接受任意额外Key。
        exactKeys: ['mci_ai_data_assistant', 'platform-ai-account', 'platform-ai-runtime', 'platform-ai-custom-hook',
          ...(semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_006 ? ['platform-mcp-conversation'] : []),
          ...(semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_008 ? ['platform-local-media-limits'] : []), ...trialKeys],
        tenantHooks: ['platform-ai-custom-hook'],
      },
    };
    const packageContract = packageContracts[name];
    if (packageContract) {
      const actualKeys = [...packageEngineMap.keys()].sort();
      const expectedKeys = [...packageContract.exactKeys].sort();
      if (semanticNumber(packageModel?.PackageInfo?.Version) < packageContract.minimumVersion
        || JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
        throw new Error(`${name} 版本或接口引擎唯一归属清单不正确。`);
      }
      for (const key of expectedKeys) {
        const engine = packageEngineMap.get(key);
        const policy = packageModel?.ResourcePolicies?.ApiEngines?.[key];
        const isTenantHook = packageContract.tenantHooks.includes(key);
        if (!String(engine?.ApiV8Code || '').trimStart().startsWith(
          isTenantHook
            ? '/* OFFICIAL_CREATE_IF_MISSING_API_ENGINE_NOTICE_V1'
            : '/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1',
        ) || policy?.UpgradePolicy !== (isTenantHook ? 'CreateIfMissing' : 'Managed')
          || (isTenantHook
            ? policy?.Ownership !== 'Tenant'
            : !['Platform', 'Application'].includes(policy?.Ownership))) {
          throw new Error(`${name} 接口引擎 ${key} 缺少官方提示或正确资源策略。`);
        }
      }
      if (name === 'app.microi.ai-engine.json') {
        if (semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_008) {
          const mediaLimits = packageEngineMap.get('platform-local-media-limits');
          const policy = packageModel?.ResourcePolicies?.ApiEngines?.['platform-local-media-limits'];
          const capabilities = packageModel?.PackageInfo?.RequiredPlatformCapabilities || [];
          const mediaLimitsCompat = semanticNumber(packageModel?.PackageInfo?.Version) >= 9_000_009;
          const mediaLimitsMeasurement = semanticNumber(packageModel?.PackageInfo?.Version) >= 9_001_000;
          const mediaLimitsTimeout = semanticNumber(packageModel?.PackageInfo?.Version) >= 9_001_003;
          const mediaLimitsVersion = mediaLimitsTimeout ? 'v1.2.0' : mediaLimitsMeasurement ? 'v1.1.0' : mediaLimitsCompat ? 'v1.0.1' : 'v1.0.0';
          const mediaLimitsSha = mediaLimitsTimeout ? '6cd74c0bc43b9c7de9b153d04401a5908444e9b9ae2e45d070d111aac532dd6a' : mediaLimitsMeasurement
            ? '1c21adc4de3e62220f60c8db6fd583da1a2c4aa209ed757cb0aa00db4dab771c'
            : mediaLimitsCompat
            ? 'd184f26a827232bb3f434a2cafe1742ff9753a4c9ede109673f078199322ef96'
            : '5852feec09175bc7a919e7a9e45b6dd220d2df58712d9e47ce3a8f4b5f010c39';
          if (mediaLimitsTimeout && (semanticNumber(packageModel?.PackageInfo?.ServerMinVersion) < 9_002_002 || !capabilities.includes('AiLocalMediaTimeouts/1'))
            || semanticNumber(packageModel?.PackageInfo?.ServerMinVersion) < (mediaLimitsMeasurement ? 9_001_011 : 9_001_010)
            || mediaLimitsMeasurement && ['ServerFeature:AiLocalMediaMeasurementV1',
              'AiLocalMediaMeasurement/1', 'LocalMediaMeasurementControl/1'].some(capability => !capabilities.includes(capability))
            || mediaLimits?.Version !== mediaLimitsVersion
            || mediaLimits?.Id !== '01M7HV60AZ5W2YG8P3Q2BM5PX0'
            || mediaLimits?.ApiName !== '本地媒体并发上限配置'
            || mediaLimits?.IsEnable !== 1 || mediaLimits?.IsDeleted !== 0
            || mediaLimits?.ApiAddress !== '/apiengine/platform-local-media-limits'
            || mediaLimits?.AllowAnonymous !== 0 || mediaLimits?.StopHttp !== 0
            || mediaLimits?.ApiRole !== '[{"Id":"$authenticated","Name":"已登录用户"}]'
            || policy?.Ownership !== 'Platform' || policy?.UpgradePolicy !== 'Managed'
            || !capabilities.includes('ApiEngine:platform-local-media-limits@' + mediaLimitsVersion)
            || !capabilities.includes('V8.Method.RunPlatformApiRuntime:LocalMediaLimits')
            || createHash('sha256').update(String(mediaLimits?.ApiV8Code || ''), 'utf8').digest('hex')
              !== mediaLimitsSha) {
            throw new Error(`${name} 缺少9.1.10媒体并发窄接口身份、权限或宿主依赖。`);
          }
        }
        if (semanticNumber(packageModel?.PackageInfo?.Version) >= 7_008_002
          && (semanticNumber(packageModel?.PackageInfo?.ServerMinVersion) < 9_000_002
            || !packageModel.PackageInfo.RequiredPlatformCapabilities?.includes('ServerFeature:AiLocalMediaAdmissionManagedProtocolV1'))) {
          throw new Error(`${name} 缺少9.0.2本机媒体可信准入宿主依赖。`);
        }
        const dataAssistantCode = String(packageEngineMap.get('mci_ai_data_assistant')?.ApiV8Code || '');
        const accountCode = String(packageEngineMap.get('platform-ai-account')?.ApiV8Code || '');
        const runtimeCode = String(packageEngineMap.get('platform-ai-runtime')?.ApiV8Code || '');
        const dataAssistantHookCode = dataAssistantCode.match(
          /V8\.ApiEngine\.Run\('platform-ai-custom-hook',\s*\{[\s\S]*?\}\);/,
        )?.[0] || '';
        const accountHookCode = accountCode.match(
          /function runTenantHook\([\s\S]*?(?=\nfunction getPlans\()/,
        )?.[0] || '';
        const runtimeHookCode = runtimeCode.match(
          /V8\.ApiEngine\.Run\('platform-ai-custom-hook',\s*\{[\s\S]*?\}\);/,
        )?.[0] || '';
        const sensitiveHookField = /\b(?:Question|Prompt|Answer|ApiKey|TaskId|TradeNo|TotalAmount)\b/;
        if (!dataAssistantCode.includes('AI_DATA_ASSISTANT_SAFE_TENANT_HOOK_V1')
          || !dataAssistantCode.includes("V8.ApiEngine.Run('platform-ai-custom-hook'")
          || !accountCode.includes("platform-ai-custom-hook")
          || !accountCode.includes('PAYMENT_COMPLETE_MANAGED_V1')
          || !accountCode.includes('RequireManagedProtocolContext')
          || !runtimeCode.includes('AI_RUNTIME_MANAGED_NON_STREAM_V1')
          || !runtimeCode.includes('V8.AI.Chat')
          || !runtimeCode.includes('V8.AI.NL2SQL')
          || !runtimeCode.includes('V8.AI.NL2V8')
          || !runtimeCode.includes("V8.ApiEngine.Run('platform-ai-custom-hook'")
          || !dataAssistantHookCode
          || !accountHookCode
          || !runtimeHookCode
          || sensitiveHookField.test(dataAssistantHookCode + accountHookCode + runtimeHookCode)) {
          throw new Error(`${name} 缺少安全最小化 AI 个性化 Hook 契约。`);
        }
        const capabilities = packageModel?.PackageInfo?.RequiredPlatformCapabilities || [];
        for (const capability of [
          'ApiEngine:platform-ai-account@v1.1.0',
          'V8.Method.RequireManagedProtocolContext',
          'V8.AI.UpdateConversationTitle',
          'V8.AI.Chat',
          'V8.AI.RecognizeIntent',
          'V8.AI.NL2SQL',
          'V8.AI.NL2V8',
        ]) {
          if (!capabilities.includes(capability)) {
            throw new Error(`${name} 缺少能力 ${capability}。`);
          }
        }
        const runtimeCapability = capabilities.find(capability =>
          String(capability || '').startsWith('ApiEngine:platform-ai-runtime@'));
        if (!runtimeCapability
          || semanticNumber(String(runtimeCapability).split('@').pop()) < 1_000_000) {
          throw new Error(`${name} 缺少至少 v1.0.0 的 platform-ai-runtime 能力。`);
        }
      }
      if (name === 'app.microi.sys_user.json') {
        const adminEngine = packageEngineMap.get('platform-sys-user-admin');
        const adminCode = String(adminEngine?.ApiV8Code || '');
        const overviewCode = String(packageEngineMap.get('platform-home-overview')?.ApiV8Code || '');
        const capabilities = packageModel?.PackageInfo?.RequiredPlatformCapabilities || [];
        if (semanticNumber(packageModel?.PackageInfo?.Version) >= 8_007_013) {
          const batch = String(packageEngineMap.get('platform-directory-batch-delete')?.ApiV8Code || '');
          if (!batch.includes('AuthorizeMcpRoleManagement') || !batch.includes('input.Ids.length > 50')
            || !batch.includes('platform-sys-user-admin') || !batch.includes('FailedCount')
            || !batch.includes('V8.CurrentUser.Id') || !batch.includes('Number(row.Level) >= 9999')) {
            throw new Error(`${name} 缺少系统目录批量删除的可信身份、边界或逐项回执。`);
          }
        }
        if (semanticNumber(adminEngine?.Version) < 1_000_002
          || !adminCode.includes('V8.Method.ManageSysUserAdmin')
          || !adminCode.includes('platform-user-custom-hook')
          || !adminCode.includes('authorization.DataAppend.ChangesPassword === true')
          || !capabilities.includes('ApiEngine:platform-sys-user-admin@v1.0.2')) {
          throw new Error(`${name} 缺少 v6.3.2 系统账号 Managed v1.0.2 改密安全契约。`);
        }
        if (!overviewCode.includes('HomeUsageStats')
          || !overviewCode.includes('recordMenuOpen')
          || !capabilities.includes('ServerField:sys_user.HomeUsageStats')
          || !capabilities.includes('ApiEngine:platform-home-overview@v1.0.0')) {
          throw new Error(`${name} 缺少首页真实常用应用与权限过滤契约。`);
        }
      }
    }
    if (name === 'app.microi.saas-engine.json') {
      for (const key of [
        'platform-create-tenant',
        'platform-external-login-binding',
        'platform-wechat-user-binding',
        'platform-chanjet-callback-v2',
        'platform-chanjet-callback-v2-hook',
        'platform-service-health',
        'microi-init',
        'mci-system-observability-action',
        'platform-data-source-run',
        'platform-module-data',
        'platform-ocr-recognize',
        'platform-office-export-word-by-template',
        'platform-translate-runtime',
        'platform-user-behavior-signal',
      ]) {
        if (!packageEngineMap.has(key)) throw new Error(`${name} 缺少 ${key}。`);
      }
      for (const duplicateKey of ['platform-user-update-preferences', 'platform-sys-user-admin', 'platform-sys-menu']) {
        if (packageEngineMap.has(duplicateKey)) throw new Error(`${name} 仍包含应由其他官方应用唯一交付的 ${duplicateKey}。`);
      }
      if (semanticNumber(packageModel?.PackageInfo?.Version) < 7_007_001) {
        throw new Error(`${name} 低于 v7.7.1。`);
      }
      const serviceHealth = packageEngineMap.get('platform-service-health');
      const serviceHealthCode = String(serviceHealth?.ApiV8Code || '');
      const requiredCapabilities = packageModel?.PackageInfo?.RequiredPlatformCapabilities || [];
      if (semanticNumber(serviceHealth?.Version) < 1_000_001
        || String(serviceHealth?.ApiAddress || '') !== '/apiengine/platform-service-health'
        || Number(serviceHealth?.IsEnable) !== 1
        || Number(serviceHealth?.StopHttp) !== 0
        || Number(serviceHealth?.AllowAnonymous) !== 1
        || !serviceHealthCode.includes("Status: 'Healthy'")
        || !serviceHealthCode.includes('V8.Method.GetBackendVersion()')
        || !serviceHealthCode.includes('catch (versionError)')
        || /V8\.(?:Db|FormEngine)/.test(serviceHealthCode)
        || serviceHealthCode.includes('platform-runtime-custom-hook')
        || packageModel?.ResourcePolicies?.ApiEngines?.['platform-service-health']?.UpgradePolicy !== 'Managed'
        || !requiredCapabilities.includes('V8.Method.GetBackendVersion')
        || !requiredCapabilities.includes('ApiEngine:platform-service-health')) {
        throw new Error(`${name} 缺少固定匿名服务健康与后端版本契约。`);
      }
      const chanjetCallback = packageEngineMap.get('platform-chanjet-callback-v2');
      const chanjetHook = packageEngineMap.get('platform-chanjet-callback-v2-hook');
      const chanjetCallbackCode = String(chanjetCallback?.ApiV8Code || '');
      const systemSettingsDataSet = (packageModel?.DataSets || []).find(
        item => String(item?.TableName || '').toLowerCase() === 'mci_system_setting');
      const systemSettingRows = new Map((systemSettingsDataSet?.Rows || []).map(
        row => [String(row?.ConfigKey || ''), row]));
      const chanjetEnabledSetting = systemSettingRows.get('Integration.Chanjet.CallbackV2.Enabled');
      const chanjetAesSetting = systemSettingRows.get('Integration.Chanjet.CallbackV2.AesKey');
      const chanjetAppKeysSetting = systemSettingRows.get('Integration.Chanjet.CallbackV2.AppKeys');
      if (semanticNumber(chanjetCallback?.Version) < 1_000_001
        || Number(chanjetCallback?.IsEnable) !== 1
        || Number(chanjetCallback?.StopHttp) !== 0
        || Number(chanjetCallback?.AllowAnonymous) !== 1
        || Number(chanjetCallback?.EnableLog) !== 0
        || String(chanjetCallback?.ApiAddress || '') !== '/apiengine/platform-chanjet-callback-v2'
        || !String(chanjetCallback?.ApiRoutes || '').split(';').includes('/api/Message/ReceiveV2')
        || String(chanjetCallback?.ResponseType || '').toUpperCase() !== 'HTTP'
        || !chanjetCallbackCode.includes('V8.Method.DecodeChanjetCallbackV2')
        || !chanjetCallbackCode.includes('DataAppend')
        || !chanjetCallbackCode.includes('HttpResponse')
        || !chanjetCallbackCode.includes("param._HttpMethod")
        || chanjetCallbackCode.includes('RequireManagedProtocolContext')
        || !chanjetCallbackCode.includes('platform-chanjet-callback-v2-hook')
        || Number(chanjetHook?.StopHttp) !== 1
        || Number(chanjetHook?.AllowAnonymous) !== 0
        || packageModel?.ResourcePolicies?.ApiEngines?.['platform-chanjet-callback-v2']?.UpgradePolicy !== 'Managed'
        || packageModel?.ResourcePolicies?.ApiEngines?.['platform-chanjet-callback-v2-hook']?.UpgradePolicy !== 'CreateIfMissing'
        || !requiredCapabilities.includes('V8.Method.DecodeChanjetCallbackV2')
        || !requiredCapabilities.includes('ApiEngine:platform-chanjet-callback-v2@v1.0.1')
        || !requiredCapabilities.includes('ServerField:sys_apiengine.ApiRoutes')
        || !requiredCapabilities.includes('ApiEngineHttpResponseContract:v1')) {
        throw new Error(`${name} 缺少畅捷通 V2 Managed HTTP 回调、最小原子与租户 Hook 契约。`);
      }
      if (String(systemSettingsDataSet?.ConflictPolicy || '') !== 'InsertIfMissing'
        || String(chanjetEnabledSetting?.ConfigValue || '') !== 'false'
        || Number(chanjetEnabledSetting?.IsPublic) !== 0
        || Number(chanjetEnabledSetting?.IsSecret) !== 0
        || Number(chanjetEnabledSetting?.IsEnabled) !== 0
        || Number(chanjetAesSetting?.IsPublic) !== 0
        || Number(chanjetAesSetting?.IsSecret) !== 1
        || Number(chanjetAesSetting?.IsEnabled) !== 0
        || Number(chanjetAppKeysSetting?.IsPublic) !== 0
        || Number(chanjetAppKeysSetting?.IsSecret) !== 1
        || Number(chanjetAppKeysSetting?.IsEnabled) !== 0) {
        throw new Error(`${name} 缺少默认关闭且租户私有的畅捷通 V2 回调配置模板。`);
      }
      const controllerSlimFacades = new Map([
        ['mci-system-observability-action', 'V8.Method.ManageSystemObservability'],
        ['platform-data-source-run', 'V8.Method.RunDataSourceEngine'],
        ['platform-module-data', 'V8.Method.RunModuleEngine'],
        ['platform-ocr-recognize', 'V8.OCR.Recognize'],
        ['platform-office-export-word-by-template', 'V8.Method.ExportWordByTemplate'],
        ['platform-translate-runtime', 'V8.TranslateEngine'],
        ['platform-user-behavior-signal', 'V8.Method.TrackUserBehavior'],
      ]);
      for (const [key, runtimeMarker] of controllerSlimFacades) {
        const engine = packageEngineMap.get(key);
        const source = String(engine?.ApiV8Code || '');
        if (Number(engine?.IsEnable) !== 1
          || Number(engine?.StopHttp) !== 0
          || packageModel?.ResourcePolicies?.ApiEngines?.[key]?.UpgradePolicy !== 'Managed'
          || !source.includes(runtimeMarker)
          || !source.includes('platform-runtime-custom-hook')
          || !requiredCapabilities.includes(`ApiEngine:${key}`)) {
          throw new Error(`${name} 缺少 Controller 瘦身托管接口契约：${key}。`);
        }
      }
      const officeFacade = packageEngineMap.get('platform-office-export-word-by-template');
      if (Number(officeFacade?.ResponseFile) !== 1 || String(officeFacade?.ResponseType) !== 'File') {
        throw new Error(`${name} 的 Word 模板接口必须保持文件响应契约。`);
      }
      const legacyInit = packageEngineMap.get('microi-init');
      const legacyInitCode = String(legacyInit?.ApiV8Code || '');
      if (semanticNumber(legacyInit?.Version) < 2_000_002
        || !legacyInitCode.includes('GetCurrentToken(rawToken, osClient)')
        || !legacyInitCode.includes('RefreshLoginUser(')
        || !legacyInitCode.includes('GetLegacyInitMenuTree(rawToken, osClient)')
        || !legacyInitCode.includes('safeCurrentUserProjection')
        || !legacyInitCode.includes('DataAppend: { OsClient: osClient }')
        || legacyInitCode.includes('GetFormData({')
        || legacyInitCode.includes('GetTableDataTree')) {
        throw new Error(`${name} 缺少安全 microi-init v2.0.2 契约。`);
      }
    }
    if (name === 'app.microi.store.json') {
      for (const key of ['platform-marketplace-source', 'platform-marketplace-source-hook']) {
        if (!packageEngineMap.has(key)) throw new Error(`${name} 缺少 ${key}。`);
      }
      for (const duplicateKey of ['platform-user-update-preferences', 'platform-sys-user-admin']) {
        if (packageEngineMap.has(duplicateKey)) {
          throw new Error(`${name} 仍包含系统账号应用唯一拥有的 ${duplicateKey}。`);
        }
      }
    }
    if (name === 'app.microi.saas-engine.json') {
      const bundle = Array.isArray(packageModel.ApplicationBundles)
        ? packageModel.ApplicationBundles[0]
        : null;
      const buildAssets = Array.isArray(bundle?.BuildAssets) ? bundle.BuildAssets : [];
      const buildBytes = buildAssets.reduce((sum, asset) => sum + (Number(asset?.Size) || 0), 0);
      const bundleVersion = String(bundle?.VersionNo || '').replace(/^v/i, '').split('.').map(item => Number(item) || 0);
      const bundleVersionNumber = (bundleVersion[0] || 0) * 1_000_000
        + (bundleVersion[1] || 0) * 1_000
        + (bundleVersion[2] || 0);
      let backupButton = null;
      for (const menu of packageModel.SysMenus || []) {
        try {
          const buttons = typeof menu.PageBtns === 'string' ? JSON.parse(menu.PageBtns) : menu.PageBtns;
          backupButton = (Array.isArray(buttons) ? buttons : []).find(button => button?.Id === 'database-backup-page-btn') || backupButton;
        } catch { /* 单个旧菜单不影响目标按钮定位 */ }
      }
      if (packageModel?.PackageInfo?.IncludeSource !== false
        || bundle?.IncludeSource !== false
        || (Array.isArray(bundle?.SourceFiles) && bundle.SourceFiles.length > 0)
        || bundle?.PackageAssets?.SourceZip
        || bundle?.MicroService?.StorageMode !== 'db'
        || bundle?.AssetStoragePolicy?.Source !== 'NotIncluded'
        || bundle?.AssetStoragePolicy?.Build !== 'DatabaseOnly'
        || buildAssets.length < 1
        || buildAssets.length > 256
        || buildBytes > 5 * 1024 * 1024
        || bundleVersionNumber < 1_006_000
        || !String(backupButton?.V8Code || '').includes("Width: '80%'")
        || !String(backupButton?.V8Code || '').includes('BodyHeight:')) {
        throw new Error(`${name} 必须以 v1.6.0+、无伪源码、256 文件/5MB 内的 DatabaseOnly 平台内置微服务发布，并保留数据库备份 80% 统一弹层契约`);
      }
    }
    if (name === 'app.microi.store.json') {
      const version = String(packageModel?.PackageInfo?.Version || '').replace(/^v/i, '');
      const versionParts = version.split('.').map(item => Number(item) || 0);
      const versionNumber = (versionParts[0] || 0) * 1_000_000
        + (versionParts[1] || 0) * 1_000
        + (versionParts[2] || 0);
      const expectedTabs = ['平台应用', '我安装的应用', '我发布的应用', 'UniApp', 'Web', '微服务'];
      const menus = Array.isArray(packageModel?.SysMenus) ? packageModel.SysMenus : [];
      const tabbedMenuIds = new Set([
        '01KXFSG8153B3VZPZ45WNCCFHR',
        '01KXFSG7MZ40CY8KCWCZZZJH2M',
        '61b7faee-35b2-4571-add2-5231a355f368',
      ]);
      const tabbedMenus = menus.filter(menu => tabbedMenuIds.has(String(menu?.Id || '')));
      const menuTabsValid = tabbedMenus.length === tabbedMenuIds.size && tabbedMenus.every(menu => {
        try {
          const tabs = typeof menu.PageTabs === 'string' ? JSON.parse(menu.PageTabs) : menu.PageTabs;
          const names = Array.isArray(tabs) ? tabs.map(tab => tab.Name) : [];
          return names.length === expectedTabs.length
            && names.every((tabName, index) => (
              index === 1
                ? ['我安装的应用', '已安装'].includes(tabName)
                : tabName === expectedTabs[index]
            ));
        } catch {
          return false;
        }
      });
      const uploadAuditMenuId = 'a3000100-0000-4000-8000-000000000100';
      const uploadAuditMenu = menus.find(menu => String(menu?.Id || '') === uploadAuditMenuId);
      const uploadAuditMenuValid = Boolean(uploadAuditMenu)
        && String(uploadAuditMenu.ModuleEngineKey || '') === 'application-asset-upload-audit'
        && Number(uploadAuditMenu.Display) === 1
        && Number(uploadAuditMenu.AppDisplay) === 0
        && String(uploadAuditMenu.SqlWhere || '').includes('ApplicationAssetMultipartSession');
      const menuTabDiagnostics = menus.map(menu => {
        try {
          const tabs = typeof menu.PageTabs === 'string' ? JSON.parse(menu.PageTabs) : menu.PageTabs;
          return {
            id: menu.Id || '',
            name: menu.Name || '',
            pageTabsType: typeof menu.PageTabs,
            names: Array.isArray(tabs) ? tabs.map(tab => tab.Name) : [],
          };
        } catch (error) {
          return { id: menu.Id || '', name: menu.Name || '', error: error.message };
        }
      });
      const fields = Array.isArray(packageModel?.DiyFields) ? packageModel.DiyFields : [];
      const applicationType = fields.find(field => field.Name === 'ApplicationType');
      const applicationTypeOptions = String(applicationType?.Data || '');
      const engines = Array.isArray(packageModel?.SysApiEngines) ? packageModel.SysApiEngines : [];
      const buildZipEngine = engines.find(engine => engine.ApiEngineKey === 'ai_app_download_build_zip');
      const sourceZipEngine = engines.find(engine => engine.ApiEngineKey === 'ai_app_download_source_zip');
      const importerEngine = engines.find(engine => engine.ApiEngineKey === 'import-microi-store-package');
      const publisherEngine = engines.find(engine => engine.ApiEngineKey === 'ai_app_publish_store');
      const prepareAssetsEngine = engines.find(engine => engine.ApiEngineKey === 'ai_app_prepare_store_assets');
      const bulkEngine = engines.find(engine => engine.ApiEngineKey === 'bulk-import-microi-store-packages');
      const backgroundTaskEngine = engines.find(engine => engine.ApiEngineKey === 'platform-background-task');
      const sysMenuEngine = engines.find(engine => engine.ApiEngineKey === 'platform-sys-menu');
      const marketplaceSourceEngine = engines.find(engine => engine.ApiEngineKey === 'platform-marketplace-source');
      const marketplaceSourceHook = engines.find(engine => engine.ApiEngineKey === 'platform-marketplace-source-hook');
      const officialResourceEngine = engines.find(engine => engine.ApiEngineKey === 'get-microi-upgrade-resource');
      const listEngine = engines.find(engine => engine.ApiEngineKey === 'get-microi-store');
      const modelEngine = engines.find(engine => engine.ApiEngineKey === 'get-microi-store-model');
      const versionsEngine = engines.find(engine => engine.ApiEngineKey === 'get-microi-store-versions');
      const visibilityField = fields.find(field => field.TableName === 'sys_microistore' && field.Name === 'IsPublic');
      const storeTable = (packageModel.DiyTables || []).find(table => table?.Name === 'sys_microistore');
      const storeSubmitBefore = String(storeTable?.SubmitBeforeServerV8 || '');
      const deprecatedMenuUrls = new Map([
        ['01KXFSG8153B3VZPZ45WNCCFHR', '/microi-store-installed'],
        ['01KXFSG7MZ40CY8KCWCZZZJH2M', '/microi-store-published'],
      ]);
      const deprecatedMenusValid = [...deprecatedMenuUrls].every(([id, url]) => {
        const menu = menus.find(item => String(item?.Id || '') === id);
        return menu && Number(menu.Display) === 0 && Number(menu.AppDisplay) === 0 && String(menu.Url) === url;
      });
      const normalizedMenuUrls = menus.map(menu => String(menu?.Url || '').trim().toLowerCase()).filter(Boolean);
      const menuUrlsUnique = new Set(normalizedMenuUrls).size === normalizedMenuUrls.length;
      const runtimeBundle = (packageModel.ApplicationBundles || [])
        .find(item => item?.Application?.AppKey === 'microi-platform-service');
      const runtimeTableNames = new Set((packageModel.DiyTables || []).map(item => item?.Name));
      const runtimeBundleValid = Boolean(runtimeBundle)
        && runtimeBundle?.MicroService?.StorageMode === 'db'
        && (runtimeBundle?.Routes || []).some(route => route?.RoutePath === '/marketplace')
        && (runtimeBundle?.BuildAssets || []).length > 0
        && runtimeTableNames.has('sys_microiservice')
        && runtimeTableNames.has('sys_microiservice_page');
      const engineVersionNumber = engine => {
        const parts = String(engine?.Version || '')
          .replace(/^v/i, '')
          .split('.')
          .map(item => Number(item) || 0);
        return (parts[0] || 0) * 1_000_000
          + (parts[1] || 0) * 1_000
          + (parts[2] || 0);
      };
      const importerVersion = String(importerEngine?.Version || '').replace(/^v/i, '');
      const importerVersionParts = importerVersion.split('.').map(item => Number(item) || 0);
      const importerVersionNumber = (importerVersionParts[0] || 0) * 1_000_000
        + (importerVersionParts[1] || 0) * 1_000
        + (importerVersionParts[2] || 0);
      const importerCode = String(importerEngine?.ApiV8Code || '');
      if (versionNumber < 7_007_033
        || !content.includes('TargetSysMenuId')
        || !content.includes('01KXFSG7MZ40CY8KCWCZZZJH2M')
        || !content.includes('01KXFSG8153B3VZPZ45WNCCFHR')
        || !content.includes('PublisherTypes')
        || !content.includes('StoreInstallStatus')
        || !menuTabsValid
        || !uploadAuditMenuValid
        || applicationType?.Component !== 'Radio'
        || !applicationTypeOptions.includes('"Key":"Platform"')
        || !applicationTypeOptions.includes('"Key":"UniApp"')
        || !applicationTypeOptions.includes('"Key":"Web"')
        || !applicationTypeOptions.includes('"Key":"MicroService"')
        || engineVersionNumber(buildZipEngine) < 1_002_000
        || !String(buildZipEngine?.ApiV8Code || '').includes('REAL_BUILD_ZIP_ASSETS_V1')
        || engineVersionNumber(sourceZipEngine) < 1_002_000
        || !String(sourceZipEngine?.ApiV8Code || '').includes('SOURCE_ONLY_ZIP_ROOT_V1')
        || importerVersionNumber < 2_007_004
        || !importerCode.includes('API_ENGINE_RESOURCE_BASELINE_V1')
        || !importerCode.includes('JSON_SWITCH_LITERAL_UNQUOTE_V1')
        || !importerCode.includes('MYSQL_BIT_NUMERIC_COMPAT_V1')
        || !importerCode.includes('ADMIN_MENU_PERMISSION_V1')
        || !importerCode.includes('ADMIN_MENU_PERMISSION_PHYSICAL_FALLBACK_V1')
        || !importerCode.includes('ADMIN_MENU_PERMISSION_DB_TIME_V1')
        || !importerCode.includes('ADMIN_ROLE_BOOTSTRAP_PHYSICAL_V1')
        || !importerCode.includes('PACKAGE_DECLARED_IDENTIFIER_STORAGE_V1')
        || !importerCode.includes('PHYSICAL_NOT_NULL_TENANT_BACKFILL_V1')
        || !importerCode.includes('MARKETPLACE_CHANGELOG_TENANT_COLLISION_REPAIR_V1')
        || !importerCode.includes('PAGE_ENGINE_OPTIONAL_REFERENCE_V1')
        || !importerCode.includes('SQLSERVER_PHYSICAL_FIELD_CHANGE_V1')
        || !importerCode.includes('TRUSTED_OFFICIAL_PLATFORM_PACKAGE_V1')
        || !importerCode.includes('TRUSTED_EMBEDDED_OFFICIAL_PACKAGE_V1')
        || !importerCode.includes('V8.Method.RequireManagedProtocolContext')
        || !importerCode.includes('PACKAGE_MANAGED_OVERWRITE_V2')
        || !importerCode.includes('PACKAGE_API_ENGINE_IDENTITY_RECONCILIATION_V2')
        || !importerCode.includes('PACKAGE_API_ENGINE_ROUTE_RECLAIM_V1')
        || !importerCode.includes('DATABASE_ONLY_BUILD_ASSETS_V1')
        || !importerCode.includes('MARKETPLACE_PACKAGE_IDENTITY_BINDING_V1')
        || !importerCode.includes('ApplicationAssetDownloadUrls')
        || !importerCode.includes('BACKGROUND_TASK_MONOTONIC_PROGRESS_V1')
        || !importerCode.includes('BACKGROUND_TASK_PERSISTED_PROGRESS_FLOOR_V1')
        || !importerCode.includes('PACKAGE_MENU_RUNTIME_PREFLIGHT_V1')
        || !importerCode.includes('OBJECT_STORAGE_FORBIDDEN')
        || engineVersionNumber(publisherEngine) < 1_009_016
        || !String(publisherEngine?.ApiV8Code || '').includes('buildApiEngineResourcePolicies')
        || !String(publisherEngine?.ApiV8Code || '').includes('OFFICIAL_PLATFORM_API_ENGINE_OWNERSHIP_V1')
        || !String(publisherEngine?.ApiV8Code || '').includes('SharedPublicRuntime')
        || !String(publisherEngine?.ApiV8Code || '').includes('MARKETPLACE_SOURCE_DEFAULT_PRIVATE_V1')
        || !String(publisherEngine?.ApiV8Code || '').includes('MARKETPLACE_IMMUTABLE_INSTALL_SNAPSHOT_V1')
        || !String(publisherEngine?.ApiV8Code || '').includes('MARKETPLACE_CURRENT_PACKAGE_REPAIR_CAS_V1')
        || !String(publisherEngine?.ApiV8Code || '').includes('MARKETPLACE_STABLE_APPLICATION_IDENTITY_V1')
        || !String(publisherEngine?.ApiV8Code || '').includes('marketplaceIdentityReadbackMatches')
        || !String(publisherEngine?.ApiV8Code || '').includes("Build: storeVisibility ? 'PublicHdfs' : 'PrivateHdfs'")
        || engineVersionNumber(prepareAssetsEngine) < 1_002_000
        || !String(prepareAssetsEngine?.ApiV8Code || '').includes('MARKETPLACE_AI_ASSET_VISIBILITY_V1')
        || engineVersionNumber(bulkEngine) < 1_003_009
        || Number(bulkEngine?.IsEnable) !== 1
        || Number(bulkEngine?.StopHttp) !== 0
        || !String(bulkEngine?.ApiV8Code || '').includes('BACKGROUND_TASK_CHECKPOINT_PLAN_V2')
        || !String(bulkEngine?.ApiV8Code || '').includes('BACKGROUND_TASK_TRUSTED_BOOTSTRAP_V1')
        || !String(bulkEngine?.ApiV8Code || '').includes('BULK_CHILD_FAILURE_DETAIL_V1')
        || !String(bulkEngine?.ApiV8Code || '').includes('BULK_PLATFORM_ONLY_PLAN_V1')
        || !String(bulkEngine?.ApiV8Code || '').includes('BULK_BOUNDED_PACKAGE_SLICES_V1')
        || !String(bulkEngine?.ApiV8Code || '').includes('BULK_FAILURE_RECOVERY_DIAGNOSTICS_V1')
        || !String(bulkEngine?.ApiV8Code || '').includes('BULK_STORAGE_FAILURE_RECOVERY_V1')
        || !String(bulkEngine?.ApiV8Code || '').includes('BULK_MONOTONIC_CHILD_PROGRESS_V1')
        || !String(bulkEngine?.ApiV8Code || '').includes('BULK_STRUCTURED_CHILD_ERRORS_V1')
        || !String(bulkEngine?.ApiV8Code || '').includes('BULK_PACKAGE_MANAGED_OVERWRITE_RECOVERY_V1')
        || !String(bulkEngine?.ApiV8Code || '').includes('MARKETPLACE_LIST_ROUTE_FAILOVER_V1')
        || !String(bulkEngine?.ApiV8Code || '').includes('STARTUP_DEPENDENCY_RESOURCE_CLOSURE_V2')
        || !String(bulkEngine?.ApiV8Code || '').includes('STARTUP_DEPENDENCY_PREINSTALL_BOOTSTRAP_V1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('BackgroundTask:StartupDependencyResourceClosureV2')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('ApiEngine:bulk-import-microi-store-packages@v1.3.9')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('ApiEngine:get-microi-store@v1.5.0')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('ApiEngine:ai_app_publish_store@v1.9.24')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:StableApplicationIdentityV1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:PlatformNoticeRowIsolationV1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:InstalledVersionTombstonePrecedenceV1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:DeterministicInstallVersionStateV1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:ImmutableInstallSnapshotV1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:CurrentPackageRepairCasV1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('BackgroundTask:StartupDependencyPreinstallBootstrapV1')
        || !String(bulkEngine?.ApiV8Code || '').includes('prioritizeBootstrapPlan')
        || engineVersionNumber(backgroundTaskEngine) < 1_001_000
        || String(backgroundTaskEngine?.ApiAddress || '') !== '/apiengine/platform-background-task'
        || Number(backgroundTaskEngine?.IsEnable) !== 1
        || Number(backgroundTaskEngine?.StopHttp) !== 0
        || Number(backgroundTaskEngine?.AllowAnonymous) !== 0
        // 与后端启动校验一致：兼容旧直接传参及新业务投影，仍要求完整可信原子调用。
        || !((String(backgroundTaskEngine?.ApiV8Code || '').includes('V8.Method.ManageBackgroundTask(V8.Param)'))
          || (String(backgroundTaskEngine?.ApiV8Code || '').includes('var backgroundTaskParam = Object.create(null);')
            && String(backgroundTaskEngine?.ApiV8Code || '').includes("if (backgroundTaskKey !== '_CurrentUser') backgroundTaskParam[backgroundTaskKey] = V8.Param[backgroundTaskKey];")
            && String(backgroundTaskEngine?.ApiV8Code || '').includes('V8.Method.ManageBackgroundTask(backgroundTaskParam)')))
        || packageModel?.ResourcePolicies?.ApiEngines?.['platform-background-task']?.UpgradePolicy !== 'Managed'
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('ServerFeature:V8.ManageBackgroundTask')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('ApiEngine:platform-background-task@v1.1.0')
        || engineVersionNumber(sysMenuEngine) < 1_000_001
        || String(sysMenuEngine?.ApiAddress || '') !== '/apiengine/platform-sys-menu'
        || Number(sysMenuEngine?.IsEnable) !== 1
        || Number(sysMenuEngine?.StopHttp) !== 0
        || Number(sysMenuEngine?.AllowAnonymous) !== 0
        || !String(sysMenuEngine?.ApiV8Code || '').includes('V8.Method.ManageSystemDirectory')
        || !String(sysMenuEngine?.ApiV8Code || '').includes("Domain: 'SysMenu'")
        || !String(sysMenuEngine?.ApiV8Code || '').includes("platform-marketplace-source-hook")
        || packageModel?.ResourcePolicies?.ApiEngines?.['platform-sys-menu']?.UpgradePolicy !== 'Managed'
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('V8.Method.ManageSystemDirectory')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('ApiEngine:platform-sys-menu@v1.0.1')
        || engineVersionNumber(marketplaceSourceEngine) < 1_000_005
        || Number(marketplaceSourceEngine?.StopHttp) !== 0
        || Number(marketplaceSourceEngine?.AllowAnonymous) !== 0
        || !String(marketplaceSourceEngine?.ApiV8Code || '').includes('MARKETPLACE_LIST_ROUTE_FAILOVER_V2')
        || !String(marketplaceSourceEngine?.ApiV8Code || '').includes('MARKETPLACE_NESTED_JSON_PAYLOAD_V2')
        || !String(marketplaceSourceEngine?.ApiV8Code || '').includes('MARKETPLACE_SOURCE_HEADER_ISOLATION_V1')
        || !String(marketplaceSourceEngine?.ApiV8Code || '').includes("V8.ApiEngine.Run('platform-marketplace-source-hook'")
        || packageModel?.ResourcePolicies?.ApiEngines?.['platform-marketplace-source']?.UpgradePolicy !== 'Managed'
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes(`ApiEngine:platform-marketplace-source@${marketplaceSourceEngine?.Version || ''}`)
        || engineVersionNumber(marketplaceSourceHook) < 1_000_000
        || Number(marketplaceSourceHook?.StopHttp) !== 1
        || !String(marketplaceSourceHook?.ApiV8Code || '').trimEnd().endsWith('return { Code : 1 };')
        || packageModel?.ResourcePolicies?.ApiEngines?.['platform-marketplace-source-hook']?.Ownership !== 'Tenant'
        || packageModel?.ResourcePolicies?.ApiEngines?.['platform-marketplace-source-hook']?.UpgradePolicy !== 'CreateIfMissing'
        || engineVersionNumber(officialResourceEngine) < 1_003_005
        || Number(officialResourceEngine?.AllowAnonymous) !== 1
        || !String(officialResourceEngine?.ApiV8Code || '').includes('V8.Method.AuthorizeOfficialResourcePublish()')
        || packageModel?.ResourcePolicies?.ApiEngines?.['get-microi-upgrade-resource']?.UpgradePolicy !== 'Managed'
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('V8.Method.AuthorizeOfficialResourcePublish')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('ApiEngine:get-microi-upgrade-resource@v1.3.3')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('ApiEngine:get-microi-upgrade-resource@v1.3.4')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('ApiEngine:get-microi-upgrade-resource@v1.3.5')
        || engines.some(engine => engine.ApiEngineKey === 'platform-user-update-preferences')
        || visibilityField?.Component !== 'Switch'
        || String(visibilityField?.DefaultValue) !== '1'
        || !deprecatedMenusValid
        || !menuUrlsUnique
        || !runtimeBundleValid
        || engineVersionNumber(listEngine) < 1_005_000
        || !String(listEngine?.ApiV8Code || '').includes('ownedOnly')
        || !String(listEngine?.ApiV8Code || '').includes('V8.Param.Visibility')
        || !String(listEngine?.ApiV8Code || '').includes('BULK_PLATFORM_BOOTSTRAP_ORDER_V1')
        || !String(listEngine?.ApiV8Code || '').includes('MARKETPLACE_PLATFORM_NOTICE_ROW_ISOLATION_V1')
        || !String(listEngine?.ApiV8Code || '').includes('MARKETPLACE_STABLE_APPLICATION_IDENTITY_V1')
        || !storeSubmitBefore.includes('Version: v1.1.4')
        || !storeSubmitBefore.includes('MARKETPLACE_STABLE_APPLICATION_IDENTITY_V1')
        || engineVersionNumber(modelEngine) < 1_003_001
        || !String(modelEngine?.ApiV8Code || '').includes('MARKETPLACE_PLAIN_OBJECT_STRIP_V1')
        || !String(modelEngine?.ApiV8Code || '').includes('MARKETPLACE_PINNED_INSTALL_SNAPSHOT_V1')
        || !String(modelEngine?.ApiV8Code || '').includes('MARKETPLACE_LEGACY_IMPORTER_HDFS_BRIDGE_V1')
        || !String(modelEngine?.ApiV8Code || '').includes('MARKETPLACE_LEGACY_PRIVATE_ASSET_URL_BRIDGE_V1')
        || !String(modelEngine?.ApiV8Code || '').includes('privateApplicationAssetDownloadUrls')
        || !String(modelEngine?.ApiV8Code || '').includes('ApplicationAssetDownloadUrls')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:PrivateApplicationSourceArchiveV1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:ApplicationAssetSignedDownloadV1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:PackageIdentityBindingV1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:ApplicationBuildVisibilityV1')
        || !(packageModel?.PackageInfo?.RequiredPlatformCapabilities || [])
          .includes('Marketplace:LegacyPrivateAssetUrlBridgeV1')
        || engineVersionNumber(versionsEngine) < 1_000_000
        || !String(versionsEngine?.ApiV8Code || '').includes('mic_data_version')
        || !importerCode.includes('MARKETPLACE_PRIVATE_SOURCE_CREDENTIAL_V1')
        || !importerCode.includes('StoreVersionId')
        || !content.includes("RunBackground('bulk-import-microi-store-packages'")
        || !content.includes('BULK_QUEUE_PREFLIGHT_DIAGNOSTICS_V1')
        || !content.includes("ApplicationType: 'Platform'")
        || !importerCode.includes('SKIP_MOVE_FOR_REUSED_BUILD_V1')
        || !importerCode.includes('MICRO_APP_PUBLIC_HDFS_PATH_V1')
        || !importerCode.includes('DB_RUNTIME_BUILD_ASSETS_V1')
        || !importerCode.includes('PRUNE_ASSET_IDS_WITH_DELFORM_V1')
        || !importerCode.includes('BACKGROUND_TASK_BOOTSTRAP_READINESS_V1')
        || !importerCode.includes('BACKGROUND_TASK_RUNTIME_SCOPE_V1')
        || !importerCode.includes('SCHEMA_BACKGROUND_CHUNKS_V1')
      || !importerCode.includes('APPLICATION_ASSET_BACKGROUND_CHUNKS_V1')
      || !importerCode.includes('ASSET_METADATA_WITHOUT_SECOND_DECODE_V1')
      || !importerCode.includes('DATASET_INSERT_IF_MISSING_V1')
      || !importerCode.includes('PACKAGE_API_ENGINE_READBACK_V1')
      || !importerCode.includes('MARKETPLACE_INSTALL_STAT_NON_BLOCKING_V2')
      || !importerCode.includes('SKIP_INSTALL_COUNT_WITHOUT_MARKETPLACE_ID_V1')
      || !importerCode.includes('LEGACY_INSTALL_VERSION_IDENTITY_FALLBACK_V1')
      || !importerCode.includes('BACKGROUND_TASK_BOUNDED_PACKAGE_SLICES_V1')
      || !importerCode.includes('MYSQL_ROW_SIZE_OFFPAGE_FALLBACK_V1')
      || !importerCode.includes('MYSQL_EXISTING_ROW_BUDGET_V1')
        || !importerCode.includes('PACKAGE_REPLAY_VERSION_GUARD_V2')
        || !importerCode.includes("PackagePointerMode: 'HdfsV1'")
      || !importerCode.includes('ADMIN_MENU_PERMISSION_V1')
      || !importerCode.includes('ADMIN_MENU_PERMISSION_PHYSICAL_FALLBACK_V1')
      || !importerCode.includes('ADMIN_MENU_PERMISSION_DB_TIME_V1')
        || !importerCode.includes('ADMIN_ROLE_BOOTSTRAP_PHYSICAL_V1')
        || !importerCode.includes('PACKAGE_DECLARED_IDENTIFIER_STORAGE_V1')
      || !importerCode.includes('PHYSICAL_NOT_NULL_TENANT_BACKFILL_V1')
      || !importerCode.includes('MARKETPLACE_CHANGELOG_TENANT_COLLISION_REPAIR_V1')
      || !importerCode.includes('PAGE_ENGINE_OPTIONAL_REFERENCE_V1')) {
        throw new Error(
          `${name} 版本过旧，或缺少统一商城及严格 SourceZip/BuildZip 资产边界能力：`
          + JSON.stringify({
            versionNumber,
            menuCount: menus.length,
            menuTabsValid,
            uploadAuditMenuValid,
            menuTabDiagnostics,
            applicationTypeComponent: applicationType?.Component || '',
            applicationTypeOptions,
            buildZipVersion: buildZipEngine?.Version || '',
            buildZipMarker: String(buildZipEngine?.ApiV8Code || '').includes('REAL_BUILD_ZIP_ASSETS_V1'),
            sourceZipVersion: sourceZipEngine?.Version || '',
            sourceZipMarker: String(sourceZipEngine?.ApiV8Code || '').includes('SOURCE_ONLY_ZIP_ROOT_V1'),
            importerVersion,
            publisherVersion: publisherEngine?.Version || '',
            bulkVersion: bulkEngine?.Version || '',
            bulkMarker: String(bulkEngine?.ApiV8Code || '').includes('BACKGROUND_TASK_CHECKPOINT_PLAN_V2'),
            bulkTrustedBootstrap: String(bulkEngine?.ApiV8Code || '').includes('BACKGROUND_TASK_TRUSTED_BOOTSTRAP_V1'),
            visibilityFieldComponent: visibilityField?.Component || '',
            visibilityFieldDefault: String(visibilityField?.DefaultValue ?? ''),
            deprecatedMenusValid,
            menuUrlsUnique,
            runtimeBundleValid,
            listVersion: listEngine?.Version || '',
            modelVersion: modelEngine?.Version || '',
            versionsVersion: versionsEngine?.Version || '',
            missingPackageMarkers: [
              'TargetSysMenuId',
              '01KXFSG7MZ40CY8KCWCZZZJH2M',
              '01KXFSG8153B3VZPZ45WNCCFHR',
              'PublisherTypes',
              'StoreInstallStatus',
            ].filter(marker => !content.includes(marker)),
            missingImporterMarkers: [
              'SKIP_MOVE_FOR_REUSED_BUILD_V1',
              'MICRO_APP_PUBLIC_HDFS_PATH_V1',
              'DB_RUNTIME_BUILD_ASSETS_V1',
              'PRUNE_ASSET_IDS_WITH_DELFORM_V1',
              'BACKGROUND_TASK_BOOTSTRAP_READINESS_V1',
              'BACKGROUND_TASK_RUNTIME_SCOPE_V1',
              'SCHEMA_BACKGROUND_CHUNKS_V1',
              'APPLICATION_ASSET_BACKGROUND_CHUNKS_V1',
              'ASSET_METADATA_WITHOUT_SECOND_DECODE_V1',
              'DATASET_INSERT_IF_MISSING_V1',
              'PACKAGE_API_ENGINE_READBACK_V1',
              'API_ENGINE_RESOURCE_BASELINE_V1',
              'PACKAGE_MANAGED_OVERWRITE_V2',
              'PACKAGE_API_ENGINE_IDENTITY_RECONCILIATION_V2',
              'PACKAGE_API_ENGINE_ROUTE_RECLAIM_V1',
              'BACKGROUND_TASK_MONOTONIC_PROGRESS_V1',
              'BACKGROUND_TASK_PERSISTED_PROGRESS_FLOOR_V1',
              'ADMIN_MENU_PERMISSION_PHYSICAL_FALLBACK_V1',
              'ADMIN_MENU_PERMISSION_DB_TIME_V1',
              'ADMIN_ROLE_BOOTSTRAP_PHYSICAL_V1',
              'PACKAGE_DECLARED_IDENTIFIER_STORAGE_V1',
            ].filter(marker => !importerCode.includes(marker)),
          }),
        );
      }
    }
  }
}

function normalizeDownloadedResource(name, data, transportName) {
  if (!data || data.ResourceName !== name || data.Content == null) {
    throw new Error(`${name} ${transportName}响应格式或资源名不正确：${data?.Msg || ''}`);
  }
  const content = typeof data.Content === 'string'
    ? data.Content
    : `${JSON.stringify(data.Content, null, 2)}\n`;
  validateReadableOfficialResource(name, content);
  const downloadedSha256 = createHash('sha256').update(content, 'utf8').digest('hex');
  const reportedSha256 = String(data.Sha256 || '').toLowerCase();
  if (reportedSha256 && reportedSha256 !== downloadedSha256) {
    throw new Error(`${name} ${transportName}返回内容与 Sha256 不一致`);
  }
  return {
    content: canonicalizeResource(name, content),
    sha256: reportedSha256 || downloadedSha256,
    appVersion: String(data.AppVersion || ''),
  };
}

async function downloadViaHttp(name) {
  const response = await fetch(`${endpoint}&Name=${encodeURIComponent(name)}`, {
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`${name} HTTP ${response.status}`);
  const payload = await response.json();
  if (payload?.Code !== 1) {
    throw new Error(`${name} 官方响应格式或资源名不正确：${payload?.Msg || ''}`);
  }
  return normalizeDownloadedResource(name, payload.Data, '官网 HTTP');
}

const readAttempts = Math.max(
  1,
  Number.parseInt(process.env.MICROI_UPGRADE_RESOURCE_READ_ATTEMPTS || '3', 10) || 3,
);
const retryDelayMilliseconds = Math.max(
  0,
  Number.parseInt(process.env.MICROI_UPGRADE_RESOURCE_RETRY_DELAY_MS || '5000', 10) || 5000,
);

let mcpReadAnnouncementPrinted = false;
let readViaOfficialMcp = false;

async function downloadAllOnce() {
  const configuredTransport = String(process.env.MICROI_UPGRADE_RESOURCE_TRANSPORT || 'auto')
    .trim()
    .toLowerCase();
  if (!['auto', 'mcp', 'http'].includes(configuredTransport)) {
    throw new Error('MICROI_UPGRADE_RESOURCE_TRANSPORT 只允许 auto、mcp 或 http');
  }
  const token = String(process.env.MICROI_UPGRADE_RESOURCE_TOKEN || '').trim();
  if (configuredTransport !== 'http') {
    try {
      if (!mcpReadAnnouncementPrinted) {
        process.stdout.write('使用已配置并登录的 microi_itdos MCP 读取官网升级资源并执行三方合并...\n');
        mcpReadAnnouncementPrinted = true;
      }
      const readResult = await readResourcesViaConfiguredMcp(resourceNames, {
        startDirectory: outputDirectory,
      });
      readViaOfficialMcp = true;
      return new Map(resourceNames.map(name => [
        name,
        normalizeDownloadedResource(name, readResult.resources.get(name), 'microi_itdos MCP'),
      ]));
    } catch (error) {
      const canUseCiTokenFallback = configuredTransport === 'auto'
        && token
        && /未找到 \.mcp\.json|已找到 MCP 配置，但其中没有 microi_itdos/.test(error.message);
      if (!canUseCiTokenFallback) throw error;
      process.stderr.write(`未找到 microi_itdos MCP，CI 令牌模式改用官网 HTTP 读取：${error.message}\n`);
    }
  }
  return new Map(await Promise.all(resourceNames.map(async name => [name, await downloadViaHttp(name)])));
}

async function downloadAllWithRetry(stage) {
  let lastError;
  for (let attempt = 1; attempt <= readAttempts; attempt += 1) {
    try {
      return await downloadAllOnce();
    } catch (error) {
      lastError = error;
      if (!isTemporaryOfficialResourceFailure(error) || attempt >= readAttempts) throw error;
      process.stderr.write(
        `官网升级资源${stage}暂时失败（第 ${attempt}/${readAttempts} 次）：${error.message}\n`
        + `${retryDelayMilliseconds / 1000} 秒后重试...\n`,
      );
      await new Promise(resolvePromise => setTimeout(resolvePromise, retryDelayMilliseconds));
    }
  }
  throw lastError;
}

async function readOptional(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function publishResourceBatch(changes, token) {
  if (!token) {
    await publishResourcesViaConfiguredMcp(changes, { startDirectory: outputDirectory });
    return;
  }
  const response = await fetch(publishEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      // Retain the legacy header for older ApiEngine gateways while making the
      // authenticated ASP.NET identity available to V8.CurrentUser.
      Token: token,
      OsClient: 'iTdos',
      apiengine: '1',
    },
    body: JSON.stringify({
      Action: 'PublishBatch',
      Resources: changes.map(item => ({
        Name: item.name,
        Content: item.content,
        ExpectedRemoteSha256: item.expectedRemoteSha256,
      })),
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`发布官网升级资源 HTTP ${response.status}`);
  const payload = await response.json();
  if (payload?.Code !== 1) {
    throw new Error(`发布官网升级资源失败：${payload?.Msg || '未知错误'}`);
  }
}

async function publishResources(changes) {
  const token = String(process.env.MICROI_UPGRADE_RESOURCE_TOKEN || '').trim();
  if (!token) {
    process.stdout.write('未设置 MICROI_UPGRADE_RESOURCE_TOKEN，使用已配置并登录的 microi_itdos MCP 安全发布...\n');
  }
  const batches = planOfficialResourcePublishBatches(changes);
  try {
    for (let index = 0; index < batches.length; index += 1) {
      const batch = batches[index];
      const isControlPlaneBootstrap = batches.length > 1 && index === 0;
      if (isControlPlaneBootstrap) {
        process.stdout.write(
          'official-resource-api.js\t先发布独立控制面并强回读，再由新版控制面验证剩余资源\n',
        );
      }
      await publishResourceBatch(batch, token);
      if (isControlPlaneBootstrap) {
        const expected = batch[0].content;
        const activated = await downloadAllWithRetry('控制面滚动升级回读');
        if (activated.get('official-resource-api.js').content !== expected) {
          throw new Error('官网控制面独立发布后强回读不一致，已停止剩余资源发布');
        }
        process.stdout.write('official-resource-api.js\t新版控制面已激活并通过 SHA 强回读\n');
      }
    }
  } catch (error) {
    const transport = token ? '官网令牌接口' : 'microi_itdos MCP';
    throw new Error(
      `本地合并结果需要写回官网，但${transport}发布失败：${error.message}。`
      + (!token ? '请登录并正确配置官方 iTdos MCP，或设置 MICROI_UPGRADE_RESOURCE_TOKEN 后重试' : ''),
      { cause: error },
    );
  }
}

function buildPublishedApiEngineSnapshots(resources) {
  const seenKeys = new Set();
  return officialApplicationResourceNames.map(name => {
    const resource = resources.get(name);
    const packageModel = JSON.parse(resource.content);
    const engines = Array.isArray(packageModel.SysApiEngines) ? packageModel.SysApiEngines : [];
    const policies = packageModel?.ResourcePolicies?.ApiEngines || {};
    let managedCount = 0;
    let createIfMissingCount = 0;
    const apiEngineKeys = engines.map(engine => {
      const key = String(engine?.ApiEngineKey || '').trim();
      const normalized = key.toLowerCase();
      const policy = policies[key]?.UpgradePolicy;
      if (!normalized || seenKeys.has(normalized)) {
        throw new Error(`官方接口投影存在跨包重复或空 Key：${key || '(空)'}`);
      }
      if (policy === 'Managed') managedCount += 1;
      else if (policy === 'CreateIfMissing') createIfMissingCount += 1;
      else throw new Error(`官方接口投影资源策略无效：${name} -> ${key}`);
      seenKeys.add(normalized);
      return key;
    });
    return {
      name,
      sha256: resource.sha256,
      managedCount,
      createIfMissingCount,
      apiEngineKeys,
      apiEngines: engines.map(engine => ({
        policy: policies[String(engine?.ApiEngineKey || '').trim()]?.UpgradePolicy,
        engine,
      })),
    };
  });
}

function assertPublishedApiEngineReconcileResult(data, snapshots) {
  const expectedKeys = snapshots.flatMap(item => item.apiEngineKeys)
    .map(key => key.toLowerCase())
    .sort();
  const actualKeys = Array.isArray(data?.ApiEngineKeys)
    ? data.ApiEngineKeys.map(key => String(key).toLowerCase()).sort()
    : [];
  const expectedManaged = snapshots.reduce((sum, item) => sum + item.managedCount, 0);
  const expectedHooks = snapshots.reduce((sum, item) => sum + item.createIfMissingCount, 0);
  if (Number(data?.PackageCount) !== snapshots.length
      || Number(data?.ManagedCount) !== expectedManaged
      || Number(data?.CreateIfMissingCount) !== expectedHooks
      || Number(data?.VerifiedApiEngineCount) !== expectedKeys.length
      || JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)
      || !/^[a-f0-9]{64}$/i.test(String(data?.ProjectionSha256 || ''))) {
    throw new Error('官网 live 接口投影回读与九个已发布应用包不一致');
  }
  return data;
}

async function reconcilePublishedApiEngines(resources) {
  const snapshots = buildPublishedApiEngineSnapshots(resources);
  const token = String(process.env.MICROI_UPGRADE_RESOURCE_TOKEN || '').trim();
  let data;
  if (!token) {
    process.stdout.write('资源发布回读完成，使用 microi_itdos MCP 发起独立第二次 live 接口投影...\n');
    const result = await reconcilePublishedApiEnginesViaConfiguredMcp(
      snapshots,
      { startDirectory: outputDirectory },
    );
    data = result;
  } else {
    const response = await fetch(publishEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        Token: token,
        OsClient: 'iTdos',
        apiengine: '1',
      },
      body: JSON.stringify({
        Action: 'ReconcilePublishedApiEngines',
        Resources: snapshots.map(item => ({
          Name: item.name,
          ExpectedSha256: item.sha256,
        })),
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) throw new Error(`官网 live 接口投影 HTTP ${response.status}`);
    const payload = await response.json();
    if (payload?.Code !== 1) {
      throw new Error(`官网 live 接口投影失败：${payload?.Msg || '未知错误'}`);
    }
    data = assertPublishedApiEngineReconcileResult(payload.Data, snapshots);
  }
  data = assertPublishedApiEngineReconcileResult(data, snapshots);
  process.stdout.write(
    `官网 live 接口投影已回读：Managed=${data.ManagedCount}，CreateIfMissing=${data.CreateIfMissingCount}，`
    + `总数=${data.VerifiedApiEngineCount}，sha256=${data.ProjectionSha256}`
    + `${data.RecoveredAfterAmbiguousTimeout ? '（524 后经 MCP 逐项回读确认事务已提交）' : ''}\n`,
  );
  return data;
}

// 只在十四项在线正文和独立 live 投影均通过后落盘；原子新建避免离线退出复用旧回执。
async function writePublicationReceipt(file, resources, projection) {
  if (!file) return;
  const candidateFile = resolve(process.env.MICROI_RELEASE_CANDIDATE || '');
  if (!process.env.MICROI_RELEASE_CANDIDATE) throw new Error('发布回执缺少原冻结候选');
  const candidateBytes = await readFile(candidateFile), candidate = JSON.parse(candidateBytes.toString('utf8'));
  const hash = value => createHash('sha256').update(value).digest('hex');
  const rows = [];
  for (const name of resourceNames) {
    const sourceSha256 = hash(await readFile(resolve(outputDirectory, name)));
    const remote = resources.get(name), verifiedSha256 = hash(remote.content);
    if (candidate.files?.['Microi.Server/OfficialApplications/Resource/' + name] !== sourceSha256
      || sourceSha256 !== verifiedSha256) throw new Error('发布回执与原冻结资源不一致：' + name);
    rows.push({name, sourceSha256, verifiedSha256, remoteSha256: remote.sha256});
  }
  await writeFile(resolve(file), JSON.stringify({schema:'microi.release.official-resources-published.v1',
    candidate:{file:candidateFile,sha256:hash(candidateBytes)},completedAt:new Date().toISOString(),
    resources:rows,projection:{PackageCount:projection.PackageCount,ManagedCount:projection.ManagedCount,
      CreateIfMissingCount:projection.CreateIfMissingCount,VerifiedApiEngineCount:projection.VerifiedApiEngineCount,
      ApiEngineKeys:projection.ApiEngineKeys,PackageHashes:projection.PackageHashes,
      ProjectionSha256:projection.ProjectionSha256}}, null, 2) + '\n', {flag:'wx',mode:0o600});
}

function printResource(name, content, direction) {
  const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');
  process.stdout.write(
    `${name}\t${Buffer.byteLength(content, 'utf8')} bytes\tsha256=${sha256}\t${direction}\n`,
  );
}

async function readCurrentReleaseVersion() {
  const configured = String(process.env.MICROI_RELEASE_VERSION || '').trim();
  if (configured) return configured;
  try {
    const clientPackage = JSON.parse(
      await readFile(resolve(outputDirectory, '../../../Microi.Client/package.json'), 'utf8'),
    );
    if (clientPackage?.version) return String(clientPackage.version);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  try {
    const upgradeProject = await readFile(resolve(outputDirectory, '../../Microi.Upgrade/Microi.Upgrade.csproj'), 'utf8');
    const versionMatch = upgradeProject.match(/<Version>([^<]+)<\/Version>/i);
    if (versionMatch) return versionMatch[1].trim();
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  return '';
}

const prepareCandidate = process.argv.includes('--prepare-candidate');
const publicationReceipt = process.argv.find(arg => arg.startsWith('--publication-receipt='))?.slice('--publication-receipt='.length);
if (publicationReceipt !== undefined && (!publicationReceipt || !process.argv.includes('--publish')
  || !process.argv.includes('--require-unchanged-candidate') || !process.env.MICROI_RELEASE_CANDIDATE
  || process.argv.some(arg => ['--prepare-candidate','--validate-only','--synchronize-local','--initialize-base',
    '--repair-base-from-remote','--restore-published-control-common-base','--bootstrap-missing'].includes(arg))
  || process.argv.some(arg => arg.startsWith('--repair-converged-replica-base=')))) {
  throw new Error('--publication-receipt 仅允许绑定原候选的在线发布及强回读');
}
const repairConvergedReplica = process.argv.find(arg=>arg.startsWith('--repair-converged-replica-base='))?.split('=').slice(1).join('=');
const restorePublishedControlBase = process.argv.includes('--restore-published-control-common-base');
if (restorePublishedControlBase && (repairConvergedReplica || process.argv.some(arg=>['--publish','--prepare-candidate','--validate-only','--synchronize-local','--initialize-base','--repair-base-from-remote','--bootstrap-missing','--require-unchanged-candidate','--allow-verified-offline'].includes(arg)))) {
  throw new Error('--restore-published-control-common-base 只允许固定控制面、在线强回读的单项共同点修复');
}
if (repairConvergedReplica && process.argv.some(arg=>['--publish','--prepare-candidate','--validate-only','--synchronize-local','--initialize-base','--repair-base-from-remote','--bootstrap-missing','--require-unchanged-candidate','--allow-verified-offline'].includes(arg))) {
  throw new Error('--repair-converged-replica-base 仅允许显式单资源、在线强回读的独立基线修复');
}
if (prepareCandidate && process.argv.some(arg => [
  '--publish', '--validate-only', '--synchronize-local', '--initialize-base',
  '--repair-base-from-remote', '--bootstrap-missing', '--require-unchanged-candidate',
].includes(arg))) {
  throw new Error('--prepare-candidate 只能读取官网并准备本地候选，不能与发布、基线写入或其它同步模式同时使用');
}

await mkdir(outputDirectory, { recursive: true });
if (process.argv.includes('--validate-only')) {
  if (process.argv.some(arg => ['--publish', '--synchronize-local', '--initialize-base', '--repair-base-from-remote', '--bootstrap-missing'].includes(arg))) {
    throw new Error('--validate-only 不能与写入或同步参数同时使用');
  }
  // 与真实发布共用全部候选契约；不请求远端、不改写资源或共同基线。
  for (const name of resourceNames) {
    const content = normalizeOfficialPackageExecutionLimits(name, await readFile(resolve(outputDirectory, name), 'utf8'));
    validateReleaseCandidate(name, content);
  }
  process.stdout.write(`Local release candidate contracts passed: ${resourceNames.length} resources; read-only.\n`);
} else if (process.argv.includes('--synchronize-local')) {
  const packagePath = resolve(outputDirectory, 'app.microi.store.json');
  const packageContent = await readFile(packagePath, 'utf8');
  const standaloneContents = new Map(await Promise.all(
    applicationStoreReplicaMappings.map(async mapping => [
      mapping.resourceName,
      await readFile(resolve(outputDirectory, mapping.resourceName), 'utf8'),
    ]),
  ));
  const synchronized = normalizeOfficialPackageExecutionLimits(
    'app.microi.store.json',
    synchronizeApplicationStoreEngines(packageContent, standaloneContents),
  );
  validateReleaseCandidate('app.microi.store.json', synchronized);
  await writeFile(packagePath, synchronized, 'utf8');
  printResource('app.microi.store.json', synchronized, '同步本地副本');
} else {
  const initializeBase = process.argv.includes('--initialize-base');
  const publish = process.argv.includes('--publish');
  const allowVerifiedOffline = process.argv.includes('--allow-verified-offline');
  const repairBaseFromRemote = process.argv.includes('--repair-base-from-remote');
  const bootstrapMissing = process.argv.includes('--bootstrap-missing');
  const requireUnchangedCandidate = process.argv.includes('--require-unchanged-candidate');
  if (repairBaseFromRemote && (initializeBase || publish || allowVerifiedOffline)) {
    throw new Error('--repair-base-from-remote 不能与 --initialize-base、--publish 或 --allow-verified-offline 同时使用');
  }
  if (bootstrapMissing) {
    const bootstrapRemoteResources = await downloadAllWithRetry('初始化缺失资源');
    await mkdir(baseDirectory, { recursive: true });
    for (const name of resourceNames) {
      if (await readOptional(resolve(outputDirectory, name)) !== null) continue;
      const content = canonicalizeResource(name, bootstrapRemoteResources.get(name).content);
      validateReleaseCandidate(name, content);
      await writeFile(resolve(outputDirectory, name), content, 'utf8');
      await writeFile(resolve(baseDirectory, name), content, 'utf8');
      printResource(name, content, '从官网初始化新增资源');
    }
  }
  const localResources = new Map();
  const rawLocalResources = new Map();
  const baseResources = new Map();
  for (const name of resourceNames) {
    const rawLocalContent = await readFile(resolve(outputDirectory, name), 'utf8');
    rawLocalResources.set(name, rawLocalContent);
    // OFFICIAL_PACKAGE_RUNTIME_LIMIT_CEILING_V1：共同基线和官网可能仍保留
    // 历史 10000 递归深度。只规范化本地发布候选，让三方合并把 5000
    // 作为真实本地修正写回官网；不能同时规范化远端/基线后把漂移隐藏掉。
    const localContent = normalizeOfficialPackageExecutionLimits(name, rawLocalContent);
    validateReleaseCandidate(name, localContent);
    localResources.set(name, localContent);
    const baseContent = await readOptional(resolve(baseDirectory, name));
    if (baseContent !== null) {
      baseResources.set(name, canonicalizeResource(name, baseContent));
    }
  }
  const rawLocalStandaloneContents = new Map();
  const localStandaloneContents = new Map();
  for (const mapping of applicationStoreReplicaMappings) {
    if (mapping.publishedStandalone) {
      localStandaloneContents.set(mapping.resourceName, localResources.get(mapping.resourceName));
      continue;
    }
    const rawSource = await readFile(resolve(outputDirectory, mapping.resourceName), 'utf8');
    rawLocalStandaloneContents.set(mapping.resourceName, rawSource);
    localStandaloneContents.set(
      mapping.resourceName,
      canonicalizeResource(mapping.resourceName, rawSource),
    );
  }

  let remoteResources;
  try {
    remoteResources = await downloadAllWithRetry('读取');
  } catch (error) {
    if (!allowVerifiedOffline
      || initializeBase
      || !isTemporaryOfficialResourceFailure(error)) {
      throw error;
    }
    verifyOfflineReleaseSafety(resourceNames, localResources, baseResources);
    assertApplicationStoreEnginesSynchronized(
      localResources.get(applicationStorePackageName),
      localStandaloneContents,
    );
    process.stderr.write(
      `\n⚠ 官网升级资源接口在重试后仍暂时不可用；${resourceNames.length} 项本地资源与上次官网成功回读的共同基线完全一致。\n`
      + '  本次仅允许继续后端编译发布：未写入官网、未修改本地资源、未推进共同基线。\n'
      + `  故障原因：${error.message}\n\n`,
    );
    for (const name of resourceNames) {
      printResource(name, localResources.get(name), '已验证离线基线（未实时同步官网）');
    }
    process.exit(0);
  }

  if (restorePublishedControlBase) {
    const name='official-resource-api.js',file=resolve(baseDirectory,name),before=await readFile(file,'utf8');
    if (!baseResources.has(applicationStorePackageName)||!remoteResources.has(applicationStorePackageName))throw new Error('固定控制面共同点缺少完整发布包回执');
    const planned=planPublishedControlCommonBaseRepair({basePackage:baseResources.get(applicationStorePackageName),
      remotePackage:remoteResources.get(applicationStorePackageName).content,previousBase:before,
      local:localResources.get(name),remote:remoteResources.get(name).content});
    if(await readFile(file,'utf8')!==before
      ||canonicalizeResource(name,await readFile(resolve(outputDirectory,name),'utf8'))!==localResources.get(name)
      ||canonicalizeResource(applicationStorePackageName,await readFile(resolve(baseDirectory,applicationStorePackageName),'utf8'))!==baseResources.get(applicationStorePackageName))
      throw new Error('固定控制面共同点在官网回读后发生并发变化');
    if(planned.changed)await writeFile(file,planned.content,'utf8');
    if(await readFile(file,'utf8')!==planned.content)throw new Error('固定控制面共同点归位后强回读不一致');
    process.stdout.write(JSON.stringify({Changed:planned.changed,...planned.proof})+'\n');process.exit(0);
  }

  if (repairConvergedReplica) {
    if (!baseResources.has(applicationStorePackageName) || !baseResources.has(repairConvergedReplica)
        || !localResources.has(repairConvergedReplica) || !remoteResources.has(repairConvergedReplica))
      throw new Error('指定副本没有完整的旧基线、本地候选和官网强回读，不能修复');
    const file = resolve(baseDirectory, repairConvergedReplica);
    const before = await readFile(file, 'utf8');
    const planned = planConvergedReplicaBaseRepair({name:repairConvergedReplica,
      basePackage:baseResources.get(applicationStorePackageName),remotePackage:remoteResources.get(applicationStorePackageName).content,
      previousBase:before,local:localResources.get(repairConvergedReplica),remote:remoteResources.get(repairConvergedReplica).content});
    if (await readFile(file, 'utf8') !== before) throw new Error('指定副本基线在强回读后发生并发变化');
    if (planned.changed) await writeFile(file, planned.content, 'utf8');
    if (await readFile(file, 'utf8') !== planned.content) throw new Error('指定副本基线修复后强回读不一致');
    process.stdout.write(JSON.stringify({Mode:'ConvergedSingleReplicaBaseRepair',Changed:planned.changed,...planned.proof})+'\n');
    process.exit(0);
  }

  if (repairBaseFromRemote) {
    const remotePackageContent = remoteResources.get(applicationStorePackageName).content;
    const remotePackageModel = JSON.parse(remotePackageContent);
    const remoteEngineKeys = new Set(
      (Array.isArray(remotePackageModel.SysApiEngines) ? remotePackageModel.SysApiEngines : [])
        .map(engine => engine.ApiEngineKey),
    );
    // 共同基线修复用于处理“本地已经新增副本映射、官网尚未首次发布该引擎”的状态。
    // 只校验官网包中真实存在的副本；缺失的新映射必须留给后续三方合并按首次新增规则发布。
    const remoteReplicaMappings = applicationStoreReplicaMappings.filter(
      mapping => remoteEngineKeys.has(mapping.apiEngineKey),
    );
    const remoteStandaloneContents = new Map(
      remoteReplicaMappings.map(mapping => [
        mapping.resourceName,
        mapping.publishedStandalone
          ? remoteResources.get(mapping.resourceName).content
          : getEmbeddedEngineSource(remotePackageContent, mapping.apiEngineKey),
      ]),
    );
    assertApplicationStoreEnginesSynchronized(
      remotePackageContent,
      remoteStandaloneContents,
      remoteReplicaMappings,
    );
    await mkdir(baseDirectory, { recursive: true });
    for (const name of resourceNames) {
      const content = remoteResources.get(name).content;
      await writeFile(resolve(baseDirectory, name), content, 'utf8');
      printResource(name, content, '按官网回读修复共同基线');
    }
    process.exit(0);
  }

  if (initializeBase) {
    for (const name of resourceNames) {
      if (localResources.get(name) !== remoteResources.get(name).content) {
        throw new Error(`${name} 本地与官网尚不一致，不能初始化共同基线`);
      }
    }
    assertApplicationStoreEnginesSynchronized(
      localResources.get(applicationStorePackageName),
      localStandaloneContents,
    );
    await mkdir(baseDirectory, { recursive: true });
    for (const name of resourceNames) {
      await writeFile(resolve(baseDirectory, name), localResources.get(name), 'utf8');
      printResource(name, localResources.get(name), '建立共同基线');
    }
    process.exit(0);
  }

  // A previous publish may have written the local synchronization base before
  // the official CAS write completed. Recover only for a provable append-only
  // package lineage; otherwise selectOfficialPackageMergeBase fails closed.
  const mergeBaseResources = new Map(baseResources);
  for (const name of resourceNames) {
    if (!name.endsWith('.json') || !baseResources.has(name)) continue;
    const selectedBase = selectOfficialPackageMergeBase(
      name,
      baseResources.get(name),
      localResources.get(name),
      remoteResources.get(name).content,
    );
    mergeBaseResources.set(name, selectedBase.content);
    if (selectedBase.recoveredFromAheadBaseline) {
      process.stdout.write(
        `${name}\t检测到未完成发布留下的超前共同基线：官网 ${selectedBase.remoteVersion} → 记录基线 ${selectedBase.baseVersion} → 本地候选 ${selectedBase.localVersion}；已按完整追加历史证明恢复合并基点\n`,
      );
    }
  }

  const replicaBaseReady = mergeBaseResources.has(applicationStorePackageName)
    && publishedApplicationStoreReplicaMappings.every(mapping => mergeBaseResources.has(mapping.resourceName));
  let replicaMerge = null;
  if (replicaBaseReady) {
    replicaMerge = await mergeApplicationStoreReplicas({
      basePackageContent: mergeBaseResources.get(applicationStorePackageName),
      localPackageContent: localResources.get(applicationStorePackageName),
      remotePackageContent: remoteResources.get(applicationStorePackageName).content,
      baseStandaloneContents: mergeBaseResources,
      localStandaloneContents,
      remoteStandaloneContents: new Map(
        publishedApplicationStoreReplicaMappings.map(mapping => [
          mapping.resourceName,
          remoteResources.get(mapping.resourceName).content,
        ]),
      ),
    });
  }

  const mergedResources = new Map();
  for (const name of resourceNames) {
    if (replicaMerge && name === applicationStorePackageName) {
      mergedResources.set(name, replicaMerge.packageContent);
      continue;
    }
    const publishedReplica = publishedApplicationStoreReplicaMappings
      .find(mapping => mapping.resourceName === name);
    if (replicaMerge && publishedReplica) {
      mergedResources.set(name, replicaMerge.standaloneContents.get(name));
      continue;
    }

    const localContent = localResources.get(name);
    const remoteContent = remoteResources.get(name).content;
    const baseContent = mergeBaseResources.get(name);
    if (!baseContent) {
      if (localContent !== remoteContent) {
        throw new Error(`${name} 尚无共同基线且本地与官网不同；请先完成人工首次同步，再运行 --initialize-base`);
      }
      mergedResources.set(name, localContent);
      continue;
    }
    mergedResources.set(name, await mergeResource(name, baseContent, localContent, remoteContent));
  }
  if (!replicaMerge) {
    assertApplicationStoreEnginesSynchronized(
      mergedResources.get(applicationStorePackageName),
      localStandaloneContents,
    );
  }
  const resolvedEmbeddedStandaloneContents = new Map(
    applicationStoreReplicaMappings
      .filter(mapping => !mapping.publishedStandalone)
      .map(mapping => [
        mapping.resourceName,
        replicaMerge
          ? replicaMerge.standaloneContents.get(mapping.resourceName)
          : localStandaloneContents.get(mapping.resourceName),
      ]),
  );
  if (process.env.MICROI_UPGRADE_RESOURCE_DEBUG === '1') {
    const digest = value => createHash('sha256').update(value, 'utf8').digest('hex');
    process.stderr.write(`${JSON.stringify({
      resource: 'app.microi.store.json',
      recordedBase: digest(baseResources.get('app.microi.store.json')),
      effectiveMergeBase: digest(mergeBaseResources.get('app.microi.store.json')),
      local: digest(localResources.get('app.microi.store.json')),
      remote: digest(remoteResources.get('app.microi.store.json').content),
      mergedAfterReplicaReconcile: digest(mergedResources.get(applicationStorePackageName)),
    })}\n`);
  }

  let currentReleaseVersion;
  for (const name of resourceNames) {
    let content = normalizeOfficialPackageExecutionLimits(name, mergedResources.get(name));
    // 系统帐号包要写入商城时，在正式冻结与实际写回两次核对母版菜单，发现漂移立即保留原包。
    if (name === accountPackageFile && readViaOfficialMcp && (prepareCandidate || publish)
        && remoteResources.get(name).content !== content) {
      await verifyAccountButtonPositions(content, selection =>
        exportOfficialPackageViaConfiguredMcp(selection, { startDirectory: outputDirectory }));
    }
    if (name.endsWith('.json') && remoteResources.get(name).content !== content) {
      const packageModel = JSON.parse(content);
      const packageVersion = String(packageModel?.PackageInfo?.Version || '');
      const remoteVersion = remoteResources.get(name).appVersion;
      if (remoteVersion && compareSemanticVersions(packageVersion, remoteVersion) <= 0) {
        currentReleaseVersion ??= await readCurrentReleaseVersion();
        const selectedVersion = choosePublishablePackageVersion(
          packageVersion,
          remoteVersion,
          currentReleaseVersion,
        );
        if (!selectedVersion) {
          throw new Error(
            `${name} 内容需要写回官网，但无法根据包版本 ${packageVersion || '(空)'}、当前发布版本 ${currentReleaseVersion || '(未找到)'} 和官网版本 ${remoteVersion} 生成更高的语义版本`,
          );
        }
        // 包内容需要越过官网当前版本时，版本号、结构化日志和历史记录必须
        // 作为一个整体推进，避免生成无法通过自身发布门禁的半成品资源。
        advanceOfficialPackageVersion(packageModel.PackageInfo, selectedVersion);
        content = canonicalizeResource(name, JSON.stringify(packageModel));
        process.stdout.write(`${name}\tPackageInfo.Version 自动提升为 ${selectedVersion}\n`);
      }
    }
    mergedResources.set(name, content);
  }

  // 发布门禁后的三方合并只能发布已经验收的正文。先检查全部资源，再执行任何
  // 本地写入或官网写入；远端新提交、版本自动提升和副本合并均要求重新验收。
  if (requireUnchangedCandidate) {
    const changed = resourceNames.filter(name =>
      rawLocalResources.get(name) !== canonicalizeResource(name, mergedResources.get(name)));
    for (const [name, resolvedSource] of resolvedEmbeddedStandaloneContents) {
      if (canonicalizeResource(name, rawLocalStandaloneContents.get(name)) !== resolvedSource) changed.push(name);
    }
    if (changed.length) throw new Error(
      `官方资源候选已变化，未写入本地或官网。请先运行不带 --publish 的资源同步，重新加载并通过 Full 门禁：${changed.join('、')}`);
  }
  const remoteChanges = [];
  for (const name of resourceNames) {
    const content = canonicalizeResource(name, mergedResources.get(name));
    validateReleaseCandidate(name, content);
    mergedResources.set(name, content);
    if (rawLocalResources.get(name) !== content) {
      await writeFile(resolve(outputDirectory, name), content, 'utf8');
    }
    // live 投影会按原始字节摘要比较商城包内嵌控制面与独立接口。即使只有
    // CRLF 或尾部空行漂移，三方合并的规范化正文相同，也必须把独立接口
    // 重写为同一份规范字节，避免包发布成功后第二阶段投影永久失败。
    const exactPublishedReplicaDrift = publishedApplicationStoreReplicaNames.has(name)
      && hasExactResourceContentDrift(content, remoteResources.get(name).sha256);
    if (remoteResources.get(name).content !== content || exactPublishedReplicaDrift) {
      remoteChanges.push({
        name,
        content,
        expectedRemoteSha256: remoteResources.get(name).sha256,
      });
    }
  }
  for (const [name, resolvedSource] of resolvedEmbeddedStandaloneContents) {
    if (canonicalizeResource(name, rawLocalStandaloneContents.get(name)) !== resolvedSource) {
      await writeFile(resolve(outputDirectory, name), resolvedSource, 'utf8');
    }
  }

  // 自动升版和副本合并必须先于冻结测试；准备阶段不发布、不投影，也不推进
  // 共同基线。测试后仍由 --publish --require-unchanged-candidate 复核远端漂移。
  if (prepareCandidate) {
    // 三方合并可能改变表单元数据、物理列和商城入口；恢复资源必须消费刚写完的
    // 最终包，而不是之前共享微服务构建时的旧投影。沿用唯一原生生成器，不改基线。
    await execFileAsync(process.execPath, [resolve(outputDirectory, 'build-bootstrap-package.mjs')], {
      cwd: resolve(outputDirectory, '../../..'), encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024, timeout: 60_000, windowsHide: true,
    });
    for (const name of resourceNames) {
      printResource(name, mergedResources.get(name), '本地候选已准备（未写入官网、未推进共同基线）');
    }
    process.stdout.write(`Prepared release candidate: ${resourceNames.length} resources; remote writes=0; synchronization baseline unchanged.\n`);
    process.exit(0);
  }

  let publishedProjection;
  if (publish) {
    const changedPlatformServicePackages = [
      'app.microi.form-engine.json',
      'app.microi.saas-engine.json',
      'app.microi.store.json',
      'app.microi.message-notification.json',
      'app.microi.sys-log.json',
    ].filter(name => hasPlatformServiceBundleChanged(
      name,
      remoteResources.get(name).content,
      mergedResources.get(name),
    ));
    if (changedPlatformServicePackages.length) {
      await verifyPlatformServiceReleaseSource();
    } else {
      process.stdout.write(
        'microi-platform-service\t共享运行包与官网内容一致，本次仅发布其它资源，跳过唯一源码干净度校验\n',
      );
    }
  }

  if (remoteChanges.length && !publish) {
    throw new Error(
      `已完成三方合并，但有 ${remoteChanges.length} 个资源需要写回官网（${remoteChanges.map(item => item.name).join('、')}）；请检查本地差异后使用 --publish`,
    );
  }
  if (remoteChanges.length) await publishResources(remoteChanges);

  const verifiedRemote = await downloadAllWithRetry('发布后回读');
  for (const name of resourceNames) {
    if (verifiedRemote.get(name).content !== mergedResources.get(name)) {
      throw new Error(`${name} 发布后回读与合并结果不一致，未推进共同基线，且未执行 live 接口投影`);
    }
    if (publishedApplicationStoreReplicaNames.has(name)
        && hasExactResourceContentDrift(mergedResources.get(name), verifiedRemote.get(name).sha256)) {
      throw new Error(`${name} 发布后原始字节摘要仍与商城包内嵌副本不一致，未推进共同基线，且未执行 live 接口投影`);
    }
  }
  if (publish) {
    // 即使本次 remoteChanges=0 也必须执行：新版控制面首次发布时，
    // 正在运行的旧脚本只能写入新源码，只有资源回读后的第二次调用才会运行投影逻辑。
    publishedProjection = await reconcilePublishedApiEngines(verifiedRemote);
  }
  await mkdir(baseDirectory, { recursive: true });
  for (const name of resourceNames) {
    const content = mergedResources.get(name);
    // 所有正文已完成远端回读；相同基线无需再次写盘，避免重复同步争用 Windows 文件句柄。
    const basePath = resolve(baseDirectory, name);
    if (await readOptional(basePath) !== content) await writeFile(basePath, content, 'utf8');
    const localChanged = localResources.get(name) !== content;
    const remoteChanged = remoteResources.get(name).content !== content;
    const direction = localChanged && remoteChanged
      ? '双向合并并已回读'
      : localChanged
        ? '官网→本地并已回读'
        : remoteChanged
          ? '本地→官网并已回读'
          : '两端一致';
    printResource(name, content, direction);
  }
  for (const [name, resolvedSource] of resolvedEmbeddedStandaloneContents) {
    printResource(name, resolvedSource, '本地独立文件与官网商城包内嵌副本一致');
  }
  if (publish) await writePublicationReceipt(publicationReceipt, verifiedRemote, publishedProjection);
}
