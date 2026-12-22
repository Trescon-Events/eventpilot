import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldOpen, nextCycleMonth, inMonth, reminderDue, verdictFor, readyToFinalise, adminAction, dueAt, monthLabel } from './renewal-rules'

test('opens from the 15th and targets next month, including across the year end', () => {
  assert.equal(shouldOpen(new Date('2027-01-14T10:00:00Z')), false); assert.equal(shouldOpen(new Date('2027-01-15T00:00:00Z')), true)
  assert.equal(nextCycleMonth(new Date('2027-01-15T00:00:00Z')), '2027-02-01'); assert.equal(nextCycleMonth(new Date('2026-12-22T00:00:00Z')), '2027-01-01')
  assert.ok(inMonth('2027-02-01', '2027-02-01')); assert.ok(!inMonth('2027-03-01', '2027-02-01')); assert.ok(!inMonth(null, '2027-02-01'))
  assert.equal(monthLabel('2027-02-01'), 'February 2027')
})
test('deadline is 10 days; reminders at day 3 then 7, once each', () => {
  const o = new Date('2027-01-15T00:00:00Z'); assert.equal(dueAt(o).toISOString().slice(0, 10), '2027-01-25')
  assert.equal(reminderDue(o, new Date('2027-01-17T00:00:00Z'), false, false), null)
  assert.equal(reminderDue(o, new Date('2027-01-18T00:00:00Z'), false, false), 3)
  assert.equal(reminderDue(o, new Date('2027-01-19T00:00:00Z'), true, false), null)
  assert.equal(reminderDue(o, new Date('2027-01-22T00:00:00Z'), true, false), 7)
  assert.equal(reminderDue(o, new Date('2027-01-23T00:00:00Z'), true, true), null)
})
test('verdict: agreement, conflict, pending; non-reviewers ignored', () => {
  const R = ['a', 'b']
  assert.equal(verdictFor([{ staff_id: 'a', decision: 'keep', comment: null }, { staff_id: 'b', decision: 'keep', comment: null }], R).verdict, 'keep')
  assert.equal(verdictFor([{ staff_id: 'a', decision: 'discard', comment: 'x' }, { staff_id: 'b', decision: 'discard', comment: 'y' }], R).verdict, 'discard')
  assert.equal(verdictFor([{ staff_id: 'a', decision: 'keep', comment: null }, { staff_id: 'b', decision: 'discard', comment: 'z' }], R).verdict, 'conflict')
  assert.equal(verdictFor([{ staff_id: 'a', decision: 'keep', comment: null }], R).verdict, 'pending')
  assert.equal(verdictFor([{ staff_id: 'z', decision: 'keep', comment: null }], R).verdict, 'pending')
  assert.equal(verdictFor([{ staff_id: 'a', decision: 'keep', comment: null }, { staff_id: 'b', decision: 'discard', comment: 'q' }], ['a']).verdict, 'keep')
})
test('finalises when everyone submitted, or after the deadline as incomplete', () => {
  const due = new Date('2027-01-25T00:00:00Z')
  assert.deepEqual(readyToFinalise(['a', 'b'], ['a', 'b'], due, new Date('2027-01-16T00:00:00Z')), { ready: true, incomplete: false })
  assert.deepEqual(readyToFinalise(['a', 'b'], ['a'], due, new Date('2027-01-20T00:00:00Z')), { ready: false, incomplete: false })
  assert.deepEqual(readyToFinalise(['a', 'b'], ['a'], due, new Date('2027-01-25T00:00:01Z')), { ready: true, incomplete: true })
  assert.deepEqual(readyToFinalise([], [], due, new Date('2027-01-16T00:00:00Z')), { ready: true, incomplete: false })
})
test('admin instructions depend on decision and auto-renew', () => {
  assert.match(adminAction('discard', true), /OFF/); assert.match(adminAction('discard', false), /already off/)
  assert.match(adminAction('keep', false), /by hand/); assert.match(adminAction('keep', true), /Keep/)
  assert.match(adminAction('pending', true), /default to KEEP/); assert.match(adminAction('conflict', null), /disagree/)
})
