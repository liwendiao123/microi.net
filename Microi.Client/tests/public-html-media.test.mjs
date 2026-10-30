import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const repo = process.env.MEDIA_CONSUMER_SOURCE_ROOT ? pathToFileURL(path.resolve(process.env.MEDIA_CONSUMER_SOURCE_ROOT) + path.sep) : new URL('../../', import.meta.url);
const common = process.env.MEDIA_CONSUMER_COMMON_ROOT ? pathToFileURL(path.resolve(process.env.MEDIA_CONSUMER_COMMON_ROOT) + path.sep) : repo;
const source = relative => fs.readFileSync(new URL(relative, repo), 'utf8');
const load = async (relative, replacements = []) => {
  let code = source(relative); for (const [from, to] of replacements) code = code.replace(from, to);
  return await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
};
const { createPublicHtmlMediaProjection } = await load('Microi.Client/src/utils/public-html-media.mjs', [
  ["'./public-media-consumer.mjs'", JSON.stringify(new URL('Microi.Client/src/utils/public-media-consumer.mjs', common).href)]
]);
const request = createRequire(process.env.MEDIA_CONSUMER_PACKAGE_ROOT ? path.join(process.env.MEDIA_CONSUMER_PACKAGE_ROOT, 'Microi.Client/package.json') : new URL('../package.json', import.meta.url));
const compiler = request('@vue/compiler-dom'), sfc = request('@vue/compiler-sfc'), babel = request('@babel/parser');
const original = 'https://static.example.com/media/a.png', nas = 'https://nas.example.com:1120/public/a.png';
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(done => resolve = done); return { resolve, promise }; };

