import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm,symlink,lstat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {snapshotCandidate,changedCandidate} from '../../tools/release-candidate.mjs';
import {snapshotMobileTestInputs} from '../../tools/release-mobile-test-inputs.mjs';

const workspace=fileURLToPath(new URL('../../../',import.meta.url));
const contractName='Microi.Server/tools/release-mobile-test-inputs.json';
const contractBytes=await readFile(path.join(workspace,contractName));
const contract=JSON.parse(contractBytes);
const childNames=['microi.uniapp/src/tenants/xjy/components/task-payment-order.vue','microi.uniapp/src/tenants/xjy/components/task-service-date.vue'];
const sourceNames=[...contract.files,...contract.nativePages,...childNames];

async function fixture(t){
 const parent=path.join(workspace,'.tmp');await mkdir(parent,{recursive:true});
 const root=await mkdtemp(path.join(parent,'mobile-release-closure-tests-'));
 // 夹具只复制明确已消费的少量原文，测试结束归还自身目录，不复制仓库/依赖或运行客户请求。
 t.after(async()=>{const stat=await lstat(root);assert.equal(stat.isSymbolicLink(),false);await rm(root,{recursive:true});});
 execFileSync('git',['init','--quiet'],{cwd:root,windowsHide:true});
 execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','--quiet','-m','fixture'],{cwd:root,windowsHide:true});
 for(const name of [contractName,contract.consumer,...sourceNames]){
  await mkdir(path.dirname(path.join(root,name)),{recursive:true});
  await writeFile(path.join(root,name),await readFile(path.join(workspace,name)));
 }
 return root;
}

test('versioned closure matches the actual public wrapper, both readers, seven page fixtures and two direct SFC imports',async()=>{
 assert.equal(contract.schemaVersion,1);assert.equal(contract.files.length,5);assert.equal(contract.nativePages.length,7);
 const wrapper=await readFile(path.join(workspace,contract.consumer),'utf8');
 for(const name of contract.files.filter(name=>name.startsWith('microi.uniapp/scripts/')))
  assert.ok(wrapper.includes(name.replace('microi.uniapp/','../../../microi.uniapp/')));
 const files=await snapshotMobileTestInputs(workspace);
 assert.deepEqual(Object.keys(files).sort(),[contractName,contract.consumer,...sourceNames].sort());
 for(const name of sourceNames)assert.match(files[name],/^[a-f0-9]{64}$/);
});

for(const policy of ['Full','PlatformRelease'])test(`${policy} freezes every actual login regression input while unselected customer delivery remains independent`,async t=>{
 const root=await fixture(t),snapshot=()=>snapshotCandidate(root,['.'],{testPolicy:policy});
 const before=await snapshot();
 for(const name of [contractName,...sourceNames])assert.match(before.files[name],/^[a-f0-9]{64}$/);
 const unselected=['microi.uniapp/package.json','microi.uniapp/tests/task-payment-order.test.mjs','microi.uniapp/src/pages/native/customer-only.vue','microi.uniapp/src/tenants/xjy/unselected.mjs'];
 for(const name of unselected){await mkdir(path.dirname(path.join(root,name)),{recursive:true});await writeFile(path.join(root,name),'independent customer source');}
 assert.deepEqual(changedCandidate(before,await snapshot()),[]);
 for(const name of unselected)await writeFile(path.join(root,name),'independent changes');
 assert.deepEqual(changedCandidate(before,await snapshot()),[]);
});

test('each of fourteen actual inputs changing or disappearing invalidates the platform candidate',async t=>{
 const root=await fixture(t),snapshot=()=>snapshotCandidate(root,['.'],{testPolicy:'PlatformRelease'}),before=await snapshot();
 assert.equal(sourceNames.length,14);
 for(const name of sourceNames){
  const full=path.join(root,name),bytes=await readFile(full);
  await writeFile(full,Buffer.concat([bytes,Buffer.from('\n// owned regression mutation\n')]));
  assert.deepEqual(changedCandidate(before,await snapshot()),[name],`edited ${name}`);
  await writeFile(full,bytes);await rm(full);
  assert.ok(changedCandidate(before,await snapshot()).includes(name),`removed ${name}`);
  await writeFile(full,bytes);
 }
 assert.deepEqual(changedCandidate(before,await snapshot()),[]);
});

