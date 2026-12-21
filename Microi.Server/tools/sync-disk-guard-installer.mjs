import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const source=path.join(root,'Microi.Server/Microi.Panel/HostMaintenance');
const platform=path.join(root,'数据库、案例、文档、资料','install-microi.sh');
const panel=path.join(root,'数据库、案例、文档、资料','install-microi-panel.sh');
const targets=process.argv.includes('--panel-only')?[panel]:[platform,panel];
const cswork=path.join(root,'microi.cswork','install-microi.sh');
if(process.argv.includes('--cswork-only')) targets.splice(0,targets.length,cswork);
else if(!process.argv.includes('--panel-only')&&fs.existsSync(cswork)) targets.push(cswork);
const open='# MICROI_DISK_GUARD_GENERATED_BEGIN',close='# MICROI_DISK_GUARD_GENERATED_END';
const manifest=JSON.parse(fs.readFileSync(path.join(source,'native-release.json'),'utf8'));
const cases=['linux-x64','linux-arm64'].map(platform=>{
    const artifact=manifest[platform];
    if(!artifact) return `    ${platform}) printf 'Microi：该架构的 .NET 宿主磁盘维护制品尚未发布。\\n' >&2; exit 1 ;;`;
    assert.match(artifact.sha256,/^[a-f0-9]{64}$/);
    assert.match(artifact.url,/^https:\/\/file\.microi\.net\/[a-zA-Z0-9/_.%-]+$/);
    return `    ${platform}) expected='${artifact.sha256}'; url='${artifact.url}' ;;`;
}).join('\n');
const installer=fs.readFileSync(path.join(source,'install.sh'),'utf8').replace(/\r\n/g,'\n').trimEnd();
let template=fs.readFileSync(path.join(source,'installer-functions.sh'),'utf8').replace(/\r\n/g,'\n').trimEnd();
assert.equal(template.split('@@GUARD_RELEASE_CASES@@').length,2);assert.equal(template.split('@@INSTALL_SOURCE@@').length,2);
assert(!installer.includes('\nMICROI_DISK_GUARD_INSTALL_SOURCE\n'));
template=template.replace('@@GUARD_RELEASE_CASES@@',()=>cases).replace('@@INSTALL_SOURCE@@',()=>installer);
const block=open+'\n'+template+'\n'+close+'\n';
const {panel:panelRelease, csworkPanel}=manifest;
for (const [release, origin] of [[panelRelease, 'https://file.microi.net'], [csworkPanel, 'https://static.chongstech.com']]) {
    if (!release) continue;
    const url=new URL(release.url);
    assert.equal(url.origin, origin);
    assert.match(url.pathname,/^[a-zA-Z0-9/_.%-]+$/);
    assert(!url.search && !url.hash && !url.username && !url.password);
    assert.match(release.sha256,/^[a-f0-9]{64}$/);
}
for(const target of targets){
const before=fs.readFileSync(target,'utf8').replace(/\r\n/g,'\n');
const begin=before.indexOf(open),end=before.indexOf(close);
const targetBlock=target===cswork?block.replace(/Microi([：:])/g,'CSWork$1'):block;
let next;
if(begin<0){assert.equal(end,-1);const anchor=target.endsWith('install-microi-panel.sh')?'panel_select_install_scope(){':'SCRIPT_VERSION=';const index=before.indexOf(anchor);assert(index>0);next=before.slice(0,index)+targetBlock+'\n'+before.slice(index);}
else {assert(end>begin);next=before.slice(0,begin)+targetBlock+before.slice(end+close.length+1);}
if(!target.endsWith('install-microi-panel.sh')){
    const panelBlock=/^  # MICROI_PANEL_INSTALL_RELEASE_BEGIN\n[\s\S]*?^  # MICROI_PANEL_INSTALL_RELEASE_END/m;
    assert.match(next,panelBlock);
    const release=target===cswork?csworkPanel:panelRelease;
    const missingBrand=target===cswork?'CSWork':'Microi';
    const pinned=release
        ? `  local panel_url='${release.url}'\n  local panel_sha='${release.sha256}'`
        : `  printf '${missingBrand}：新的独立面板安装器暂未发布。\\n' >&2; return 1`;
    next=next.replace(panelBlock,()=>`  # MICROI_PANEL_INSTALL_RELEASE_BEGIN\n${pinned}\n  # MICROI_PANEL_INSTALL_RELEASE_END`);
}
if(process.argv.includes('--check')){assert.equal(before,next,'Installer embedded host maintenance source is stale');}
else fs.writeFileSync(target,next,'utf8');
}
console.log(JSON.stringify({check:process.argv.includes('--check'),installerSha256:createHash('sha256').update(installer+'\n').digest('hex'),platforms:Object.keys(manifest),bytes:Buffer.byteLength(block)}));
