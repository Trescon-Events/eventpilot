import test from 'node:test'
import assert from 'node:assert/strict'
import { asSwitch, hasSharedBanner, setupAnswer } from './site-setup'

test('the router is told only the switched-on folders of its own domain', () => {
  const W = 'https://worldaishow.com'
  const sites = [{ liveUrl: `${W}/philippines`, on: true }, { liveUrl: `${W}/malaysia/`, on: false }, { liveUrl: W, on: true }, { liveUrl: 'https://dubaifintechsummit.com', on: true }, { liveUrl: null, on: true }]
  assert.deepEqual(setupAnswer('worldaishow.com', sites), { v: 1, gtm: 'GTM-TXVM3FKK', sites: ['/', '/philippines/'], archives: [] })
  for (const h of ['dubaifintechsummit.com', 'constructor', '']) assert.equal(setupAnswer(h, sites), null)
})
test('only websites behind the router can use it, and a damaged setting counts as off', () => {
  assert.ok(hasSharedBanner('https://worldaishow.com/mumbai/enterprise/')); assert.ok(!hasSharedBanner('https://dubaifintechsummit.com')); assert.ok(!hasSharedBanner(null))
  assert.equal(asSwitch({ on: 'yes' }), null); assert.deepEqual(asSwitch({ on: true, x: 1 }), { on: true })
})
