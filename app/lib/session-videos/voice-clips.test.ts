import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bestWindow, chooseSamples, isIdeal, voiceWindows, type ClipCheck, type VoiceSeg } from './voice-clips'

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
const c = (voices_heard: number, shot: ClipCheck['shot'], people_visible: number, speaker_on_screen = true): ClipCheck => ({ voices_heard, speaker_on_screen, shot, people_visible })
const win = (n: number) => ({ start: n, end: n + 15, runStart: n, runEnd: n + 20 })
test('bestWindow: one speaker beats a better picture; the speaker must be the one on screen; then close-up beats wide', () => {
  const twoCloseUp = { window: win(0), check: c(2, 'close', 1) }
  const oneWide = { window: win(30), check: c(1, 'wide', 2) }
  const oneClose = { window: win(60), check: c(1, 'close', 1) }
  const oneListenerShown = { window: win(90), check: c(1, 'medium', 1, false) }   // the camera is on the person who is NOT talking
  assert.equal(bestWindow([twoCloseUp, oneWide])!.pick, oneWide)
  assert.equal(bestWindow([twoCloseUp, oneWide, oneClose])!.pick, oneClose)
  assert.equal(bestWindow([oneListenerShown, oneWide])!.pick, oneWide)           // a wide shot with the speaker beats a close-up of the listener
  assert.equal(bestWindow([twoCloseUp])!.clean, false)
  assert.equal(bestWindow([oneWide])!.clean, true)
  assert.equal(bestWindow([]), null)
})
test('isIdeal: one speaker, on screen, alone in a close or medium shot', () => {
  assert.equal(isIdeal(c(1, 'close', 1)), true); assert.equal(isIdeal(c(1, 'medium', 1)), true)
  assert.equal(isIdeal(c(1, 'medium', 1, false)), false)   // the listener is shown
  assert.equal(isIdeal(c(1, 'wide', 2)), false); assert.equal(isIdeal(c(2, 'close', 1)), false); assert.equal(isIdeal(null), false)
})

test('chooseSamples: two voices never get clips of the same person; a window showing someone else is pushed down', () => {
  const w = (n: number) => ({ start: n, end: n + 15, runStart: n, runEnd: n + 20 })
  const ck = (who: string | null): ClipCheck => ({ voices_heard: 1, speaker_on_screen: who !== null, shot: 'medium', people_visible: 1, who })
  // both voices have windows showing the man; Voice A (the moderator) also has windows showing her, and more of them
  const a = [{ window: w(0), check: ck('Saad') }, { window: w(20), check: ck('Ramia') }, { window: w(40), check: ck('Ramia') }]
  const b = [{ window: w(60), check: ck('Saad') }, { window: w(80), check: ck('Saad') }, { window: w(100), check: ck('Ramia') }]
  const r = chooseSamples({ 'Voice A': a, 'Voice B': b })
  assert.equal(r['Voice A'].who, 'Ramia'); assert.equal(r['Voice B'].who, 'Saad')
  assert.equal(r['Voice A'].pick.check!.who, 'Ramia'); assert.equal(r['Voice B'].pick.check!.who, 'Saad')
})
test('chooseSamples: without names it is the best window per voice', () => {
  const w = (n: number) => ({ start: n, end: n + 15, runStart: n, runEnd: n + 20 })
  const r = chooseSamples({ 'Voice A': [{ window: w(0), check: { voices_heard: 2, speaker_on_screen: true, shot: 'close', people_visible: 1 } }, { window: w(30), check: { voices_heard: 1, speaker_on_screen: true, shot: 'wide', people_visible: 2 } }] })
  assert.equal(r['Voice A'].pick.window.start, 30)
})

test('chooseSamples: when the transcript says who a voice is, a window showing them beats a better-looking window of someone else', () => {
  const w = (n: number) => ({ start: n, end: n + 15, runStart: n, runEnd: n + 20 })
  // the moderator's voice: five windows where the camera shows the guest (a listener), one wide shot where she is on screen
  const guestShown = (n: number) => ({ window: w(n), check: { voices_heard: 1, speaker_on_screen: true, shot: 'medium' as const, people_visible: 1, who: 'Saad' } })
  const a = [guestShown(0), guestShown(20), guestShown(40), { window: w(60), check: { voices_heard: 1, speaker_on_screen: true, shot: 'wide' as const, people_visible: 2, who: 'Ramia' } }]
  const b = [guestShown(100), guestShown(120)]
  const noPrior = chooseSamples({ 'Voice A': a, 'Voice B': b })
  assert.equal(noPrior['Voice A'].who, 'Saad')                                   // the votes alone are fooled
  const withPrior = chooseSamples({ 'Voice A': a, 'Voice B': b }, { 'Voice A': 'Ramia', 'Voice B': 'Saad' })
  assert.equal(withPrior['Voice A'].pick.window.start, 60); assert.equal(withPrior['Voice A'].who, 'Ramia')
  assert.equal(withPrior['Voice B'].who, 'Saad')
})
