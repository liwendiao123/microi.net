import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { taskDraftMediaStore } from '../src/tenants/xjy/task-draft-media.mjs'

const read = path => fs.readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const cacheSource = read('platform/cache.js').replace(/export default[\s\S]*$/, '').replace(/export /g, '')
const taskSource = read('utils/xjy-task.js')
const draftSource = taskSource.slice(taskSource.indexOf('export function readTaskDraft'), taskSource.indexOf('export default')).replace(/export /g, '')

function storageFixture() {
  const values = new Map()
  const state = { failWrite: false, failRemove: false }
  const uni = {
    getStorageSync: key => values.get(key),
    setStorageSync(key, value) { if (state.failWrite) throw new Error('storage full'); values.set(key, value) },
    removeStorageSync(key) { if (state.failRemove) throw new Error('storage unavailable'); values.delete(key) },
    getStorageInfoSync: () => ({ keys: [...values.keys()] })
  }
  const boot = () => vm.runInNewContext(`${cacheSource}\n${draftSource}\n({ readTaskDraft, writeTaskDraft, removeTaskDraft, readPageState })`, { uni })
  return { values, state, boot }
}

function pageFixture(kind = 'feedback', { failSubmit = false, storage = storageFixture(), media, userId = 'owner' } = {}) {
  const isDevice = kind === 'device'
  const drafts = storage.boot()
  const calls = { toasts: [], submitted: 0, loads: 0 }
  const source = read(kind === 'feedback' ? 'pages/native/task-feedback.vue' : 'pages/task/device.vue')
  const { descriptor } = parse(source)
  const script = descriptor.script.content.replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '').replace('export default', 'const component =')
  const uni = {
    showToast: value => calls.toasts.push(value), showLoading() {}, hideLoading() {}, $emit() {},
    navigateTo: options => options.success({ eventChannel: { on: (event, handler) => { calls[event] = handler } } })
  }
  const submit = async (_first, second, third) => {
    calls.submitted++
    calls.values = isDevice ? second : third
    if (isDevice) calls.context = third
    if (failSubmit) throw new Error('network failed')
  }
  const sdk = media ? {
    config: { apiBase: 'https://test.invalid', osClient: 'test' },
    normalizeUploadValue: value => JSON.parse(value || '[]').map(item => item.Path),
    resolveFileUrl: async () => '',
    uploadFiles: async (batch, options) => batch.map((file, index) => {
      const data = { Path: `/private/${file.filePath.split('/').pop()}`, Limit: true }
      options.onItemChange({ Index: index, Status: 'passed', Result: { Data: data } })
      return { Code: 1, Data: data }
    })
  } : {}
  const component = vm.runInNewContext(`${script}\ncomponent`, {
    ...drafts, uni, themeMixin: {}, V8: sdk, XjyTaskPaymentOrder: {}, XjyTaskServiceDate: {}, TASK_PHOTO_FIELDS: [],
    wx: media?.wx, getUser: () => ({ Id: userId }),
    taskDraftMediaStore: (owner, taskId) => taskDraftMediaStore(owner, taskId, media.wx),
    loadTask: async () => { calls.loads++; return { task: { Id: 'task', type: '维修', ShouhouFY: 7465, result: '服务器记录', YujiSKSJ: '2026-11-20' } } },
    loadTaskDevices: async () => [], runTaskAction: submit, saveTaskDevice: submit,
    loadTaskDeviceDetail: async () => { calls.loads++; return { Id: 'device', FuwuZTZ: '0', ChuliJG: '服务器记录', Beizhu: '原备注', AnzhuangWZ: '原位置' } },
    setTimeout() {}
  })
  const page = { ...component.data(), taskId: 'task', taskType: kind === 'feedback' ? '维修' : '安装', id: 'device' }
  Object.entries(component.methods).forEach(([name, method]) => { page[name] = method.bind(page) })
  Object.entries(component.computed).forEach(([name, getter]) => Object.defineProperty(page, name, { get: () => getter.call(page) }))
  page.prepareTaskFileContexts = async () => {
    if (media) page.fileContexts = { JieguoTP: { fieldId: 'photo' }, ShipinSC: { fieldId: 'video' } }
  }
  page.prepareFileContexts = async () => {
    if (media) page.fileContexts = { JieguoTP: { fieldId: 'photo' }, ShipinSC: { fieldId: 'video' }, ZhengmianZP: { fieldId: 'installation' } }
  }
  if (media) {
    const uploader = parse(read('components/mci-media-uploader/mci-media-uploader.vue')).descriptor.script.content
      .replace(/^import .*$/gm, '').replace('export default', 'const component =')
    const options = vm.runInNewContext(`${uploader}\ncomponent`, { V8: sdk, uni, normalizeUploadItems: JSON.parse })
    page.$refs = {}
    for (const [ref, kind, field, mediaType, maxCount] of [
      ['photoUploader', 'photos', 'JieguoTP', 'image', 9],
      ['videoUploader', 'videos', 'ShipinSC', 'video', 3],
      ...(isDevice ? [['installationUploader', 'installation', 'ZhengmianZP', 'image', 3]] : [])
    ]) {
      const modelField = isDevice ? field : kind
      const instance = {
        ...options.data(), mediaType, maxCount,
        $emit(event, value) {
          if (event === 'update:modelValue') page.form[modelField] = value
          if (event === 'upload-state' && !isDevice) page.paymentUploadStates[kind] = value
        },
        get fileContext() { return isDevice ? page.photoFileContext(field) : page.taskFileContext(field) },
        get modelValue() { return page.form[modelField] },
        get effectiveUploadContext() { return this.fileContext }
      }
      for (const [name, method] of Object.entries(options.methods)) instance[name] = method.bind(instance)
      page.$refs[isDevice ? field : ref] = kind === 'installation' ? [instance] : instance
    }
  }
  return { page, calls, storage, drafts, descriptor, key: kind === 'feedback' ? 'finish:task' : 'device:device', load: () => kind === 'feedback' ? page.loadData() : page.loadDevice() }
}

