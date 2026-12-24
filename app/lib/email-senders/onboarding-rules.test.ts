import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checklist, progress, SETUP_FIXES, type Facts } from './onboarding-rules'

const base: Facts = { purpose: null, skipped: {}, manual: {}, expiry: '2027-06-01', cost: 1699, tenant: false, tenantName: null, host: 'godaddy', hostReady: true, dns: null, blocklistOk: null, links: 0, mailboxes: 0, fixes: [], msReady: false, google: { ready: false, state: null } }
const by = (f: Facts) => Object.fromEntries(checklist(f).map(i => [i.key, i.state]))

test('without a purpose only the three basics are shown, and purpose is the open one', () => {
  const i = checklist(base); assert.deepEqual(i.map(x => x.key), ['purpose', 'registered', 'cost']); assert.equal(i[0].state, 'todo')
})
test('a reserved name needs nothing beyond expiry and cost', () => {
  const i = checklist({ ...base, purpose: 'reserved' }); assert.equal(progress(i).complete, true)
})
test('outreach checklist: tenant, SPF, DMARC, DKIM records, DKIM signing, mailboxes, event; Postmaster is "later" and not counted', () => {
  const i = checklist({ ...base, purpose: 'outreach' }), keys = i.map(x => x.key)
  for (const k of ['tenant', 'spf', 'dmarc', 'dkim_records', 'dkim_signing', 'blocklist', 'mailboxes', 'event', 'postmaster']) assert.ok(keys.includes(k), k)
  assert.equal(i.find(x => x.key === 'postmaster')!.state, 'later'); assert.equal(progress(i).total, i.length - 1)
})
test('missing records are "fixable" when the DNS host is connected, "todo" when it is not', () => {
  const fixes = [{ key: 'spf_create', label: 'Create SPF', lines: ['add TXT'], auto: true }]
  const dns = { score: 20, spfOk: false, dmarcPresent: false, dmarcStrong: false, dkimOk: false }
  assert.equal(by({ ...base, purpose: 'outreach', tenant: true, dns, fixes }).spf, 'fixable')
  assert.equal(by({ ...base, purpose: 'outreach', tenant: true, dns, fixes, hostReady: false }).spf, 'todo')
})
test('DKIM signing waits for the records, then needs a person, and a skipped event does not block completion', () => {
  const ok = { score: 40, spfOk: true, dmarcPresent: true, dmarcStrong: true, dkimOk: true }
  let f: Facts = { ...base, purpose: 'outreach', tenant: true, tenantName: 'tresconoutreach', dns: { ...ok, dkimOk: false }, blocklistOk: true, mailboxes: 2, skipped: { event: true } }
  assert.equal(by(f).dkim_signing, 'waiting')
  f = { ...f, dns: ok }; assert.equal(by(f).dkim_signing, 'todo'); assert.equal(progress(checklist(f)).complete, false)
  f = { ...f, manual: { dkim_signing: true } }; assert.equal(progress(checklist(f)).complete, true)
})
test('main event domains accept DMARC p=none; outreach needs quarantine or reject', () => {
  const dns = { score: 36, spfOk: true, dmarcPresent: true, dmarcStrong: false, dkimOk: true }
  assert.equal(by({ ...base, purpose: 'main_event', dns }).dmarc, 'done'); assert.equal(by({ ...base, purpose: 'outreach', tenant: true, dns }).dmarc, 'todo')
})
test('one-click setup never includes tightening fixes', () => { assert.ok(!SETUP_FIXES.includes('spf_hardfail') && !SETUP_FIXES.includes('dmarc_quarantine')) })
test('Microsoft connection turns the tenant step into one EventPilot can do; Google turns Postmaster from "later" into a real step', () => {
  const f: Facts = { ...base, purpose: 'outreach' }
  assert.equal(by(f).tenant, 'todo'); assert.equal(by(f).postmaster, 'later')
  const c = checklist({ ...f, msReady: true, google: { ready: true, state: 'none' } })
  assert.equal(c.find(i => i.key === 'tenant')!.state, 'fixable'); assert.deepEqual(c.find(i => i.key === 'tenant')!.fixKeys, ['ms_add_domain'])
  assert.equal(c.find(i => i.key === 'postmaster')!.state, 'fixable')
  assert.equal(checklist({ ...f, google: { ready: true, state: 'verified' } }).find(i => i.key === 'postmaster')!.state, 'done')
})
