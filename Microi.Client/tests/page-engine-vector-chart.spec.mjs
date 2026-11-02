import test from 'node:test'
import assert from 'node:assert/strict'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { sceneVectorGeometry } from '../src/views/page-engine/engine/components/scene/scene-vector-geometry.js'

async function draw(option, width=600, height=250) {
  return renderToString(createSSRApp({render:()=>h('svg',sceneVectorGeometry(option,width,height,'test'))}))
}
test('vector donut preserves ring, gradient segments, center and legend using only native Vue SVG primitives',async()=>{
  const html=await draw({type:'donut',data:[{name:'种子期',value:8},{name:'成长期',value:9},{name:'成熟期',value:3}],centerLabel:'在驻主体'})
  assert.equal((html.match(/<circle/g)||[]).length,3)
  assert.equal((html.match(/<linearGradient/g)||[]).length,3)
  assert.match(html,/cx="226" cy="123" r="85"/)
  assert.match(html,/40\.0%/)
  assert.match(html,/在驻主体/)
  assert.doesNotMatch(html,/iframe|foreignObject|script/)
})
test('vector radar follows clockwise dimensions and labels, clamps out of range values and preserves full-score baseline',async()=>{
  const html=await draw({type:'radar',data:[{name:'C',score:25,full:25},{name:'A',score:50,full:20},{name:'R',score:-5,full:35},{name:'E',score:8,full:10},{name:'S',score:9,full:10}]})
  assert.equal((html.match(/<polygon/g)||[]).length,6)
  assert.equal((html.match(/<circle/g)||[]).length,5)
  assert.match(html,/stroke-dasharray="4 3"/)
  assert.match(html,/本期得分/)
})
test('vector line and rankings show real zero, escaped labels and bounded arrays without injected markup',async()=>{
  const line=await draw({type:'line',xAxis:['1月','2月'],series:[{name:'<script>bad</script>',data:[0,1]}]})
  assert.match(line,/&lt;script&gt;bad&lt;\/script&gt;/)
  assert.doesNotMatch(line,/<script>/)
  const bars=await draw({type:'hbars',data:[{name:'A',value:0},{name:'B',value:10}]})
  assert.match(bars,/排行|>0</)
  assert.equal((bars.match(/<rect/g)||[]).length,4)
  assert.deepEqual(sceneVectorGeometry({type:'unknown'},600,250,'x'),[])
  assert.deepEqual(sceneVectorGeometry({type:'line'},20,20,'x'),[])
})
