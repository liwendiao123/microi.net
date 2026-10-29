import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Single-file SDKs retain their delivery contract; only this generated router block is synchronized.
const args = process.argv.slice(2), write = args.includes('--write');
function option(name, fallback) { const at = args.indexOf(name); return at < 0 ? fallback : args[at + 1] || (() => { throw Error('Missing ' + name); })(); }
const root = path.resolve(option('--root', path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')));
const routerPath = path.resolve(option('--router', path.join(root, 'Microi.Client/src/utils/public-resource-router.mjs')));
const bytes = fs.readFileSync(routerPath), router = bytes.toString('utf8');
if (/^import\s/m.test(router) || /^export (?!function )/m.test(router)) throw Error('RouterModuleShapeChanged');
const sha = crypto.createHash('sha256').update(bytes).digest('hex');
const generated = '// BEGIN GENERATED PUBLIC RESOURCE ROUTER; source SHA256 ' + sha + '\n'
  + 'const createSdkPublicResourceClient = (() => {\n' + router.replace(/^export function /gm, 'function ')
  + '\nreturn createPublicResourceClient;\n})();\n// END GENERATED PUBLIC RESOURCE ROUTER';
const marker = /\/\/ BEGIN GENERATED PUBLIC RESOURCE ROUTER; source SHA256 [a-f0-9]{64}\r?\n[\s\S]*?\/\/ END GENERATED PUBLIC RESOURCE ROUTER/g;
const paths = ['microi.skills/microi.v8.js', 'microi.uniapp/src/utils/microi.v8.js', 'Microi.Server/OfficialApplications/PlatformService/src/utils/microi.v8.js'];
const pending = paths.map(relative => {
  const full = path.join(root, relative), text = fs.readFileSync(full, 'utf8');
  const blocks = [...text.matchAll(marker)]; if (blocks.length !== 1) throw Error('ExpectedSingleRouterBlock:' + relative);
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const block = generated.replace(/\r?\n/g, nl);
  return { path: relative, full, text, next: text.replace(marker, () => block) };
});
const changed = pending.filter(item => item.text !== item.next);
if (!write && changed.length) throw Error('SdkRouterOutOfDate:' + changed.map(item => item.path).join(','));
if (write) for (const item of changed) fs.writeFileSync(item.full, item.next);
console.log(JSON.stringify({ mode: write ? 'write' : 'check', routerSha256: sha, sdkCount: paths.length, changed: changed.map(item => item.path) }));
