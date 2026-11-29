import {mkdtemp,mkdir,writeFile,readFile,access,symlink} from 'node:fs/promises'
import {join} from 'node:path'
import {fingerprintFinalStaticAssets} from '../scripts/vp-icon-assets.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { docAssets, getDocAssetUrl } from '../docs/.vitepress/theme/doc-assets.js'
import { translationProduction, visionInspection } from '../docs/.vitepress/theme/training-engine-originals.js'
import { verifiedDocAssetPath } from '../scripts/prepare-doc-assets.mjs'
import { architectureAssetBaseName } from '../scripts/ai-platform-architecture-data.mjs'
import { fancyboxDevPlugin, readFancyboxAssets, writeFancyboxAssets } from '../scripts/fancybox-assets.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = relativePath => fs.readFileSync(path.join(projectRoot, relativePath), 'utf8')

test('documentation keeps one shared Fancybox image preview implementation', () => {
  const shared = read('docs/.vitepress/config/shared.ts')
  const theme = read('docs/.vitepress/theme/index.ts')

  assert.match(shared, /mdItCustomAttrs,\s*"image",\s*\{\s*"data-fancybox":\s*"gallery"\s*\}/)
  for (const locale of ['shared', 'en', 'zh']) {
    const config = read(`docs/.vitepress/config/${locale}.ts`)
    assert.match(config, /href: fancyboxUrls\.css/)
    assert.match(config, /src: fancyboxUrls\.script/)
    assert.doesNotMatch(config, /["']\/assets\/fancybox\.(?:css|umd\.js)["']/)
  }
  assert.match(shared, /await writeFancyboxAssets\(siteConfig\)/)
  assert.match(shared, /await fingerprintFinalStaticAssets\(siteConfig\)/)
  assert.match(shared, /await writeDiscoveryIndex\(siteConfig\)/)
  assert(shared.indexOf('await writeFancyboxAssets(siteConfig)') < shared.indexOf('await fingerprintFinalStaticAssets(siteConfig)'))
  assert(shared.indexOf('await fingerprintFinalStaticAssets(siteConfig)') < shared.indexOf('await writeDiscoveryIndex(siteConfig)'))
  assert.match(shared, /plugins: \[fancyboxDevPlugin\(\), nugetBuildSnapshotPlugin\(\)\]/)
  assert.doesNotMatch(theme, /DocImageLightbox/)
})

test('Fancybox fingerprints identify the exact existing public CSS and JavaScript bytes', () => {
  const assets = readFancyboxAssets()
  assert.equal(assets.length, 2)
  for (const asset of assets) {
    const source = fs.readFileSync(path.join(projectRoot, 'docs/public/assets', asset.name))
    assert.deepEqual(asset.bytes, source)
    const digest = createHash('sha256').update(source).digest('hex')
    assert.equal(asset.sha256, digest)
    assert.ok(asset.url.endsWith(`.${digest}.${path.extname(asset.name).slice(1)}`))
  }
})

test('Fancybox build copies retain source bytes and aliases while byte changes produce new URLs', async t => {
  const tempRoot = path.resolve(projectRoot, '../.tmp')
  fs.mkdirSync(tempRoot, { recursive: true })
  const scratch = fs.mkdtempSync(path.join(tempRoot, 'fancybox-assets-test-'))
  t.after(() => {
    assert.equal(path.dirname(path.resolve(scratch)), tempRoot)
    assert.equal(fs.lstatSync(scratch).isSymbolicLink(), false)
    fs.rmSync(scratch, { recursive: true })
  })
  const publicDir = path.join(scratch, 'public')
  const outDir = path.join(scratch, 'dist')
  for (const dir of [publicDir, outDir]) fs.mkdirSync(path.join(dir, 'assets'), { recursive: true })
  for (const [name, content] of [['fancybox.css', '.gallery { display: block; }'], ['fancybox.umd.js', 'window.Fancybox = {};']]) {
    fs.writeFileSync(path.join(publicDir, 'assets', name), content)
    // VitePress copies public aliases before calling buildEnd.
    fs.copyFileSync(path.join(publicDir, 'assets', name), path.join(outDir, 'assets', name))
  }
  const initial = readFancyboxAssets(publicDir)
  fs.appendFileSync(path.join(publicDir, 'assets/fancybox.css'), '\n')
  const changed = readFancyboxAssets(publicDir)
  assert.notEqual(changed[0].url, initial[0].url)
  assert.equal(changed[1].url, initial[1].url)

  // Even if source bytes change later, each published URL keeps its own bytes.
  await writeFancyboxAssets({ outDir }, initial)
  await writeFancyboxAssets({ outDir }, changed)
  for (const asset of [...initial, ...changed]) {
    const emitted = fs.readFileSync(path.join(outDir, asset.url.slice(1)))
    assert.deepEqual(emitted, asset.bytes)
    assert.equal(createHash('sha256').update(emitted).digest('hex'), asset.sha256)
  }
  for (const asset of initial) {
    assert.deepEqual(fs.readFileSync(path.join(outDir, 'assets', asset.name)), asset.bytes)
  }
  assert.deepEqual(fs.readFileSync(path.join(publicDir, 'assets/fancybox.css')), changed[0].bytes)
})

test('Fancybox dev middleware serves fingerprint URLs with correct bytes, MIME and HEAD semantics', async t => {
  const assets = readFancyboxAssets()
  let middleware
  fancyboxDevPlugin(assets).configureServer({ middlewares: { use(handler) { middleware = handler } } })
  const server = createServer((request, response) => middleware(request, response, () => {
    response.statusCode = 404
    response.end('not handled')
  }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  for (const asset of assets) {
    const response = await fetch(`${origin}${asset.url}?preview=1`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), asset.contentType)
    assert.match(response.headers.get('cache-control'), /immutable/)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), asset.bytes)
    const head = await fetch(`${origin}${asset.url}`, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(Number(head.headers.get('content-length')), asset.bytes.length)
    assert.equal((await head.arrayBuffer()).byteLength, 0)
  }
  assert.equal((await fetch(`${origin}/assets/fancybox.css`)).status, 404, 'legacy URLs remain owned by the public-file middleware')
  assert.equal((await fetch(`${origin}/assets/fancybox.unknown.css`)).status, 404)
  assert.equal((await fetch(`${origin}${assets[0].url}`, { method: 'POST' })).status, 404)
})

test('platform introduction raw HTML cases join one Fancybox gallery', () => {
  const index = read('docs/doc/index.md')
  const galleryMatch = index.match(/<table class="mci-doc-preview-gallery">([\s\S]*?)<\/table>/)

  assert.ok(galleryMatch, 'platform preview table is missing')
  const images = galleryMatch[1].match(/<img\b[^>]*>/g) || []
  assert.equal(images.length, 31)
  for (const image of images) {
    assert.match(image, /data-fancybox="platform-preview"/)
    assert.match(image, /alt="[^"]+"/)
    assert.match(image, /style="object-fit: contain;"/)
    assert.match(image, /src="https:\/\/file\.microi\.net\//)
  }
  assert.ok(index.includes(getDocAssetUrl(`/images/${architectureAssetBaseName}.svg`)), 'architecture preview must use the versioned, verified original')
})

test('MicroService cases share Fancybox and use equal half-width desktop columns', () => {
  const microApp = read('docs/doc/system-engine/micro-app.md')
  const styles = read('docs/.vitepress/theme/styles/micro-app.scss')

  assert.equal((microApp.match(/data-fancybox="micro-app-cases"/g) || []).length, 5)
  assert.match(microApp, /microservice-crm-customer-map\.png/)
  assert.match(microApp, /open-app-dialog\.png/)
  assert.match(microApp, /menu-production-counter\.jpg/)
  assert.match(microApp, /menu-packing-workbench\.jpg/)
  assert.match(microApp, /monthly-overtime-[^"]+\.png/)
  assert.doesNotMatch(microApp, /micro-app-case is-wide/)
  const intro = microApp.indexOf('吾码官网 [AI 应用广场]')
  const cases = microApp.indexOf('## 真实案例：同一能力融入不同业务位置')
  const modes = microApp.indexOf('## 四种运行方式')
  assert.ok(intro < cases && cases < modes, 'MicroService case preview should be prioritized immediately after the introduction')
  assert.match(styles, /\.micro-app-case-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)[\s\S]*?gap:\s*18px/)
  assert.match(styles, /\.micro-app-case img\s*\{[\s\S]*?object-fit:\s*contain/)
  assert.match(styles, /@media \(max-width: 680px\)[\s\S]*?\.micro-app-case-grid[\s\S]*?grid-template-columns:\s*1fr/)
})

test('system settings, API engine and form fields show original screenshots in shared two-column galleries', () => {
  const styles = read('docs/.vitepress/theme/styles/doc-readable.scss')
  const pages = [
    ['docs/doc/more/sys-config.md', 'sys-config-preview', ['system-settings-light.jpg', 'system-settings-dark.jpg']],
    ['docs/doc/v8-engine/api-engine.md', 'api-engine-preview', ['api-engine-detail.jpg', 'api-engine-ai-copilot.png']],
    ['docs/doc/form-engine/form-field-info.md', 'form-field-preview', ['form-field-image-upload-settings.jpg', 'form-field-text-settings.jpg']]
  ]

  assert.match(styles, /\.mci-doc-screenshot-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/)
  assert.match(styles, /@media \(max-width: 640px\)[\s\S]*?\.mci-doc-screenshot-grid[\s\S]*?grid-template-columns:\s*1fr/)
  for (const [file, gallery, images] of pages) {
    const content = read(file)
    assert.ok(content.indexOf('mci-doc-screenshot-grid') < content.indexOf('\n## ', content.indexOf('mci-doc-screenshot-grid') + 1), `${file} preview should precede the detailed body`)
    assert.equal((content.match(new RegExp(`data-fancybox="${gallery}"`, 'g')) || []).length, 2)
    for (const image of images) assert.ok(content.includes(getDocAssetUrl(`/images/product-screenshots/${image}`)))
  }
  assert.doesNotMatch(read('docs/doc/v8-engine/api-engine.md'), /microi-apiengine-20260208\.jpg/)
})

test('Bluetooth printer previews use the shared two-column gallery before the conclusion', () => {
  const content = read('docs/doc/system-engine/bluetooth-printer.md')
  const preview = content.indexOf('## 📸 预览图')
  const conclusion = content.indexOf('## 先看结论')
  const gallery = content.match(/<div class="mci-doc-screenshot-grid">([\s\S]*?)<\/div>/)?.[1] || ''
  const expected = [
    'bluetooth-printer-output-gp-m322.jpg',
    'bluetooth-printer-output-test-page.jpg',
    'mobile-bluetooth-settings.jpg',
    'mobile-bluetooth-print-specification.jpg'
  ]

  assert.ok(preview > 0 && preview < conclusion, 'Bluetooth printer preview should precede the conclusion')
  assert.equal((gallery.match(/data-fancybox="bluetooth-printer-preview"/g) || []).length, 4)
  for (const file of expected) assert.ok(gallery.includes(getDocAssetUrl(`/images/product-screenshots/${file}`)))
})

test('system engine preview nodes keep the requested screenshot mapping and order', () => {
  const styles = read('docs/.vitepress/theme/styles/doc-readable.scss')
  const pages = [
    ['docs/doc/system-engine/ai-workflow-suite.md', 'ai-workflow-suite-preview', ['ai-workflow-relationship-graph.jpg', 'ai-workflow-designer.jpg']],
    ['docs/doc/system-engine/vision-engine.md', 'vision-engine-preview', ['vision-engine-workbench.jpg', visionInspection.url]],
    ['docs/doc/system-engine/translate-engine.md', 'translate-engine-preview', [translationProduction.url]],
    ['docs/doc/system-engine/ai-platform-governance.md', 'ai-platform-governance-preview', ['ai-platform-governance-observability.jpg', 'ai-platform-governance-health.jpg', 'ai-platform-governance-overview.jpg']],
    ['docs/doc/system-engine/ai-engine.md', 'ai-engine-preview', ['ai-engine-creation-center.jpg']],
    ['docs/doc/system-engine/file-manage.md', 'file-manage-preview', ['file-manage-sync-dialog.jpg']],
    ['docs/doc/system-engine/app-store.md', 'app-store-preview', ['app-store-marketplace.jpg']],
    ['docs/doc/system-engine/visualization-engine.md', 'visualization-engine-preview', ['visualization-engine-unity-dashboard.jpg']]
  ]

  assert.match(styles, /\.mci-doc-screenshot-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/)
  assert.match(styles, /\.mci-doc-screenshot-grid--single\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/)
  for (const [file, group, images] of pages) {
    const content = read(file)
    const preview = content.search(/^## (?:📸 )?预览图$/mu)
    const nextHeading = content.indexOf('\n## ', preview + 4)
    const section = content.slice(preview, nextHeading < 0 ? content.length : nextHeading)
    assert.ok(preview > 0, `${file} preview heading is missing`)
    assert.equal((section.match(new RegExp(`data-fancybox="${group}"`, 'g')) || []).length, images.length)
    let previous = -1
    for (const image of images) {
      const position = section.indexOf(image.startsWith('https://') ? image : getDocAssetUrl(`/images/product-screenshots/${image}`))
      assert.ok(position > previous, `${file} should keep ${image} in the requested order`)
      previous = position
    }
  }
})

test('copied product screenshots preserve the exact original bytes supplied for documentation', () => {
  const expected = new Map([
    ['microservice-crm-customer-map.png', 'dcf2f6a25884c9c032ccb5439a7fa7d0c2f6c52b7960adc9cc2afc03658a4bc4'],
    ['system-settings-light.jpg', '10ec8ca0bbc527de835041461e516fd7648360f47e0ce27f970acb2fb691f74a'],
    ['system-settings-dark.jpg', '7fcca5cd2c35d2f177d59ba2630b26207ce8a2b4e139234fd3470b3903847f3d'],
    ['api-engine-detail.jpg', '0de281a1146fb310f0617c8c30182db637f994e7e24f4766a2528b9cfb083fe5'],
    ['api-engine-ai-copilot.png', '4b8c65fb7393794400f2562093f5d6f7ea71cd0899b6c22959c89bc04839347e'],
    ['form-field-image-upload-settings.jpg', '0e554ede46e8b9b6f13e1834eec28a7718ed5d1cd32180f1a1f13fb445a10791'],
    ['form-field-text-settings.jpg', '824bb1072ad7c320c3cf878853c62e8eddc7a02281d7862467e69111554df4a9'],
    ['bluetooth-printer-output-gp-m322.jpg', 'f0349a8a0c493a7c602916b49dee773e4000a006fa0781e0a09f19455c2a02f2'],
    ['bluetooth-printer-output-test-page.jpg', 'c70f7520d92a245292eb31ce851c9c81f6ef2fd0a8df9d21fc7aaef32d4d029b'],
    ['mobile-bluetooth-settings.jpg', '2490856187ccf8ae2235d5193306a6388cb90ab121d6c31f6f9a9cfc4db8b5e0'],
    ['mobile-bluetooth-print-specification.jpg', '1bbb036c8314f5e0eed1d68ae0278d6d4dc355809f30f7db0880558495a43ec1'],
    ['webos-api-engine-workspace.jpg', '2ea4a3c6b6d192f427a934b5d0abfe0ab07e472e154473785165212d3b2d2ad0'],
    ['mobile-ai-assistant.jpg', 'fdf568794496b20e5549fd927dda701b04fbfd7b44f9ccfe622dc11775288609'],
    ['mobile-workbench.jpg', 'b9c76a2b9f2c811cc19e8ce302ae1e5df9a6583ee54660880229212fbe532e94'],
    ['ai-workflow-relationship-graph.jpg', '4a380f5ec34ce68a55f3fe19310f00cd9e10e64fd11570cddd42122b350480db'],
    ['ai-workflow-designer.jpg', 'e16b76fa6657da10f3a14ec5abe8a847f2bc7e4cc6777168829931a87ae9d181'],
    ['vision-engine-workbench.jpg', '6c9157277957b8f66ea9ed3975e331263750d33ab38fb5195469c20783bd742a'],
    ['ai-platform-governance-observability.jpg', '24a426757a9d5c3fc496d259ca08f2affc45e0af38475b6eee6203e545676650'],
    ['ai-platform-governance-health.jpg', '25f53ad2e5ef659d3eefdabf2120fb1c58aa17906061a406014b10230b427014'],
    ['ai-platform-governance-overview.jpg', '8a2b446d0f0d1b7ef4eb40f7f79dd1658207376a9d45a7b61c4111ef9a428c4f'],
    ['ai-engine-creation-center.jpg', '5c936f0ef9f2166a2ef26d37b31fc65f2b943117959c2cc0d6b6845eeec8461d'],
    ['file-manage-sync-dialog.jpg', '0559d12ec7b6a679d7fee17492e8587da04f92d4c9e507f23715927370851267'],
    ['app-store-marketplace.jpg', '05e5376bd878b6029a55a6b23fe394531c14364e9dee033a06019e70c1e7ea3a'],
    ['visualization-engine-unity-dashboard.jpg', '1843f6986d6a275fb12e1213e5c31740dbfe874a186e1d00d46cd77abfa11679']
    ,['microi-code-ai-remove-light.png', '7438d971a1fd01845ce23d23e5681ca7a3870d6a6d9811b382f333d292f6b435']
    ,['microi-code-ai-center-dark.jpg', '4183113555b18a3931e1be86465361d261a5b61de0a7e91bda6d37ade58318be']
    ,['microi-code-home-light.jpg', '6db16fb52a020e31ab520211cd3bbf446dc335abeaab4677921ef7acd16310b8']
    ,['microi-code-task-workspace.png', '8fe962bbfd025ac068db1b9fcac003eaa7e2d3f670da191981f380b005f744cb']
  ])
  for (const [file, digest] of expected) {
    const image = fs.readFileSync(verifiedDocAssetPath(`/images/product-screenshots/${file}`, docAssets))
    assert.equal(createHash('sha256').update(image).digest('hex'), digest, file)
  }
})

test('platform introduction, resource links, architecture and preview precede supporting evidence', () => {
  const index = read('docs/doc/index.md')
  const readme = fs.readFileSync(path.resolve(projectRoot, '..', 'README.md'), 'utf8')
  for (const content of [index, readme]) {
    const resources = content.indexOf('| 资源 | 地址 |')
    const architecture = content.indexOf('## Microi吾码 AI平台 架构图')
    const preview = content.indexOf('## 📸 预览图')
    const previewEnd = content.indexOf('</table>', preview)
    assert.ok(resources > 0 && resources < architecture && architecture < preview)
    assert.ok(previewEnd > preview, 'the full preview gallery should remain before supporting content')
    const resourceRows = content.slice(resources).split(/\r?\n\s*\r?\n/, 1)[0].split(/\r?\n/)
    assert.match(resourceRows.at(-2), /AI 文档索引/)
    assert.match(resourceRows.at(-1), /站点地图/)
    for (const [label, pattern] of [
      ['选型与能力证据', /^## 选型与能力证据/m],
      ['架构能力全景（可检索文本）', /^### 架构能力全景（可检索文本）/m],
      ['为什么 AI 开发更快、更省 Token', /^#{2,3} 🚀 为什么.*更快、更省 Token/m],
      ['按角色进入', /^### 按角色进入/m],
      ['平台亮点', /^## ✨ 平台亮点/m]
    ]) {
      assert.ok(content.search(pattern) > previewEnd, `${label} should appear after the complete preview gallery`)
    }
    assert.doesNotMatch(content, /microi-apiengine-20260208\.jpg/)
    assert.ok(content.includes(getDocAssetUrl('/images/product-screenshots/api-engine-ai-copilot.png')))
  }
  assert.ok(index.indexOf('<MciNugetStats') > index.indexOf('## 选型与能力证据'), 'download statistics should follow the primary introduction and evidence')
})

test('README and the Chinese documentation use the same desktop and mobile preview grid', () => {
  const index = read('docs/doc/index.md')
  const readme = read('../README.md')
  const tablePattern = /<table class="mci-doc-preview-gallery">[\s\S]*?<\/table>/
  const gallery = index.match(tablePattern)?.[0]
  assert.ok(gallery)
  assert.equal(readme.match(tablePattern)?.[0], gallery)
  assert.doesNotMatch(readme, /static\.itdos\.com/)

  const rows = gallery.match(/<tr(?: [^>]*)?>[\s\S]*?<\/tr>/g) || []
  assert.deepEqual(rows.map(row => (row.match(/<img\b/g) || []).length), [1, 3, 3, 3, 3, 3, 3, 6, 6])
  assert.match(rows[0], /colspan="6"/)
  for (const desktopRow of rows.slice(1, -2)) {
    assert.equal((desktopRow.match(/<td colspan="2">/g) || []).length, 3)
  }
  assert.match(rows[6], /microi-code-ai-center-dark\.jpg[^>]*>\s*<\/td>\s*<\/tr>/)
  assert.match(rows[7], /<tr class="mci-doc-preview-mobile">\s*<td><img[^>]*ede3b036e9ebbf6de2772bcb3b062790\.jpeg/)
  assert.match(rows[8], /<tr class="mci-doc-preview-mobile">/)
  const mobileImages = [...rows[8].matchAll(/<img[^>]*\bsrc="[^"]+\/([^/"]+)\.png"/g)]
  assert.deepEqual(mobileImages.map(([, filename]) => filename.replace(/-[A-Z0-9]{26}$/, '')), [
    'mobile-crm-customer-detail',
    'mobile-crm-customer-list',
    'mobile-crm-customer-orders',
    'mobile-crm-workbench',
    'mobile-ai-business-analysis',
    'mobile-ai-business-overview'
  ])
  assert.equal((gallery.match(/api-engine-ai-copilot\.png/g) || []).length, 1)
  assert.match(rows[3], /应用商城\.png[\s\S]+opc-community-dashboard-[A-Z0-9]{26}\.png[\s\S]+9989ec6bfdcd6c0fead567bd79012bc4\.jpeg/)

  for (const file of [
    'microi-code-task-workspace.png',
    'microi-code-home-light.jpg',
    'ScreenShot_2026-07-08_231038_158.jpg',
    'V8引擎本地AI编程连接配置.png',
    'V8引擎本地AI编程运行调试.png',
    'V8引擎本地AI编程VSCode插件.png',
    '23ca5070e927a7a7cc3687221fe483dd.jpeg',
    '6cf3c31ba0e8da4a124cb1bf8c755b74.jpeg',
    '移动端-蓝牙打印2.jpg'
  ]) {
    assert.ok(!index.includes(file) && !readme.includes(file), `${file} should be removed`)
  }
  assert.match(rows[7], /mobile-bluetooth-print-specification\.jpg[\s\S]+mobile-ai-assistant\.jpg[\s\S]+mobile-workbench\.jpg/)
})

test('training syllabus is prominent in docs and root README', () => {
  const index = read('docs/doc/index.md')
  const readme = read('../README.md')

  for (const content of [index, readme]) {
    assert.match(content, /查看培训大纲/)
    assert.match(content, /https:\/\/microi\.net\/doc\/about\/microi-training-syllabus\.html|href="\/doc\/about\/microi-training-syllabus\.html"/)
  }
})

const sha=b=>createHash('sha256').update(b).digest('hex')
async function staticAssetFixture(t,extra) {
  const tempRoot=path.resolve(projectRoot,'../.tmp');await mkdir(tempRoot,{recursive:true});const root=await mkdtemp(join(tempRoot,'site-static-assets-test-')),input=join(root,'public'),outDir=join(root,'dist');t.after(()=>{assert.equal(path.dirname(path.resolve(root)),tempRoot);assert.equal(fs.lstatSync(root).isSymbolicLink(),false);fs.rmSync(root,{recursive:true})})
  t.diagnostic('Owned regular fixture: '+root)
  await mkdir(join(input,'assets'),{recursive:true});await mkdir(join(outDir,'assets'),{recursive:true});await mkdir(join(outDir,'en'))
  await writeFile(join(input,'assets/fancybox.css'),'/* vendor css */\n')
  await writeFile(join(input,'assets/fancybox.umd.js'),'/* vendor */\r\nwindow.vendor=true;')
  const snapshot=readFancyboxAssets(input);await writeFancyboxAssets({outDir},snapshot)
  for(const asset of snapshot)await writeFile(join(outDir,'assets',asset.name),asset.bytes)
  const css=Buffer.from('.vpi-social-github{mask-image:url(data:image/svg+xml;base64,AA==)}')
  await writeFile(join(outDir,'vp-icons.css'),css)
  const html='<html><head><link rel="preload stylesheet" href="/vp-icons.css" as="style"><script src="'+snapshot[1].url+'"></script></head><body>actual page</body></html>'
  for(const file of ['index.html','en/index.html'])await writeFile(join(outDir,file),html)
  const js=Buffer.from('export const actualBundle="unchanged";')
  await writeFile(join(outDir,'assets/app.ABC12345.js'),js)
  if(extra)await writeFile(join(outDir,extra.file),extra.content)
  return {root,input,outDir,css,html,js,snapshot}
}

test('real Fancybox writer and final VitePress CSS retain raw bytes in fingerprints; only unhashed HTML changes',async t=>{
  const f=await staticAssetFixture(t),inputBefore=await readFile(join(f.input,'assets/fancybox.umd.js'))
  const result=await fingerprintFinalStaticAssets(f)
  assert.equal(result.sha256,sha(f.css));assert.equal(result.htmlFilesRewritten,2)
  assert((await readFile(join(f.outDir,result.url.slice(1)))).equals(f.css))
  for(const file of ['index.html','en/index.html']){const html=await readFile(join(f.outDir,file),'utf8');assert(html.includes(result.url));assert(!html.includes('href="/vp-icons.css"'));assert(html.includes(f.snapshot[1].url))}
  assert((await readFile(join(f.outDir,'assets/app.ABC12345.js'))).equals(f.js))
  assert((await readFile(join(f.input,'assets/fancybox.umd.js'))).equals(inputBefore))
  assert((await readFile(join(f.outDir,f.snapshot[1].url.slice(1)))).equals(inputBefore))
  for(const file of ['vp-icons.css','assets/fancybox.umd.js','assets/fancybox.css'])await assert.rejects(access(join(f.outDir,file)),{code:'ENOENT'})
  assert.equal(result.retired.length,3);assert.equal(result.originalPublicInputsRemoved,false);assert.equal(result.hashedJsCssJsonRewritten,false)
})
for(const [extension,reference]of [['js','/vp-icons.css'],['css','/assets/fancybox.css'],['json','/assets/fancybox.umd.js']]) {
  test('unversioned '+extension+' dependency rejects before mutation instead of rewriting hashed content',async t=>{
    const f=await staticAssetFixture(t,{file:'assets/extra.ABC12345.'+extension,content:JSON.stringify(reference)})
    await assert.rejects(fingerprintFinalStaticAssets(f),/Unversioned static asset reference/)
    assert.equal(await readFile(join(f.outDir,'index.html'),'utf8'),f.html)
    assert((await readFile(join(f.outDir,'vp-icons.css'))).equals(f.css))
    await access(join(f.outDir,'assets/fancybox.umd.js'))
  })
}
test('unexpected VitePress HTML link contract rejects rather than dropping required icon CSS',async t=>{
  const f=await staticAssetFixture(t)
  await writeFile(join(f.outDir,'index.html'),f.html.replace('href="/vp-icons.css"','href="/vp-icons.css?unexpected=1"'))
  await assert.rejects(fingerprintFinalStaticAssets(f),/Unversioned static asset reference/)
  assert((await readFile(join(f.outDir,'vp-icons.css'))).equals(f.css))
})
test('symlink output is rejected without altering linked original',async t=>{
  const f=await staticAssetFixture(t),originalDir=join(f.root,'original'),original=join(originalDir,'keep.txt');await mkdir(originalDir);await writeFile(original,'keep original')
  await symlink(originalDir,join(f.outDir,'assets/linked-folder'),'junction')
  await assert.rejects(fingerprintFinalStaticAssets(f),/link/)
  assert.equal(await readFile(original,'utf8'),'keep original')
})
