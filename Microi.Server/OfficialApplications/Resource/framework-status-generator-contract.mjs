import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

// Use the exact publish-time allowlist (including source digests and previous
// revisions). Do not execute any package engine or inject an editable API body.
const official = fs.readFileSync(new URL('./official-resource-api.js', import.meta.url), 'utf8');
const start = official.indexOf('function validateFrameworkStatusPackageContract(');
const end = official.indexOf('\nfunction validateV8FirstPackage(', start);
if (start < 0 || end <= start) throw Error('Framework status publish contract unavailable');
const run = new vm.Script(official.slice(start,end) + '\nvalidateFrameworkStatusPackageContract(file, model);');
export function validateGeneratorStatusKeys(file, model) {
  if (file !== 'app.microi.sys-config.json') return [];
  const text = value => String(value ?? '');
  const compareVersions = (a,b) => {
    const v = s => text(s).replace(/^v/i,'').split('.').map(Number);
    const x=v(a),y=v(b);
    for(let i=0;i<Math.max(x.length,y.length);i++) if((x[i]||0)!==(y[i]||0))return (x[i]||0)-(y[i]||0);
    return 0;
  };
  return Array.from(run.runInNewContext({file,model,text,compareVersions,
    asArray:v=>Array.isArray(v)?v:[],rowName:(v,k)=>text(v?.[k]).toLowerCase(),
    sha256:v=>createHash('sha256').update(v).digest('hex')},{timeout:1000}));
}
