import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audoCredits, audoDollars, partRanges, resolveAudioMode } from './audio-cost'

test('audoCredits: 5 credits a minute by the second, rounded up to a whole credit (matches real Audo jobs)', () => {
  assert.equal(audoCredits(10), 1)           // the 10 s probe cost 1 credit
  assert.equal(audoCredits(60), 5)
  assert.equal(audoCredits(90), 8)           // the 90 s clips cost 8 credits each
  assert.equal(audoCredits(61), 6)
  assert.equal(audoCredits(24.8 * 60), 124)
  assert.equal(audoCredits(0), 1)
})
test('audoDollars: 1 credit = 1 cent', () => { assert.equal(audoDollars(25 * 60), 1.25); assert.equal(audoDollars(894 * 60), 44.7) })
test('resolveAudioMode: the video choice wins, otherwise the worker default, otherwise standard', () => {
  assert.equal(resolveAudioMode('studio', undefined), 'studio')
  assert.equal(resolveAudioMode('standard', 'studio'), 'standard')
  assert.equal(resolveAudioMode(null, 'studio'), 'studio')
  assert.equal(resolveAudioMode(null, undefined), 'standard')
  assert.equal(resolveAudioMode('nonsense', 'nonsense'), 'standard')
})
test('partRanges: every part is the same size except the last, with no gaps', () => {
  const r = partRanges(40, 16)
  assert.deepEqual(r, [{ n: 1, start: 0, end: 16 }, { n: 2, start: 16, end: 32 }, { n: 3, start: 32, end: 40 }])
  assert.deepEqual(partRanges(16, 16), [{ n: 1, start: 0, end: 16 }])
  assert.deepEqual(partRanges(0, 16), [])
})
