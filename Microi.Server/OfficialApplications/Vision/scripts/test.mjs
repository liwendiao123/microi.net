import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
const files=readdirSync(new URL('../tests',import.meta.url)).filter(n=>n.endsWith('.test.mjs')).map(n=>'tests/'+n);
const r=spawnSync(process.execPath,['--test',...files],{stdio:'inherit',windowsHide:true});process.exitCode=r.status??1;
