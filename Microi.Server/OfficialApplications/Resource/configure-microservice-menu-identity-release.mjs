import {readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {advanceOfficialPackageVersion,validateOfficialPackageChangeLog} from './resource-sync-core.mjs';
const directory=dirname(fileURLToPath(import.meta.url)),file=resolve(directory,'app.microi.store.json');
const packageModel=JSON.parse(await readFile(file,'utf8')),info=packageModel.PackageInfo;
const target='v8.9.11',previous='v8.9.10',engine='v3.1.5';
if(![previous,target].includes(info.Version))throw Error('Unexpected marketplace package version; preserve newer delivery rather than overwrite');
const importer=(packageModel.SysApiEngines||[]).find(x=>x.ApiEngineKey==='import-microi-store-package');
if(importer?.Version!==engine||!importer.ApiV8Code.includes('BOUND_MICROSERVICE_MENU_IDENTITY_V1'))throw Error('Synchronize the approved importer into the marketplace package first');
for(const field of ['RequiredPlatformCapabilities','Capabilities']){
 const prior=info[field]||[];
 let replaced=false;
 info[field]=prior.flatMap(x=>{if(!String(x).startsWith('ApiEngine:import-microi-store-package@'))return [x];if(replaced)return [];replaced=true;return ['ApiEngine:import-microi-store-package@'+engine];});
 if(!replaced)info[field].push('ApiEngine:import-microi-store-package@'+engine);
 if(!info[field].includes('Installer:BoundMicroServiceMenuIdentityV1'))info[field].push('Installer:BoundMicroServiceMenuIdentityV1');
}
const title='保留已接管微服务菜单的稳定身份',content='导入器v3.1.5区分已绑定同一微服务页面的旧路由别名与尚未迁移的历史入口；升级和重复安装保留原菜单Id、URL、层级和角色权限，仅按显式Retire声明退役未接管壳。修复SaaS消息通知已迁移菜单每次升级被软删除并重建的问题，不自动恢复历史软删除菜单、不修改租户业务数据。';
if(info.Version===previous){info.ChangeLog={...info.ChangeLog,Title:title,ChangeType:'Fix',Content:content};advanceOfficialPackageVersion(info,target);}
else if(info.ChangeLog?.Version!==target||info.ChangeLog?.Title!==title||info.ChangeLog?.Content!==content)throw Error('Existing target delivery has different metadata');
const output=JSON.stringify(packageModel,null,2)+'\n';validateOfficialPackageChangeLog('app.microi.store.json',output);await writeFile(file,output,'utf8');console.log(JSON.stringify({Package:'app.microi.store.json',Version:info.Version,Importer:importer.Version}));

