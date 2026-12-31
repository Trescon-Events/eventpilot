import test from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_OVERRIDES, needsApproval, validateOverrides } from './seo-overrides'
import { asSwitch, hasSharedBanner, setupAnswer } from './site-setup'

test('the router is told only the switched-on folders of its own domain', () => {
  const W = 'https://worldaishow.com'
  const sites = [{ liveUrl: `${W}/philippines`, on: true }, { liveUrl: `${W}/malaysia/`, on: false }, { liveUrl: W, on: true }, { liveUrl: 'https://dubaifintechsummit.com', on: true }, { liveUrl: null, on: true }]
  assert.deepEqual(setupAnswer('worldaishow.com', sites), { v: 1, gtm: 'GTM-TXVM3FKK', sites: ['/', '/philippines/'], archives: [], seo: { pages: {}, redirects: [], orgs: [], events: [] } })
  for (const h of ['dubaifintechsummit.com', 'constructor', '']) assert.equal(setupAnswer(h, sites), null)
})
test('only websites behind the router can use it, and a damaged setting counts as off', () => {
  assert.ok(hasSharedBanner('https://worldaishow.com/mumbai/enterprise/')); assert.ok(!hasSharedBanner('https://dubaifintechsummit.com')); assert.ok(!hasSharedBanner(null))
  assert.equal(asSwitch({ on: 'yes' }), null); assert.deepEqual(asSwitch({ on: true, x: 1 }), { on: true })
})
test('published SEO settings reach the router, and a website can only speak for its own pages', () => {
  const W = 'https://worldaishow.com', org = { name: 'World AI Show', url: `${W}/` }, facts = { name: 'World AI Show Philippines 2027', place: 'Philippines', start: '2027-04-13', end: '2027-04-14' }
  const a = setupAnswer('worldaishow.com', [
    { liveUrl: `${W}/`, on: false, seo: { ...EMPTY_OVERRIDES, pages: { '/blogs/a': { title: 'A' }, '/philippines/': { title: 'Not yours' } }, redirects: [{ from: '/old/', to: '/', code: 301 }, { from: '/philippines/x/', to: '/', code: 301 }], organization: org } },
    { liveUrl: `${W}/philippines/`, on: true, event: facts, seo: { ...EMPTY_OVERRIDES, pages: { '/philippines/': { title: 'P' }, '/blogs/a': { title: 'Not yours' } }, event: true } },
    { liveUrl: `${W}/malaysia/`, on: true, event: facts, seo: EMPTY_OVERRIDES },
  ])!
  assert.deepEqual(a.seo, { pages: { '/blogs/a': { title: 'A' }, '/philippines/': { title: 'P' } }, redirects: [{ from: '/old/', to: '/', code: 301 }], orgs: [{ at: '/', ...org }], events: [{ at: '/philippines/', ...facts }] })
})
test('settings of a website on a shared domain: own pages only, addresses without the last slash allowed, event details need an approver', () => {
  const mine = (p: string) => p.startsWith('/philippines/'), ok = (x: object) => validateOverrides(x, mine).ok
  assert.ok(ok({ pages: { '/philippines/a': { title: 'x' } } })); assert.ok(!ok({ pages: { '/malaysia/': { title: 'x' } } })); assert.ok(!ok({ redirects: [{ from: '/malaysia/a', to: '/', code: 301 }] }))
  assert.ok(!validateOverrides({ pages: { '/a': { title: 'x' } } }).ok)   // websites with their own code keep the stricter rule
  const v = validateOverrides({ event: true }, mine); assert.ok(v.ok && v.value.event === true && needsApproval(EMPTY_OVERRIDES, v.value))
  const w = validateOverrides({ event: true }); assert.ok(w.ok && !('event' in w.value))
})
