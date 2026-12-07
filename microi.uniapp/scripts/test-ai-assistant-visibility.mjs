import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

import { resolveAiAssistantEntryEnabled } from '../src/platform/ai-entry-visibility.mjs'
import {
  isAiAssistantVisible,
  isInviteEntryVisible,
  isMessageTabBarVisible
} from '../src/utils/feature-flags.js'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const withoutImports = (source) => source.replace(/^(?:import|export)\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\r?\n/gm, '')

test('cold launch and foreground resume keep both docks hidden until config resolves', async () => {
  const appSource = await readFile(resolve(projectRoot, 'src/App.vue'), 'utf8')
  const source = withoutImports(appSource.match(/<script>([\s\S]*?)<\/script>/)[1])
  const aiAssistantDockEnabled = { value: false }
  const nativeUpdates = []
  const reads = []
  const app = runInNewContext(source.replace('export default', 'globalThis.app =') + '\napp', {
    aiAssistantDockEnabled,
    activeTabBar: {},
    console: { log() {} },
    initializeThemeSystem() {},
    getSysConfig: (options) => {
      assert.equal(options.refresh, true, 'foreground entry must bypass the cached config')
      return new Promise((resolve) => reads.push(resolve))
    },
    resolveAiAssistantEntryEnabled,
    getCurrentPages: () => [{
      getTabBar: () => ({ setData: ({ aiAssistantEnabled }) => nativeUpdates.push(aiAssistantEnabled) })
    }]
  })
  const instance = { ...app, ...app.methods, scheduleRefreshToken() {}, scheduleVersionPolicy() {} }

  assert.equal(instance.globalData.mciAiAssistantEnabled, false)
  app.onShow.call(instance)
  assert.equal(aiAssistantDockEnabled.value, false)
  assert.deepEqual(nativeUpdates, [])
  reads.shift()(null)
  await setImmediate()
  assert.equal(aiAssistantDockEnabled.value, false)
  assert.deepEqual(nativeUpdates, [])

  app.onHide.call(instance)
  app.onShow.call(instance)
  reads.shift()({})
  await setImmediate()
  assert.equal(aiAssistantDockEnabled.value, true)
  assert.equal(instance.globalData.mciAiAssistantEnabled, true)
  assert.deepEqual(nativeUpdates, [true])

  app.onHide.call(instance)
  app.onShow.call(instance)
  assert.equal(aiAssistantDockEnabled.value, false)
  assert.equal(instance.globalData.mciAiAssistantEnabled, false)
  assert.deepEqual(nativeUpdates, [true, false])
  app.onHide.call(instance)
  app.onShow.call(instance)
  assert.equal(reads.length, 1, 'foreground resume must wait before starting a fresh config read')
  reads.shift()({ DisableAiAssistant: 0 })
  await setImmediate()
  assert.equal(aiAssistantDockEnabled.value, false, 'a previous foreground request must not reopen the dock')
  assert.equal(reads.length, 1, 'foreground resume must request new config after the previous read')
  reads.shift()({ DisableAiAssistant: '1' })
  await setImmediate()
  assert.equal(aiAssistantDockEnabled.value, false)
  assert.deepEqual(nativeUpdates, [true, false])
})

test('AI assistant is visible unless DisableAiAssistant is explicitly enabled', () => {
  for (const config of [
    undefined,
    null,
    {},
    { DisableAiAssistant: undefined },
    { DisableAiAssistant: null },
    { DisableAiAssistant: '' },
    { DisableAiAssistant: 0 },
    { DisableAiAssistant: '0' },
    { DisableAiAssistant: false },
    { DisableAiAssistant: 'false' },
    { DisableAiAssistant: 'unexpected' }
  ]) {
    assert.equal(isAiAssistantVisible(config), true)
  }

  for (const value of [1, '1', true, 'true', ' TRUE ']) {
    assert.equal(isAiAssistantVisible({ DisableAiAssistant: value }), false)
  }
})

test('deprecated IsShowAiAssistant never participates in visibility', () => {
  assert.equal(isAiAssistantVisible({ IsShowAiAssistant: 0 }), true)
  assert.equal(isAiAssistantVisible({ IsShowAiAssistant: 1 }), true)
  assert.equal(isAiAssistantVisible({ IsShowAiAssistant: 0, DisableAiAssistant: 0 }), true)
  assert.equal(isAiAssistantVisible({ IsShowAiAssistant: 1, DisableAiAssistant: 1 }), false)
})

for (const [label, fieldName, resolver] of [
  ['message tabBar', 'DisableMessageTabBar', isMessageTabBarVisible],
  ['invite entry', 'DisableInviteEntry', isInviteEntryVisible]
]) {
  test(`${label} is visible unless ${fieldName} is explicitly enabled`, () => {
    for (const value of [undefined, null, '', 0, '0', false, 'false', 'unexpected']) {
      assert.equal(resolver({ [fieldName]: value }), true)
    }
    for (const value of [1, '1', true, 'true', ' TRUE ']) {
      assert.equal(resolver({ [fieldName]: value }), false)
    }
  })
}

test('mobile entry switches are wired to both tabBar runtimes and the profile invitation row', async () => {
  const [launcher, customTabBar, profile, app, theme] = await Promise.all([
    readFile(resolve(projectRoot, 'src/components/mci-ai-launcher/mci-ai-launcher.vue'), 'utf8'),
    readFile(resolve(projectRoot, 'src/custom-tab-bar/index.js'), 'utf8'),
    readFile(resolve(projectRoot, 'src/pages/profile/index.vue'), 'utf8'),
    readFile(resolve(projectRoot, 'src/App.vue'), 'utf8'),
    readFile(resolve(projectRoot, 'src/utils/theme.js'), 'utf8')
  ])

  assert.match(launcher, /getMessageTabBarEnabled/)
  assert.match(launcher, /MESSAGE_TAB_ROUTE/)
  assert.match(launcher, /aiAssistantEnabled\(\)\s*\{\s*return aiAssistantDockEnabled\.value/)
  assert.match(launcher, /scheduleWeixinTabBarSync\(\)/)
  assert.match(launcher, /\[0, 32, 120, 300\]/)
  assert.match(
    launcher,
    /async resolveMessageTabBarVisibility\(\)[\s\S]*mciMessageTabBarEnabled = Boolean\(messageTabBarEnabled\)[\s\S]*scheduleWeixinTabBarSync\(\)/
  )
  assert.doesNotMatch(launcher, /mciAiAssistantEnabled\s*=|aiAssistantEnabled:\s*this\.aiAssistantEnabled/,
    'the launcher must not overwrite the foreground visibility of the native dock')
  assert.match(customTabBar, /messageTabBarEnabled/)
  assert.match(customTabBar, /MESSAGE_TAB_ROUTE/)
  assert.match(profile, /getInviteEntryEnabled/)
  assert.match(profile, /inviteEntryEnabled && featureEnabled\('invitations'\)/)
  assert.match(app, /mciMessageTabBarEnabled: true/)
  assert.match(theme, /tabBar\.syncSelectedFromRoute\(\)/)
})

test('the workspace header uses the resolved message tabBar visibility for rendering and navigation', async () => {
  const workspace = await readFile(resolve(projectRoot, 'src/pages/workspace/index.vue'), 'utf8')

  assert.match(workspace, /<view v-if="messagesVisible"[^>]+@tap="goMessages"/)
  assert.match(workspace, /messagesVisible\(\)\s*\{\s*return this\.featureEnabled\('messages'\) && messageTabBarEnabled\.value/)
  assert.match(workspace, /goMessages\(\)\s*\{\s*if \(!this\.messagesVisible\) return/)
})