test('new direct default SFC imports are frozen without recursively executing their independent imports',async t=>{
 const root=await fixture(t),snapshot=()=>snapshotCandidate(root,['.'],{testPolicy:'PlatformRelease'}),before=await snapshot();
 const page=path.join(root,contract.nativePages[0]),child='microi.uniapp/src/tenants/xjy/components/new-read.vue';
 await writeFile(page,(await readFile(page,'utf8')).replace('<script>','<script>\nimport NewRead from \'@/tenants/xjy/components/new-read.vue\''));
 await writeFile(path.join(root,child),'<template><view /></template>\n<script>import data from "./not-read.mjs"</script>');
 const added=await snapshot();assert.deepEqual(changedCandidate(before,added),[contract.nativePages[0],child].sort());
 await writeFile(path.join(root,child),'<template><view>changed</view></template>');
 assert.deepEqual(changedCandidate(added,await snapshot()),[child]);
 assert.equal(added.files['microi.uniapp/src/tenants/xjy/components/not-read.mjs'],undefined);
});

test('contract bytes, original fixture coverage and exact static reads cannot silently narrow',async t=>{
 const root=await fixture(t),snapshot=()=>snapshotCandidate(root,['.'],{testPolicy:'PlatformRelease'}),before=await snapshot();
 await writeFile(path.join(root,contractName),Buffer.concat([contractBytes,Buffer.from('\n')]));
 assert.deepEqual(changedCandidate(before,await snapshot()),[contractName]);
 for(const changed of [{...contract,nativePages:contract.nativePages.slice(1)},{...contract,files:contract.files.filter(name=>!name.endsWith('/login-navigation.mjs'))}]){
  await writeFile(path.join(root,contractName),JSON.stringify(changed));
  await assert.rejects(snapshot(),/differ|contract/);
 }
 await rm(path.join(root,contractName));await assert.rejects(snapshot(),/contract is missing/);
});

test('absolute, traversal, backslash and duplicate contract paths fail closed',async t=>{
 const root=await fixture(t);
 for(const value of ['../outside.vue','/outside.vue','C:/outside.vue','microi.uniapp/src/pages/native/../outside.vue','microi.uniapp\\src\\outside.vue']){
  await writeFile(path.join(root,contractName),JSON.stringify({...contract,nativePages:[value]}));
  await assert.rejects(snapshotCandidate(root,['.'],{testPolicy:'PlatformRelease'}),/Unsafe|ownership/);
 }
 await writeFile(path.join(root,contractName),JSON.stringify({...contract,files:[...contract.files,contract.files[0]]}));
 await assert.rejects(snapshotCandidate(root,['.'],{testPolicy:'PlatformRelease'}),/duplicate/);
});

test('direct SFC traversal and both file and ancestor-directory links cannot escape the frozen input boundary',async t=>{
 const root=await fixture(t),page=path.join(root,contract.nativePages[0]),original=await readFile(page);
 await writeFile(page,original.toString().replace('<script>','<script>\nimport Escape from \'@/../../outside.vue\''));
 await assert.rejects(snapshotMobileTestInputs(root),/Unsafe/);await writeFile(page,original);
 const outside=path.join(root,'.tmp');await mkdir(outside);const external=path.join(outside,'outside.vue');await writeFile(external,'<template><view /></template>');
 const child=path.join(root,childNames[0]);await rm(child);await symlink(external,child,'file');
 await assert.rejects(snapshotMobileTestInputs(root),/symbolic link/);await rm(child);
 const directory=path.dirname(child);await rm(directory,{recursive:true});await symlink(outside,directory,'junction');
 await assert.rejects(snapshotMobileTestInputs(root),/symbolic link/);
});
