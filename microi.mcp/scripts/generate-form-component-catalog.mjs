import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const requireClient = createRequire(path.join(root, 'Microi.Client/package.json'));
const { parse: parseSfc } = requireClient('@vue/compiler-sfc');
const { parse: parseTemplate } = requireClient('@vue/compiler-dom');
const directory = 'Microi.Client/src/views/form-engine/diy-field-component';
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
// Git/Windows 可能转换 LF/CRLF；配置目录的来源指纹按 UTF-8/LF 归一化，避免跨系统检出误报漂移。
const sha = value => createHash('sha256').update(value.replace(/\r\n/g, '\n')).digest('hex');
const controls = JSON.parse(read(`${directory}/diy-component-list.json`));
const aliases = { Text: 'input', Guid: 'input', NumberText: 'input-number', MultipleSelect: 'select', MapArea: 'map', CollapseGroup: 'collapse-group', CodeEditor: 'code-editor', SelectTree: 'select-tree' };
const inputs = new Map();
function source(name) {
  if (!inputs.has(name)) inputs.set(name, read(name));
  return inputs.get(name);
}

// 只读取字面量，不执行前端源码；动态值保留在源码索引中，不能伪装成已解析默认值。
function literal(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) return -literal(node.operand);
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal);
  if (ts.isObjectLiteralExpression(node)) return Object.fromEntries(node.properties
    .filter(ts.isPropertyAssignment).map(p => [p.name.text, literal(p.initializer)]));
  return undefined;
}
const commonPath = 'Microi.Client/src/utils/diy.common.js';
const common = ts.createSourceFile(commonPath, source(commonPath), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
let defaults;
function findDefaults(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(common) === 'defaultConfig' && node.initializer && ts.isObjectLiteralExpression(node.initializer)) defaults = literal(node.initializer);
  ts.forEachChild(node, findDefaults);
}
findDefaults(common);
if (!defaults) throw new Error('找不到前端 defaultConfig，停止生成，不能以空目录替代配置。');
function flatten(value, prefix = '', result = []) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      const next = prefix ? `${prefix}.${key}` : key;
      result.push(next);
      flatten(child, next, result);
    }
  }
  return result;
}

