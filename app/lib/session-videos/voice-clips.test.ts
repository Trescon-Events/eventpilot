import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bestWindow, isIdeal, voiceWindows, type ClipCheck, type VoiceSeg } from './voice-clips'

const seg = (voice_id: string, start: number, end: number): VoiceSeg => ({ voice_id, start, end })

test('voiceWindows: only stretches where nothing else is said, trimmed away from the turn changes, longest first', () => {
  const s = [seg('A', 0, 20), seg('B', 20, 25), seg('A', 25, 60)]
  const w = voiceWindows(s, 'A')
  assert.equal(w.length, 2)
  assert.deepEqual([w[0].runStart, w[0].runEnd], [25, 60])        // the longer run first
  assert.ok(w[0].start >= 25 + 1.2 && w[0].end <= 60 - 1.2)       // never within 1.2 s of the other voice
  assert.ok(w[0].end - w[0].start <= 18)                          // a sample, not the whole answer
  assert.ok(w[1].start >= 1.2 && w[1].end <= 20 - 1.2)
})
test('voiceWindows: a run interrupted by another voice is never merged across it; a short pause inside one voice is', () => {
  assert.equal(voiceWindows([seg('A', 0, 8), seg('B', 8.2, 9), seg('A', 9.2, 17)], 'A', { margin: 0.5 }).length, 2)
  const merged = voiceWindows([seg('A', 0, 5), seg('A', 5.5, 12)], 'A')   // 0.5 s pause: one run of 12 s
  assert.equal(merged.length, 1); assert.equal(merged[0].runEnd, 12)
})
test('voiceWindows: runs too short to leave 5 s after trimming are dropped', () => {
  assert.deepEqual(voiceWindows([seg('A', 0, 6), seg('B', 6, 30)], 'A'), [])       // 6 s - 2.4 s margin = 3.6 s
  assert.deepEqual(voiceWindows([], 'A'), [])
})
const c = (voices_heard: number, shot: ClipCheck['shot'], people_visible: number): ClipCheck => ({ voices_heard, shot, people_visible })
const win = (n: number) => ({ start: n, end: n + 15, runStart: n, runEnd: n + 20 })
test('bestWindow: one speaker beats a better picture; among single-speaker clips a close-up beats a wide shot', () => {
  const twoCloseUp = { window: win(0), check: c(2, 'close', 1) }
  const oneWide = { window: win(30), check: c(1, 'wide', 2) }
  const oneClose = { window: win(60), check: c(1, 'close', 1) }
  assert.equal(bestWindow([twoCloseUp, oneWide])!.pick, oneWide)
  assert.equal(bestWindow([twoCloseUp, oneWide, oneClose])!.pick, oneClose)
  assert.equal(bestWindow([twoCloseUp])!.clean, false)     // the best of a bad lot is flagged
  assert.equal(bestWindow([oneWide])!.clean, true)
  assert.equal(bestWindow([]), null)
})
test('isIdeal: exactly one speaker AND a close-up', () => {
  assert.equal(isIdeal(c(1, 'close', 1)), true); assert.equal(isIdeal(c(1, 'medium', 1)), false); assert.equal(isIdeal(c(2, 'close', 1)), false); assert.equal(isIdeal(null), false)
})
