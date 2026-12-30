import test from 'node:test'
import assert from 'node:assert/strict'
import { dubaiNow, dubaiYesterday, indiaTime, isDue } from './daily-summary-time'

const at = (s: string) => Date.parse(s)
test('8:00 in India is 6:30 in Dubai', () => { assert.equal(indiaTime('06:30'), '08:00'); assert.equal(indiaTime('23:00'), '00:30') })
test('due from 06:30 Dubai, not a minute before', () => {
  assert.equal(isDue(dubaiNow(at('2026-12-31T02:29:59Z')).minutes, '06:30'), false)
  assert.equal(isDue(dubaiNow(at('2026-12-31T02:30:00Z')).minutes, '06:30'), true)
})
test('the Dubai day starts at 20:00 UTC', () => {
  assert.equal(dubaiNow(at('2026-12-30T19:59:00Z')).today, '2026-12-30')
  assert.equal(dubaiNow(at('2026-12-30T20:00:00Z')).today, '2026-12-31')
})
test('yesterday is the same window whether the email goes out early or late, and days join up', () => {
  const early = dubaiYesterday(at('2026-12-30T20:00:00Z')), late = dubaiYesterday(at('2026-12-31T19:59:00Z')), next = dubaiYesterday(at('2026-12-31T20:00:00Z'))
  assert.deepEqual(early, late)
  assert.equal(new Date(early.from).toISOString(), '2026-12-29T20:00:00.000Z')
  assert.equal(early.to, next.from)
  assert.equal(early.label, '30 December 2026'); assert.equal(next.label, '31 December 2026')
})
