import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const resourceDir = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(resourceDir, '..', '..', '..');
const clientRoot = path.join(workspaceRoot, 'Microi.Client', 'src');
const uniAppRoot = path.join(workspaceRoot, 'microi.uniapp', 'src');
const packageNames = [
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
const packages = packageNames.map(name => JSON.parse(
  fs.readFileSync(path.join(resourceDir, name), 'utf8'),
));
const engines = packages.flatMap(packageModel => packageModel.SysApiEngines || []);
const keys = new Set(engines.map(engine => String(engine.ApiEngineKey || '').toLowerCase()));
const addresses = new Set(engines.map(engine => String(engine.ApiAddress || '').toLowerCase()));

function sourceFiles(root) {
  const result = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (['.git', 'dist', 'node_modules'].includes(entry.name)) continue;
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) result.push(...sourceFiles(fullPath));
    else if (/\.(?:vue|[cm]?[jt]sx?)$/i.test(entry.name)) result.push(fullPath);
  }
  return result;
}

const serviceRecordPage = path.join(clientRoot, 'views/custom/xjy/ServiceRecord.vue');
const serviceRecordRoute = '/apiengine/service_record_manage';

test('service record editing uses the same customer-owned engine on PC and mobile without adding it to platform packages', () => {
  const mobile = fs.readFileSync(path.join(uniAppRoot, 'pages/native/service-record.vue'), 'utf8');
  const desktop = fs.readFileSync(serviceRecordPage, 'utf8');
  assert.ok(desktop.includes(serviceRecordRoute));
  assert.match(mobile, /V8\.ApiEngine\.Run\(['"]service_record_manage['"]/);
  assert.equal(addresses.has(serviceRecordRoute), false);
  assert.equal(keys.has('service_record_manage'), false);
});

test('all relative ApiEngine routes used by the official PC client are delivered by the ten embedded packages', () => {
  const missing = [];
  for (const filePath of sourceFiles(clientRoot)) {
    // Absolute third-party/official-source examples are not served by the current
    // tenant and therefore must not be mistaken for local runtime dependencies.
    const source = fs.readFileSync(filePath, 'utf8')
      .replace(/https?:\/\/[^"'\`\s)]+/gi, '');
    for (const match of source.matchAll(/\/apiengine\/[A-Za-z0-9._-]+/g)) {
      const address = match[0].replace(/--OsClient--.*$/i, '').toLowerCase();
      if (filePath === serviceRecordPage && match[0] === serviceRecordRoute) continue;
      if (!addresses.has(address)) {
        missing.push(`${path.relative(workspaceRoot, filePath)} -> ${match[0]}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('all platform runtime ApiEngine routes used by the official UniApp are delivered by the same ten-package closure', () => {
  const missing = [];
  for (const filePath of sourceFiles(uniAppRoot)) {
    const source = fs.readFileSync(filePath, 'utf8')
      .replace(/https?:\/\/[^"'\`\s)]+/gi, '');
    for (const match of source.matchAll(/\/apiengine\/([A-Za-z0-9._-]+)/g)) {
      const key = match[1].toLowerCase();
      if (!key.startsWith('platform-')
          && !key.startsWith('platform_')
          && key !== 'microi-init') continue;
      if (!keys.has(key)) {
        missing.push(`${path.relative(workspaceRoot, filePath)} -> ${match[0]}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('all literal official-package ApiEngine dependencies are inside the same ten-package closure', () => {
  const missing = [];
  for (const packageModel of packages) {
    const appName = packageModel.PackageInfo?.Name || 'unknown';
    for (const engine of packageModel.SysApiEngines || []) {
      const code = String(engine.ApiV8Code || '');
      // Only a complete literal first argument is a static dependency;
      // expressions such as 'mci-cdn-' + action are checked by their owner tests.
      for (const match of code.matchAll(/V8\.ApiEngine\.Run\(\s*['"]([^'"]+)['"]\s*(?=[,)])/g)) {
        const dependency = match[1].split('@')[0].trim().toLowerCase();
        const optionalAnalysisCatalog = engine.ApiEngineKey === 'mci_ai_data_assistant'
          && dependency === 'platform-business-model'
          && /async function authorizedAnalysisMetrics\(domains\) \{[\s\S]*?try \{[\s\S]*?Run\('platform-business-model', \{ Action: 'AnalysisCatalog' \}\);[\s\S]*?Number\(result\.Code\) !== 1[\s\S]*?return \[\];[\s\S]*?\} catch \(ignore\) \{\s*return \[\];/.test(code);
        // 邮箱为独立应用。仅允许本人的只读列表和概览，缺失或权限错误必须有明确降级结果。
        const optionalMail = engine.ApiEngineKey === 'mci_ai_data_assistant' && dependency === 'mci-email'
          && /^\s*\{\s*Action: '(Overview|Messages)'/.test(code.slice(match.index + match[0].length + 1))
          && code.includes("AnalysisState: 'unavailable'") && code.includes('catch (error) { return unavailable; }');
        if (!keys.has(dependency) && !optionalAnalysisCatalog && !optionalMail) {
          missing.push(`${appName}:${engine.ApiEngineKey} -> ${match[1]}`);
        }
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('every ApiEngine target in the removed-controller ownership catalog is package-delivered', () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(
    workspaceRoot,
    'Microi.Server',
    'Microi.net.Api',
    'api-ownership-catalog.json',
  ), 'utf8'));
  const missing = Object.entries(catalog.MigratedControllers || {})
    .filter(([, entry]) => String(entry?.Target || '').startsWith('ApiEngine:'))
    .map(([controller, entry]) => ({
      controller,
      key: String(entry.Target).substring('ApiEngine:'.length),
    }))
    .filter(item => !keys.has(item.key.toLowerCase()));
  assert.deepEqual(missing, []);
});

test('the incident routes and their customization hooks are immutable package contracts', () => {
  for (const key of [
    'platform-sys-config',
    'platform-sys-menu',
    'platform-current-user',
    'platform-service-health',
    'platform-private-file-url',
    'platform-sys-dept',
    'platform-online-terminal',
    'platform-cache-manager',
    'mci-module-presentation-stats',
    'mci-system-observability-query',
    'mci-system-observability-action',
    'platform-data-source-run',
    'platform-module-data',
    'platform-ocr-recognize',
    'platform-office-export-word-by-template',
    'platform-translate-runtime',
    'platform-user-behavior-signal',
    'get-microi-store-legacy-route',
    'wechat_send_tpl_msg',
  ]) {
    assert.ok(keys.has(key), key);
  }
  assert.ok(addresses.has('/apiengine/get-microi-store'));
  for (const key of [
    'platform-online-terminal',
    'platform-cache-manager',
    'mci-system-observability-query',
    'mci-system-observability-action',
    'platform-data-source-run',
    'platform-module-data',
    'platform-ocr-recognize',
    'platform-office-export-word-by-template',
    'platform-translate-runtime',
    'platform-user-behavior-signal',
  ]) {
    const engine = engines.find(item => item.ApiEngineKey === key);
    assert.match(String(engine.ApiV8Code), /platform-runtime-custom-hook/);
  }
  assert.match(
    String(engines.find(item => item.ApiEngineKey === 'platform-sys-menu').ApiV8Code),
    /platform-marketplace-source-hook/,
  );
  assert.match(
    String(engines.find(item => item.ApiEngineKey === 'wechat_send_tpl_msg').ApiV8Code),
    /platform-message-notification-custom-hook/,
  );
});
