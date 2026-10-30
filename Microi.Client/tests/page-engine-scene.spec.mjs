import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { createSSRApp, createRenderer, h } from 'vue'
import { renderToString } from '@vue/server-renderer'

const root = new URL('../src/views/page-engine/engine/', import.meta.url)
const runtime = await import(new URL('utils/scene-runtime.js', root))

test('scene bindings are data paths and preserve zero, empty and missing values without executing code', () => {
  const data = { metrics: { count: 0 }, text: '<script>alert(1)</script>' }
  assert.equal(runtime.sceneValue('{{metrics.count}}', data), 0)
  assert.equal(runtime.sceneValue('当前 {{metrics.count}} 项', data), '当前 0 项')
  assert.equal(runtime.sceneValue('{{missing}}', data), '')
  assert.equal(runtime.sceneValue('{{constructor.constructor}}', data), '')
  assert.equal(runtime.sceneValue('{{metrics.count + 1}}', data), '')
  assert.equal(runtime.sceneValue('{{text}}', data), data.text)
})

test('scene styles retain gradients, glass, layout and responsive overrides without URL or executable CSS', () => {
  const node = { style: { display: 'grid', gridTemplateColumns: '2fr 1fr', background: 'linear-gradient(120deg,#8844ff,#3355ff)', backdropFilter: 'blur(18px)', position: 'relative', cssText: 'bad', color: 'expression(alert(1))', backgroundImage: 'url(https://example.test/pixel)' }, mobileStyle: { gridTemplateColumns: '1fr' } }
  const desktop = runtime.sceneStyle(node, {}, 1440, false)
  assert.equal(desktop.gridTemplateColumns, '2fr 1fr')
  assert.equal(desktop.backdropFilter, 'blur(18px)')
  assert.match(desktop.background, /^linear-gradient/)
  assert.equal(desktop.cssText, undefined)
  assert.equal(desktop.color, undefined)
  assert.equal(desktop.backgroundImage, undefined)
  assert.equal(runtime.sceneStyle(node, {}, 390, false).gridTemplateColumns, '1fr')
  assert.equal(runtime.sceneStyle({style:{'--pe-scene-table-badge-bg':'#ecfdf3'}}, {}, 1440, false)['--pe-scene-table-badge-bg'], '#ecfdf3')
  assert.equal(node.style.gridTemplateColumns, '2fr 1fr')
})

test('scene URLs reject script/data/protocol relative credentials and preserve authorized router links', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,x', '//evil.test', 'https://user:pwd@example.test/x']) assert.equal(runtime.sceneLink(url), '')
  assert.equal(runtime.sceneLink('/business/detail?id=5'), '/business/detail?id=5')
  assert.equal(runtime.sceneLink('#/business'), '#/business')
  assert.equal(runtime.sceneLink('https://example.test/report'), 'https://example.test/report')
})

test('scene bottom docking stays inside its visible content rectangle and hides when the page is inactive', () => {
  const rect = { left: 260, right: 1420, top: 100, bottom: 2000 }
  const style = runtime.sceneDockStyle(rect, { width: 1440, height: 1000 }, 44)
  assert.deepEqual({ left: style.left, width: style.width, top: style.top }, { left: '260px', width: '1160px', top: '956px' })
  assert.equal(runtime.sceneDockStyle(rect, { width: 1440, height: 1000 }, 44, true).visibility, 'hidden')
  assert.equal(runtime.sceneDockStyle({ ...rect, top: 1200 }, { width: 1440, height: 1000 }, 44).visibility, 'hidden')
  assert.equal(runtime.sceneDockStyle({ left: -100, right: -20, top: 0, bottom: 1000 }, { width: 1440, height: 1000 }, 44).width, '0px')
})

