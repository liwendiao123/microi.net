import fs from 'node:fs';
const input=process.argv[2]?new URL(process.argv[2],`file:///${process.cwd().replaceAll('\\','/')}/`):new URL('../src/monitoring-rules.js',import.meta.url);
const rules=fs.readFileSync(input,'utf8').replace(/^export /gm,'');
const entry=fs.readFileSync(new URL('../engines/platform-vision-media.entry.js',import.meta.url),'utf8');
// 使用应用已有同一统计实现，避免另造一套前后端累计口径。
fs.writeFileSync(new URL('../engines/platform-vision-media.js',import.meta.url),entry.trimEnd()+'\n\n'+rules);
