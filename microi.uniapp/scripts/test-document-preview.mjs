import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { getDocumentFileType, previewDocument } from '../src/platform/document-preview.mjs'
import { previewAttachment } from '../src/platform/attachment-preview.mjs'

for (const profile of ['src', 'profiles/microi/overrides/src']) {
  test(`${profile}: 私有代理的无后缀下载缓存按原 Word 格式预览`, async () => {
    const source = fs.readFileSync(new URL(`../${profile}/components/mci-media-uploader/mci-media-uploader.vue`, import.meta.url), 'utf8')
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
      .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '').replace('export default', 'globalThis.component =')
    let opened
    const uni = {
      downloadFile: options => options.success({ statusCode: 200, tempFilePath: 'wxfile://tmp/no-extension' }),
      openDocument: options => { opened = options; options.success?.() },
      showToast() { assert.fail('正常下载不应提示错误') }
    }
    const context = { uni, previewAttachment }
    vm.runInNewContext(script, context)
    await context.component.methods.previewFile({ Name: '资料.DOCX', Path: '/tenant/file/document.docx', url: 'https://api.example.test/api/HDFS/OpenPrivateFile?t=temporary' })
    assert.equal(opened.fileType, 'docx')
    assert.equal(opened.filePath, 'wxfile://tmp/no-extension')
  })
}

test('类型使用文件名称/存储路径，忽略临时 URL 的查询参数', () => {
  assert.equal(getDocumentFileType({ Name: '已改名', Path: '/tenant/a.pdf' }), 'pdf')
  assert.equal(getDocumentFileType({ Path: '/tenant/a.XLSX', url: 'https://api.test/OpenPrivateFile?x=.docx' }), 'xlsx')
  assert.equal(getDocumentFileType({ Name: 'archive.zip', Path: '/tenant/a.pdf' }), '')
  assert.equal(getDocumentFileType({ url: 'https://api.test/OpenPrivateFile?x=.docx' }), '')
})

test('下载失败不交给预览器；预览失败保留错误码且不改写附件', async () => {
  const item = Object.freeze({ Name: '资料.docx', url: 'https://api.test/file' })
  const messages = []
  const runtime = { showToast: v => messages.push(v.title), downloadFile: o => o.success({ statusCode: 403 }), openDocument: () => assert.fail('拒绝响应不能预览') }
  assert.equal(await previewDocument(item, runtime), false)
  runtime.downloadFile = o => o.success({ statusCode: 200, tempFilePath: 'wxfile://temp' })
  runtime.openDocument = o => o.fail({ errCode: -9 })
  assert.equal(await previewDocument(item, runtime), false)
  assert.match(messages.at(-1), /-9/)
  assert.equal(await previewDocument({ Name: 'a.zip', url: item.url }, runtime), false)
  assert.equal(await previewDocument({ Name: 'a.pdf' }, runtime), false)
})

for (const localPath of ['wxfile://tmp/no-extension', 'http://tmp/no-extension', 'https://tmp/no-extension']) {
  test(`未保存表单的本地文档直接打开，不重新下载：${localPath}`, async () => {
    let opened
    const item = Object.freeze({ Name: '合同.PDF', Path: '/private/contract.pdf', localPath, url: localPath })
    const runtime = {
      downloadFile: () => assert.fail('本地临时文件不能走 HTTP 下载'),
      openDocument: options => { opened = options; options.success() },
      showToast: () => assert.fail('本地文档应能正常预览')
    }
    assert.equal(await previewDocument(item, runtime), true)
    assert.equal(opened.filePath, localPath)
    assert.equal(opened.fileType, 'pdf')
    assert.equal(item.Path, '/private/contract.pdf')
  })
}
