import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { compileTemplate, parse } from '@vue/compiler-sfc'
import workspacePaths from './lib/workspace-paths.js'
import {
  buildServiceRecordUpdatePayload,
  cloneServiceRecordEditState,
  normalizeServiceRecordSnapshots,
  serviceRecordPhotoContext
} from '../src/pages/native/utils/service-record-view.mjs'

const rows = normalizeServiceRecordSnapshots(JSON.stringify([{
  Id: 'task-1',
  ShouhouSPArr: [{
    Id: 'device-1',
    AnzhuangWZ: '1楼',
    JieguoTP: JSON.stringify([{ Path: '/private/result.jpg' }]),
    _PrivateFileContext: { JieguoTP: { FormEngineKey: 'diy_shouhousp', FormDataId: 'device-1', FieldId: 'field-1', SysMenuId: 'menu-1' } }
  }]
}]))

assert.equal(rows.length, 1)
assert.equal(rows[0].ShouhouSPArr.length, 1)
assert.deepEqual(rows[0].ShouhouSPArr[0]._photoSources, [{ Path: '/private/result.jpg' }])
assert.deepEqual(serviceRecordPhotoContext(rows[0].ShouhouSPArr[0]), {
  formEngineKey: 'diy_shouhousp', formDataId: 'device-1', fieldId: 'field-1', sysMenuId: 'menu-1', runtimeUrls: {}
})

const payload = buildServiceRecordUpdatePayload({
  recordId: 'record-1',
  updateTime: '2026-09-04 13:00:00',
  form: { KaishiSJ: '2024-01-01', JieshuSJ: '2024-12-31', TenantId: 'forged' },
  snapshots: [{
    Id: 'task-1', Leixing: '安装', FinishTime: '2024-06-07 17:17:21', ShouhouRY: '陈少文', Neirong: '完成',
    TenantId: 'forged', JieguoTP: 'forged', _PrivateFileContext: { forged: true },
    ShouhouSPArr: [{
      Id: 'device-1', AnzhuangWZ: '1楼', KehuSBID: 'forged',
      JieguoTP: JSON.stringify([{
        Id: 'photo-1', Path: 'img/result.jpg', Name: 'result.jpg', Size: 123, State: 1, ContentType: 'image/jpeg',
        Url: 'https://signed.example/private', localPath: 'wxfile://temp', forged: true
      }])
    }]
  }]
})
assert.deepEqual(payload, {
  Action: 'Update', Id: 'record-1', ExpectedUpdateTime: '2026-09-04 13:00:00',
  KaishiSJ: '2024-01-01', JieshuSJ: '2024-12-31',
  Snapshots: [{
    Id: 'task-1', Leixing: '安装', FinishTime: '2024-06-07 17:17:21', ShouhouRY: '陈少文', Neirong: '完成',
    ShouhouSPArr: [{ Id: 'device-1', AnzhuangWZ: '1楼', JieguoTP: [{
      Id: 'photo-1', Path: 'img/result.jpg', Name: 'result.jpg', Size: 123,
      CreateTime: '', State: 1, ContentType: 'image/jpeg'
    }] }]
  }]
})

const cloned = cloneServiceRecordEditState({ KaishiSJ: '2024-01-01', JieshuSJ: '2024-12-31' }, rows)
cloned.snapshots[0].ShouhouSPArr[0].AnzhuangWZ = '2楼'
assert.equal(rows[0].ShouhouSPArr[0].AnzhuangWZ, '1楼')

const businessListSource = readFileSync(new URL('../src/pages/business/list.vue', import.meta.url), 'utf8')
const relatedListSource = readFileSync(new URL('../src/components/mci-business-related-list/mci-business-related-list.vue', import.meta.url), 'utf8')
const archivePageSource = readFileSync(new URL('../src/pages/native/service-record.vue', import.meta.url), 'utf8')
const businessSource = readFileSync(new URL('../src/tenants/xjy/business.js', import.meta.url), 'utf8')
const serviceRecordsConfig = businessSource.match(/serviceRecords:\s*native\(\{([\s\S]*?)\r?\n\s*\}\),\r?\n\s*taskDevices:/)?.[1] || ''
const serviceFormsConfig = businessSource.match(/serviceForms:\s*native\(\{([\s\S]*?)\r?\n\s*\}\),\r?\n\s*filters:/)?.[1] || ''

