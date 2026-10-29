// 真实路由模块/SFC 的离线回归；不访问生产存储，不产生测试回执文件。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { isExplicitPublicResource } from '../src/utils/public-resource-router.mjs';
const require = createRequire(new URL('../package.json', import.meta.url));
const { parse, compileScript, compileTemplate } = require('@vue/compiler-sfc');
const babel = require('@babel/parser');
const overlay = new URL('../src/views/form-engine/', import.meta.url);
const actual = new URL('../src/views/form-engine/', import.meta.url);
const importSource = async url => import('data:text/javascript;base64,' + Buffer.from(fs.readFileSync(url, 'utf8')).toString('base64'));
const table = await importSource(new URL('utils/table-special-field.js', actual));
const rich = await importSource(new URL('diy-field-component/richtext-assets.js', actual));
const checks = [];
async function test(name, run) { try { await run(); checks.push({ name, passed: true }); }
  catch (error) { checks.push({ name, passed: false, error: error.stack }); } }
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const primary = path => 'https://file.example.net/' + path;
const route = path => ({ useBackup: true, url: 'https://hub.example.net:1120/public-bucket/verified/' + path, primaryUrl: primary(path) });
function sourceSfc(relative) {
  const filename = new URL(relative, overlay), source = fs.readFileSync(filename, 'utf8');
  const parsed = parse(source, { filename: relative }), script = parsed.descriptor.scriptSetup.content;
  const ast = babel.parse(script, { sourceType: 'module' }), expressions = new Map(), declarations = new Map();
  for (const node of ast.program.body) {
    if (node.type === 'VariableDeclaration') for (const decl of node.declarations)
      if (decl.id.type === 'Identifier' && decl.init) expressions.set(decl.id.name, script.slice(decl.init.start, decl.init.end));
    if (node.type === 'FunctionDeclaration') declarations.set(node.id.name, script.slice(node.start, node.end));
  }
  return { parsed, script, expressions, declarations };
}
const special = sourceSfc('diy-components/DiyTableSpecialCell.vue');
const richtext = sourceSfc('diy-field-component/diy-richtext.vue');
for (const [name, source] of [['special cell', special], ['richtext', richtext]]) await test(name + ' real script/template compile', () => {
  assert.deepEqual(source.parsed.errors, []);
  const result = compileScript(source.parsed.descriptor, { id: name });
  assert.ok(result.content.length > 1000);
  assert.deepEqual(compileTemplate({ source: source.parsed.descriptor.template.content, filename: name, id: name,
    compilerOptions: { bindingMetadata: result.bindings } }).errors, []);
});
function cellHarness(component = 'ImgUpload') {
  const wait = deferred(), calls = [], privateCalls = [], windows = [];
  const metadata = { Path: 'a.png', Limit: false, Id: 'file-1' };
  const context = { console, disposed: false, publicRoutes: [], resolveVersion: 0, isExplicitPublicResource,
    props: { row: { Id: 'r1' }, field: { Id: 'f1', Component: component, Config: { [component]: { Limit: false } } }, tableName: 'Files', sysMenuId: 'm1' },
    component: { value: component }, uploadItems: { value: [metadata] }, privateUpload: { value: false },
    failedImageUrls: { value: new Set() }, resolvedUrls: { value: ['stale-primary'] },
    getUploadConfig: table.getUploadConfig, canReadFile: item => item?._FileAccess?.CanRead !== false,
    window: { open() { const win = { opener: {}, location: { replace(value) { win.destination = value; } }, close() { win.closed = true; } }; windows.push(win); return win; } },
    DiyCommon: { GetOsClient: () => 'itdos', GetServerPath: primary,
      GetPublicResourceRoute: (path, options) => { calls.push({ path, options }); return wait.promise; },
      GetPublicResourceFallback: path => ({ useBackup: false, url: primary(path) }),
      GetPrivateFileUrl: (path, options) => { privateCalls.push({ path, options }); return 'private-session-url'; } } };
  vm.createContext(context);
  for (const name of ['publicUrl', 'cellIdentity', 'cellIsCurrent', 'itemIsPublic', 'resolveUploadUrls', 'markImageFailed', 'openPublicFile'])
    vm.runInContext(special.declarations.get(name), context);
  return { context, metadata, wait, calls, privateCalls, windows };
}
await test('Cell clears old source and assigns NAS only after batch resolution', async () => {
  const h = cellHarness(), task = h.context.resolveUploadUrls();
  assert.equal(h.context.resolvedUrls.value.length, 0); assert.equal(h.calls.length, 1);
  h.wait.resolve(route('a.png')); await task; assert.equal(h.context.resolvedUrls.value[0], route('a.png').url);
});
for (const changed of ['row-object','row-id','field-object','field-config','file-path','file-limit','tenant','unmount'])
  await test('Cell rejects stale ' + changed, async () => {
    const h = cellHarness(), task = h.context.resolveUploadUrls();
    if (changed === 'row-object') h.context.props.row = { Id: 'r1' };
    if (changed === 'row-id') h.context.props.row.Id = 'r2';
    if (changed === 'field-object') h.context.props.field = { ...h.context.props.field };
    if (changed === 'field-config') h.context.props.field.Config.ImgUpload.Limit = true;
    if (changed === 'file-path') h.metadata.Path = 'b.png';
    if (changed === 'file-limit') h.metadata.Limit = true;
    if (changed === 'tenant') h.context.DiyCommon.GetOsClient = () => 'other';
    if (changed === 'unmount') h.context.disposed = true;
    h.wait.resolve(route('a.png')); await task; assert.equal(h.context.resolvedUrls.value.length, 0);
  });
