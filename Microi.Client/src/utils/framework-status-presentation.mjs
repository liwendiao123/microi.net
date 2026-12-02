import { metricDisplay } from './framework-status-client.mjs';

export const ROTATION_INTERVAL_MS = 6000;

export function metricShortLabel(metric, text = (_key, fallback) => fallback) {
  const segments=(metric?.id||'').split('.'),gpuIndex=segments.indexOf('gpu');
  if(metric?.unit==='celsius') {
    const hardware = gpuIndex>=0?'GPU':segments.includes('cpu')?'CPU':'';
    const temperature = text('temperature','温度');
    return hardware ? `${hardware} ${temperature}` : temperature;
  }
  // provider可带租户命名空间，按完整语义段识别；GPU内存优先于通用内存，避免重复拼接“可用已用”。
  if(gpuIndex>=0&&segments.slice(gpuIndex+1).includes('memory'))return text('gpuMemory','显存');
  if(segments.includes('cpu'))return 'CPU';
  if(segments.includes('memory'))return text('memory','内存');
  if(segments.includes('disk'))return text('systemDisk','系统盘');
  if(segments.includes('data'))return text('dataDisk','数据盘');
  if(gpuIndex>=0)return 'GPU';
  return metric?.label||'运行状态';
}

export function metricIcon(metric) {
  const id=metric?.id||'';
  if(id.startsWith('memory.')||id.includes('.memory.'))return 'M4 7h16v10H4z M7 10v4m4-4v4m4-4v4m4-4v4 M6 17v3m4-3v3m4-3v3m4-3v3';
  if(/(^|\.)(disk|data)\./.test(id))return 'M5 4h14l2 10v6H3v-6z M3 14h18 M16 17h2 M7 7h10';
  if(/(^|\.)(cpu|gpu)\./.test(id))return 'M6 6h12v12H6z M9 9h6v6H9z M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4';
  return 'M3 12h4l3-7 4 14 3-7h4';
}

/** 视觉只换算同一真实指标；余量转占用，计数/温度没有分母时不杜撰百分比。 */
export function metricVisual(metric, now=Date.now(), staleAfterMs=30000) {
  const display=metricDisplay(metric,now,staleAfterMs),shortLabel=metricShortLabel(metric);
  const available=/\.available(?:Percent|Bytes)$/.test(metric?.id||'');
  let percent=null,label=metric?.label||shortLabel,detail=display.detail,value=display.value;
  if(available){
    const real=String(metric?.label||'');
    label=/(?:系统盘|数据盘|资源盘|[A-Z]:?盘)/i.test(real)?real.replace(/可用|剩余|余量/g,'已用'):shortLabel+'已用';
  }
  if(metric?.value!==null&&Number.isFinite(metric?.value)&&display.state!=='unavailable'){
    if(metric.unit==='percent')percent=metric.value;
    else if(metric.unit==='bytes'&&Number.isFinite(metric.total)&&metric.total>0)percent=metric.value/metric.total*100;
    if(percent!==null&&available)percent=100-percent;
    if(metric.unit==='bytes'&&Number.isFinite(metric.total)&&metric.total>0){
      const bytes=n=>metricDisplay({...metric,value:n},now,staleAfterMs).value;
      detail=['已用 '+bytes(available?Math.max(0,metric.total-metric.value):metric.value)+' / '+bytes(metric.total),display.detail].filter(Boolean).join(' · ');
    }else if(available&&metric.unit==='bytes'){value='—';detail='未获取总容量';}
  }
  if(percent!==null)percent=Math.max(0,Math.min(100,percent));
  if(percent!==null)value=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0}).format(percent)+'%';
  // 过期与缺值单独使用中性色，不能让旧低占用看起来仍然健康。
  const level=percent===null||display.state==='stale'||display.state==='unavailable'?0:percent<20?1:percent<40?2:percent<65?3:percent<85?4:5;
  return {...display,value,detail,percent,label,shortLabel,level};
}

const resourceKey=m=>(m?.id||'').replace(/\.(?:available|used)(?:Percent|Bytes)$/,'');
/** 同一资源百分比与容量合成一枚仪表，客户指标的顺序和空布局仍由原配置决定。 */
export function sectionGauges(metrics,now=Date.now(),staleAfterMs=30000){
 const groups=new Map();
 for(const metric of metrics){const key=resourceKey(metric);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(metric);}
 return [...groups.values()].map(items=>{
  const metric=items.find(m=>m.unit==='percent')||items[0],visual=metricVisual(metric,now,staleAfterMs),capacity=items.find(m=>m.unit==='bytes'&&Number.isFinite(m.total)&&m.total>0);
  return{...metric,visual:capacity?{...visual,detail:metricVisual(capacity,now,staleAfterMs).detail}:visual};
 });
}
