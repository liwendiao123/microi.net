import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url),postcss=require('postcss'),{parse,compileStyle,compileTemplate,compileScript}=require('vue/compiler-sfc')
const read=name=>fs.readFileSync(new URL('../'+name,import.meta.url),'utf8')
const spec=JSON.parse(read('MCI-DESIGN.md').match(/```json\n([\s\S]*?)\n```/)[1])
const names=['monitor-workbench','monitor-layout','monitor-console','monitor-theme','image-console','console-viewport','console-shell']
test('theme output is generated exactly from the versioned design contract',()=>{
 assert.equal(spec.version,1)
 let expected='/* Generated from MCI-DESIGN.md machine tokens; keep one source of truth. */\n'
 for(const [name,tokens] of Object.entries(spec.tokens)){let selector=name==='shared'?'.vision-mode-root':'.vision-mode-root[data-console-theme="'+name+'"]';if(name==='shared'||name==='dark')selector+=',\n[data-mci-ui-root="microi-vision"][data-presentation="standalone"]';expected+=selector+' {\n'+Object.entries(tokens).map(([k,v])=>'  '+k+': '+v+';').join('\n')+'\n}\n'}
 assert.equal(read('src/pages/monitor-theme.css'),expected)
 assert.deepEqual(Object.keys(spec.tokens.light),Object.keys(spec.tokens.dark))
})
const luminance=hex=>{const rgb=hex.slice(1).match(/../g).map(s=>parseInt(s,16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]}
const contrast=(a,b)=>{const values=[luminance(a),luminance(b)].sort((a,b)=>b-a);return (values[0]+.05)/(values[1]+.05)}
test('both themes meet text contrast for actual opaque panel, status and frame surfaces',()=>{
 for(const name of ['light','dark']){
  const t={...spec.tokens.shared,...spec.tokens[name]},v=key=>t['--mci-vision-'+key]
  for(const [foreground,background] of [['ink','panel'],['muted','panel'],['muted','soft'],['accent','panel'],['good','panel'],['warning','warning-surface'],['danger','danger-surface'],['frame-text','frame'],['frame-text','frame-raised'],['frame-muted','frame-raised'],['hud','frame'],['hud','frame-raised'],['hud-good','frame-raised'],['hud-warning','frame-warning'],['hud-danger','frame-danger']])assert(contrast(v(foreground),v(background))>=4.5,`${name} ${foreground}/${background}`)
 }
})
test('styles and Vue templates compile without a browser or new renderer',()=>{
 for(const name of names){const source=read('src/pages/'+name+'.css');assert.doesNotThrow(()=>postcss.parse(source));assert.deepEqual(compileStyle({source,filename:name+'.css',id:'data-v-console',scoped:true}).errors,[])}
 for(const name of ['MonitorPage','WorkbenchRouter','WorkbenchPage']){
  const filename=name+'.vue',{descriptor,errors}=parse(read('src/pages/'+filename),{filename});assert.deepEqual(errors,[])
  const script=compileScript(descriptor,{id:'console-test'}),compiled=compileTemplate({source:descriptor.template.content,filename,id:'console-test',compilerOptions:{bindingMetadata:script.bindings}})
  assert.deepEqual(compiled.errors,[])
 }
})
test('decorative loops and whole-screen blur are absent from the final console layers',()=>{
 for(const name of ['monitor-workbench','monitor-console','image-console']){
  const css=postcss.parse(read('src/pages/'+name+'.css'))
  css.walkDecls(/^animation/,d=>assert(!d.value.includes('infinite'),`${name}: ${d.value}`))
 }
 for(const name of ['monitor-console','image-console']){
  const css=postcss.parse(read('src/pages/'+name+'.css'));let removedBlur=false
  css.walkDecls('backdrop-filter',d=>{assert.equal(d.value,'none');removedBlur=true});assert(removedBlur)
 }
})
test('responsive branches retain touch controls, both mobile orientations and reduced-motion fallback',()=>{
 const css=postcss.parse(read('src/pages/monitor-console.css')),media=[]
 css.walkAtRules('media',r=>media.push(r.params))
 assert(media.some(x=>/max-width:800px/.test(x)));assert(media.some(x=>/max-width:360px/.test(x)))
 assert(media.some(x=>/orientation:landscape/.test(x)));assert(media.some(x=>/prefers-reduced-motion:reduce/.test(x)))
 const src=read('src/pages/MonitorPage.vue')
 assert.match(src,/aria-label="切换前后摄像头"/);assert.match(src,/class="mci-action-short"/)
 assert.match(src,/active:running&&serverOnline/)
 assert.match(src,/v-if="typeof activeZone\?\.attendance==='number'&&Number\.isFinite\(activeZone.attendance\)"/)
})