assert.match(businessListSource, /service-record\?id=\$\{encodeURIComponent\(row\.Id\)\}&mode=view/,
  '客户服务记录表主列表必须进入完整档案查看模式')
assert.match(relatedListSource, /service-record\?id=\$\{encodeURIComponent\(row\.Id\)\}&mode=view/,
  '客户关联列表必须进入完整档案查看模式')
assert.match(serviceRecordsConfig, /table:\s*'Diy_ShouhouDD'/,
  '售后服务记录必须读取逐单售后任务表')
assert.match(serviceFormsConfig, /table:\s*'diy_ServiceRecord'/,
  '客户服务记录表必须读取汇总档案表')
assert.doesNotMatch(serviceRecordsConfig, /menuAliases:[^\n]*服务记录表/,
  '售后服务记录不得复用汇总档案菜单别名')
assert.match(serviceRecordsConfig, /menuAliases:[^\n]*售后任务/,
  '售后服务记录必须通过售后任务菜单取得真实授权上下文')
assert.ok(archivePageSource.indexOf('统计范围') < archivePageSource.indexOf('<template v-if="readOnly">'),
  '客户、日期和服务项目必须在只读档案明细上方共用显示')
assert.match(archivePageSource, /:disabled="readOnly"[^>]*:value="form\.KaishiSJ"/,
  '档案详情的来源日期只读，不能绕开后台编辑权限')
assert.match(archivePageSource, /:disabled="readOnly" @tap="toggleService/,
  '档案详情的服务项目只读，不能绕开后台编辑权限')
