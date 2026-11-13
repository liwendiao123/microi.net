import test from 'node:test';
import assert from 'node:assert/strict';
import { metricVisual, metricIcon, metricShortLabel, sectionGauges, ROTATION_INTERVAL_MS } from '../src/utils/framework-status-presentation.mjs';

const now=Date.parse('2026-11-13T00:00:00Z');
const metric=(id,value,extra={})=>({id,label:'实际指标',unit:'percent',value,total:null,status:'ok',observedAtUtc:new Date(now).toISOString(),...extra});
test('占用五档边界含真实零值，不从服务端状态猜百分比',()=>{
  for(const [value,level] of [[0,1],[19.9,1],[20,2],[39.9,2],[40,3],[64.9,3],[65,4],[84.9,4],[85,5],[100,5]]){
    const result=metricVisual(metric('memory.usedPercent',value),now,30000);
    assert.equal(result.level,level);assert.equal(result.percent,value);assert.equal(result.state,'ok');
  }
});
test('磁盘与数据盘余量转为实际占用，低剩余空间必须使用高占用颜色',()=>{
  for(const id of ['disk.availablePercent','data.availablePercent']){
    const value=metricVisual(metric(id,8),now,30000);
    assert.equal(value.percent,92);assert.equal(value.value,'92%');assert.equal(value.level,5);assert.match(value.label,/已用/);
  }
});
test('显存字节通过真实总量计算百分比，计数与温度不伪装为占用率',()=>{
  const vram=metricVisual(metric('gpu.0.memory.usedBytes',6*1024**3,{unit:'bytes',total:8*1024**3,label:'显存'}),now,30000);
  assert.equal(vram.percent,75);assert.equal(vram.value,'75%');
  const count=metricVisual(metric('native.pending',4,{unit:'count',label:'等待任务'}),now,30000);
  assert.equal(count.percent,null);assert.equal(count.value,'4');assert.equal(count.level,0);
  assert.equal(metricVisual(metric('gpu.0.temperature',86,{unit:'celsius'}),now,30000).percent,null);
});
test('未知与过期保留事实语义，不进入健康占用档位',()=>{
  const unknown=metricVisual(metric('memory.usedPercent',null,{status:'unavailable'}),now,30000);
  assert.equal(unknown.value,'—');assert.equal(unknown.percent,null);assert.equal(unknown.level,0);
  const stale=metricVisual(metric('cpu.usedPercent',58),now+31000,30000);
  assert.equal(stale.value,'58%');assert.equal(stale.level,0);assert.equal(stale.state,'stale');
});
test('轮播时长固定且指标有可辨识图标及短名称',()=>{
  assert.equal(ROTATION_INTERVAL_MS,6000);
  for(const id of ['cpu.usedPercent','memory.usedPercent','disk.availablePercent','data.availablePercent','gpu.0.usedPercent','gpu.0.memory.usedBytes','native.pending']){
    assert(metricIcon({id}));assert(metricShortLabel({id,label:'等待任务'}));
  }
});
test('租户provider指标保留真实名称、占用语义和硬件图标，不硬编码项目Key',()=>{
  for(const [id,label,short] of [['tenant.host.cpu.usedPercent','主机CPU','CPU'],['tenant.host.memory.usedPercent','宿主内存','内存'],['tenant.host.disk.usedPercent','系统存储','系统盘'],['tenant.gpu.0.memory.usedPercent','GPU显存','显存']]){
    const value=metricVisual(metric(id,86,{label}),now,30000);assert.equal(value.label,label);assert.equal(value.value,'86%');assert.equal(value.level,5);assert.equal(metricShortLabel({id,label}),short);assert.notEqual(metricIcon({id}),metricIcon({id:'unknown.pending'}));
  }
});
test('命名空间内存/系统盘/数据盘使用语义短名，GPU memory优先显存，未知来源保留真实标签',()=>{
  for(const [id,label] of [['nz.host.cpu.usedPercent','CPU'],['nz.host.memory.usedPercent','内存'],['nz.host.disk.availablePercent','系统盘'],['nz.host.data.availablePercent','数据盘'],['nz.gpu.0.memory.usedPercent','显存'],['nz.gpu.0.usedPercent','GPU']])assert.equal(metricShortLabel({id,label:'原始长标签'}),label);
  assert.equal(metricShortLabel({id:'tenant.provider.queue.pending',label:'真实排队数'}),'真实排队数');
  const disk=metricVisual(metric('nz.host.disk.availablePercent',8,{label:'系统盘可用'}),now,30000);assert.equal(disk.label,'系统盘已用');assert.equal(disk.value,'92%');
});
test('命名空间availableBytes有总量时转占用，余量充足为低风险，余量不足为高风险',()=>{
  for(const [available,used,level] of [[92,8,1],[8,92,5]]){
    for(const [id,label] of [['nz.host.disk.availableBytes','系统盘已用'],['nz.host.data.availableBytes','数据盘已用']]){
      const v=metricVisual(metric(id,available*1024**3,{label:'存储可用',unit:'bytes',total:100*1024**3}),now,30000);assert.equal(v.percent,used);assert.equal(v.value,used+'%');assert.equal(v.level,level);assert.equal(v.label,label);
    }
  }
});
test('availableBytes缺少总量无法确定已用，诚实显示未知且不参与占用档位',()=>{
  const v=metricVisual(metric('nz.host.data.availableBytes',8*1024**3,{label:'资源盘可用',unit:'bytes'}),now,30000);assert.equal(v.percent,null);assert.equal(v.value,'—');assert.equal(v.level,0);assert.equal(v.label,'资源盘已用');assert.equal(v.detail,'未获取总容量');
  const unknown=metricVisual(metric('nz.host.data.availableBytes',null,{label:'资源盘可用',unit:'bytes',total:100,status:'unavailable'}),now,30000);assert.equal(unknown.value,'—');assert.equal(unknown.level,0);
});

