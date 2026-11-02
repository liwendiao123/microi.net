import test from 'node:test'
import assert from 'node:assert/strict'
import { createDeliveryFactoryBridge, DELIVERY_FACTORY_CHANNEL as channel } from '../docs/.vitepress/theme/utils/delivery-factory-bridge.mjs'

function fixture() {
  const messages = [], writes = [], states = []
  let theme = 'light'
  const target = { postMessage: (payload, origin) => messages.push({ payload, origin }) }
  const origin = 'https://static.itdos.com'
  const bridge = createDeliveryFactoryBridge({ origin, getTarget: () => target, readTheme: () => theme, writeTheme: value => { theme = value; writes.push(value) }, onReady: () => states.push('ready'), onError: () => states.push('error') })
  const receive = (data, extra = {}) => bridge.receive({ source: target, origin, data, ...extra })
  return { bridge, receive, messages, writes, states, origin, target }
}

test('factory bridge rejects other origins, other iframe windows and invalid theme values', () => {
  const f = fixture()
  const payload = { type: `${channel}:theme-change`, theme: 'dark' }
  f.receive(payload, { origin: 'https://untrusted.example' })
  f.receive(payload, { source: {} })
  f.receive({ ...payload, theme: 'system' })
  f.receive({ type: 'microi-engine-city:theme-change', theme: 'dark' })
  f.receive(null)
  assert.deepEqual(f.writes, [])
  assert.deepEqual(f.messages, [])
})

test('factory handshake resends current theme and the latest visibility to the exact CDN origin', () => {
  const f = fixture()
  f.bridge.setVisible(true)
  f.messages.length = 0
  f.receive({ type: `${channel}:theme-ready` })
  assert.deepEqual(f.messages, [
    { payload: { type: `${channel}:theme`, theme: 'light' }, origin: f.origin },
    { payload: { type: `${channel}:visibility`, visible: true }, origin: f.origin }
  ])
  f.bridge.setVisible(false)
  f.receive({ type: `${channel}:ready` })
  assert.deepEqual(f.states, ['ready'])
  assert.equal(f.messages.at(-1).payload.visible, false)
})

test('factory theme updates are bidirectional without writing unchanged values', () => {
  const f = fixture()
  f.receive({ type: `${channel}:theme-change`, theme: 'light' })
  f.receive({ type: `${channel}:theme-change`, theme: 'dark' })
  f.receive({ type: `${channel}:theme-change`, theme: 'dark' })
  assert.deepEqual(f.writes, ['dark'])
  f.bridge.sendTheme()
  assert.equal(f.messages.at(-1).payload.theme, 'dark')
  f.receive({ type: `${channel}:theme-change`, theme: 'light' })
  assert.deepEqual(f.writes, ['dark', 'light'])
})

test('only the bound factory can report ready or errors', () => {
  const f = fixture()
  f.receive({ type: `${channel}:ready` }, { source: {} })
  f.receive({ type: `${channel}:error` }, { origin: 'https://untrusted.example' })
  assert.deepEqual(f.states, [])
  f.receive({ type: `${channel}:error` })
  assert.deepEqual(f.states, ['error'])
})