function componentSources(entry) {
  const files = new Set();
  function visit(name) {
    if (files.has(name)) return;
    files.add(name);
    const text = source(name);
    if (!name.startsWith(directory + '/')) return;
    for (const match of text.matchAll(/(?:from\s*|import\s*)["'](\.[^"']+)["']/g)) {
      let dependency = path.posix.normalize(path.posix.join(path.posix.dirname(name), match[1]));
      if (!path.posix.extname(dependency)) dependency += '.js';
      if (dependency.startsWith(directory + '/') && fs.existsSync(path.join(root, dependency))) visit(dependency);
    }
    // 两个运行时归一化器通过动态键/别名读取配置，须与控件一起纳入可追溯来源。
    for (const match of text.matchAll(/from\s*["']@\/utils\/(file-role-permission|form-switch-value)(?:\.js)?["']/g)) visit(`Microi.Client/src/utils/${match[1]}.js`);
  }
  visit(entry);
  return [...files].sort();
}

function designerSettings(text, component, file) {
  if (!file.endsWith('.vue')) return [];
  const template = parseSfc(text).descriptor.template?.content;
  if (!template) return [];
  const settings = [];
  const attr = (node, name) => node.props?.find(p => p.type === 6 && p.name === name)?.value?.content;
  const content = node => (node.children || []).map(child => child.content || content(child)).join('').trim();
  function visit(node, label = '') {
    if (node.type === 1) {
      // 共享弹窗包含多个互斥分支，只把目标控件分支暴露给 AI。
      const condition = node.props.find(p => p.type === 7 && ['if', 'else-if'].includes(p.name))?.exp?.content;
      const owner = condition?.match(/component\s*===?\s*['"]([^'"]+)['"]/)?.[1];
      if (owner && owner !== component) return;
      if (node.tag === 'el-form-item') label = attr(node, 'label') || label;
      const binding = node.props.find(p => p.type === 7 && (p.name === 'model' || (p.name === 'bind' && p.arg?.content === 'model-value')))?.exp?.content;
      if (binding && /^(?:configForm|config|form|field\.Config)\b/.test(binding)) {
        const choices = [];
        const options = current => {
          if (current.type === 1 && ['el-option', 'el-radio', 'el-radio-button'].includes(current.tag)) {
            const value = attr(current, 'value');
            if (value !== undefined) choices.push({ value, label: attr(current, 'label') || content(current) });
          }
          (current.children || []).forEach(options);
        };
        options(node);
        const bounds = {};
        for (const name of ['min', 'max', 'step']) {
          const bound = node.props.find(p => p.type === 7 && p.name === 'bind' && p.arg?.content === name)?.exp?.content;
          if (bound !== undefined && Number.isFinite(Number(bound))) bounds[name] = Number(bound);
        }
        settings.push({ binding, label, editor: node.tag, ...bounds, ...(choices.length ? { choices } : {}), source: file });
      }
    }
    (node.children || []).forEach(child => visit(child, label));
  }
  visit(parseTemplate(template));
  return settings;
}

// 记录实际持久化路径与设计器绑定；后者单独标注，不把 configForm 的临时键当成 Config。
const entries = controls.map(control => {
  const entry = `${directory}/diy-${aliases[control.Control] || control.Control.toLowerCase()}.vue`;
  const files = componentSources(entry);
  const paths = new Set();
  const designerBindings = new Set();
  const settings = [];
  for (const file of files) {
    const text = source(file);
    settings.push(...designerSettings(text, control.Control, file));
    for (const match of text.matchAll(/\b(?:field|Field)\??\.(?:value\??\.)?Config((?:\??\.[A-Za-z_$][\w$]*)+)/g)) paths.add(match[1].replaceAll('?', '').slice(1).replace(/\.length$/, ''));
    const descriptor = file.endsWith('.vue') ? parseSfc(text).descriptor : undefined;
    const script = descriptor ? (descriptor.script?.content || descriptor.scriptSetup?.content || '') : text;
    const tree = ts.createSourceFile(file, script, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const shapes = new Map();
    const collectShapes = node => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isObjectLiteralExpression(node.right)) shapes.set(node.left.getText(tree), node.right);
      ts.forEachChild(node, collectShapes);
    };
    collectShapes(tree);
    const configPath = node => {
      const name = node.getText(tree).replaceAll('?.', '.');
      return name.match(/(?:^|\.)field\.Config(?:\.(.*))?$/)?.[1];
    };
    const objectKeys = (node, prefix) => {
      if (!ts.isObjectLiteralExpression(node)) return;
      for (const prop of node.properties) {
        if (ts.isSpreadAssignment(prop)) {
          const shape = shapes.get(prop.expression.getText(tree));
          if (shape && shape !== node) objectKeys(shape, prefix);
          continue;
        }
        if (!ts.isPropertyAssignment(prop)) continue;
        if (!prop.name.text) continue;
        const key = prefix ? `${prefix}.${prop.name.text}` : prop.name.text;
        paths.add(key);
        objectKeys(prop.initializer, key);
      }
    };
    const walk = node => {
      // 保存配置时整对象赋值的键不会以 field.Config.X.Y 出现，必须遍历右侧对象。
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const prefix = configPath(node.left);
        if (prefix !== undefined) objectKeys(node.right, prefix);
      }
      ts.forEachChild(node, walk);
    };
    walk(tree);
    if (file.endsWith('/form-switch-value.js')) paths.add('Switch.NullValue');
    if (file.endsWith('/file-role-permission.js')) {
      for (const match of text.matchAll(/\bconfig\??\.([A-Za-z_$][\w$]*)/g)) paths.add(`FileUpload.${match[1]}`);
      const keys = text.match(/Object\.fromEntries\(\[([^\]]+)\]\.map\(key => \[key, config\[key\]/)?.[1] || '';
      for (const match of keys.matchAll(/['"]([^'"]+)['"]/g)) paths.add(`FileUpload.${match[1]}`);
    }
    for (const item of settings.filter(item => item.source === file)) designerBindings.add(item.binding.replace(/^(?:configForm(?:\.value)?|config|form)\./, ''));
    // 这些控件共用动态键的配置弹窗。只补本控件的 defaults，不复制其它控件的配置。
    if (file.endsWith('/DiySimpleFieldConfigDialog.vue')) flatten(defaults[control.Control] || {}, control.Control).forEach(p => paths.add(p));
  }
  if (defaults[control.Control]) flatten(defaults[control.Control], control.Control).forEach(p => paths.add(p));
  for (const setting of settings) {
    const binding = setting.binding.replace(/^(?:configForm(?:\.value)?|config|form|field\.Config)\./, '');
    const candidates = [...paths].filter(p => p === binding || p.endsWith('.' + binding));
    if (candidates.length === 1) setting.configPath = candidates[0];
  }
  const roots = [...new Set([...paths].map(p => p.split('.')[0]))];
  const defaultConfig = Object.fromEntries(roots.filter(key => defaults[key] !== undefined).map(key => [key, defaults[key]]));
  return {
    component: control.Control, label: control.Name, category: control.Type,
    designerFieldType: control.FieldType,
    sourceFiles: files,
    configPaths: [...paths].sort(), designerBindings: [...designerBindings].sort(), settings, defaultConfig,
  };
});
source(`${directory}/diy-component-list.json`);
const catalog = {
  schemaVersion: 1,
  sourceHashFormat: 'UTF-8 with LF newlines',
  boundary: 'PC 前端静态配置目录。designerFieldType 是历史设计器默认值，不是服务器允许的建模类型。configPaths 为源码静态路径，动态键、外部 API 语义及跨端支持须查看 sourceFiles 和责任 Skill。defaultConfig 是源码字面量，不是业务推荐值，也不能整体覆盖存量字段。',
  sources: Object.fromEntries([...inputs].sort(([a], [b]) => a.localeCompare(b)).map(([name, text]) => [name, sha(text)])),
  components: entries,
};
const json = JSON.stringify(catalog, null, 2) + '\n';
const markdown = [
  '# 控件配置源码索引', '',
  '由 `microi.mcp/scripts/generate-form-component-catalog.mjs` 从全部当前控件、共用配置弹窗及其本地依赖生成。修改控件后重新生成并执行 `--check`。', '',
  catalog.boundary, '',
  `共 ${entries.length} 类控件、${inputs.size} 个来源文件。决策与验收见 [表单生成质量规则](form-generation-quality.md)。先通过 MCP \`microi_get_form_component_catalog\` 查询目标控件，避免每次加载全量正文。`, '',
  ...entries.flatMap(entry => [
    `## ${entry.component}（${entry.label}）`, '',
    `来源：${entry.sourceFiles.map(file => '`' + file + '`').join('、')}。`, '',
    `Config 静态路径：${entry.configPaths.map(p => '`' + p + '`').join('、') || '无组件专用静态路径，使用通用字段属性'}。`, '',
    `设计器绑定（含临时编辑键，不能直接当 Config）：${entry.designerBindings.map(p => '`' + p + '`').join('、') || '无'}。`, '',
  ]),
].join('\n');
const outputs = new Map([
  ['microi.mcp/src/form-component-catalog.generated.json', json],
  ['microi.skills/microi-form-engine/references/component-config-index.md', markdown],
]);
for (const [name, content] of outputs) {
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(path.join(root, name)) || read(name) !== content) throw new Error(`${name} 与前端源码漂移，请重新生成。`);
  } else fs.writeFileSync(path.join(root, name), content, 'utf8');
}
console.log(JSON.stringify({ controls: entries.length, sources: inputs.size, paths: entries.reduce((n, e) => n + e.configPaths.length, 0), checked: process.argv.includes('--check') }));
