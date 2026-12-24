import test from 'node:test'
import assert from 'node:assert/strict'
import { draftsFor } from './alerts'
import { scoreDns } from './dns-check'
import type { DnsCheck, BlocklistCheck } from './types'

const good = scoreDns({ mx: ['x.mail.protection.outlook.com'], spf: ['v=spf1 include:spf.protection.outlook.com -all'], dmarc: ['v=DMARC1; p=quarantine;'], dkim: { selector1: ['c'], selector2: ['c'] } }, { microsoft: true, expectsMail: true })
const asCheck = (r: typeof good): DnsCheck => ({ domain_id: 'd', checked_at: '', mx_ok: true, score: r.score, spf: r.spf, dkim: r.dkim, dmarc: r.dmarc, raw: { mx: r.mx.hosts, mx_result: r.mx } })
const now = new Date('2026-12-18T00:00:00Z')

test('a healthy domain raises nothing', () => assert.deepEqual(draftsFor('a.com', asCheck(good), undefined, null, now), []))
test('missing SPF and DMARC is critical with fix steps', () => {
  const bad = scoreDns({ mx: ['x.mail.protection.outlook.com'], spf: [], dmarc: [], dkim: { selector1: ['c'], selector2: ['c'] } }, { microsoft: true, expectsMail: true })
  const d = draftsFor('a.com', asCheck(bad), undefined, null, now)
  assert.equal(d[0].type, 'dns_problem'); assert.equal(d[0].severity, 'critical'); assert.match(d[0].fix, /v=spf1/)
})
test('a blocklisting is critical', () => {
  const bl: BlocklistCheck = { domain_id: 'd', checked_at: '', lists_checked: 3, ok: false, listed: { points: 0, findings: [], results: [{ list: 'x', name: 'Spamhaus DBL', status: 'listed', code: '127.0.1.2' }] } }
  const d = draftsFor('a.com', asCheck(good), bl, null, now)
  assert.equal(d[0].type, 'blocklisted'); assert.equal(d[0].severity, 'critical')
})
test('expiry: warning at 20 days, critical at 5, nothing at 60', () => {
  assert.equal(draftsFor('a.com', undefined, undefined, '2027-01-07', now)[0].severity, 'warning')
  assert.equal(draftsFor('a.com', undefined, undefined, '2026-12-23', now)[0].severity, 'critical')
  assert.equal(draftsFor('a.com', undefined, undefined, '2027-02-20', now).length, 0)
})

test('an admin STOP silences all renewal alerts; auto-renew is never alerted on (renewals are manual)', () => {
  const soon = new Date('2027-01-10T00:00:00Z')
  assert.deepEqual(draftsFor('a.com', undefined, undefined, '2027-01-20', soon, { adminDecision: 'stop', autoRenew: true }), [])
  assert.deepEqual(draftsFor('a.com', undefined, undefined, '2027-01-20', soon, { adminDecision: 'stop', autoRenew: false }), [])
  assert.equal(draftsFor('a.com', undefined, undefined, '2027-01-20', soon, { adminDecision: 'keep', autoRenew: false }).some(x => x.type === 'domain_expiry'), true)
  assert.equal(draftsFor('a.com', undefined, undefined, '2027-02-20', soon, { autoRenew: false }).length, 0)   // auto-renew off alone raises nothing
})
