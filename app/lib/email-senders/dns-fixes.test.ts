import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FIXES, proposeFixes, spfInsert, spfHardFail, dkimTarget, type FixCtx } from './dns-fixes'

const out: FixCtx = { domain: 'dfs-updates.com', kind: 'outreach', microsoft: true, tenantInitial: 'tresconoutreach.onmicrosoft.com' }
const rd = (m: Record<string, string[]>) => (t: string, n: string) => m[`${t}:${n}`] ?? []

test('spfInsert places the mechanism before the final all-term and keeps the qualifier', () => {
  assert.equal(spfInsert('v=spf1 include:a.com ~all', 'include:spf.protection.outlook.com'), 'v=spf1 include:a.com include:spf.protection.outlook.com ~all')
  assert.equal(spfInsert('v=spf1 include:a.com -all', 'include:x'), 'v=spf1 include:a.com include:x -all')
  assert.equal(spfInsert('v=spf1 include:a.com', 'include:x'), 'v=spf1 include:a.com include:x')
  assert.equal(spfHardFail('v=spf1 include:a.com ~all'), 'v=spf1 include:a.com -all')
})
test('spf_add_microsoft changes only the SPF record and keeps other TXT records', () => {
  const cur = ['google-site-verification=abc', 'v=spf1 include:dc-1._spfm.x.com ~all']
  const [c] = FIXES.spf_add_microsoft.plan(out, rd({ 'TXT:@': cur }))
  assert.deepEqual(c.after, ['google-site-verification=abc', 'v=spf1 include:dc-1._spfm.x.com include:spf.protection.outlook.com ~all'])
  assert.deepEqual(FIXES.spf_add_microsoft.plan(out, rd({ 'TXT:@': ['v=spf1 include:spf.protection.outlook.com -all'] })), [])
  assert.deepEqual(FIXES.spf_add_microsoft.plan(out, rd({ 'TXT:@': ['v=spf1 -all', 'v=spf1 a -all'] })), [])   // two SPF records: a person must merge
})
test('spf_create only when there is none and the domain is on Microsoft 365', () => {
  assert.equal(FIXES.spf_create.plan(out, rd({}))[0].after[0], 'v=spf1 include:spf.protection.outlook.com -all')
  assert.deepEqual(FIXES.spf_create.plan({ ...out, microsoft: false }, rd({})), [])
  assert.deepEqual(FIXES.spf_create.plan(out, rd({ 'TXT:@': ['v=spf1 -all'] })), [])
})
test('dmarc_create: quarantine on outreach, monitor-only elsewhere; dmarc_quarantine only from p=none', () => {
  assert.match(FIXES.dmarc_create.plan(out, rd({}))[0].after[0], /p=quarantine/)
  assert.equal(FIXES.dmarc_create.plan({ ...out, kind: 'main_event' }, rd({}))[0].after[0], 'v=DMARC1; p=none;')
  assert.deepEqual(FIXES.dmarc_create.plan(out, rd({ 'TXT:_dmarc': ['v=DMARC1; p=reject;'] })), [])
  const q = FIXES.dmarc_quarantine.plan(out, rd({ 'TXT:_dmarc': ['v=DMARC1; p=none; rua=mailto:a@b.c'] }))[0]
  assert.equal(q.after[0], 'v=DMARC1; p=quarantine; rua=mailto:a@b.c')
  assert.deepEqual(FIXES.dmarc_quarantine.plan(out, rd({ 'TXT:_dmarc': ['v=DMARC1; p=quarantine;'] })), [])
})
test('dkim_m365 builds the tenant CNAME targets and skips ones already right', () => {
  assert.equal(dkimTarget('dfs-updates.com', 'selector1', 'tresconoutreach.onmicrosoft.com'), 'selector1-dfs-updates-com._domainkey.tresconoutreach.onmicrosoft.com')
  assert.equal(FIXES.dkim_m365.plan(out, rd({})).length, 2)
  const ok = rd({ 'CNAME:selector1._domainkey': ['selector1-dfs-updates-com._domainkey.tresconoutreach.onmicrosoft.com.'] })
  assert.deepEqual(FIXES.dkim_m365.plan(out, ok).map(c => c.name), ['selector2._domainkey'])
  assert.deepEqual(FIXES.dkim_m365.plan({ ...out, tenantInitial: null }, rd({})), [])
})
test('auto is allowed only for the low-risk allowlist on outreach domains', () => {
  const raw = { spf: ['v=spf1 include:a.com ~all'], dmarc: ['v=DMARC1; p=none;'], dkim: {} }
  const p = proposeFixes(out, raw), m = Object.fromEntries(p.map(x => [x.key, x.autoAllowed]))
  assert.equal(m.spf_add_microsoft, true); assert.equal(m.dkim_m365, true); assert.equal(m.spf_hardfail, false); assert.equal(m.dmarc_quarantine, false)
  assert.ok(proposeFixes({ ...out, kind: 'main_event' }, raw).every(x => !x.autoAllowed))
})
import { hubspotSelectors } from './dns-check'
test('HubSpot DKIM selectors are derived from the SPF include', () => {
  assert.deepEqual(hubspotSelectors(['v=spf1 include:spf.protection.outlook.com include:2953901.spf10.hubspotemail.net -all']), ['hs1-2953901', 'hs2-2953901'])
  assert.deepEqual(hubspotSelectors(['v=spf1 -all']), [])
})
