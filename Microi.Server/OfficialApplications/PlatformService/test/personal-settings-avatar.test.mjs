import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { getAvatarUploadPath } from '../src/personal-settings-avatar.js'

const source = fs.readFileSync(new URL('../src/PersonalSettings.vue', import.meta.url), 'utf8')
const objectPath = '/iTdos/member/avatar/admin.png'
const signedUrl = 'https://private.invalid/avatar.png?signature=fixture'

test('avatar persistence chooses the object path while preserving preview metadata', () => {
  const data = { Path: objectPath, Url: signedUrl, PreviewUrl: signedUrl }
  assert.equal(getAvatarUploadPath(data), objectPath)
  assert.equal(data.Url, signedUrl)
  for (const key of ['FilePathName', 'FilePath', 'FullPath']) {
    assert.equal(getAvatarUploadPath({ [key]: objectPath, Url: signedUrl }), objectPath)
  }
  assert.equal(getAvatarUploadPath([data]), objectPath)
  assert.equal(getAvatarUploadPath(JSON.stringify([data])), objectPath)
})

test('URL-only and malformed upload responses cannot become stored avatars', () => {
  for (const value of [signedUrl, { Url: signedUrl }, { Path: signedUrl }, { Path: '//host/file.png' },
    { Path: '/iTdos/member/avatar/a.png?signature=x' }, { Path: '../a.png' },
    { Path: 'blob:fixture' }, { Path: 'data:image/png;base64,fixture' }, { Path: 'a\\b.png' },
    { Path: '/avatar/a.png#fragment' }, '{bad', [], null, 7, { Path: {} }]) {
    assert.equal(getAvatarUploadPath(value), '', JSON.stringify(value))
  }
  assert.equal(getAvatarUploadPath({ Path: signedUrl, FilePathName: objectPath }), objectPath)
})

function handlerHarness(name, response) {
  const captured = source.match(new RegExp(`async function ${name}\\(event\\) \\{[\\s\\S]*?\\n\\}\\n`))?.[0]
  assert.ok(captured, `应执行真实页面的 ${name} 处理器`)
  const notices = [], uploads = [], resolutions = []
  const refs = { profile: { Avatar: 'old-private', PublicAvatar: 'old-public' }, busy: { value: '' },
    privateAvatarFailed: {}, publicAvatarFailed: {}, heroAvatarFailed: {}, privateAvatarUrl: {}, publicAvatarUrl: {} }
  const client = {
    uploadFile: async (file, options) => { uploads.push({ file, options }); return { Code: 1, Data: response } },
    extractUploadPath: () => { throw Error('头像不能调用通用显示URL提取器') },
    resolveFileUrl: async path => { resolutions.push(path); return signedUrl },
    assetUrl: path => `https://public.invalid${path}`
  }
  const keys = ['client', 'getAvatarUploadPath', 'showNotice', ...Object.keys(refs)]
  const run = new Function(...keys, `return (${captured})`)(client, getAvatarUploadPath,
    (...args) => notices.push(args), ...Object.values(refs))
  return { ...refs, uploads, resolutions, notices, run }
}

for (const [handler, field, expectedPath] of [
  ['uploadPrivateAvatar', 'Avatar', objectPath],
  ['uploadPublicAvatar', 'PublicAvatar', '/iTdos/member/public-avatar/admin.png']
]) {
  test(`${handler} stores the returned object path and displays the matching preview`, async () => {
    const h = handlerHarness(handler, { Path: expectedPath, Url: signedUrl })
    const event = { target: { files: [{ name: 'admin.png', type: 'image/png', size: 128 }], value: 'selected' } }
    await h.run(event)
    assert.equal(h.profile[field], expectedPath)
    assert.equal(h.uploads.length, 1)
    assert.equal(h.uploads[0].options.resolveUrl, false)
    assert.equal(h.uploads[0].options.preview, field !== 'Avatar')
    if (field === 'Avatar') {
      assert.deepEqual(h.resolutions, [expectedPath])
      assert.equal(h.privateAvatarUrl.value, signedUrl)
    }
    assert.equal(event.target.value, '')
    assert.equal(h.busy.value, '')
    assert.equal(h.notices.at(-1)[1], 'info')
  })

  test(`${handler} keeps the existing avatar when only a temporary URL is returned`, async () => {
    const h = handlerHarness(handler, { Url: signedUrl })
    const old = h.profile[field]
    await h.run({ target: { files: [{ name: 'admin.png', type: 'image/png', size: 128 }] } })
    assert.equal(h.profile[field], old)
    assert.equal(h.resolutions.length, 0)
    assert.equal(h.notices.at(-1)[1], 'error')
    assert.match(h.notices.at(-1)[0], /文件路径/)
    assert.equal(h.busy.value, '')
  })

  test(`${handler} rejects unsupported or oversized files before upload`, async () => {
    for (const file of [{ name: 'a.svg', type: 'image/svg+xml', size: 12 },
      { name: 'a.png', type: 'image/png', size: 5 * 1024 * 1024 + 1 }]) {
      const h = handlerHarness(handler, { Path: expectedPath })
      const old = h.profile[field]
      await h.run({ target: { files: [file], value: 'selected' } })
      assert.equal(h.uploads.length, 0)
      assert.equal(h.profile[field], old)
      assert.equal(h.notices.at(-1)[1], 'error')
    }
  })
}
