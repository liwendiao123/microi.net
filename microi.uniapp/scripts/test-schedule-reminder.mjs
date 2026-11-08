import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { buildFallbackHomeMetrics, buildHomeTodoItems } from '../src/platform/home-todo.mjs'
import { readScheduleNotices } from '../src/platform/schedule-notices.mjs'

test('only unread schedule messages enter homepage todos, and read ones remain in messages', () => {
  const unread = { Id: 'notice-1', Title: '今日有 2 项日程', MsgContent: '项目会\n回访',
    Payload: '{"Data":{"Kind":"ScheduleReminder","ScheduleCount":2},"MessageKind":"PlatformSystem","SenderUserId":"AI"}', IsRead: 0 }
  const read = { ...unread, Id: 'notice-2', Payload: '{"Kind":"ScheduleReminder"}', IsRead: 1 }
  const other = { ...unread, Id: 'other', Payload: '{"Kind":"Other"}' }
  const scheduleNotices = readScheduleNotices([unread, unread, read, other])
  assert.deepEqual(scheduleNotices.map(item => [item.id, item.read]), [['notice-1', false], ['notice-2', true]])
  const todos = buildHomeTodoItems({ scheduleNotices })
  assert.equal(todos.length, 1)
  assert.equal(todos[0].notice.id, 'notice-1')
  assert.equal(buildFallbackHomeMetrics({ scheduleNotices })[0].value, 1)
  assert.deepEqual(buildHomeTodoItems({ scheduleNotices: readScheduleNotices([{ ...unread, IsRead: 1 }]) }), [])
})

test('returning to the homepage refreshes unread reminders and ignores responses after leaving', async () => {
  const listeners = new Map()
  const pending = []
  const delays = []
  const client = {
    isConnected: false,
    on(event, handler) { listeners.set(event, handler) },
    off(event, handler) { if (listeners.get(event) === handler) listeners.delete(event) }
  }
  let connectionAttempts = 0
  const source = readFileSync(new URL('../src/platform/schedule-notice-inbox.js', import.meta.url), 'utf8')
    .replace(/^import .+$/gm, '').replace('export function scheduleNoticeInbox', 'function scheduleNoticeInbox')
  const mixin = vm.runInNewContext(source + '\nscheduleNoticeInbox({ unreadOnly: true })', {
    appConfig: { profileId: 'microi', apiBase: 'https://example.test', osClient: 'test' },
    getToken: () => 'test-session',
    getUser: () => ({ Id: 'user-1' }),
    getSignalR: () => client,
    connectSignalR: async () => { connectionAttempts++ },
    readScheduleNotices,
    V8: { ApiEngine: { Run: (key, params) => new Promise(resolve => pending.push({ key, params, resolve })) } },
    setTimeout: (fn, delay) => { delays.push(delay); return delays.length },
    clearTimeout: () => {}
  })
  const page = { ...mixin.data(), ...mixin.methods }
  const flush = () => new Promise(resolve => setImmediate(resolve))
  page.startScheduleNoticeInbox()
  assert.equal(pending[0].key, 'msg_internal_list')
  assert.equal(pending[0].params.IsRead, 0)
  assert.equal(connectionAttempts, 1)
  pending[0].resolve({ Code: 1, Data: [] })
  await flush()
  assert.equal(delays.at(-1), 15000)
  page.stopScheduleNoticeInbox()
  assert.equal(listeners.size, 0)

  page.startScheduleNoticeInbox()
  assert.equal(pending.length, 2)
  pending[1].resolve(JSON.stringify({ Code: 1, Data: [{
    Id: 'new-notice', IsRead: 0, Payload: { Data: { Kind: 'ScheduleReminder' } }
  }] }))
  await flush()
  assert.equal(page.scheduleNotices[0].id, 'new-notice')
  listeners.get('ReceivePlatformNotification')()
  assert.equal(pending.length, 3)
  page.stopScheduleNoticeInbox()
  pending[2].resolve({ Code: 1, Data: [] })
  await flush()
  assert.equal(page.scheduleNotices[0].id, 'new-notice')
})
