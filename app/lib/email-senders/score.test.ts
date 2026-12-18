import test from 'node:test'
import assert from 'node:assert/strict'
import { overallScore, reputationPoints, hygienePoints, type Reading } from './score'
import type { Domain, DnsCheck, BlocklistCheck } from './types'

const dom = { registrar: 'GoDaddy', dns_host: 'GoDaddy', expiry_date: '2027-12-01', purpose: 'x', dns_editor: 'us' } as unknown as Domain
const dns = (score: number) => ({ score }) as DnsCheck
const bl = (ok: boolean | null, points: number) => ({ ok, listed: { points } }) as unknown as BlocklistCheck
const rd = (source: Reading['source'], metric: string, value: string): Reading => ({ source, metric, value, read_at: '2026-12-18T00:00:00Z' })

test('complete good domain without reputation data scales the other 80 points to 100', () => {
  const o = overallScore(dom, dns(40), bl(true, 25)); assert.equal(o.score, 100); assert.equal(o.max, 80); assert.equal(o.basis, 'no reputation data yet')
})
test('39/40 DNS, clear blocklists, full hygiene = 99', () => assert.equal(overallScore(dom, dns(39), bl(true, 25)).score, 99))
test('a blocklisting drags the score down hard and says why', () => {
  const o = overallScore(dom, dns(40), bl(false, 0)); assert.ok(o.score <= 69); assert.ok(o.reasons.some(r => /blocklist/i.test(r)))
})
test('postmaster rating beats mailivery; bad rating is 0 points', () => {
  assert.equal(reputationPoints([rd('postmaster', 'domain_reputation', 'High'), rd('mailivery', 'health_score', '10')]).points, 20)
  assert.equal(reputationPoints([rd('postmaster', 'domain_reputation', 'Bad')]).points, 0)
})
test('mailivery health score 100 gives 20 points; no reading gives null', () => {
  assert.equal(reputationPoints([rd('mailivery', 'health_score', '100')]).points, 20); assert.equal(reputationPoints([]).points, null)
})
test('hygiene lists what is missing; no checks yet is not scored', () => {
  assert.equal(hygienePoints({ registrar: null, dns_host: null, expiry_date: null, purpose: null, dns_editor: null }).points, 0)
  assert.equal(overallScore(dom).basis, 'no checks yet')
})