function mediaFixture() {
  const temporary = new Set(['wxfile://tmp/normal.jpg', 'wxfile://tmp/watermark.png', 'wxfile://tmp/movie.mp4'])
  const saved = new Set()
  const directories = new Set()
  const state = { failSource: '', failRename: false, copies: 0, moves: 0 }
  const system = {
    accessSync(path) { if (!saved.has(path) && !directories.has(path)) throw new Error('not found') },
    mkdir({ dirPath, success }) { directories.add(dirPath); success() },
    copyFile({ srcPath, destPath, success, fail }) {
      if (!temporary.has(srcPath) || srcPath === state.failSource) return fail(new Error('copy failed'))
      state.copies++
      saved.add(destPath)
      success()
    },
    rename({ oldPath, newPath, success, fail }) {
      if (state.failRename || !saved.has(oldPath)) return fail(new Error('rename failed'))
      state.moves++
      saved.delete(oldPath)
      saved.add(newPath)
      success()
    },
    unlinkSync(path) { saved.delete(path) }
  }
  const wx = { env: { USER_DATA_PATH: 'wxfile://usr' }, getFileSystemManager: () => system }
  return { wx, temporary, saved, state }
}

test('重开完成服务页后，普通照片、水印照片和视频从草稿副本回显，正式提交只发送服务端文件引用', async () => {
  const media = mediaFixture()
  const first = pageFixture('feedback', { media })
  await first.load()
  await first.page.$refs.photoUploader.uploadFiles([{ tempFilePath: 'wxfile://tmp/normal.jpg' }])
  first.page.openWatermarkCamera()
  await first.calls.watermarkCaptured({ path: 'wxfile://tmp/watermark.png' })
  await first.page.$refs.videoUploader.uploadFiles([{ tempFilePath: 'wxfile://tmp/movie.mp4' }])
  assert.equal(await first.page.savePageProgress(), true)
  assert.equal(media.saved.size, 3)
  media.temporary.clear()

  const reopened = pageFixture('feedback', { storage: first.storage, media })
  await reopened.load()
  const { photoUploader, videoUploader } = reopened.page.$refs
  await Promise.all([photoUploader.syncItems(), videoUploader.syncItems()])
  const restored = [...photoUploader.items, ...videoUploader.items]
  assert.equal(restored.length, 3)
  for (const item of restored) {
    assert.ok(media.saved.has(item.url))
    assert.doesNotMatch(item.url, /%/)
  }
  assert.deepEqual(restored.map(item => item.Path), ['/private/normal.jpg', '/private/watermark.png', '/private/movie.mp4'])
  assert.equal(await reopened.page.savePageProgress(), true)
  assert.equal(media.state.copies, 3)

  await reopened.page.submit()
  assert.equal(reopened.calls.submitted, 1)
  assert.equal(JSON.stringify(reopened.calls.values).includes('wxfile:'), false)
  assert.equal(JSON.parse(reopened.calls.values.JieguoTP).length, 2)
  assert.equal(JSON.parse(reopened.calls.values.ShipinSC).length, 1)
  assert.equal(reopened.drafts.readTaskDraft(reopened.key).savedAt, undefined)
  assert.equal(media.saved.size, 0)
})

