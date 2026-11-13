import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { advanceOfficialPackageVersion, validateOfficialPackageChangeLog } from './resource-sync-core.mjs';
import { officialPackageChangeLogDefinitions } from './configure-official-package-changelogs.mjs';

// 只准备归属商城的下一候选；精确历史快照和共同基线只能由正式发布链推进。
const directory = dirname(fileURLToPath(import.meta.url));
const file = resolve(directory, 'app.microi.store.json');
const packageModel = JSON.parse(await readFile(file, 'utf8'));
const info = packageModel.PackageInfo;
const previous = 'v8.9.12', target = 'v8.9.13', engine = 'v3.1.7';
if (![previous, target].includes(info.Version)) throw new Error('Unexpected marketplace version; preserve newer delivery');
const importer = (packageModel.SysApiEngines || []).find(row => row.ApiEngineKey === 'import-microi-store-package');
if (importer?.Version !== engine || !importer.ApiV8Code.includes('BOUND_MICROSERVICE_LEGACY_URL_OWNER_V1')) {
  throw new Error('Synchronize the tested importer into the marketplace package first');
}
for (const field of ['RequiredPlatformCapabilities', 'Capabilities']) {
  const prior = info[field] || [];
  let replaced = false;
  info[field] = prior.flatMap(value => {
    if (!String(value).startsWith('ApiEngine:import-microi-store-package@')) return [value];
    if (replaced) return [];
    replaced = true;
    return ['ApiEngine:import-microi-store-package@' + engine];
  });
  if (!replaced) info[field].push('ApiEngine:import-microi-store-package@' + engine);
  if (!info[field].includes('Installer:BoundMicroServiceLegacyUrlOwnerV1')) {
    info[field].push('Installer:BoundMicroServiceLegacyUrlOwnerV1');
  }
}
const { title, content } = officialPackageChangeLogDefinitions['app.microi.store.json'];
if (info.Version === previous) {
  info.ChangeLog = { ...info.ChangeLog, Title: title, ChangeType: 'Fix', Content: content };
  advanceOfficialPackageVersion(info, target);
} else if (info.ChangeLog?.Version !== target || info.ChangeLog?.Title !== title || info.ChangeLog?.Content !== content) {
  throw new Error('Existing target delivery has different changelog metadata');
}
const output = JSON.stringify(packageModel, null, 2) + '\n';
validateOfficialPackageChangeLog('app.microi.store.json', output);
await writeFile(file, output, 'utf8');
console.log(JSON.stringify({ Package: 'app.microi.store.json', Version: info.Version, Importer: importer.Version }));
