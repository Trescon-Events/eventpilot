import test from 'node:test'
import assert from 'node:assert/strict'
import { daysLeft, statusOf, dueReminder } from './expiry'

const now = new Date('2026-12-27T10:00:00Z')
test('days left and status', () => {
  assert.equal(daysLeft('2027-01-11', now), 15); assert.equal(statusOf('2027-01-11', now), 'soon'); assert.equal(statusOf('2027-03-01', now), 'ok')
  assert.equal(statusOf('2026-12-30', now), 'urgent'); assert.equal(statusOf('2026-12-26', now), 'expired'); assert.equal(statusOf(null, now), 'none')
})
test('15-day reminder fires once, then 3-day, then expired', () => {
  assert.equal(dueReminder('2027-01-11', {}, now), '15')
  assert.equal(dueReminder('2027-01-11', { r15: '2027-01-11' }, now), null)
  assert.equal(dueReminder('2026-12-29', { r15: '2026-12-29' }, now), '3')
  assert.equal(dueReminder('2026-12-20', { r15: '2026-12-20', r3: '2026-12-20' }, now), 'expired')
  assert.equal(dueReminder('2026-12-20', { rExp: '2026-12-20' }, now), null)
})
test('renewing to a new date re-arms the reminders', () => {
  assert.equal(dueReminder('2028-01-05', { r15: '2027-01-11' }, new Date('2027-12-25T00:00:00Z')), '15')
  assert.equal(dueReminder('2028-06-01', {}, now), null)
})