test('设备处理页提交失败后重开，结果照片、水印照片、安装照片和视频仍可预览', async () => {
  const media = mediaFixture()
  media.temporary.add('wxfile://tmp/front.jpg')
  const first = pageFixture('device', { media, failSubmit: true })
  await first.load()
  await first.page.$refs.JieguoTP.uploadFiles([{ tempFilePath: 'wxfile://tmp/normal.jpg' }])
  first.page.openWatermark('JieguoTP')
  await first.calls.watermarkCaptured({ path: 'wxfile://tmp/watermark.png' })
  await first.page.$refs.ZhengmianZP[0].uploadFiles([{ tempFilePath: 'wxfile://tmp/front.jpg' }])
  await first.page.$refs.ShipinSC.uploadFiles([{ tempFilePath: 'wxfile://tmp/movie.mp4' }])
  assert.equal(await first.page.saveDraft(), true)
  await first.page.submit()
  assert.equal(media.state.copies, 4)
  media.temporary.clear()

  const reopened = pageFixture('device', { storage: first.storage, media })
  await reopened.load()
  const { JieguoTP, ZhengmianZP: [front], ShipinSC } = reopened.page.$refs
  await Promise.all([JieguoTP.syncItems(), front.syncItems(), ShipinSC.syncItems()])
  const restored = [...JieguoTP.items, ...front.items, ...ShipinSC.items]
  assert.deepEqual(restored.map(item => item.Path), [
    '/private/normal.jpg', '/private/watermark.png', '/private/front.jpg', '/private/movie.mp4'
  ])
  assert.ok(restored.every(item => media.saved.has(item.url) && !item.url.includes('%')))
  await reopened.page.submit()
  assert.equal(reopened.calls.submitted, 1)
  assert.doesNotMatch(JSON.stringify(reopened.calls.values), /wxfile:/)
  assert.equal(JSON.parse(reopened.calls.values.JieguoTP).length, 2)
  assert.equal(JSON.parse(reopened.calls.values.ShipinSC).length, 1)
  assert.equal(reopened.calls.context.runtimeUrls, undefined)
  assert.equal(media.saved.size, 0)
})

test('设备草稿复制失败保留旧草稿，另一账号不会恢复其预览', async () => {
  const media = mediaFixture()
  const first = pageFixture('device', { media })
  await first.load()
  await first.page.$refs.JieguoTP.uploadFiles([{ tempFilePath: 'wxfile://tmp/normal.jpg' }])
  assert.equal(await first.page.saveDraft(), true)
  await first.page.$refs.ShipinSC.uploadFiles([{ tempFilePath: 'wxfile://tmp/movie.mp4' }])
  media.state.failSource = 'wxfile://tmp/movie.mp4'
  assert.equal(await first.page.saveDraft(), false)
  assert.equal(media.saved.size, 1)

  const other = pageFixture('device', { media, storage: first.storage, userId: 'other' })
  await other.load()
  assert.equal(other.page.draftRestored, false)
  assert.equal(other.page.form.JieguoTP, '[]')
  assert.equal(media.saved.size, 1)

  const reopened = pageFixture('device', { media, storage: first.storage })
  await reopened.load()
  assert.equal(reopened.page.draftRestored, true)
  assert.equal(reopened.page.form.ShipinSC, '[]')
  reopened.page.discardDraft()
  assert.equal(media.saved.size, 0)
})

