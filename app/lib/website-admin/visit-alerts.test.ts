import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_ALERTS, evaluate, fairFrom, onSince, reminderDue, TODO, type Day } from './visit-alerts'

const on = (at: string) => ({ on: true, at }), off = (at: string) => ({ on: false, at })
test('the banner counts from the day it went on without a break', () => {
  assert.equal(onSince([]), null)
  assert.equal(onSince([on('2026-12-31T10:00:00Z')]), '2026-12-31T10:00:00Z')
  assert.equal(onSince([on('2027-01-05T10:00:00Z'), on('2026-12-31T10:00:00Z')]), '2026-12-31T10:00:00Z')   // saved again while on, in any order
  assert.equal(onSince([on('2026-12-01T10:00:00Z'), off('2026-12-10T10:00:00Z'), on('2026-12-31T10:00:00Z')]), '2026-12-31T10:00:00Z')
  assert.equal(onSince([on('2026-12-01T10:00:00Z'), off('2026-12-10T10:00:00Z')]), null)
})
test('the first fair morning compares only days after the banner went on', () => {
  const from = fairFrom('2026-12-31T12:54:02Z')!
  assert.equal(from, '2027-01-30')
  const oldest = new Date(Date.parse(from) - 29 * 86400000).toISOString().slice(0, 10)   // evaluate() reaches 29 days back
  assert.equal(oldest, '2027-01-01')
  assert.equal(fairFrom(null), null)
})
test('a reminder comes on the day, then weekly, three times at most, and stops when somebody decides', () => {
  const s = { decided: false, from: '2027-01-30', today: '2027-01-30', sent: 0, lastSent: null }
  assert.equal(reminderDue({ ...s, today: '2027-01-29' }), false)
  assert.equal(reminderDue(s), true)
  assert.equal(reminderDue({ ...s, today: '2027-02-05', sent: 1, lastSent: '2027-01-30T04:30:00Z' }), false)
  assert.equal(reminderDue({ ...s, today: '2027-02-06', sent: 1, lastSent: '2027-01-30T09:30:00Z' }), true)
  assert.equal(reminderDue({ ...s, today: '2027-03-30', sent: 3, lastSent: '2027-02-13T04:30:00Z' }), false)
  assert.equal(reminderDue({ ...s, decided: true }), false)
  assert.equal(reminderDue({ ...s, from: null }), false)   // a website whose banner EventPilot does not switch (DFS, DFWS) is never reminded
})
test('every alert says what to do', () => {
  const days = (y: Partial<Day>): Day[] => Array.from({ length: 29 }, (_, i) => ({ date: String(i), sessions: 100, leads: 10, ...(i === 28 ? y : {}) }))
  const keys = [...evaluate(DEFAULT_ALERTS, days({ sessions: 10, leads: 0 })).alerts, ...evaluate(DEFAULT_ALERTS, days({ sessions: 900 })).alerts].map(a => a.key)
  assert.deepEqual(keys, ['drop', 'leads', 'spike'])
  for (const k of keys) assert.ok(TODO[k]?.length > 40)
})