await test('Cell private and denied branches never call public resolver', async () => {
  const h = cellHarness(); h.context.privateUpload.value = true;
  await h.context.resolveUploadUrls(); assert.equal(h.calls.length, 0); assert.equal(h.privateCalls.length, 1);
  assert.equal(h.context.resolvedUrls.value[0], 'private-session-url');
  h.metadata._FileAccess = { CanRead: false }; await h.context.resolveUploadUrls();
  assert.equal(h.calls.length, 0); assert.equal(h.privateCalls.length, 1); assert.equal(h.context.resolvedUrls.value[0], '');
});
await test('Cell metadata private overrides a legacy public field branch', async () => {
  const h = cellHarness(); h.metadata.Limit = true;
  await h.context.resolveUploadUrls(); assert.equal(h.calls.length, 0); assert.equal(h.privateCalls.length, 1);
});
await test('Cell image falls back once then displays existing failed-image state', async () => {
  const h = cellHarness(), task = h.context.resolveUploadUrls(); h.wait.resolve(route('a.png')); await task;
  h.context.markImageFailed(route('a.png').url); assert.equal(h.context.resolvedUrls.value[0], primary('a.png'));
  h.context.markImageFailed(primary('a.png')); assert.equal(h.context.failedImageUrls.value.has(primary('a.png')), true);
});
await test('Cell public file click waits and stale click window closes', async () => {
  const h = cellHarness('FileUpload'); let prevented = false;
  const task = h.context.openPublicFile({ preventDefault() { prevented = true; } }, 0);
  assert.equal(prevented, true); assert.equal(h.windows[0].opener, null); assert.equal(h.windows[0].destination, undefined);
  h.context.props.row.Id = 'new'; h.wait.resolve(route('a.png')); await task;
  assert.equal(h.windows[0].closed, true); assert.equal(h.windows[0].destination, undefined);
});
function richHarness() {
  const wait = deferred(), uploaded = deferred(), calls = [], inserted = [];
  const context = { console, uploadsDisposed: false, isExplicitPublicResource, buildRichTextPrivateAssetMarker: rich.buildRichTextPrivateAssetMarker,
    runtimeUrlMarkers: new Map(), uploadedRuntimeUrls: new Map(), editorRef: { value: {} },
    props: { FormDiyTableModel: { Id: 'r1' }, field: { Id: 'f1' }, TableRowId: 'r1', SysMenuId: 'm1' },
    richTextConfig: { value: { Limit: false, Image: { MaxSize: 20 }, Video: { MaxSize: 100 } } },
    uploadRichTextFile: () => uploaded.promise, showRichTextUploadError: (_f, e) => { throw e; },
    DiyCommon: { GetOsClient: () => 'itdos', GetServerPath: primary,
      GetPublicResourceRoute: (path, options) => { calls.push({ path, options }); return wait.promise; } } };
  vm.createContext(context);
  for (const name of ['richTextUploadContext','richTextUploadIsCurrent','getUploadedAsset','uploadRichTextImage','uploadRichTextVideo'])
    context[name] = vm.runInContext('(' + richtext.expressions.get(name) + ')', context);
  return { context, wait, uploaded, calls, inserted };
}
await test('Richtext new public image uses NAS runtime and persists primary canonical URL', async () => {
  const h = richHarness(); const task = h.context.uploadRichTextImage({ name: 'a.png' }, url => h.inserted.push(url));
  h.uploaded.resolve({ Path: 'a.png', Limit: false }); await tick(); assert.equal(h.inserted.length, 0);
  h.wait.resolve(route('a.png')); await task; assert.equal(h.inserted[0], route('a.png').url);
  assert.equal(rich.canonicalizeRichTextAssetUrls(`<img src="${h.inserted[0]}">`, h.context.runtimeUrlMarkers), `<img src="${primary('a.png')}">`);
  assert.equal(h.calls[0].options.Navigation, true);
});
for (const changed of ['row','form','field','tenant','editor','limit','unmount']) await test('Richtext upload rejects changed ' + changed, async () => {
  const h = richHarness(), task = h.context.uploadRichTextVideo({ name: 'a.mp4' }, url => h.inserted.push(url));
  h.uploaded.resolve({ Path: 'a.mp4', Limit: false }); await tick();
  if (changed === 'row') h.context.props.TableRowId = 'r2';
  if (changed === 'form') h.context.props.FormDiyTableModel = { Id: 'r1' };
  if (changed === 'field') h.context.props.field = { Id: 'f1' };
  if (changed === 'tenant') h.context.DiyCommon.GetOsClient = () => 'other';
  if (changed === 'editor') h.context.editorRef.value = {};
  if (changed === 'limit') h.context.richTextConfig.value.Limit = true;
  if (changed === 'unmount') h.context.uploadsDisposed = true;
  h.wait.resolve(route('a.mp4')); await task; assert.equal(h.inserted.length, 0); assert.equal(h.context.runtimeUrlMarkers.size, 0);
});
await test('Richtext private upload preserves private marker and skips NAS', async () => {
  const h = richHarness(); h.context.richTextConfig.value.Limit = true;
  const asset = await h.context.getUploadedAsset({ Path: 'secret.pdf', Limit: true, Url: 'private-session-url' });
  assert.equal(asset.runtimeUrl, 'private-session-url'); assert.equal(h.calls.length, 0);
  assert.equal(h.context.runtimeUrlMarkers.get('private-session-url'), rich.buildRichTextPrivateAssetMarker('secret.pdf'));
});
const mixinSource = fs.readFileSync(new URL('mixins/diy-common.mixin.js', overlay), 'utf8');
const mixinAst = babel.parse(mixinSource, { sourceType: 'module' });
const mixinObject = mixinAst.program.body.find(node => node.type === 'ExportDefaultDeclaration').declaration;
function mixinHarness() {
  const wait = deferred(), calls = [];
  const context = { console, isExplicitPublicResource, ...table };
  vm.createContext(context);
  for (const node of mixinAst.program.body.filter(node => node.type === 'VariableDeclaration'))
    vm.runInContext(mixinSource.slice(node.start, node.end), context);
  const object = vm.runInContext('(' + mixinSource.slice(mixinObject.start, mixinObject.end) + ')', context);
  const field = { Id: 'f1', Name: 'Image', Component: 'ImgUpload', Config: { ImgUpload: { Limit: false } } };
  const row = { Id: 'r1', Image: { Path: 'a.png', Limit: false } };
  const self = { ...object.data(), bodyBgSvg: 'placeholder', DiyFieldList: [field], SysMenuId: 'm1', TableName: 'Files', SysConfig: { FileServer: 'https://file.example.net' },
    SysMenuModel: { TableCardImgField: 'f1' }, _privateCardImageUrls: {}, _privateCardImagePending: {},
    DiyCommon: { IsNull: v => v == null || v === '', GetOsClient: () => 'itdos', GetFileServer: () => 'https://file.example.net', SysConfig: { FileServerBak: 'https://hub.example.net:1120' },
      GetServerPath: primary, GetPublicResourceFallback: path => ({ url: primary(path) }),
      GetPublicResourceRoute: (path, options) => { calls.push({ path, options }); return wait.promise; },
      GetPrivateFileUrl: async () => 'private-session-url', GetUserAvatarUrl: async () => 'private-avatar-url' } };
  for (const [name, method] of Object.entries(object.methods)) self[name] = method.bind(self);
  return { self, field, row, wait, calls, unmount: () => object.beforeUnmount.call(self) };
}
await test('Card first render stays placeholder then uses NAS, fallback only once', async () => {
  const h = mixinHarness(); assert.equal(h.self.GetCardImageUrl(h.row, 'f1'), 'placeholder');
  h.wait.resolve(route('a.png')); await tick(); assert.equal(h.self.GetCardImageUrl(h.row, 'f1'), route('a.png').url);
  assert.equal(h.self.PublicImageLoadFallback(route('a.png').url), primary('a.png'));
  assert.equal(h.self.PublicImageLoadFallback(primary('a.png')), ''); assert.equal(h.calls.length, 1);
});
await test('Replacing row with same ID cannot reuse pending work or delete its newer completion', async () => {
  const h = mixinHarness(), first = deferred(), second = deferred(); let count = 0;
  h.self.DiyCommon.GetPublicResourceRoute = () => (++count === 1 ? first.promise : second.promise);
  h.self.GetCardImageUrl(h.row, 'f1'); const newRow = { ...h.row };
  h.self.GetCardImageUrl(newRow, 'f1'); assert.equal(count, 2);
  first.resolve(route('a.png')); await tick(); assert.equal(Object.keys(h.self.PublicImageUrls).length, 0);
  second.resolve(route('a.png')); await tick(); assert.equal(h.self.GetCardImageUrl(newRow, 'f1'), route('a.png').url);
  assert.equal(count, 2);
});
for (const changed of ['row-id','raw-value','field','limit','tenant','unmount']) await test('Card pending resolver rejects ' + changed, async () => {
  const h = mixinHarness(); h.self.GetCardImageUrl(h.row, 'f1');
  if (changed === 'row-id') h.row.Id = 'r2';
  if (changed === 'raw-value') h.row.Image.Path = 'b.png';
  if (changed === 'field') h.self.DiyFieldList = [{ ...h.field }];
  if (changed === 'limit') h.field.Config.ImgUpload.Limit = true;
  if (changed === 'tenant') h.self.DiyCommon.GetOsClient = () => 'other';
  if (changed === 'unmount') h.unmount();
  h.wait.resolve(route('a.png')); await tick(); assert.equal(Object.keys(h.self.PublicImageUrls).length, 0);
});
await test('Card role-limited and system user avatar preserve private resolver', async () => {
  for (const type of ['role','avatar']) {
    const h = mixinHarness();
    if (type === 'role') h.field.Config.ImgUpload.EnableRolePermission = true;
    else { h.self.TableName = 'sys_user'; h.field.Name = 'Avatar'; h.row.Avatar = h.row.Image; }
    assert.equal(h.self.GetCardImageUrl(h.row, 'f1'), 'placeholder'); await tick();
    assert.equal(h.calls.length, 0); assert.equal(h.self.GetCardImageUrl(h.row, 'f1'), type === 'role' ? 'private-session-url' : 'private-avatar-url');
  }
});
await test('Preview helper routes explicit metadata only, unknown plain paths stay legacy', async () => {
  const h = mixinHarness(); assert.equal(h.self.getFirstImageUrl('legacy.png'), primary('legacy.png'));
  assert.equal(h.calls.length, 0); assert.equal(h.self.getFirstImageUrl(JSON.stringify([{ Path: 'a.png', Limit: false }])), 'placeholder');
  h.wait.resolve(route('a.png')); await tick();
  assert.equal(h.self.getImagePreviewList(JSON.stringify([{ Path: 'a.png', Limit: false }]))[0], route('a.png').url);
});
const failed = checks.filter(check => !check.passed), report = { checkedAt: new Date().toISOString(), status: failed.length ? 'Failed' : 'Passed',
  passed: checks.length - failed.length, failed: failed.length, scope: 'Actual SFC/mixin AST and actual pure resource helpers with local mocked transports',
  networkCalls: 0, productionIntegration: false, checks };
console.log(JSON.stringify({ status: report.status, passed: report.passed, failed: report.failed }));
for (const check of failed) console.log(JSON.stringify(check)); process.exitCode = failed.length ? 1 : 0;