test('重开旧草稿时迁移带百分号的照片和视频路径，迁移失败可重试', async () => {
  const media = mediaFixture()
  const first = pageFixture('feedback', { media })
  await first.load()
  await first.page.$refs.photoUploader.uploadFiles([{ tempFilePath: 'wxfile://tmp/normal.jpg' }])
  await first.page.$refs.videoUploader.uploadFiles([{ tempFilePath: 'wxfile://tmp/movie.mp4' }])
  assert.equal(await first.page.savePageProgress(), true)

  const { mediaPreviews } = first.drafts.readTaskDraft(first.key)
  const legacyScope = value => encodeURIComponent(value).replace(/\./g, '%2E')
  const legacyDir = `wxfile://usr/mci-task-draft-media/${legacyScope(mediaPreviews.owner)}/task`
  const legacyPaths = [...mediaPreviews.photos, ...mediaPreviews.videos].map(entry => `${legacyDir}/${entry.name}`)
  media.saved.clear()
  legacyPaths.forEach(path => media.saved.add(path))
  media.temporary.clear()

  media.state.failRename = true
  const retryable = pageFixture('feedback', { storage: first.storage, media })
  await retryable.load()
  assert.equal(retryable.page.draftRestored, true)
  assert.deepEqual([...media.saved], legacyPaths)

  media.state.failRename = false
  const reopened = pageFixture('feedback', { storage: first.storage, media })
  await reopened.load()
  const { photoUploader, videoUploader } = reopened.page.$refs
  await Promise.all([photoUploader.syncItems(), videoUploader.syncItems()])
  for (const [item] of [photoUploader.items, videoUploader.items]) {
    assert.ok(media.saved.has(item.url))
    assert.match(item.url, /\/mci-task-draft-media-v2\//)
    assert.doesNotMatch(item.url, /%/)
  }
  assert.equal(media.state.moves, 2)
  assert.ok(legacyPaths.every(path => !media.saved.has(path)))
  reopened.page.discardDraft()
  assert.equal(media.saved.size, 0)
})

test('草稿复制或索引写入失败时保留上一份，移除附件后保存才清理旧副本', async () => {
  const media = mediaFixture()
  const { page, storage, drafts, key, load } = pageFixture('feedback', { media })
  await load()
  await page.$refs.photoUploader.uploadFiles([{ tempFilePath: 'wxfile://tmp/normal.jpg' }])
  assert.equal(await page.savePageProgress(), true)
  const [original] = media.saved
  await page.$refs.photoUploader.uploadFiles([{ tempFilePath: 'wxfile://tmp/watermark.png' }])
  await page.$refs.videoUploader.uploadFiles([{ tempFilePath: 'wxfile://tmp/movie.mp4' }])
  media.state.failSource = 'wxfile://tmp/movie.mp4'
  assert.equal(await page.savePageProgress(), false)
  assert.deepEqual([...media.saved], [original])
  media.state.failSource = ''
  storage.state.failWrite = true
  assert.equal(await page.savePageProgress(), false)
  assert.deepEqual([...media.saved], [original])
  assert.equal(JSON.parse(drafts.readTaskDraft(key).form.photos).length, 1)
  storage.state.failWrite = false
  page.$refs.photoUploader.remove(0)
  assert.equal(await page.savePageProgress(), true)
  assert.equal(media.saved.has(original), false)
  assert.equal(media.saved.size, 2)
  page.discardDraft()
  assert.equal(media.saved.size, 0)
})

test('同设备另一账号不能恢复附件草稿，缺失的本地副本按原授权流程回退', async () => {
  const media = mediaFixture()
  const origin = pageFixture('feedback', { media })
  await origin.load()
  await origin.page.$refs.photoUploader.uploadFiles([{ tempFilePath: 'wxfile://tmp/normal.jpg' }])
  assert.equal(await origin.page.savePageProgress(), true)

  const other = pageFixture('feedback', { storage: origin.storage, media, userId: 'another-user' })
  await other.load()
  assert.equal(other.page.draftRestored, false)
  assert.equal(other.page.form.photos, '[]')
  media.saved.clear()
  const owner = pageFixture('feedback', { storage: origin.storage, media })
  await owner.load()
  assert.equal(owner.page.draftRestored, true)
  await owner.page.$refs.photoUploader.syncItems()
  assert.equal(owner.page.$refs.photoUploader.items[0].url, '')
  assert.equal(JSON.parse(owner.page.form.photos).length, 1)
})

test('上传和审核未完成或失败时阻止保存草稿及提交', async () => {
  const { page, calls, drafts, key, load } = pageFixture('feedback', { media: mediaFixture() })
  await load()
  for (const state of [{ pendingCount: 1 }, { failedCount: 1 }]) {
    page.paymentUploadStates.photos = state
    assert.equal(await page.savePageProgress(), false)
    await page.submit()
  }
  assert.equal(calls.submitted, 0)
  assert.equal(drafts.readTaskDraft(key).savedAt, undefined)
})

test('放弃同时删除内存和持久草稿，重启也不会恢复，且不误删其他任务', () => {
  const storage = storageFixture(), drafts = storage.boot()
  drafts.writeTaskDraft('finish:one', { form: { result: 'one' } })
  drafts.writeTaskDraft('device:two', { form: { ChuliJG: 'two' } })
  storage.values.set('xjy_native_cache_v2:page:task-draft:finish:one', 'legacy')
  drafts.readTaskDraft('finish:one')
  drafts.removeTaskDraft('finish:one')
  assert.equal(drafts.readTaskDraft('finish:one').savedAt, undefined)
  assert.equal(storage.boot().readTaskDraft('finish:one').savedAt, undefined)
  assert.equal(drafts.readTaskDraft('device:two').form.ChuliJG, 'two')
  assert.equal(storage.values.has('xjy_native_cache_v2:page:task-draft:finish:one'), false)
})

test('写入失败必须抛错，不能只在内存中伪装保存成功', () => {
  const storage = storageFixture(), drafts = storage.boot()
  drafts.writeTaskDraft('finish:one', { form: { result: 'old' } })
  storage.state.failWrite = true
  assert.throws(() => drafts.writeTaskDraft('finish:one', { form: { result: 'new' } }), /storage full/)
  assert.equal(drafts.readTaskDraft('finish:one').form.result, 'old')
  assert.equal(storage.boot().readTaskDraft('finish:one').form.result, 'old')
})

for (const kind of ['feedback', 'device']) {
  test(`${kind}：保存和恢复提示准确，放弃立即回到原值且下次不再恢复`, async () => {
    const f = pageFixture(kind)
    assert.deepEqual(compileTemplate({ source: f.descriptor.template.content, filename: `${kind}.vue`, id: kind }).errors, [])
    await f.load()
    const field = kind === 'feedback' ? 'result' : 'ChuliJG'
    f.page.form[field] = '本次填写'
    await f.page.saveDraft(false)
    assert.equal(f.page.draftNotice, '已保存未提交草稿')
    await f.load()
    assert.equal(f.page.form[field], '本次填写')
    assert.equal(f.page.draftNotice, '已恢复未提交草稿')
    f.page.form[field] = '尚未保存的修改'
    await f.page.discardDraft()
    assert.equal(f.page.form[field], '服务器记录')
    assert.equal(f.page.draftRestored, false)
    assert.equal(f.page.draftSavedAt, 0)
    assert.equal(f.drafts.readTaskDraft(f.key).savedAt, undefined)
    await f.load()
    assert.equal(f.page.draftRestored, false)
    assert.equal(f.page.form[field], '服务器记录')
  })

  test(`${kind}：存储失败显示错误并保留表单，不能提示保存成功`, async () => {
    const f = pageFixture(kind)
    await f.load()
    f.storage.state.failWrite = true
    assert.equal(await f.page.saveDraft(), false)
    assert.equal(f.page.draftRestored, false)
    assert.ok(f.calls.toasts.at(-1).title.includes('草稿保存失败'))
  })

  test(`${kind}：删除失败不清空表单或伪装放弃成功`, async () => {
    const f = pageFixture(kind)
    await f.load()
    await f.page.saveDraft(false)
    f.storage.state.failRemove = true
    await f.page.discardDraft()
    assert.equal(f.page.draftRestored, true)
    assert.ok(f.calls.toasts.at(-1).title.includes('草稿删除失败'))
  })

  test(`${kind}：提交失败保留草稿，提交成功后内存与重启读取均无草稿`, async () => {
    const failed = pageFixture(kind, { failSubmit: true })
    await failed.load()
    await failed.page.submit()
    assert.ok(failed.storage.boot().readTaskDraft(failed.key).savedAt)
    const success = pageFixture(kind)
    await success.load()
    await success.page.saveDraft(false)
    await success.page.submit()
    assert.equal(success.calls.submitted, 1)
    assert.equal(success.drafts.readTaskDraft(success.key).savedAt, undefined)
    assert.equal(success.storage.boot().readTaskDraft(success.key).savedAt, undefined)
    assert.equal(success.page.draftRestored, false)
  })

  test(`${kind}：服务器提交成功但本地清理失败，不得报告提交失败或重存草稿`, async () => {
    const f = pageFixture(kind)
    await f.load()
    await f.page.saveDraft(false)
    f.storage.state.failRemove = true
    await f.page.submit()
    assert.equal(f.calls.submitted, 1)
    assert.ok(f.calls.toasts.at(-1).title.includes('已提交'))
    assert.ok(f.calls.toasts.at(-1).title.includes('草稿清理失败'))
  })

  test(`${kind}：提交和草稿保存同时失败时如实提示，不丢弃填写内容`, async () => {
    const f = pageFixture(kind, { failSubmit: true })
    await f.load()
    const before = JSON.stringify(f.page.form)
    f.storage.state.failWrite = true
    await f.page.submit()
    assert.ok(f.calls.toasts.at(-1).title.includes('草稿未保存'))
    assert.equal(JSON.stringify(f.page.form), before)
    assert.equal(f.page.submitting, false)
  })

  test(`${kind}：加载期间不允许保存或放弃草稿`, async () => {
    const f = pageFixture(kind)
    await f.page.saveDraft()
    await f.page.discardDraft()
    assert.equal(f.storage.values.size, 0)
    assert.equal(f.calls.loads, 0)
  })
}
