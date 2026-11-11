import {readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url));
const file=resolve(root,'app.microi.saas-engine.json');
const pkg=JSON.parse(await readFile(file,'utf8'));
const tables=pkg.DiyTables.filter(t=>t.Name==='sys_osclients');
if(tables.length!==1)throw Error('Unique canonical SaaS table required');
const old=tables[0].SubmitAfterServerV8||'';
const incoming=await readFile(resolve(root,'sys-osclients-submit-after.js'),'utf8');
const hash=createHash('sha256').update(old).digest('hex');
const reviewed=['d642edb86d6c5a999c86831b2bc03d80a2bc0022db7376dfc748e85956b60dfb',
 'dce6c2a80b39a67e3db9afe38a53337c1686281b519275bf7e67164cc141de0c'];
if(old!==incoming&&!reviewed.includes(hash))throw Error('Unknown SaaS event candidate; preserve it for reviewed merge');
if(old!==incoming){tables[0].SubmitAfterServerV8=incoming;await writeFile(file,JSON.stringify(pkg,null,2)+'\n','utf8');}
console.log(JSON.stringify({Table:'sys_osclients',Event:'SubmitAfterServerV8',Version:'v1.0.1',Changed:old!==incoming,PackageVersionUnchanged:pkg.PackageInfo.Version}));
