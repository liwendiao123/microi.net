import fs from 'node:fs';
const rules=fs.readFileSync(new URL('../src/monitoring-rules.js',import.meta.url),'utf8').replace(/^export /gm,'');
const entry=fs.readFileSync(new URL('../engines/platform-vision-monitor.entry.js',import.meta.url),'utf8');
// 同一时序实现用于浏览器预览、Node回归和受信服务端；生成物参与源码CAS及商城资源快照。
fs.writeFileSync(new URL('../engines/platform-vision-monitor.js',import.meta.url),entry.trimEnd()+'\n\n\n'+rules);
