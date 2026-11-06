import test from 'node:test'
import assert from 'node:assert/strict'
import { calculatePreviewScale } from '../src/views/go-view/src/utils/previewScale.js'

test('GoView fit uses actual embedded host, preserving all four canvas edges', () => {
  const scale = calculatePreviewScale('fit', 1920, 1080, 1660, 992)
  assert.equal(scale.width, scale.height)
  assert.ok(1920 * scale.width <= 1660)
  assert.ok(1080 * scale.height <= 992)
  assert.equal(calculatePreviewScale('fit', 1920, 1080, 1920, 1080).width, 1)
})

test('scroll and stretch modes preserve their original axis contract in a host', () => {
  assert.deepEqual(calculatePreviewScale('scrollY', 1000, 500, 600, 400), {width: .6, height: .6})
  assert.deepEqual(calculatePreviewScale('scrollX', 1000, 500, 600, 400), {width: .8, height: .8})
  assert.deepEqual(calculatePreviewScale('full', 1000, 500, 600, 400), {width: .6, height: .8})
})
