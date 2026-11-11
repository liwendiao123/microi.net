import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {historicalInstallerUrl,historicalInstallerRedirectForUrl} from '../docs/.vitepress/theme/utils/historical-installer-url.mjs';const win='https://file.microi.net/microi/application-assets/v3/tenants/itdos/kinds/runtime/apps/microi-code-downloads/releases/v1.4.6/requests/945d1bfb6ed83ebff98f6013b1872cd4bcc354ae5967d4b7aea8be9a4cf95e50/assets/Microi-Agent-1.4.5-windows-x64-setup.exe';const zip='https://file.microi.net/microi/application-assets/v3/tenants/itdos/kinds/runtime/apps/microi-code-downloads/releases/v1.3.6/requests/5f22ed5595421f9c10db4bb5930d7df17b33dc6ba6ba54a70c366c374f00f247/assets/Microi-Agent-1.3.6-mac-universal.zip';test('verified current installers resolve exact committed archive identity',()=>{for(const [url,id,file]of [[win,'mciav-d8a77f237db1240c759d1dff70048b','Microi-Agent-1.4.5-windows-x64-setup.exe'],[zip,'mciav-20bf1c74b5087be25fe846c959541f','Microi-Agent-1.3.6-mac-universal.zip']]){const routed=new URL(historicalInstallerRedirectForUrl(url));assert.equal(routed.origin,'https://api.microi.net');assert.equal(routed.searchParams.get('VersionId'),id);assert.equal(routed.searchParams.get('AssetPath'),file);}});test('unverified future versions, signed URLs and wrong SHA retain exact original',()=>{for(const url of [win+'?Signature=x',win.replace('1.4.5-windows','1.4.8-windows'),win.replace('file.microi.net','evil.invalid')])assert.equal(historicalInstallerRedirectForUrl(url),url);assert.equal(historicalInstallerUrl({url:win,sha256:'0'.repeat(64)}),win);});const page=fs.readFileSync(new URL('../docs/public/download/microi-agent/latest.html',import.meta.url),'utf8');const script=page.match(/<script>([\s\S]*?)<\/script>/)[1];test('actual latest channel page routes a verified installer without downloading its body',async()=>{const calls=[],message={textContent:''};await vm.runInNewContext(script,{URL,URLSearchParams,document:{getElementById(){return message;}},location:{search:'?platform=windows',replace(url){calls.push(url);}},fetch:async()=>({ok:true,text:async()=> 'version: 1.4.5\nfiles:\n  - url: '+win+'\n'})},{timeout:1000});assert.equal(calls.length,1);assert.equal(new URL(calls[0]).searchParams.get('VersionId'),'mciav-d8a77f237db1240c759d1dff70048b');});test('actual latest channel preserves an unknown future valid installer',async()=>{const unknown=win.replace('1.4.5-windows','1.4.8-windows'),calls=[];await vm.runInNewContext(script,{URL,URLSearchParams,document:{getElementById(){return {textContent:''};}},location:{search:'',replace(url){calls.push(url);}},fetch:async()=>({ok:true,text:async()=> 'version: 1.4.8\nfiles:\n  - url: '+unknown+'\n'})},{timeout:1000});assert.deepEqual(calls,[unknown]);});
// 直接执行永久下载页的实际脚本，防止只测帮助函数而遗漏浏览器入口的架构路由。
async function runLatestArchitecture(search, yaml) {
  const calls = [], requests = [], message = { textContent: '' }
  await vm.runInNewContext(script, {
    URL, URLSearchParams,
    document: { getElementById() { return message } },
    location: { search, replace(url) { calls.push(url) } },
    // 浏览器 UA 不能决定下载架构，显式参数才是本次选择。
    navigator: { userAgent: 'Macintosh; Intel Mac OS X' },
    fetch: async url => { requests.push(url); return { ok: true, text: async () => yaml } }
  }, { timeout: 1000 })
  return { calls, requests, message: message.textContent }
}

const macX64Fixture = 'https://file.microi.net/microi/application-assets/v3/tenants/itdos/kinds/runtime/apps/microi-code-downloads/releases/v9.9.9/requests/' + 'a'.repeat(64) + '/assets/Microi-Agent-9.9.9-mac-x64.dmg'
const macArmFixture = macX64Fixture.replace('-mac-x64.dmg', '-mac-arm64.dmg')
const macUniversalFixture = macX64Fixture.replace('-mac-x64.dmg', '-mac-universal.dmg')

test('explicit Intel download uses only the x64 channel without changing the generic Mac route', async () => {
  const intel = await runLatestArchitecture('?platform=mac&arch=x64', `version: 9.9.9\nfiles:\n  - url: ${macX64Fixture}\n`)
  assert.deepEqual(intel.requests, ['https://api.microi.net/microi-code/updates/latest/x64/latest-mac.yml'])
  assert.deepEqual(intel.calls, [macX64Fixture])
  const generic = await runLatestArchitecture('?platform=mac', `version: 9.9.9\nfiles:\n  - url: ${macUniversalFixture}\n`)
  assert.deepEqual(generic.requests, ['https://api.microi.net/microi-code/updates/latest/latest-mac.yml'])
  assert.deepEqual(generic.calls, [macUniversalFixture])
})

test('Intel and generic Mac download pages reject the other architecture instead of redirecting users', async () => {
  for (const [search, wrong] of [
    ['?platform=mac&arch=x64', macUniversalFixture],
    ['?platform=mac&arch=x64', macArmFixture],
    ['?platform=mac', macX64Fixture]
  ]) {
    const result = await runLatestArchitecture(search, `version: 9.9.9\nfiles:\n  - url: ${wrong}\n`)
    assert.equal(result.calls.length, 0)
    assert.match(result.message, /没有可信安装包|架构/)
  }
})

test('Mac architecture is explicit, strict and bound to the declared channel version', async () => {
  for (const [search, yaml] of [
    ['?platform=mac&arch=arm64', `version: 9.9.9\nfiles:\n  - url: ${macArmFixture}\n`],
    ['?platform=mac&arch=x64', `version: 9.9.8\nfiles:\n  - url: ${macX64Fixture}\n`],
    ['?platform=mac&arch=x64', `version: 9.9.9\nversion: 9.9.8\nfiles:\n  - url: ${macX64Fixture}\n`],
    ['?platform=mac&arch=x64', `version: 9.9.9\nfiles:\n  - url: ${macX64Fixture}?signature=private\n`]
  ]) {
    const result = await runLatestArchitecture(search, yaml)
    assert.equal(result.calls.length, 0)
    assert.match(result.message, /没有可信安装包|架构/)
  }
})
