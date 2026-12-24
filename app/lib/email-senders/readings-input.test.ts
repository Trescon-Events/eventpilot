import test from 'node:test'
import assert from 'node:assert/strict'
import { parseReading, parsePlacement, placementColor } from './readings-input'
import { rampPlan, planFor } from './warmup-plan'

test('postmaster rating, defaulting to the old request shape', () => {
  const r = parseReading({ rating: 'High' }); assert.ok(r.ok && r.row.value === 'high' && r.row.source === 'postmaster')
  assert.equal(parseReading({ rating: 'great' }).ok, false)
})
test('mailivery health score must be a whole number 0-100', () => {
  assert.ok(parseReading({ kind: 'mailivery_health', score: 87 }).ok)
  for (const bad of [-1, 101, 4.5, 'x', null]) assert.equal(parseReading({ kind: 'mailivery_health', score: bad }).ok, false)
})
test('placement: percentages, total at most 100, date not in the future, stored as JSON', () => {
  const ok = parseReading({ kind: 'placement', inbox: 80, spam: 10, other: 5, tested_on: '2026-12-19' })
  assert.ok(ok.ok && ok.row.metric === 'inbox_placement' && ok.row.read_at === '2026-12-19T12:00:00Z')
  if (ok.ok) assert.deepEqual(parsePlacement(ok.row.value), { inbox: 80, spam: 10, other: 5 })
  assert.equal(parseReading({ kind: 'placement', inbox: 80, spam: 30 }).ok, false)
  assert.equal(parseReading({ kind: 'placement', inbox: 80, spam: 10, tested_on: '2999-01-01' }).ok, false)
  assert.equal(parseReading({ kind: 'placement', inbox: 80, spam: 10, tested_on: 'tomorrow' }).ok, false)
  assert.equal(parsePlacement('garbage'), null)
  assert.equal(placementColor({ inbox: 90, spam: 5, other: 5 }), 'teal'); assert.equal(placementColor({ inbox: 40, spam: 50, other: 10 }), 'red')
})
test('ramp plan follows Mailivery: real sent days, scheduled ramp to 35 on 30 Dec, 40 from 31 Dec to 14 Jan, weekends included', () => {
  const rows = rampPlan(13)
  assert.equal(rows[0].date, '2026-12-19'); assert.equal(rows[0].weekday, 'Sat'); assert.equal(rows[0].perMailbox, 4); assert.equal(rows[0].phase, 'sent')
  assert.equal(planFor('2026-12-23', 13)?.phase, 'estimate'); assert.equal(planFor('2026-12-24', 13)?.perMailbox, 14); assert.equal(planFor('2026-12-24', 13)?.phase, 'scheduled')
  assert.equal(planFor('2026-12-30', 13)?.perMailbox, 35); assert.equal(planFor('2026-12-31', 13)?.perMailbox, 40); assert.equal(planFor('2026-12-31', 13)?.phase, 'full volume')
  assert.equal(rows.at(-1)!.date, '2027-01-14'); assert.equal(rows.at(-1)!.phase, 'send-ready'); assert.equal(planFor('2027-01-05', 13)?.total, 520)
  assert.ok(rows.every((r, i) => i === 0 || r.perMailbox >= rows[i - 1].perMailbox))
  assert.ok(rows.some(r => r.weekday === 'Sat') && rows.some(r => r.weekday === 'Sun'))
})
import { tenantGuidFrom } from './tenant-detect'
test('tenant id is read from the issuer URL', () => {
  assert.equal(tenantGuidFrom('https://login.microsoftonline.com/FF2A4E59-E74F-474A-A4B8-323CEDE12CB3/v2.0'), 'ff2a4e59-e74f-474a-a4b8-323cede12cb3')
  assert.equal(tenantGuidFrom(undefined), null); assert.equal(tenantGuidFrom('https://example.com/x'), null)
})
