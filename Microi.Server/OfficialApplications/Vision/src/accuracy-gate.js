/** 独立留出集验收。置信分数不参与准确率计算；未知输出计入覆盖率和召回损失。 */
export const REQUIRED_CAPABILITIES=['person','phoneUse','noHelmet','photography','unauthorizedEntry','workstationPresence']
export function evaluateAccuracy(dataset,{threshold=.9,minPositive=30,minNegative=30}={}){
  const errors=[]
  if(dataset?.protocol!=='VisionAccuracy/1')errors.push('验收集协议不匹配')
  if(dataset?.split!=='holdout'||dataset?.independentLabels!==true)errors.push('缺少独立标注的留出集')
  if(!Array.isArray(dataset?.cases)||!dataset.cases.length)errors.push('没有可评估样本')
  const rows=Array.isArray(dataset?.cases)?dataset.cases:[],ids=new Set(),metrics={}
  for(const row of rows){
    if(!row.id||ids.has(row.id))errors.push('样本编号缺失或重复');ids.add(row.id)
    if(!/^[a-f0-9]{64}$/.test(row.sourceSha256||'')||!row.group)errors.push('缺少原始素材摘要或场景分组')
    if(!REQUIRED_CAPABILITIES.includes(row.capability)||typeof row.expected!=='boolean'||![true,false,null].includes(row.predicted))errors.push('样本标签或输出无效')
  }
  for(const capability of REQUIRED_CAPABILITIES){
    const cases=rows.filter(r=>r.capability===capability),positive=cases.filter(r=>r.expected===true).length,negative=cases.filter(r=>r.expected===false).length
    const tp=cases.filter(r=>r.expected===true&&r.predicted===true).length,fp=cases.filter(r=>r.expected===false&&r.predicted===true).length,tn=cases.filter(r=>r.expected===false&&r.predicted===false).length,unknown=cases.filter(r=>r.predicted===null).length
    const accuracy=cases.length?(tp+tn)/cases.length:null,precision=tp+fp?tp/(tp+fp):null,recall=positive?tp/positive:null,specificity=negative?tn/negative:null,coverage=cases.length?1-unknown/cases.length:null
    const reasons=[]
    if(positive<minPositive||negative<minNegative)reasons.push('正/反例数量不足')
    if(new Set(cases.map(r=>r.group)).size<3)reasons.push('独立场景不足3组')
    if([accuracy,precision,recall,specificity,coverage].some(v=>v===null||v<=threshold))reasons.push('准确率/精确率/召回率/特异度/覆盖率未全部超过目标')
    metrics[capability]={samples:cases.length,positive,negative,tp,fp,tn,unknown,accuracy,precision,recall,specificity,coverage,passed:!reasons.length,reasons}
  }
  return {protocol:'VisionAccuracyReport/1',threshold,passed:!errors.length&&Object.values(metrics).every(m=>m.passed),errors:[...new Set(errors)],metrics}
}
