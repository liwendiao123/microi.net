/** 独立留出集验收。置信分数不参与准确率计算；未知输出计入覆盖率和召回损失。 */
export const REQUIRED_CAPABILITIES=['person','phoneUse','noHelmet','photography','unauthorizedEntry','workstationPresence']
const isSha256=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
function checkProvenance(dataset,rows,errors){
  const evidence=dataset?.provenance
  if(evidence?.protocol!=='VisionAccuracyProvenance/1'){errors.push('缺少冻结来源清单与曝光证据');return}
  // 摘要绑定可审计附件，不替代外部人工复核；本地JSON不能自行证明真实独立性。
  if(evidence.independentHumanReview!==true||!['annotationSha256','reviewReceiptSha256','exposureReceiptSha256'].every(key=>isSha256(evidence[key])))errors.push('缺少独立人工标注与曝光复核回执摘要')
  const development=Array.isArray(evidence.developmentRecordingSha256)?evidence.developmentRecordingSha256:[],holdout=Array.isArray(evidence.holdoutRecordingSha256)?evidence.holdoutRecordingSha256:[]
  if(!Array.isArray(evidence.developmentRecordingSha256)||!development.every(isSha256)||!holdout.length||!holdout.every(isSha256)||new Set(development).size!==development.length||new Set(holdout).size!==holdout.length)errors.push('开发与留出原片清单无效')
  if(holdout.some(hash=>development.includes(hash)))errors.push('开发与留出原片摘要交叉')
  const manifest=Array.isArray(evidence.sourceManifest)?evidence.sourceManifest:[],byId=new Map(),rootGroups=new Map(),imageOrigins=new Map(),usedRoots=new Set()
  if(manifest.length!==rows.length)errors.push('冻结来源清单与评估样本数量不一致')
  for(const item of manifest){
    if(!item||typeof item.id!=='string'||!item.id||byId.has(item.id)){errors.push('冻结来源清单编号缺失或重复');continue}
    byId.set(item.id,item)
    if(!isSha256(item.sourceSha256)||!isSha256(item.recordingSha256)||typeof item.group!=='string'||!item.group||!REQUIRED_CAPABILITIES.includes(item.capability)||typeof item.expected!=='boolean')errors.push('冻结来源清单字段无效')
    if(!holdout.includes(item.recordingSha256))errors.push('样本原片未登记在留出清单')
    usedRoots.add(item.recordingSha256)
    // 同一原片及派生图不能靠改场景名或跨能力复制伪造独立来源。
    if(rootGroups.has(item.recordingSha256)&&rootGroups.get(item.recordingSha256)!==item.group)errors.push('同一原片被标成多个独立场景')
    rootGroups.set(item.recordingSha256,item.group)
    const origin=JSON.stringify([item.recordingSha256,item.group])
    if(imageOrigins.has(item.sourceSha256)&&imageOrigins.get(item.sourceSha256)!==origin)errors.push('同一图片的原片或场景绑定不一致')
    imageOrigins.set(item.sourceSha256,origin)
  }
  if(usedRoots.size!==holdout.length||holdout.some(hash=>!usedRoots.has(hash)))errors.push('留出原片清单包含未绑定的来源')
  for(const row of rows){
    const item=byId.get(row?.id)
    if(!item||['id','capability','sourceSha256','group','expected'].some(key=>item[key]!==row?.[key]))errors.push('评估样本与冻结来源清单不一致')
  }
  const exposure=Array.isArray(evidence.exposure)?evidence.exposure:[],seen=new Set()
  if(exposure.length!==holdout.length)errors.push('留出原片曝光记录不完整')
  for(const item of exposure){
    if(!item||!holdout.includes(item.recordingSha256)||seen.has(item.recordingSha256)){errors.push('留出原片曝光绑定无效');continue}
    seen.add(item.recordingSha256)
    if(item.developmentSeen!==false||item.predictionsSeen!==false||item.labelsSeenByDeveloper!==false)errors.push('留出原片已曝光或曝光状态未知')
  }
  if(holdout.some(hash=>!seen.has(hash)))errors.push('留出原片缺少曝光记录')
}
export function evaluateAccuracy(dataset,{threshold=.9,minPositive=30,minNegative=30}={}){
  const errors=[]
  if(dataset?.protocol!=='VisionAccuracy/1')errors.push('验收集协议不匹配')
  if(dataset?.split!=='holdout'||dataset?.independentLabels!==true)errors.push('缺少独立标注的留出集')
  if(!Array.isArray(dataset?.cases)||!dataset.cases.length)errors.push('没有可评估样本')
  const rows=Array.isArray(dataset?.cases)?dataset.cases:[],ids=new Set(),imagesByCapability=new Set(),metrics={}
  checkProvenance(dataset,rows,errors)
  for(const row of rows){
    if(!row||typeof row!=='object'){errors.push('样本标签或输出无效');continue}
    if(!row.id||ids.has(row.id))errors.push('样本编号缺失或重复');ids.add(row.id)
    if(!isSha256(row.sourceSha256)||typeof row.group!=='string'||!row.group)errors.push('缺少原始素材摘要或场景分组')
    if(!REQUIRED_CAPABILITIES.includes(row.capability)||typeof row.expected!=='boolean'||![true,false,null].includes(row.predicted))errors.push('样本标签或输出无效')
    const imageKey=row.capability+':'+row.sourceSha256
    if(imagesByCapability.has(imageKey))errors.push('同一能力包含重复图片摘要');imagesByCapability.add(imageKey)
  }
  for(const capability of REQUIRED_CAPABILITIES){
    const cases=rows.filter(r=>r?.capability===capability),positive=cases.filter(r=>r.expected===true).length,negative=cases.filter(r=>r.expected===false).length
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