test('圆形资源详情把磁盘余量转换为已用容量与总量，不把available标签暴露成占用',()=>{
 const v=metricVisual(metric('disk.C.availableBytes',75*1024**3,{unit:'bytes',total:100*1024**3,label:'C盘可用'}),now,30000);
 assert.equal(v.percent,25);assert.equal(v.label,'C盘已用');assert.equal(v.detail,'已用 25 GiB / 100 GiB');
 const unavailable=metricVisual(metric('disk.D.availableBytes',null,{unit:'bytes',total:100*1024**3,label:'D盘可用',status:'unavailable'}),now,30000);
 assert.equal(unavailable.label,'D盘已用');assert.equal(unavailable.value,'—');assert.equal(unavailable.percent,null);
});
test('资源详情同一内存/磁盘容量合并为一枚仪表，多个盘/GPU显存/温度保持各自真实身份',()=>{
 const items=[metric('memory.usedPercent',25,{label:'内存已用'}),metric('memory.usedBytes',4*1024**3,{unit:'bytes',total:16*1024**3}),metric('disk.C.usedPercent',40,{label:'C盘已用',mountPoint:'C:\\'}),metric('disk.D.availablePercent',75,{label:'D盘可用',mountPoint:'D:\\'}),metric('disk.D.availableBytes',75*1024**3,{unit:'bytes',total:100*1024**3}),metric('gpu.0.memory.usedBytes',6*1024**3,{unit:'bytes',total:8*1024**3,label:'显存已用'}),metric('gpu.0.temperature',86,{unit:'celsius',label:'GPU温度'})];
 const gauges=sectionGauges(items,now,30000);assert.equal(gauges.length,5);assert.equal(gauges[0].visual.detail,'已用 4 GiB / 16 GiB');
 assert.equal(gauges[1].mountPoint,'C:\\');assert.equal(gauges[2].mountPoint,'D:\\');assert.equal(gauges[2].visual.value,'25%');assert.equal(gauges[2].visual.detail,'已用 25 GiB / 100 GiB');assert.equal(gauges[3].visual.value,'75%');assert.equal(gauges[4].visual.value,'86 °C');assert.equal(gauges[4].visual.percent,null);
});
