import test from 'node:test'
import assert from 'node:assert/strict'
import { canDecide, canMarkDone, canCancel, validateDetails } from './changes'

test('the proposer can never approve their own request', () => {
  assert.equal(canDecide({ status: 'pending', proposed_by: 'a' }, 'a').ok, false)
  assert.equal(canDecide({ status: 'pending', proposed_by: 'a' }, 'b').ok, true)
})
test('a decided request cannot be decided again', () => {
  for (const s of ['approved', 'rejected', 'done', 'cancelled'] as const) assert.equal(canDecide({ status: s, proposed_by: 'a' }, 'b').ok, false)
})
test('only approved requests can be marked done; only the proposer can cancel a pending one', () => {
  assert.equal(canMarkDone({ status: 'approved' }), true); assert.equal(canMarkDone({ status: 'pending' }), false)
  assert.equal(canCancel({ status: 'pending', proposed_by: 'a' }, 'a'), true); assert.equal(canCancel({ status: 'pending', proposed_by: 'a' }, 'b'), false)
})
test('dns details need type, name and value; other kinds need text', () => {
  assert.equal(validateDetails('dns_record', { type: 'txt', name: '_dmarc', value: 'v=DMARC1; p=reject' }).ok, true)
  assert.equal(validateDetails('dns_record', { type: 'A', name: 'x', value: '1.2.3.4' }).ok, false)
  assert.equal(validateDetails('microsoft_setting', { text: '' }).ok, false)
})
