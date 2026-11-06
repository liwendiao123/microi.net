import {readFileSync,readdirSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

// 从实际集成组件的元数据提取身份，避免AI凭外部GoView版本猜chartKey/目录。
const root=fileURLToPath(new URL('../../Microi.Client/src/views/go-view/src/packages/components/',import.meta.url));
const entries=[];
function visit(dir){for(const item of readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,item.name);if(item.isDirectory())visit(p);else if(item.name==='index.ts'){
 const source=readFileSync(p,'utf8'), key=source.match(/\bkey:\s*['"]([^'"]+)['"]/), chartKey=source.match(/\bchartKey:\s*['"]([^'"]+)['"]/), conKey=source.match(/\bconKey:\s*['"]([^'"]+)['"]/);
 if(!key||!chartKey||!conKey)continue;
 const parts=path.relative(root,p).replaceAll('\\','/').split('/');
 const frame=source.match(/chartFrame:\s*ChartFrameEnum\.(\w+)/)?.[1];
 entries.push({key:key[1],chartKey:chartKey[1],conKey:conKey[1],title:source.match(/\btitle:\s*['"]([^'"]+)['"]/)?.[1]||key[1],package:parts[0],category:parts[1],categoryName:parts[1],chartFrame:({COMMON:'common',STATIC:'static',ECHARTS:'echarts',VCHART:'VChart',NAIVE_UI:'naiveUI'})[frame]||'static',image:source.match(/\bimage:\s*['"]([^'"]+)['"]/)?.[1]||'',source:path.relative(path.dirname(root),p).replaceAll('\\','/'),sourceSha256:createHash('sha256').update(source).digest('hex')});
}}}
visit(root);entries.sort((a,b)=>a.key.localeCompare(b.key));
const output=fileURLToPath(new URL('../src/go-view-catalog.json',import.meta.url));
const serialized=JSON.stringify({schemaVersion:1,engine:'Microi integrated GoView',components:entries},null,2)+'\n';
if(process.argv.includes('--check')){if(readFileSync(output,'utf8')!==serialized)throw new Error('GoView catalog drift; regenerate from current source.');}
else{mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,serialized);}
console.log(`GoView component catalog ${process.argv.includes('--check')?'checked':'generated'}: ${entries.length}`);
