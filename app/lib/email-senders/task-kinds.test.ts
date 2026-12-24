import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dkimSigning, classifyDomain, renewDomain, mailiveryWeekly, isoWeek } from './task-kinds'

test('every task has a title, a summary and numbered steps that each say what to do', () => {
  for (const d of [dkimSigning({ domain: 'a.com', tenantInitial: 'tresconoutreach.onmicrosoft.com' }), classifyDomain({ domain: 'a.com', expiry: '2027-05-01' }), renewDomain({ domain: 'a.com', expiry: '2027-02-01', cost: 'INR 1,699' }), mailiveryWeekly({ week: '2026-W52' })]) {
    assert.ok(d.title && d.summary && d.steps.length >= 3, d.kind)
    assert.ok(d.steps.every(s => s.title.length > 5 && s.detail.length > 10), d.kind)
  }
})
test('the DKIM task names the right tenant and domain; the renewal title carries the expiry the verifier reads', () => {
  const k = dkimSigning({ domain: 'dfs-updates.com', tenantInitial: 'tresconoutreach.onmicrosoft.com' })
  assert.match(k.title, /dfs-updates\.com/); assert.match(k.steps[0].detail, /tresconoutreach/)
  assert.match(renewDomain({ domain: 'a.com', expiry: '2027-02-01', cost: null }).title, /before 2027-02-01/)
})
test('ISO week label', () => { assert.equal(isoWeek(new Date('2026-12-28T10:00:00Z')), '2026-W53'); assert.equal(isoWeek(new Date('2027-01-04T00:00:00Z')), '2027-W01') })
