import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import descriptor, { policyFields } from './file-resource-manifest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const enginePath = path.join(here, 'engines/mci-file-resource-manager.js');
const code = fs.readFileSync(enginePath, 'utf8');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
assert.equal(descriptor.ownerAppId, 'app.microi.sys-log');
assert.equal(descriptor.runtimeRoutingEnabled, false);
assert.equal(descriptor.trustedCollectorsEnabled, false);
assert.equal(descriptor.replicaWorkersEnabled, false);

// Standard MCP Manifest. It deliberately contains no Sys_Config table/seed:
// the existing current-tenant values and field identities are read-only preconditions.
export const manifest = {
  name: '系统日志/监控：热点公开资源目录与可信运行入口',
  tables: descriptor.tables.map((table, i) => ({
    name: table.name, description: table.description, readPrimary: 1, v8Limit: false,
    tabs: [{ Id: 'metadata', Name: '目录与证据', Sort: 10 }],
    formBanner: {
      enabled: true,
      titleField: table.name === 'mci_file_offload_state' ? 'StateKey' : table.name === 'mci_file_resource' ? 'Name' : 'ResourceId',
      subtitleField: table.name === 'mci_file_offload_state' ? 'Owner' : table.name === 'mci_file_resource' ? 'ObjectKey' : table.name === 'mci_file_traffic_window' ? 'DataSource' : 'TargetObjectKey',
      imageField: '', backgroundField: '', icon: 'fas fa-file-shield', metrics: [],
      tagFields: table.name === 'mci_file_offload_state' ? [] : [{ Field: table.name === 'mci_file_resource' ? 'AuthorityState' : table.name === 'mci_file_traffic_window' ? 'EvidenceState' : 'State' }],
    },
    fields: table.fields.map((field, index) => ({
      ...field, tab: 'metadata', sort: (index + 1) * 10,
      visible: 1, appVisible: 1, tableWidth: field.name.endsWith('Utc') ? 160 : 180,
      readonly: 1,
    })),
    indexes: table.indexes.map(index => ({ ...index, unique: index.unique === true,
      purpose: '当前租户资源协议的有序物理索引；必须在生成后按列顺序与唯一性回读。' })),
  })),
  engines: descriptor.engines.map(engine => ({
    apiEngineKey: engine.key, apiName: engine.name,
    category: '系统日志/监控', apiAddress: '/apiengine/' + engine.key,
    v8Limit: false, allowAnonymous: engine.allowAnonymous, responseType: engine.responseType || 'JSON',
    code: fs.readFileSync(path.join(here, 'engines', engine.key + '.js'), 'utf8'),
  })),
  roles: [], modules: [], permissions: [], events: [], dataSources: [], pages: [],
  printTemplates: [], workflows: [], jobs: [],
};

