import test from 'node:test'
import assert from 'node:assert/strict'
import { L1_SUGGESTIONS } from './l1-suggestions'

test('every unplaced value has one suggestion, each a known L1', () => {
  assert.equal(Object.keys(L1_SUGGESTIONS).length, 74)
  for (const [l2, [l1]] of Object.entries(L1_SUGGESTIONS)) assert.ok(l1 && l1 === l1.trim() && l2 === l2.trim(), l2)
})