// This is a DOM-interface fake backed by the existing HTML compiler, not a real browser/preload test.
function inertDocument({ activeOwner = false, rejectAssignment = false } = {}) {
  const created = []; let all = [], tree, raw = '';
  const wrap = (node, parent = null) => {
    if (node.type !== 1) return { raw: node.loc?.source || node.content || '' };
    const attrs = new Map(node.props.filter(p => p.type === 6).map(p => [p.name.toLowerCase(), p.value?.content || '']));
    const element = { tagName: node.tag.toUpperCase(), parentElement: parent, attrs,
      hasAttribute: key => attrs.has(key), getAttribute: key => attrs.get(key) ?? null,
      setAttribute: (key, value) => attrs.set(key, String(value)),
      closest(tag) { for(let n=this;n;n=n.parentElement) if(n.tagName===tag.toUpperCase()) return n; return null; } };
    all.push(element); element.children = node.children.map(child => wrap(child, element)); return element;
  };
  const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  const serialize = node => node.raw != null ? node.raw : '<' + node.tagName.toLowerCase() + [...node.attrs].map(([k,v])=>' '+k+'="'+escape(v)+'"').join('') + '>'
    + node.children.map(serialize).join('') + (['IMG','SOURCE','BR'].includes(node.tagName) ? '' : '</'+node.tagName.toLowerCase()+'>');
  const template = { content: { ownerDocument: { defaultView: activeOwner ? {} : null }, querySelectorAll() {
    return all.filter(node => node.hasAttribute('src') && (['IMG','VIDEO'].includes(node.tagName) || (node.tagName==='SOURCE'&&node.parentElement?.tagName==='VIDEO')));
  } }, get innerHTML() { return tree ? tree.map(serialize).join('') : raw; }, set innerHTML(html) {
    if(rejectAssignment) throw Error('TrustedTypes'); raw = html; all = []; tree=compiler.parse(html).children.map(node=>wrap(node));
  } };
  return { createElement(tag) { created.push(tag); assert.equal(tag,'template'); return template; }, created, elements: () => all };
}
function fixture(document = inertDocument()) {
  let context = 'tenant-a'; const gate = deferred(), calls = [], reports=[];
  const projection = createPublicHtmlMediaProjection({ getDocument: () => document, getContext:()=>context,
    resolve: async url => { calls.push(url); await gate.promise; return { useBackup:true, url:nas, primaryUrl:url }; },
    reportFailure: url => { reports.push(url); return {url:'https://unrelated.example/wrong'}; } });
  return { projection, document, gate, calls, reports, setContext: value=>context=value };
}
test('detached template contract and first projection wait; only src is replaced', async()=>{
  const f=fixture(), pending=f.projection.project(`<img alt="safe" src="${original}"><style>.x{background:url(${original})}</style>`,{allowPublic:true});
  let done=false; pending.then(()=>done=true); await tick(); assert.equal(done,false); assert.deepEqual(f.document.created,['template']);
  f.gate.resolve(); const result=await pending; assert.match(result.html,/src="https:\/\/nas/); assert.match(result.html,/background:url\(https:\/\/static/);
  assert.equal(result.replacements.get(nas),original);
});
test('private field, signed URL, srcset, picture and explicit private ancestry never resolve', async()=>{
  for(const [html,allow] of [[`<img src="${original}">`,false],[`<img src="${original}?Signature=x">`,true],
    [`<img src="${original}#x">`,true],[`<img src="${original}" srcset="https://static.example/b.png 2x">`,true],
    [`<picture><img src="${original}"></picture>`,true],[`<div data-private="true"><img src="${original}"></div>`,true],
    [`<img data-limit="0" src="${original}">`,true]]) {
    const f=fixture(); const result=await f.projection.project(html,{allowPublic:allow});assert.equal(result.html,html);assert.equal(f.calls.length,0);
  }
});
test('unsupported template owner and Trusted Types refusal preserve canonical HTML', async()=>{
  for(const options of [{activeOwner:true},{rejectAssignment:true}]) {
    const f=fixture(inertDocument(options)), html=`<img src="${original}">`;
    assert.equal((await f.projection.project(html,{allowPublic:true})).html,html);assert.equal(f.calls.length,0);
  }
});
for(const action of ['tenant','invalidate','dispose']) test('pending HTML rejects '+action,async()=>{
  const f=fixture(), pending=f.projection.project(`<img src="${original}">`,{allowPublic:true});
  if(action==='tenant')f.setContext('tenant-b');else f.projection[action]();f.gate.resolve();assert.equal(await pending,null);
});
test('deduplication and 100 URL bound preserve unknown excess without broad calls',async()=>{
  const f=fixture(), html=Array.from({length:101},(_,i)=>`<img src="https://static.example/${i}.png">`).join('');
  assert.equal((await f.projection.project(html,{allowPublic:true})).html,html);assert.equal(f.calls.length,0);
  const pending=f.projection.project(`<img src="${original}"><img src="${original}">`,{allowPublic:true});f.gate.resolve();await pending;assert.equal(f.calls.length,1);
});
test('fallback is scoped, exact original and once per actual element',async()=>{
  const f=fixture(), pending=f.projection.project(`<img src="${original}">`,{allowPublic:true});f.gate.resolve();await pending;
  const img=f.document.elements()[0], container={contains:target=>target===img};
  assert.equal(f.projection.fallback(img,{contains:()=>false}),null);
  assert.deepEqual(f.projection.fallback(img,container),{from:nas,to:original});assert.equal(img.getAttribute('src'),original);
  assert.equal(f.projection.fallback(img,container),null);assert.deepEqual(f.reports,[original]);
});
test('video source fallback reloads only its owned video and rejects late tenant event',async()=>{
  const f=fixture(), pending=f.projection.project(`<video><source src="${original}"></video>`,{allowPublic:true});f.gate.resolve();await pending;
  const [video,entry]=f.document.elements();let loads=0;video.load=()=>loads++;
  f.setContext('tenant-b');assert.equal(f.projection.fallback(entry,{contains:()=>true}),null);assert.equal(loads,0);
  f.setContext('tenant-a');f.projection.fallback(entry,{contains:()=>true});assert.equal(loads,1);
});
test('native route must bind exact original URL before replacement',async()=>{
  const f=fixture(), projection=createPublicHtmlMediaProjection({getDocument:()=>f.document,getContext:()=>'',
    resolve:async()=>({useBackup:true,url:nas,primaryUrl:'https://other.example/a'}),reportFailure(){}});
  const html=`<img src="${original}">`;assert.equal((await projection.project(html,{allowPublic:true})).html,html);
});
const richPath='Microi.Client/src/views/form-engine/diy-field-component/diy-richtext.vue';
const htmlPath='Microi.Client/src/views/page-engine/engine/components/form-designer/widget/html-widget.vue';
for(const relative of [richPath,htmlPath]) test('actual SFC script/template compile '+relative,()=>{
  const parsed=sfc.parse(source(relative));assert.deepEqual(parsed.errors,[]);const script=sfc.compileScript(parsed.descriptor,{id:'public-html'});
  const template=sfc.compileTemplate({source:parsed.descriptor.template.content,filename:relative,id:'public-html',compilerOptions:{bindingMetadata:script.bindings}});
  assert.deepEqual(template.errors,[]);
});
function hydrationHarness({privateField=false,privatePaths=[],initialDisabled=false,noEditor=false}={}) {
  const code=sfc.parse(source(richPath)).descriptor.scriptSetup.content, ast=babel.parse(code,{sourceType:'module'});
  const pending=deferred(), options=[], emits=[], editorCalls=[];
  let disabled=initialDisabled, editorHtml='';
  const editor={isDestroyed:false,isDisabled:()=>disabled,disable:()=>{disabled=true;editorCalls.push('disable');},
    enable:()=>{disabled=false;editorCalls.push('enable');},getHtml:()=>editorHtml};
  const c={ Map, privatePaths, original, nas, props:{modelValue:`<img src="${original}">`}, richTextConfig:{value:{Limit:privateField,File:{Enabled:true}}},
    editorRef:{value:noEditor?null:editor},sourceCodeMenuStates:new Map(),toggleSourceCode(){},chooseAttachment(){},
    editorValue:{value:''},renderedValue:{value:''},privateAssetsResolving:{value:false},runtimeUrlMarkers:new Map(),uploadedRuntimeUrls:new Map(),
    sourceCodeVisible:{value:false},sourceCodeValue:{value:''},nextTick:async()=>{}, emit:(...x)=>emits.push(x),
    collectRichTextPrivateAssetPaths:()=>privatePaths,requestPrivateAssetUrls:async()=>new Map(),buildRichTextPrivateAssetMarker:x=>'marker:'+x,
    hydrateRichTextPrivateAssetUrls:x=>x,publicHtmlMedia:{ project:async(html,opts)=>{options.push(opts);await pending.promise;
      return {html:opts.allowPublic?html.replace(original,nas):html,replacements:opts.allowPublic?new Map([[nas,original]]):new Map()};},current:()=>true,invalidate(){} },
    publicMediaContext:()=>[vm.runInContext('tenant',c)],watch:(getters,callback)=>{c.getters=getters;c.callback=callback;} };
  vm.createContext(c);vm.runInContext("let hydrationVersion=0,uploadsDisposed=false,applyingHydration=false,lastEmittedCanonical='',hydrationEditorLock=null; let tenant='a';",c);
  const assetsBase=process.env.MEDIA_CONSUMER_PACKAGE_ROOT ? path.join(process.env.MEDIA_CONSUMER_PACKAGE_ROOT,'Microi.Client/src/views/form-engine/diy-field-component/richtext-assets.js') : new URL('../src/views/form-engine/diy-field-component/richtext-assets.js',import.meta.url);
  vm.runInContext(fs.readFileSync(assetsBase,'utf8').replace(/^export /gm,''),c);
  for(const node of ast.program.body.filter(n=>n.type==='VariableDeclaration'&&['lockHydrationEditor','releaseHydrationEditor','hydrationContext','cancelHydrationForSource','hydrateCanonicalHtml','emitCanonicalValue','handleChange','handleCreated','handleDestroyed'].includes(n.declarations[0].id.name))) vm.runInContext(code.slice(node.start,node.end),c);
  const watchNode=ast.program.body.find(n=>n.type==='ExpressionStatement'&&n.expression.type==='CallExpression'
    &&n.expression.callee.name==='watch'&&n.expression.arguments[0].type==='ArrayExpression');
  vm.runInContext(code.slice(watchNode.start,watchNode.end),c);
  return {c,pending,options,emits,editor,editorCalls,run:()=>vm.runInContext('hydrateCanonicalHtml(props.modelValue,true)',c),
    change:(html)=>{c.input=html;return vm.runInContext('handleChange({getHtml:()=>input})',c);},
    type:(html)=>{if(editor.isDisabled())return false;editorHtml=html;c.actualEditor=editor;vm.runInContext('handleChange(actualEditor)',c);return true;},
    create:()=>{c.actualEditor=editor;vm.runInContext('handleCreated(actualEditor)',c);}};
}
test('actual RichText hydration starts blank, suppresses empty save and canonicalizes NAS before emit',async()=>{
  const h=hydrationHarness(), p=h.run();assert.equal(h.c.editorValue.value,'');h.change('');assert.equal(h.emits.length,0);
  h.pending.resolve();await p;assert.match(h.c.editorValue.value,/nas\.example/);
  h.change(`<p>edited</p><img src="${nas}">`);assert.equal(h.emits.length,1);assert.match(h.emits[0][1],/static\.example/);assert.doesNotMatch(h.emits[0][1],/nas\.example/);
});
test('actual RichText private policy stays original and late tenant results are discarded',async()=>{
  const h=hydrationHarness({privateField:true}),p=h.run();h.pending.resolve();await p;assert.equal(h.options[0].allowPublic,false);assert.match(h.c.editorValue.value,/static\.example/);
  const late=hydrationHarness(),q=late.run();vm.runInContext("tenant='b'",late.c);late.pending.resolve();assert.equal(await q,null);assert.equal(late.c.editorValue.value,'');
});
test('real hydration disables editor before pending route; nonempty user input is blocked until ready then preserved',async()=>{
  const h=hydrationHarness(),p=h.run();assert.deepEqual(h.editorCalls,['disable']);assert.equal(h.editor.isDisabled(),true);
  assert.equal(h.type('<p>typed while resolving</p>'),false);assert.equal(h.emits.length,0);
  h.pending.resolve();await p;assert.equal(h.editor.isDisabled(),false);assert.deepEqual(h.editorCalls,['disable','enable']);
  assert.equal(h.type(`<p>typed after ready</p><img src="${nas}">`),true);
  assert.equal(h.emits.length,1);assert.match(h.emits[0][1],/typed after ready/);assert.match(h.emits[0][1],/static\.example/);
});
test('real handleCreated locks editor created while route pending and does not re-enable an already disabled editor',async()=>{
  const h=hydrationHarness({noEditor:true}),p=h.run();assert.deepEqual(h.editorCalls,[]);h.create();
  assert.equal(h.editor.isDisabled(),true);assert.equal(h.c.sourceCodeMenuStates.get(h.editor).isResolving(),true);
  assert.equal(h.c.sourceCodeMenuStates.get(h.editor).attachmentEnabled(),false);h.pending.resolve();await p;assert.equal(h.editor.isDisabled(),false);
  const readOnly=hydrationHarness({initialDisabled:true}),q=readOnly.run();readOnly.pending.resolve();await q;
  assert.equal(readOnly.editor.isDisabled(),true);assert.deepEqual(readOnly.editorCalls,['disable']);
});
test('stale real hydration cannot release editor lock owned by a newer pending hydration',async()=>{
  const h=hydrationHarness(),a=deferred(),b=deferred();let calls=0;
  h.c.publicHtmlMedia.project=async html=>{await (calls++===0?a.promise:b.promise);return {html,replacements:new Map()};};
  const first=h.run(),second=h.run();a.resolve();assert.equal(await first,null);assert.equal(h.editor.isDisabled(),true);
  assert.deepEqual(h.editorCalls,['disable']);b.resolve();await second;assert.deepEqual(h.editorCalls,['disable','enable']);
});
test('real source Edit to pending View to Edit cancels old hydration and new editor remains editable',async()=>{
  const h=hydrationHarness();h.c.props.FormMode='Edit';h.c.sourceCodeVisible.value=true;
  const before=h.c.getters.map(get=>get());h.c.props.FormMode='View';const view=h.c.getters.map(get=>get());h.c.callback(view,before);
  assert.equal(h.editor.isDisabled(),true);assert.equal(h.c.privateAssetsResolving.value,true);
  h.c.props.FormMode='Edit';h.c.callback(h.c.getters.map(get=>get()),view);h.create();
  assert.equal(h.c.privateAssetsResolving.value,false);assert.equal(h.editor.isDisabled(),false);
  assert.equal(h.c.sourceCodeValue.value,h.c.props.modelValue);assert.equal(vm.runInContext('applyingHydration',h.c),false);
  h.pending.resolve();await tick();await tick();assert.equal(h.editor.isDisabled(),false);assert.equal(h.c.privateAssetsResolving.value,false);
  assert.equal(h.c.editorValue.value,'');assert.equal(h.c.renderedValue.value,'');
});
test('actual RichText watcher binds stable context string and does not skip changed-context canonical value',()=>{
  const code=source(richPath);assert.match(code,/JSON\.stringify\(publicMediaContext\(\)\)/);assert.match(code,/if \(!contextChanged && canonical === lastEmittedCanonical\)/);
  assert.match(code,/hydrationVersion\+\+;\s+publicHtmlMedia\.dispose\(\)/);assert.match(code,/hydrated !== null/);
});

function watcherHarness() {
  const code=sfc.parse(source(richPath)).descriptor.scriptSetup.content, ast=babel.parse(code,{sourceType:'module'});
  const calls=[], c={ props:{modelValue:`<img src="${original}">`,FormMode:'View',TableRowId:'row-a',TableName:'table-a',field:{Id:'field-a'}},
    richTextConfig:{value:{Limit:false}}, sourceCodeVisible:{value:false},sourceCodeValue:{value:''},
    runtimeUrlMarkers:new Map([[nas,original]]),uploadedRuntimeUrls:new Map([['a','b']]),tenant:'a',
    publicMediaContext:()=>[c.tenant],hydrateCanonicalHtml:(...args)=>calls.push(args),cancelHydrationForSource(){},
    watch:(getters,callback)=>{c.getters=getters;c.callback=callback;} };
  vm.createContext(c);vm.runInContext("let lastEmittedCanonical='';",c);
  const node=ast.program.body.find(n=>n.type==='ExpressionStatement'&&n.expression.type==='CallExpression'
    &&n.expression.callee.name==='watch'&&n.expression.arguments[0].type==='ArrayExpression');
  assert.ok(node);vm.runInContext(code.slice(node.start,node.end),c);
  return {c,calls,values:()=>c.getters.map(get=>get()),setLast:()=>vm.runInContext('lastEmittedCanonical=props.modelValue',c)};
}
test('actual watcher rehydrates View to Edit even with same locally emitted HTML',()=>{
  const h=watcherHarness(), before=h.values();h.c.callback(before,undefined);assert.equal(h.calls[0][1],false);
  h.setLast();h.c.props.FormMode='Edit';h.c.callback(h.values(),before);
  assert.equal(h.calls.length,2);assert.equal(h.calls[1][1],true);assert.equal(h.c.runtimeUrlMarkers.size,0);
});
test('actual watcher does not lose canonical map on same-context emit, but rehydrates changed tenant',()=>{
  const h=watcherHarness(), before=h.values();h.setLast();h.c.callback(h.values(),before);
  assert.equal(h.calls.length,0);assert.equal(h.c.runtimeUrlMarkers.get(nas),original);
  h.setLast();h.c.tenant='b';h.c.callback(h.values(),before);assert.equal(h.calls.length,1);assert.equal(h.c.runtimeUrlMarkers.size,0);
});
test('actual source-code mode keeps text in Edit and still hydrates when switching to View',()=>{
  const h=watcherHarness();h.c.props.FormMode='Edit';h.c.sourceCodeVisible.value=true;const before=h.values();
  h.c.callback(before,undefined);assert.equal(h.calls.length,0);assert.equal(h.c.sourceCodeValue.value,h.c.props.modelValue);
  h.c.props.FormMode='View';h.c.callback(h.values(),before);assert.equal(h.calls.length,1);assert.equal(h.calls[0][1],false);
});
