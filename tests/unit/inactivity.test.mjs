import assert from 'node:assert/strict'
import test from 'node:test'
import { deadline, meaningful } from '../../web/src/inactivity.mjs'

test('idle budget stops at exactly 300 seconds or the earlier daily cutoff', () => {
  const grant = { id: 'a', version: 'v', remaining: 300000 }
  assert.equal(deadline(grant, 1000), 301000)
  assert.equal(deadline(grant, 1000, 10), 10000)
  assert.equal(deadline({ ...grant, remaining: 500000 }, 1000), 301000)
  assert.equal(deadline({ ...grant, remaining: 25 }, 1000), 1025)
  assert.equal(deadline(null, 1000), 0)
})

test('only deliberate trusted input qualifies', () => {
  for (const type of ['pointerdown','click','keydown','input','wheel','touchstart','touchmove']) {
    assert.equal(meaningful({ type, isTrusted: true }), true)
    assert.equal(meaningful({ type, isTrusted: false }), false)
  }
  for (const type of ['mousemove','pointermove','focus','visibilitychange','scroll','online','message'])
    assert.equal(meaningful({ type, isTrusted: true }), false)
  assert.equal(meaningful({ type: 'keydown', repeat: true, isTrusted: true }), false)
})