assert.match(archivePageSource, /this\.selectedServices\.forEach\(\(value\) =>/,
  '历史已下架服务项目仍要按档案保存值展示')
assert.match(archivePageSource, /await this\.loadServiceTypes\(\)/,
  '档案查看模式也需要加载服务选项的完整清单')
assert.match(archivePageSource, /if \(!this\.readOnly\) throw error\s+this\.serviceTypes = \[\]/,
  '字典接口失败时已保存的档案和服务项目不能被阻断')
assert.match(archivePageSource, /toggleService\(value\) \{\s+if \(this\.readOnly\) return/,
  '只读模式下即使设备意外派发点击也不能修改服务项目')

const parsedArchive = parse(archivePageSource).descriptor
assert.deepEqual(compileTemplate({ source: parsedArchive.template.content, filename: 'service-record.vue', id: 'service-record' }).errors, [])
assert.match(parsedArchive.template.content, /v-if="canExportPdf"[^>]*class="secondary-button archive-export-button"[^>]*@tap="exportPdf"/)
assert.match(parsedArchive.template.content, /page-scroll--with-actions': readOnly && \(canExportPdf \|\| canEditArchive\)/)
const calls = []
let response = { Code: 1, Data: { FileByteBase64: 'JVBER', WarningCount: 0 } }
const archivePage = runInNewContext(
  `(function () { ${parsedArchive.script.content.slice(parsedArchive.script.content.indexOf('function today')).replace('export default', 'return')} })()`,
  {
    themeMixin: {}, normalizeServiceRecordSnapshots,
    V8: { ApiEngine: { RunDirect: async (...request) => { calls.push(request); return response } } },
    openPdfFile: async (file) => { calls.push(file.FileByteBase64) },
    uni: { showLoading() {}, hideLoading() {}, showToast({ title }) { calls.push(title) } }
  }
)
const viewState = { readOnly: true, generatedCount: 5, recordId: 'saved-record' }
const canExport = archivePage.computed.canExportPdf
assert.equal(canExport.call(viewState), true)
assert.equal(canExport.call({ ...viewState, generatedCount: 0 }), true)
assert.equal(canExport.call({ ...viewState, recordId: '' }), false)
assert.equal(canExport.call({ ...viewState, generatedCount: null }), false)
assert.equal(canExport.call({ ...viewState, readOnly: false }), false)
const exportState = { ...viewState, canExportPdf: true, archiveEditing: false, exportingPdf: false }
await Promise.all([archivePage.methods.exportPdf.call(exportState), archivePage.methods.exportPdf.call(exportState)])
assert.deepEqual(JSON.parse(JSON.stringify(calls[0].slice(0, 2))), ['xjy_export_service_record_pdf', { RecordId: 'saved-record' }])
assert.equal(calls[1], 'JVBER')
assert.equal(calls.length, 2)
assert.equal(exportState.exportingPdf, false)
response = { Code: 0, Msg: '您没有权限做此操作！' }
await archivePage.methods.exportPdf.call(exportState)
assert.equal(calls.at(-1), '当前账号没有服务档案导出权限，请联系管理员')
assert.equal(exportState.exportingPdf, false)
await archivePage.methods.exportPdf.call({ ...exportState, archiveEditing: true })
assert.equal(calls.length, 4)
response = { Code: 1, Data: { FileByteBase64: 'JVBER', WarningCount: 1 } }
await archivePage.methods.exportPdf.call(exportState)
assert.deepEqual(calls.slice(-2), ['JVBER', '部分照片不可用，详见 PDF'])

const pdfEngineKey = 'xjy_export_service_record_pdf'
const pdfEngine = readFileSync(workspacePaths.findSyncedXjyEngine(fileURLToPath(new URL('..', import.meta.url)), pdfEngineKey), 'utf8')
const archiveId = '01M1K95C9Z9BFBE10S2HPN7FE1'
const menuId = '1630dad9-48ad-4729-a31b-2ca25c77dade'
const reader = { Id: 'reader', _RoleLimits: [{ FkId: menuId, Permission: ['Read'] }] }
const savedArchive = { Id: archiveId, KehuMC: '测试客户', FuwuJLBSJ: '[]' }

async function runPdfEngine({ user = reader, osClient = 'xjy', rows = [savedArchive] } = {}) {
  const stages = []
  const renderedPages = []
  const result = await runInNewContext(`(async () => { ${pdfEngine} })()`, {
    DateNow: () => '20261215',
    System: { Convert: { FromBase64String: () => [255, 216], ToHexString: () => 'FFD8' } },
    V8: {
      OsClient: osClient,
      CurrentUser: user,
      Param: { RecordId: archiveId, _SysMenuId: 'forged-menu', _CurrentUser: { Id: 'forged' } },
      FormEngine: {
        DynamicToDiyTableRowParam: query => ({ ...query, _TrustedServerInvocation: true }),
        GetTableData(query) {
          stages.push('read')
          assert.equal(query._SysMenuId, menuId)
          assert.equal(query._TrustedServerInvocation, false)
          assert.equal(query._InvokeType, 'Client')
          assert.equal(query._CurrentUser, user)
          assert.equal(query.Id, archiveId)
          assert.equal(query._Where[0].join(','), `Id,=,${archiveId}`)
          if (!user._RoleLimits?.[0]?.Permission.includes('Read')) return { Code: 0 }
          return { Code: 1, Data: rows }
        }
      },
      Image: {
        Create(page) { stages.push('render'); renderedPages.push(page.Elements); return { Code: 1, Data: { FileByteBase64: '/9g=' } } },
        ReleaseFontCache() {}
      },
      Base64: { StringToBase64: value => Buffer.from(value).toString('base64') }
    }
  })
  return { result, stages, renderedPages }
}

const readablePdf = await runPdfEngine()
assert.equal(readablePdf.result.Code, 1)
assert.match(Buffer.from(readablePdf.result.Data.FileByteBase64, 'base64').toString(), /^%PDF-/)
assert.deepEqual(readablePdf.stages, ['read', 'render'])
const footerText = readablePdf.renderedPages[0].filter(element => element.Type === 'text' && element.Y === 1680)
assert.equal(footerText.length, 1)
assert.equal(footerText[0].Text, '第 1 页')
assert.equal(footerText[0].Align, 'center')
assert.equal(footerText[0].X, 620)
const forbiddenMenu = await runPdfEngine({ user: { Id: 'no-menu' } })
assert.equal(forbiddenMenu.result.Code, 0)
assert.deepEqual(forbiddenMenu.stages, ['read'])
for (const rows of [[], [{ ...savedArchive, Id: 'another-record' }]]) {
  const forbiddenRow = await runPdfEngine({ rows })
  assert.equal(forbiddenRow.result.Code, 0)
  assert.deepEqual(forbiddenRow.stages, ['read'])
}
for (const context of [{ user: null }, { osClient: 'different-tenant' }]) {
  const untrusted = await runPdfEngine(context)
  assert.equal(untrusted.result.Code, 0)
  assert.deepEqual(untrusted.stages, [])
}

console.log('service record view and PDF export checks passed')
