import { h } from 'vue'

const palette = [['#22d3ee','#0891b2'],['#3b82f6','#1d4ed8'],['#8b5cf6','#6d28d9'],['#34d399','#059669'],['#fbbf24','#f59e0b'],['#fb7185','#ef4444']]
const number = value => Number.isFinite(Number(value)) ? Number(value) : 0
const fixed = value => Number(value.toFixed(1))
const integer = value => String(Math.round(number(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const decimal = value => number(value).toFixed(1)
const valueText = value => Math.abs(number(value) % 1) > .001 ? decimal(value) : integer(value)
const axisText = value => Math.abs(value) >= 10000 ? `${Number((value / 10000).toFixed(1))}万` : valueText(value)
const niceMax = value => {
  if (!(value > 0)) return 1
  const base = 10 ** Math.floor(Math.log10(value))
  return [1,1.5,2,2.5,3,4,5,6,8,10].find(step => step * base >= value) * base
}
const wrap = (value, max) => {
  let valueText = String(value ?? '')
  if (valueText.length <= max) return [valueText]
  const lines = [], match = valueText.match(/^([A-Za-z]+\s*)([\s\S]*)$/)
  if (match?.[2]) { lines.push(match[1].trim()); valueText = match[2] }
  const per = Math.ceil(valueText.length / Math.ceil(valueText.length / max))
  for (let i = 0; i < valueText.length; i += per) lines.push(valueText.slice(i, i + per))
  return lines
}
const text = (x, y, value, options = {}) => h('text', { x: fixed(x), y: fixed(y), fill: options.fill || '#9fb8d8', 'font-size': options.size || 10, 'text-anchor': options.anchor, 'font-weight': options.weight, 'font-family': options.mono ? 'monospace' : undefined }, String(value ?? ''))
const linear = (id, from, to, horizontal = false, alpha = false) => h('linearGradient', { id, x1: 0, y1: 0, x2: horizontal ? 1 : 0, y2: horizontal ? 0 : 1 }, [h('stop', { offset: '0%', 'stop-color': from, 'stop-opacity': alpha ? .42 : undefined }),h('stop', { offset: '100%', 'stop-color': to, 'stop-opacity': alpha ? 0 : undefined })])

/**
 * 通用矢量图表皮肤。所有 SVG 都由 Vue 原语生成；保存配置只提供类型、数据与几何选项，
 * 不接受 SVG/HTML 字符串或脚本。坐标随真实容器变化，颜色/图例/精度保持可审计。
 */
export function sceneVectorGeometry(option, width, height, identity, showTip = () => {}, hideTip = () => {}) {
  const W = Math.round(width), H = Math.round(height), o = option || {}, body = [], defs = []
  if (W < 60 || H < 40) return []
  const mark = (tag, attrs, tip, index = 0) => h(tag, { ...attrs, class: 'pe-scene-vector-mark pe-scene-vector-enter', style: { animationDelay: `${index * 50}ms` }, onPointerenter: event => showTip(tip, event), onPointermove: event => showTip(tip, event), onPointerleave: hideTip }, [h('title', tip.join(' · '))])
  const data = (Array.isArray(o.data) ? o.data : []).slice(0, 500).filter(Boolean).map(item => ({ ...item, value: o.round ? Math.round(number(item.value) * number(o.valueScale ?? 1)) : number(item.value) * number(o.valueScale ?? 1), name: o.nameMap?.[item.name] || item.name }))
  if (o.type === 'donut') {
    const list = data.filter(item => item.value > 0), total = list.reduce((sum, item) => sum + item.value, 0)
    if (!total) return []
    const legend = o.legend !== false, legendW = legend ? Math.min(148, Math.round(W * .36)) : 0
    const cx = (W - legendW) / 2, cy = H / 2 - 2, R = Math.max(36, Math.min(H * .4, (W - legendW) * .44)), thickness = R * .3, mid = R - thickness / 2
    let cumulative = 0
    list.forEach((item, index) => {
      const colors = o.colors?.[index] || palette[index % palette.length], id = `${identity}-donut-${index}`, fraction = item.value / total, segment = Math.max(.5, fraction * 100 - .9)
      defs.push(linear(id, colors[0], colors[1], true))
      body.push(mark('circle', { cx: fixed(cx), cy: fixed(cy), r: fixed(mid), fill: 'none', stroke: `url(#${id})`, 'stroke-width': fixed(thickness), 'stroke-dasharray': `${segment.toFixed(2)} ${(100-segment).toFixed(2)}`, 'stroke-dashoffset': (-cumulative * 100).toFixed(2), transform: `rotate(-90 ${fixed(cx)} ${fixed(cy)})` }, [item.name, `${valueText(item.value)} · ${decimal(fraction * 100)}%`], index))
      cumulative += fraction
    })
    body.push(text(cx,cy-1,o.centerValue || integer(total),{fill:'#eaf7ff',size:Math.max(17,Math.round(R*.32)),anchor:'middle',weight:700,mono:true}),text(cx,cy+15,o.centerLabel || '合计',{fill:'#9fc6e8',size:10,anchor:'middle'}))
    if (legend) { const lx=W-legendW+4, ly=cy-list.length*21/2+8; list.forEach((item,index) => { body.push(h('rect',{x:fixed(lx),y:fixed(ly+index*21-8),width:8,height:8,rx:2,fill:(o.colors?.[index]||palette[index%palette.length])[0]}),text(lx+13,ly+index*21,item.name,{fill:'#cfe2f8',size:10}),text(W-2,ly+index*21,`${decimal(item.value/total*100)}%`,{fill:'#7f97b7',size:9,anchor:'end'})) }) }
  } else if (o.type === 'radar') {
    const list = data.filter(item => number(item.full)>0)
    if (!list.length) return []
    const cx=W/2,cy=H/2+2,R=Math.max(48,Math.min(W*.33,H*.31)),count=list.length
    const point=(index,radius)=>[cx+Math.cos(-Math.PI/2+index*2*Math.PI/count)*radius,cy+Math.sin(-Math.PI/2+index*2*Math.PI/count)*radius]
    const points = radius => list.map((_,index)=>point(index,radius).map(fixed).join(',')).join(' ')
    for (let ring=1;ring<=4;ring++) body.push(h('polygon',{points:points(R*ring/4),fill:'none',stroke:'rgba(90,130,190,.20)','stroke-width':1}))
    const fullPoints=[],scorePoints=[],dots=[]
    list.forEach((item,index)=>{const [x,y]=point(index,R),angle=-Math.PI/2+index*2*Math.PI/count,[lx,ly]=point(index,R+14),ratio=Math.max(0,Math.min(1,number(item.score)/Math.max(1,number(item.full)))),[sx,sy]=point(index,R*ratio);body.push(h('line',{x1:fixed(cx),y1:fixed(cy),x2:fixed(x),y2:fixed(y),stroke:'rgba(90,130,190,.26)'}),text(lx,ly+3,item.name,{size:10,anchor:Math.abs(Math.cos(angle))<.25?'middle':Math.cos(angle)>0?'start':'end'}));fullPoints.push(`${fixed(x)},${fixed(y)}`);scorePoints.push(`${fixed(sx)},${fixed(sy)}`);dots.push(mark('circle',{cx:fixed(sx),cy:fixed(sy),r:3.4,fill:'#22d3ee'},[item.name,`${decimal(item.score)} / ${integer(item.full)} 分`]))})
    body.push(h('polygon',{points:fullPoints.join(' '),fill:'none',stroke:'rgba(139,92,246,.7)','stroke-dasharray':'4 3'}),h('polygon',{points:scorePoints.join(' '),fill:'rgba(34,211,238,.16)',stroke:'#22d3ee','stroke-width':2,'stroke-linejoin':'round',class:'pe-scene-vector-enter'}),...dots)
    const ly=H-6
    body.push(h('rect',{x:10,y:ly-8,width:8,height:8,rx:2,fill:'#22d3ee'}),text(23,ly,o.legendA||'本期得分'),h('rect',{x:100,y:ly-8,width:8,height:8,rx:2,fill:'none',stroke:'#8b5cf6','stroke-dasharray':'2 2'}),text(113,ly,o.legendB||'维度满分'))
  } else if (o.type === 'line') {
    const xs=Array.isArray(o.xAxis)?o.xAxis.slice(0,500):[],series=(Array.isArray(o.series)?o.series:[]).slice(0,20).filter(item=>Array.isArray(item.data)&&item.data.length)
    if (!xs.length||!series.length) return []
    const L=34,R=10,T=o.legend===false?14:26,B=22,pw=W-L-R,ph=H-T-B,max=niceMax(Math.max(...series.flatMap(item=>item.data.slice(0,500).map(number))))
    if(pw<60||ph<40)return[]
    for(let i=0;i<=4;i++){const y=T+ph*i/4;body.push(h('line',{x1:L,y1:fixed(y),x2:L+pw,y2:fixed(y),stroke:'rgba(90,130,190,.14)','stroke-dasharray':'3 3'}),text(L-6,y+4,axisText(max*(1-i/4)),{fill:'#7f97b7',size:9,anchor:'end'}))}
    const step=Math.max(1,Math.ceil(xs.length/Math.max(3,Math.floor(pw/46))))
    xs.forEach((item,index)=>{if(index%step===0||index===xs.length-1)body.push(text(L+pw*(xs.length>1?index/(xs.length-1):.5),T+ph+15,item,{fill:'#8fa9c9',size:9,anchor:'middle'}))})
    let legendX=L
    series.forEach((item,index)=>{const colors=palette[index%palette.length],id=`${identity}-line-${index}`,pts=item.data.slice(0,xs.length).map((v,i)=>[L+pw*(xs.length>1?i/(xs.length-1):.5),T+ph*(1-Math.min(1,number(v)/max))]),poly=pts.map(point=>point.map(fixed).join(',')).join(' ');defs.push(linear(id,colors[0],colors[0],false,true));if(o.area!==false)body.push(h('polygon',{points:`${poly} ${fixed(L+pw)},${fixed(T+ph)} ${L},${fixed(T+ph)}`,fill:`url(#${id})`,class:'pe-scene-vector-enter'}));body.push(h('polyline',{points:poly,fill:'none',stroke:colors[0],'stroke-width':2,'stroke-linejoin':'round','stroke-linecap':'round',class:'pe-scene-vector-enter'}));pts.forEach((point,i)=>body.push(mark('circle',{cx:fixed(point[0]),cy:fixed(point[1]),r:3.2,fill:'#0a1a33',stroke:colors[0],'stroke-width':2},[xs[i],`${item.name}：${valueText(item.data[i])}`])));if(o.legend!==false){body.push(h('rect',{x:legendX,y:5,width:8,height:8,rx:2,fill:colors[0]}),text(legendX+12,13,item.name));legendX+=22+String(item.name).length*10}})
  } else if (o.type === 'hbars') {
    if(!data.length)return[]
    const count=data.length,gap=Math.max(5,Math.min(12,(H-24)/count*.32)),barHeight=Math.max(4,Math.min(14,(H-24-gap*(count-1))/count)),labelChars=Math.max(...data.map(item=>String(item.name).length)),x0=Math.min(Math.round(W*.38),labelChars*11+8),bw=Math.max(24,W-x0-48),max=Math.max(1,...data.map(item=>item.value)),y0=(H-(count*barHeight+(count-1)*gap))/2,id=`${identity}-hbar`
    defs.push(linear(id,'#22d3ee','#3b82f6',true))
    data.forEach((item,index)=>{const y=y0+index*(barHeight+gap),w=Math.max(2,bw*item.value/max),rx=fixed(Math.min(4,barHeight/2));body.push(text(x0-8,y+barHeight*.8,item.name,{fill:'#bfe3ff',size:10,anchor:'end'}),h('rect',{x:fixed(x0),y:fixed(y),width:fixed(bw),height:fixed(barHeight),rx,fill:'rgba(90,130,190,.12)'}),mark('rect',{x:fixed(x0),y:fixed(y),width:fixed(w),height:fixed(barHeight),rx,fill:`url(#${id})`},[item.name,integer(item.value)+(o.unit||'')],index),text(x0+w+6,y+barHeight*.8,integer(item.value)+(o.unit||''),{fill:'#c9ecff',size:9}))})
  } else if (o.type === 'vbars') {
    if(!data.length)return[]
    const L=30,R=8,T=20,B=30,pw=W-L-R,ph=H-T-B,max=niceMax(Math.max(...data.map(item=>item.value)))
    if(pw<50||ph<40)return[]
    for(let i=0;i<=4;i++){const y=T+ph*i/4;body.push(h('line',{x1:L,y1:fixed(y),x2:L+pw,y2:fixed(y),stroke:'rgba(90,130,190,.14)','stroke-dasharray':'3 3'}),text(L-5,y+4,axisText(max*(1-i/4)),{fill:'#7f97b7',size:8,anchor:'end'}))}
    const slot=pw/data.length,bw=Math.min(44,slot*.5),id=`${identity}-vbar`;defs.push(linear(id,'#8b5cf6','#22d3ee'))
    data.forEach((item,index)=>{const barHeight=ph*Math.min(1,item.value/max),x=L+slot*index+(slot-bw)/2,cx=L+slot*(index+.5);body.push(mark('rect',{x:fixed(x),y:fixed(T+ph-barHeight),width:fixed(bw),height:fixed(Math.max(1,barHeight)),rx:4,fill:`url(#${id})`},[item.name,integer(item.value)+(o.unit||'')],index),text(cx,T+ph-barHeight-5,integer(item.value),{fill:'#c9ecff',size:9,anchor:'middle'}));wrap(item.name,W<420?4:5).forEach((line,i)=>body.push(text(cx,T+ph+13+i*11,line,{fill:'#8fa9c9',size:9,anchor:'middle'})))})
  }
  return body.length ? [h('defs',defs),...body] : []
}
