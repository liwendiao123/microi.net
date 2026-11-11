import {readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {advanceOfficialPackageVersion,validateOfficialPackageChangeLog} from './resource-sync-core.mjs';

// 仅准备下一官方商城候选；由统一发布协调者在refresh之后执行，不修改已发布快照或共同基线。
const directory=dirname(fileURLToPath(import.meta.url)),file=resolve(directory,'app.microi.store.json');
const packageModel=JSON.parse(await readFile(file,'utf8')),info=packageModel.PackageInfo;
const previous='v8.9.11',target='v8.9.12',engine='v3.1.6';
if(![previous,target].includes(info.Version))throw Error('Unexpected marketplace package version; preserve newer delivery');
const importer=(packageModel.SysApiEngines||[]).find(x=>x.ApiEngineKey==='import-microi-store-package');
if(importer?.Version!==engine||!importer.ApiV8Code.includes('BOUND_MICROSERVICE_MENU_PREIMPORT_IDENTITY_V1'))
 throw Error('Refresh the approved importer into the marketplace package first');
for(const field of ['RequiredPlatformCapabilities','Capabilities']){
 const prior=info[field]||[];let replaced=false;
 info[field]=prior.flatMap(x=>{if(!String(x).startsWith('ApiEngine:import-microi-store-package@'))return [x];if(replaced)return [];replaced=true;return ['ApiEngine:import-microi-store-package@'+engine];});
 if(!replaced)info[field].push('ApiEngine:import-microi-store-package@'+engine);
 if(!info[field].includes('Installer:BoundMicroServiceMenuPreimportIdentityV1'))info[field].push('Installer:BoundMicroServiceMenuPreimportIdentityV1');
}
const title='菜单插入前复用已绑定的原菜单身份';
const content='导入器v3.1.6在菜单插入前恢复目标微服务绑定，按实际服务、页面、路由及声明的旧URL别名复用唯一活动原菜单，保留Id、URL、父级、排序和角色链接，避免先插入稳定URL后迁移回旧地址的唯一值冲突。读取失败、不完整和多个活动身份继续拒绝；历史重复菜单通过正式菜单恢复工具处理，不删除旧任务或自动合并权限。';
if(info.Version===previous){info.ChangeLog={...info.ChangeLog,Title:title,ChangeType:'Fix',Content:content};advanceOfficialPackageVersion(info,target);}
else if(info.ChangeLog?.Version!==target||info.ChangeLog?.Title!==title||info.ChangeLog?.Content!==content)
 throw Error('Existing target delivery has different changelog metadata');
const output=JSON.stringify(packageModel,null,2)+'\n';validateOfficialPackageChangeLog('app.microi.store.json',output);
await writeFile(file,output,'utf8');console.log(JSON.stringify({Package:'app.microi.store.json',Version:info.Version,Importer:importer.Version}));
