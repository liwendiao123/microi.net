import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('compiled MCP loads in native Node ESM and discovers its JSON-backed component catalog', () => {
  // 使用真正的独立 Node 进程，不让 tsx/bundler 替源码补 JSON 导入属性。此处不启动连接或业务请求。
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import './dist/server.js';
    import { formComponentCatalog } from './dist/form-generation-quality.js';
    import { buildDefaultModulePresentation } from './dist/advanced-tools.js';
    assert.equal(formComponentCatalog().components.length, 44);
    assert.equal(formComponentCatalog('DateTime').components[0].component, 'DateTime');
    const view = buildDefaultModulePresentation('组织', [{Name:'Name',Label:'组织名称'}, {Name:'Code',Label:'组织编号'}]);
    assert.equal(view.Views[0].Layout.List.Columns[0].Lines[0].Name, 'Code');
    console.log('native-esm-ok');
  `], { cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8', timeout: 20_000, windowsHide: true });
  assert.equal(child.error, undefined, child.error?.message);
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout.trim(), 'native-esm-ok');
});
