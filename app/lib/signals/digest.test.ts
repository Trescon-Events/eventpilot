import test from 'node:test'
import assert from 'node:assert/strict'
import { summarise, type DItem } from './digest'

const now = new Date('2026-12-28T09:00:00Z')
const it = (o: Partial<DItem>): DItem => ({ section: 'search', title: 't', status: 'needs_human', level: 3, created_at: '2026-12-25T09:00:00Z', deadline: null, ...o })
test('empty input gives nothing to send', () => assert.deepEqual(summarise([], now), []))
test('open items counted with age and overdue first', () => {
  const r = summarise([it({ title: 'a' }), it({ title: 'b', deadline: '2026-12-20T00:00:00Z' })], now)
  assert.equal(r[0].open[0].title, 'b'); assert.equal(r[0].open[0].overdue, true); assert.equal(r[0].open[1].ageDays, 3)
})
test('auto-handled counted only inside the week, resolved ignored', () => {
  const r = summarise([it({ status: 'done_auto', level: 1 }), it({ status: 'done_auto', created_at: '2026-12-01T00:00:00Z' }), it({ status: 'resolved' })], now)
  assert.equal(r[0].handledAuto, 1); assert.equal(r[0].open.length, 0)
})
