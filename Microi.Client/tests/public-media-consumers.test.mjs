import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
// Optional paths are only for an isolated source candidate, never production API configuration.
const repo = process.env.MEDIA_CONSUMER_SOURCE_ROOT ? pathToFileURL(path.resolve(process.env.MEDIA_CONSUMER_SOURCE_ROOT) + path.sep) : new URL('../../', import.meta.url);
const source = relative => fs.readFileSync(new URL(relative, repo), 'utf8');
const { createPublicMediaConsumer, isAnonymousPublicMediaCandidate } = await import(new URL('Microi.Client/src/utils/public-media-consumer.mjs', repo));
const request = createRequire(process.env.MEDIA_CONSUMER_PACKAGE_ROOT ? path.join(process.env.MEDIA_CONSUMER_PACKAGE_ROOT, 'Microi.Client/package.json') : new URL('../package.json', import.meta.url));
const sfc = request('@vue/compiler-sfc'), babel = request('@babel/parser');
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const mediaPath = 'https://static.example.com/media/a.glb', nas = 'https://nas.example.com:1120/public/a.glb';
function mediaFixture() {
  let value = mediaPath, context = 'itdos'; const pending = deferred(), calls = [];
  const controller = createPublicMediaConsumer({ getValue: () => value, getContext: () => context,
    resolve: path => { calls.push(path); return pending.promise; }, reportFailure: () => ({ url: mediaPath }) });
  return { controller, pending, calls, setValue: next => { value = next; }, setContext: next => { context = next; } };
}
test('only strict anonymous media candidates enter discovery; private metadata takes precedence', () => {
  assert.equal(isAnonymousPublicMediaCandidate(mediaPath), true);
  for (const value of [mediaPath + '?signature=x', mediaPath + '#x', 'http://static.example.com/a', '/a.png', '//static.example/a',
    { Path: mediaPath, Limit: true }, { Path: mediaPath, Limit: null }, { Path: mediaPath, Limit: 0 },
    { Path: mediaPath, Limit: false, IsPrivate: true }, [mediaPath], 1, null]) assert.equal(isAnonymousPublicMediaCandidate(value), false);
});
test('first selection waits; NAS failure falls back once to exact original', async () => {
  const f = mediaFixture(), selected = f.controller.select(); let ready = false; selected.then(() => { ready = true; });
  await tick(); assert.equal(ready, false); f.pending.resolve({ useBackup: true, url: nas });
  const ticket = await selected; assert.equal(ticket.url, nas); assert.equal(f.controller.fallback(ticket), mediaPath);
  assert.equal(f.controller.fallback(ticket), null);
});
for (const change of ['source', 'tenant', 'unmount']) test('media pending response rejects ' + change, async () => {
  const f = mediaFixture(), pending = f.controller.select();
  if (change === 'source') f.setValue(mediaPath + '.new'); if (change === 'tenant') f.setContext('other');
  if (change === 'unmount') f.controller.dispose(); f.pending.resolve({ useBackup: true, url: nas });
  assert.equal(await pending, null);
});
test('private and signed inputs keep original and skip resolver', async () => {
  for (const value of [{ Path: mediaPath, Limit: true }, mediaPath + '?Signature=x']) {
    const f = mediaFixture(); f.setValue(value); const ticket = await f.controller.select();
    assert.equal(ticket.url, typeof value === 'string' ? value : value.Path); assert.equal(f.calls.length, 0);
  }
});
test('actual Vue composable keeps first src empty and handles one fallback', async () => {
  const pending = deferred(), callbacks = []; let dispose;
  const code = source('Microi.Client/src/utils/use-public-media-source.js').replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  assert.match(code, /useDiyStore\(pinia\)/);
  const context = { pinia: {}, useDiyStore: () => ({ SysConfig: { FileServerBak: 'https://nas.example.com:1120' } }),
    createPublicMediaConsumer, ref: value => ({ value }), watch: (get, run, options) => { callbacks.push(run); if (options.immediate) run(); },
    onBeforeUnmount: run => { dispose = run; }, DiyCommon: { GetApiBase: () => 'https://api.example.com', GetOsClient: () => 'itdos',
      GetFileServer: () => 'https://file.example.com', SysConfig: { FileServerBak: 'https://nas.example.com:1120' },
      GetPublicResourceRoute: () => pending.promise, GetPublicResourceFallback: () => ({ url: mediaPath }) } };
  vm.createContext(context); vm.runInContext(code, context);
  const media = context.usePublicMediaSource(() => mediaPath); assert.equal(media.url.value, '');
  pending.resolve({ useBackup: true, url: nas }); await tick(); assert.equal(media.url.value, nas);
  media.onError(); assert.equal(media.url.value, mediaPath); media.onError(); assert.equal(media.url.value, mediaPath);
  dispose(); assert.equal(media.url.value, '');
});
const widgets = 'Microi.Client/src/views/page-engine/engine/components/form-designer/widget/';
for (const name of ['image', 'video', 'webgl']) test('actual ' + name + ' SFC script/template compile', () => {
  const text = source(widgets + name + '-widget.vue'), { descriptor, errors } = sfc.parse(text);
  assert.deepEqual(errors, []); const script = sfc.compileScript(descriptor, { id: name });
  const template = sfc.compileTemplate({ source: descriptor.template.content, filename: name + '.vue', id: name, compilerOptions: { bindingMetadata: script.bindings } });
  assert.deepEqual(template.errors, []);
  if (name !== 'webgl') assert.match(descriptor.template.content, /:src="media\.url\.value \|\| undefined"/);
});
function modelHarness(kind) {
  const text = source(widgets + 'webgl-widget.vue'), descriptor = sfc.parse(text).descriptor;
  const ast = babel.parse(descriptor.scriptSetup.content, { sourceType: 'module' });
  const f = mediaFixture(), requests = [], added = []; let disposed = 0;
  const context = { THREE: { EquirectangularReflectionMapping: 1 }, hdrMedia: f.controller, gltfMedia: f.controller,
    scene: { children: [], remove() {}, add: value => added.push(value) }, scale: { value: 1 }, model: null,
    canvasContainer: { value: { appendChild() {} } }, GUI: function () { this.domElement = { style: {} }; },
    GLTFLoader: function () { this.load = (url, load, progress, error) => requests.push({ url, load, error }); },
    RGBELoader: function () { this.load = (url, load, progress, error) => requests.push({ url, load, error }); },
    render() {}, state: {}, gui: null };
  vm.createContext(context);
  for (const node of ast.program.body.filter(node => node.type === 'FunctionDeclaration' && ['renderHdr', 'renderGltf', 'disposeLateGltf'].includes(node.id.name)))
    vm.runInContext(descriptor.scriptSetup.content.slice(node.start, node.end), context);
  return { ...f, requests, added, context, run: () => kind === 'hdr' ? context.renderHdr(false) : context.renderGltf(),
    loaded: () => kind === 'hdr' ? { dispose() { disposed++; } } : { userData: {}, scene: { scale: { set() {} }, traverse(fn) { fn({ geometry: { dispose() { disposed++; } } }); } } }, disposed: () => disposed };
}
for (const kind of ['hdr', 'gltf']) {
  test('actual ' + kind + ' loader waits and retries only exact original once', async () => {
    const h = modelHarness(kind), task = h.run(); assert.equal(h.requests.length, 0);
    h.pending.resolve({ useBackup: true, url: nas }); await task; assert.equal(h.requests[0].url, nas);
    h.requests[0].error(); assert.equal(h.requests[1].url, mediaPath); h.requests[1].error(); assert.equal(h.requests.length, 2);
  });
  test('actual ' + kind + ' loader discards late load after tenant switch', async () => {
    const h = modelHarness(kind), task = h.run(); h.pending.resolve({ useBackup: true, url: nas }); await task;
    h.setContext('other'); h.requests[0].load(h.loaded()); assert.equal(h.added.length, 0); assert.equal(h.disposed(), 1);
  });
}
const sdkPaths = ['microi.skills/microi.v8.js', 'microi.uniapp/src/utils/microi.v8.js', 'Microi.Server/OfficialApplications/PlatformService/src/utils/microi.v8.js'];
function sdkTransport() {
  const calls = [], hash = 'a'.repeat(64), revision = 'b'.repeat(64), resource = 'c'.repeat(64), run = 'd'.repeat(32);
  const binding = { StorageOwnerTenant: 'itdos', PrimaryBase: 'https://file.example.com', BackupOrigin: 'https://nas.example.com:1120',
    PublicBucket: 'public-bucket', TargetConfigHash: hash, SourceMappings: [{ Origin: 'https://file.example.com' }],
    AliasUrlRoutingProtocol: 'PublicSourceUrlRoutes/1', AliasCandidates: [{ Origin: 'https://static.example.com' }] };
  let hook = async () => {};
  return { calls, setHook: fn => { hook = fn; }, options: { apiBase: 'https://api.example.com', osClient: 'itdos', fileServer: binding.PrimaryBase,
    fileServerBak: binding.BackupOrigin, requestAdapter: async request => {
      calls.push(request); const p = request.data; await hook(p);
      if (p.ObjectKeys) return { data: { Code: 1, Data: { Protocol: 'GenericPublicResourceRoutes/1', TargetConfigHash: hash, Binding: binding, Routes: [] } } };
      return { data: { Code: 1, Data: { Protocol: 'PublicSourceUrlRoutes/1', TargetConfigHash: hash, Routes: p.PublicUrls.map(SourceUrl => ({
        SourceUrl, SourceOrigin: 'https://static.example.com', SourceRoutingFingerprint: 'e'.repeat(64), ObjectKey: 'media/a.glb',
        UseBackup: true, TargetConfigHash: hash, SourceRevision: revision, ResourceId: resource, ExpiresAtUtc: Math.floor(Date.now() / 1000) + 50,
        Url: `${binding.BackupOrigin}/public-bucket/_microi-hotspot/public/v3/itdos/${resource}/${revision}/${run}/media/a.glb`
      })) } } };
    } } };
}
for (const relative of sdkPaths) {
  const { createMicroiV8 } = await import('data:text/javascript;base64,' + Buffer.from(source(relative)).toString('base64'));
  test(relative + ': synchronous API unchanged; async explicit-public resolves before return', async () => {
    const f = sdkTransport(), client = createMicroiV8(f.options);
    assert.equal(client.assetUrl(mediaPath), mediaPath); assert.equal(f.calls.length, 0);
    assert.equal(await client.resolveFileUrl(mediaPath), mediaPath); assert.equal(f.calls.length, 0);
    const result = await client.resolveFileUrl({ Path: mediaPath, Limit: false });
    assert.match(result, /^https:\/\/nas\.example/); assert.equal(f.calls.length, 2);
  });
  test(relative + ': private metadata overrides public option; no public network', async () => {
    const f = sdkTransport(), client = createMicroiV8(f.options);
    const result = await client.resolvePublicResource({ Path: mediaPath, Limit: true }, { private: false });
    assert.equal(result.url, ''); assert.equal(f.calls.length, 0);
  });
  test(relative + ': API/tenant configuration change rejects pending NAS result', async () => {
    const f = sdkTransport(), wait = deferred(); f.setHook(p => p.PublicUrls ? wait.promise : undefined);
    const client = createMicroiV8(f.options), task = client.resolvePublicResource(mediaPath, { private: false });
    for (let tries = 0; tries < 50 && !f.calls.some(x => x.data.PublicUrls); tries++) await tick();
    assert.equal(f.calls.some(x => x.data.PublicUrls), true); client.configure({ apiBase: 'https://other-api.example.com' });
    wait.resolve(); assert.equal((await task).useBackup, false); assert.equal((await task).url, '');
  });
  test(relative + ': signed URL never reaches PublicUrls', async () => {
    const f = sdkTransport(), client = createMicroiV8(f.options);
    const result = await client.resolvePublicResource(mediaPath + '?Signature=x', { private: false });
    assert.equal(result.useBackup, false); assert.equal(result.url, mediaPath + '?Signature=x');
    assert.equal(f.calls.some(x => x.data.PublicUrls), false);
  });
}