test('scrollport responsive mode matches iframe media width including scrollbar while layout width remains content based', () => {
  const scrollport={parentElement:null,clientHeight:632,scrollHeight:2700,getBoundingClientRect:()=>({width:1029}),style:{overflowY:'auto'}}
  const inner={parentElement:scrollport,getBoundingClientRect:()=>({width:1021}),style:{overflowY:'visible'}}
  const root={parentElement:inner,clientWidth:1021,getBoundingClientRect:()=>({width:1021})}
  const readStyle=node=>node.style
  const scene={style:{gridTemplateColumns:'repeat(3,1fr)'},responsive:[{maxWidth:1024,style:{gridTemplateColumns:'repeat(2,1fr)'}}]}
  const content=runtime.sceneResponsiveViewport(root,'content',readStyle)
  const viewport=runtime.sceneResponsiveViewport(root,'scrollport',readStyle)
  assert.equal(content.width,1021)
  assert.equal(viewport.width,1029)
  assert.equal(viewport.element,scrollport)
  assert.equal(runtime.sceneStyle(scene,{},content.width,false).gridTemplateColumns,'repeat(2,1fr)')
  assert.equal(runtime.sceneStyle(scene,{},viewport.width,false).gridTemplateColumns,'repeat(3,1fr)')
  assert.equal(root.clientWidth,1021)
})

test('scrollport ignores auto wrappers without a vertical scroll range and reselects after content or viewport changes', async () => {
  const scrollport={parentElement:null,clientHeight:632,scrollHeight:2700,getBoundingClientRect:()=>({width:1029}),style:{overflowY:'auto'}}
  const cardBody={parentElement:scrollport,clientHeight:2700,scrollHeight:2700,getBoundingClientRect:()=>({width:1021}),style:{overflowY:'auto'}}
  const rootElement={parentElement:cardBody,clientWidth:1021,getBoundingClientRect:()=>({width:1021})}
  const resolve=(element,reference)=>runtime.sceneResponsiveViewport(element,reference,node=>node.style)
  assert.equal(resolve(rootElement,'scrollport').element,scrollport)
  assert.equal(resolve(rootElement,'scrollport').width,1029)

  const source=await readFile(new URL('components/form-designer/widget/scene-widget.vue',root),'utf8')
  const setup=source.slice(source.indexOf('let responsiveTarget'),source.indexOf('watch(() => scene.value?.responsiveReference'))
  const resizeBody=source.match(/observer = new ResizeObserver\(\(\) => \{([^}]+)\}\)/)?.[1]
  assert.ok(resizeBody)
  const events=[]
  const context=vm.createContext({root:{value:rootElement},width:{value:0},scene:{value:{responsiveReference:'scrollport'}},sceneResponsiveViewport:resolve,observer:{observe:node=>events.push(['observe',node]),unobserve:node=>events.push(['unobserve',node])},syncDocks:()=>{},cardBody,scrollport})
  vm.runInContext(setup+'\nobserveResponsiveTarget()',context)
  assert.equal(context.width.value,1029)
  assert.equal(events.at(-1)[1],scrollport)

  // 包装层后来取得有限高度而产生真实滚动，下一次内容/尺寸回调必须更新观察归属。
  cardBody.clientHeight=400
  vm.runInContext(resizeBody,context)
  assert.equal(context.width.value,1021)
  assert.ok(events.some(([event,node])=>event==='unobserve'&&node===scrollport))
  assert.deepEqual(events.at(-1),['observe',cardBody])

  // 内容加载或布局恢复后，auto 包装层再度随内容撑开，应重新回到外层真实滚动主人。
  cardBody.clientHeight=cardBody.scrollHeight
  vm.runInContext(resizeBody,context)
  assert.equal(context.width.value,1029)
  assert.deepEqual(events.at(-1),['observe',scrollport])
})

test('repeating nodes bind their own item, use bounded output and cannot traverse prototypes', () => {
  const scope = { rows: [{ name: '甲' }, { name: '乙' }] }
  const copies = runtime.sceneInstances({ type: 'text', repeat: 'rows', text: '{{$item.name}}' }, scope)
  assert.deepEqual(copies.map(x => runtime.sceneValue(x.node.text, x.scope)), ['甲', '乙'])
  assert.equal(runtime.sceneInstances({ repeat: 'constructor' }, scope).length, 0)
  assert.equal(runtime.sceneInstances({ repeat: 'rows' }, { rows: Array(5000).fill(1) }).length, 500)
})