export const contract = {
  protocol: descriptor.protocol,
  stage: 'LocalCandidateOnly',
  ownerAppId: descriptor.ownerAppId,
  officialMasterTarget: { profile: 'microi_itdos_api_microi_net', apiBase: 'https://api.microi.net', osClient: 'iTdos' },
  publicRoutingEnabled: false, trustedCollectorsEnabled: false, replicaWorkersEnabled: false,
  currentTenantOnly: true, allowCrossTenantRegistration: false,
  allowPrivateSources: false, seedResources: false, copiedObjectCount: 0,
  policyFieldNames: policyFields.map(field => field.name),
  genericPackageDefaults: { FileServerBakThresholdGiB: null, FileServerBakWindowHours: 24, FileServerBakSizeMiB: null },
  currentTenantRequestedPolicy: { Tenant: 'iTdos', FileServerBakThresholdGiB: 1, FileServerBakWindowHours: 24, FileServerBakSizeMiB: 100 },
  configurationIsPreexisting: true, configurationIsWrittenByThisManifest: false,
  packageOwners: {
    catalogAndManager: 'app.microi.sys-log',
    systemConfiguration: ['app.microi.sys-config', 'app.microi.saas-engine'],
  },
  resourcePolicies: { ApiEngines: Object.fromEntries(descriptor.engines.map(engine => [engine.key, { Ownership: 'Application', UpgradePolicy: 'Managed' }])) },
  nativeCapabilityProbeRequired: true,
  minimumNativeServerVersion: descriptor.minimumNativeServerVersion,
  historicalPublicObjectAction: descriptor.historicalPublicObjectAction,
  publicObjectVerifiedByteProof: descriptor.publicObjectVerifiedByteProof,
  nativeRuntimeProtocol: descriptor.nativeRuntimeProtocol,
  publicAliasUrlProtocol: descriptor.publicAliasUrlProtocol,
  publicAliasDiscoveryIsAuthority: descriptor.publicAliasDiscoveryIsAuthority,
  schedulerRegistration: { JobName: 'microiPublicResourceOffloadScheduler', ApiEngineKey: 'mci-file-resource-scheduler',
    JobType: '1', CronExpression: '0 * * * * ?', ownerOnly: true, automaticChildTenantInstallation: false,
    preserveExistingPauseOrDeletion: true },
  sourceHashes: {
    descriptor: sha(fs.readFileSync(path.join(here, 'file-resource-manifest.mjs'))),
    manager: sha(code),
    engines: Object.fromEntries(manifest.engines.map(engine => [engine.apiEngineKey, sha(engine.code)])),
  },
  counts: {
    tables: manifest.tables.length,
    fields: manifest.tables.reduce((n, table) => n + table.fields.length, 0),
    indexes: manifest.tables.reduce((n, table) => n + table.indexes.length, 0),
    engines: manifest.engines.length,
  },
  securityLimitations: [
    'Readonly is a UI property, not a generic FormEngine write restriction.',
    'No role or module grant is installed. Ordinary unauthorized users remain denied.',
    'Generic CRUD of metadata projections cannot authorize routing; the exact native state table is platform-administrator-only even after ordinary role grants.',
    'Trusted platform administrators and trusted server/V8 SQL maintenance remain the existing authority boundary; signing does not defend against authorized database rollback.',
    'Form events alone are insufficient because _RunV8Event can skip them.',
    'Metadata Evaluate remains conservative; native runtime actions and signed receipts govern actual routing.',
    'Generic public objects require current OSS public ACL and native source identity. No private resources are automatically exposed.',
  ],
  activationBlockers: [
    'Install and read back mci_file_offload_state on the owning primary database and unique Owner/StateKey before switching backend; missing/unavailable durable state is fail closed.',
    'Deploy and read back GenericPublicResourceRoutes/1 and PublicResourceOffloadScheduler/1 on every serving backend.',
    'Read back SaaS backup binding and trustworthy current byte observations; unseen paths remain unknown.',
    'Register the fixed job only in the owning main storage tenant; preserve existing operator pause/delete intent.',
    'Verify native copies, permissions and actual supported consumers, then compare real request and full-day bills.',
  ],
  installMeaning: 'Primary signed-state storage schema, metadata projections and Managed native wrappers. Installation alone does not configure credentials, register child-tenant jobs or prove active routing.',
  officialMasterRule: 'Maintain selected master metadata; do not invoke an app import/install engine on the official publishing source, including ValidateOnly.',
  publishedPackageVersionChanged: false,
};

export function buildMaterials() {
  const out = path.join(here, 'file-resource-install');
  fs.mkdirSync(out, { recursive: true });
  const manifestText = JSON.stringify(manifest, null, 2) + '\n';
  const contractText = JSON.stringify({ ...contract, manifestFileSha256: sha(manifestText) }, null, 2) + '\n';
  fs.writeFileSync(path.join(out, 'manifest.json'), manifestText, 'utf8');
  fs.writeFileSync(path.join(out, 'installation-contract.json'), contractText, 'utf8');
  return { out, ...contract.counts, manifestFileSha256: sha(manifestText), remoteWrites: 0 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(buildMaterials(), null, 2));
}