test('repeated native nodes have unique stable keys and Vue moves the same rendered nodes when data reorders', async () => {
  const { SceneNode } = await import(new URL('components/scene/scene-node.js', root))
  const declared = runtime.sceneInstances({ id: 'card', type: 'text', repeat: 'rows', repeatKey: 'Code' }, { rows: [{ Code: 'a' }, { Code: 'b' }, { Code: 'a' }] })
  assert.equal(new Set(declared.map(x => x.key)).size, 3)
  const renderer = createRenderer({
    createElement: type => ({ type, children: [], parent: null }),
    createText: text => ({ type: '#text', text, parent: null }),
    createComment: text => ({ type: '#comment', text, parent: null }),
    setText: (node, text) => { node.text = text },
    setElementText: (node, text) => { node.text = text },
    parentNode: node => node.parent,
    nextSibling: node => node.parent?.children[node.parent.children.indexOf(node)+1],
    patchProp: () => {},
    insert(node, parent, anchor) {
      if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
      const index=anchor?parent.children.indexOf(anchor):-1
      parent.children.splice(index<0?parent.children.length:index,0,node);node.parent=parent
    },
    remove(node) { if(node.parent)node.parent.children.splice(node.parent.children.indexOf(node),1);node.parent=null },
  })
  const container={children:[]}
  const node={id:'card',type:'text',repeat:'rows',text:'{{$item.name}}'}
  renderer.render(h(SceneNode,{node,scope:{rows:[{Id:'a',name:'甲'},{Id:'b',name:'乙'}]}}),container)
  const [a,b]=container.children.filter(x=>x.type==='p')
  renderer.render(h(SceneNode,{node,scope:{rows:[{Id:'b',name:'乙'},{Id:'a',name:'甲'}]}}),container)
  const moved=container.children.filter(x=>x.type==='p')
  assert.equal(moved[0],b)
  assert.equal(moved[1],a)
  assert.deepEqual(moved.map(x=>x.text),['乙','甲'])
  renderer.render(null,container)
})

test('native scene renderer emits semantic nodes, escaped text, bound progress and real links', async () => {
  const { SceneNode } = await import(new URL('components/scene/scene-node.js', root))
  const html = await renderToString(createSSRApp({ render: () => h(SceneNode, {
    node: { type: 'grid', children: [
      { type: 'text', tag: 'h2', text: '{{title}}' },
      { type: 'link', text: '查看', href: '/report' },
      { type: 'progress', value: '{{ratio}}' },
      { type: 'script', text: 'alert(1)' },
    ] }, scope: { title: '<b>可读标题</b>', ratio: 40 }, width: 1440,
  }) }))
  assert.match(html, /<h2[^>]*>&lt;b&gt;可读标题&lt;\/b&gt;<\/h2>/)
  assert.match(html, /href="\/report"/)
  assert.match(html, /aria-valuenow="40"/)
  assert.doesNotMatch(html, /<script|iframe|alert\(1\)/)
})

test('scene widget and visual setter compile with the Vue compiler', async () => {
  for (const file of ['components/form-designer/widget/scene-widget.vue', 'components/scene/scene-designer.vue', 'components/scene/scene-chart.vue', 'components/scene/scene-vector-chart.vue', 'components/form-designer/widget/common-widget.vue', 'components/form-designer/widget/widget-attr.vue', 'components/form-designer/wrapper/pannel-wrapper.vue']) {
    const source = await readFile(new URL(file, root), 'utf8')
    const { descriptor, errors } = parse(source, { filename: file })
    assert.deepEqual(errors, [])
    assert.ok(compileScript(descriptor, { id: file }).content.length)
    assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: file, id: file }).errors, [])
  }
})
