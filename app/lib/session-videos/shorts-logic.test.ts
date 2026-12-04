/* eslint-disable no-restricted-syntax -- video colours under test */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withGuidanceHistory, applyCaptionEdits, cutBefore, speechEnd, captionGroups, captionTimeline, editLine, findQuote, fixCaps, frameAt, mergeShortsConfig, segOfWords, screenTags, sentences, trimToPauses, turnEnds, type CapLine, type Word } from './shorts-logic'

const W = (s: string, t0 = 0, step = 0.5): Word[] => s.split(' ').map((w, i) => ({ w, a: t0 + i * step, b: t0 + i * step + step }))

test('fixCaps: mid-sentence capitals become lower-case only when the word is usually lower-case; names and sentence starts stay', () => {
  const ws = W('the race is on. a Race that China won. race again the race China')
  const out = fixCaps(ws).map(w => w.w).join(' ')
  assert.equal(out, 'the race is on. a race that China won. race again the race China')
  assert.equal(fixCaps(W('Done. Race starts')).map(w => w.w)[1], 'Race')
})

test('trimToPauses: a word running into a pause is cut back; a word starting in a pause is moved to its end', () => {
  const ws: Word[] = [{ w: 'perspective,', a: 68.99, b: 70.29 }, { w: 'I', a: 70.29, b: 70.44 }]
  const t = trimToPauses(ws, [[69.6, 70.2]])
  assert.ok(Math.abs(t[0].b - 69.7) < 1e-9); assert.equal(t[1].a, 70.29)
  const u = trimToPauses([{ w: 'so', a: 10, b: 12 }], [[10.05, 11.5]])
  assert.ok(Math.abs(u[0].a - 11.44) < 1e-9)
})

test('turnEnds: the handover lands on the new speaker\'s first words from the transcript; a stutter goes with them', () => {
  const words = W("ride the last five years that's that's really interesting. I'm curious are people coming", 186, 0.5)
  const segs = [{ start: 170, end: 189.2, voice_id: 'B', text: 'quite an interesting ride for the last 5 years.' }, { start: 189.6, end: 202, voice_id: 'A', text: "That's, that's really interesting. I'm curious." }]
  const ends = turnEnds(segs, words, [])
  const seg = segOfWords(words, ends)
  assert.deepEqual(words.map((w, i) => `${w.w}:${seg[i]}`).slice(4, 8), ['years:0', "that's:1", "that's:1", 'really:1'])
})

test('sentences: split at punctuation, speaker change and long pauses', () => {
  const ws = [...W('one two. three four', 0), ...W('five six', 10)]
  const s = sentences(ws, i => (i >= 4 ? 'B' : 'A'))
  assert.deepEqual(s.map(x => [x.text, x.voice]), [['one two.', 'A'], ['three four', 'A'], ['five six', 'B']])
})

test('findQuote: fuzzy match inside a range, none when too different', () => {
  const ws = W('so I think Dubai at the center of all that really offers a lot')
  assert.deepEqual(findQuote(ws, 'Dubai at the centre of all that really offers', 0, ws.length - 1), [3, 11])
  assert.equal(findQuote(ws, 'nothing like this at all here', 0, ws.length - 1), null)
})

test('captions: groups of up to 3 words, timeline frames with the current word highlighted, gaps stay blank', () => {
  const line: CapLine = { id: 'l1', part: 'main', words: W('AI is at the forefront, clearly', 0, 0.4) }
  assert.deepEqual(captionGroups(line.words).map(g => g.map(w => w.w).join(' ')), ['AI is at', 'the forefront,', 'clearly'])
  const late: CapLine = { id: 'l2', part: 'main', words: [{ w: 'later', a: 10, b: 10.4 }] }
  const tl = captionTimeline([line, late], 20)
  assert.equal(frameAt(tl, 0.5)?.words.join(' '), 'AI is at'); assert.equal(frameAt(tl, 0.5)?.hi, 1)
  assert.equal(frameAt(tl, 5), null)                                  // long gap: nothing on screen
  assert.equal(frameAt(tl, 10.1)?.words[0], 'later')
  for (let i = 1; i < tl.length; i++) assert.ok(tl[i].a >= tl[i - 1].b - 1e-9)
})

test('editLine: same word count keeps timings; a different count re-spreads the line span; applyCaptionEdits ignores unknown ids', () => {
  const line: CapLine = { id: 'l1', part: 'main', words: [{ w: 'the', a: 1, b: 1.2 }, { w: 'NICS', a: 1.2, b: 1.8 }, { w: 'alliances', a: 1.8, b: 2.6 }] }
  assert.deepEqual(editLine(line, 'the new alliances').words.map(w => [w.w, w.a, w.b]), [['the', 1, 1.2], ['new', 1.2, 1.8], ['alliances', 1.8, 2.6]])
  const e = editLine(line, 'the next alliances will form')
  assert.equal(e.words.length, 5); assert.equal(e.words[0].a, 1); assert.equal(e.words[4].b, 2.6)
  const out = applyCaptionEdits([line], [{ id: 'nope', text: 'x' }, { id: 'l1', text: 'the new alliances' }])
  assert.equal(out[0].words[1].w, 'new')
})

test('mergeShortsConfig: defaults, clamps and bad colours', () => {
  const c = mergeShortsConfig({ clip_count: 40, music_level: 3, accent: 'teal', max_seconds: 10 })
  assert.equal(c.clip_count, 12); assert.equal(c.music_level, 1); assert.equal(c.accent, '#29E9D7'); assert.equal(c.max_seconds, 30)
  assert.equal(mergeShortsConfig(null).split_min_shot, 4)
})

test('logo position: clamped per format, defaults when missing; guidance history keeps the replaced text', () => {
  const c = mergeShortsConfig({ mark_pos: { '9x16': { x: 0.99, y: -1, w: 0.2 } } })
  assert.equal(c.mark_pos['9x16'].w, 0.2); assert.ok(Math.abs(c.mark_pos['9x16'].x - 0.8) < 1e-9); assert.equal(c.mark_pos['9x16'].y, 0)
  assert.deepEqual(c.mark_pos['16x9'], { x: 0.935, y: 0.035, w: 0.045 })
  const a = mergeShortsConfig({ guidance: 'old text' }), b = mergeShortsConfig({ guidance: 'new text' })
  const saved = withGuidanceHistory(a, b, 'Madhu', '2026-12-01T00:00:00Z')
  assert.equal(saved.guidance_history[0].text, 'old text'); assert.equal(saved.guidance_history[0].by, 'Madhu')
  assert.equal(withGuidanceHistory(saved, { ...saved }, 'X').guidance_history.length, 1)
})

test('cutBefore: goes back into the gap (timings run late), stops at a measured silence, never into the previous word', () => {
  const W = [{ w: 'clients.', a: 873.6, b: 874.83 }, { w: 'So', a: 876.19, b: 876.79 }, { w: "we've", a: 876.79, b: 877.39 }]
  assert.equal(+cutBefore(W, 1, []).toFixed(2), 874.88)                       // no silence: back to just after "clients."
  assert.equal(+cutBefore(W, 1, [[875.0, 875.9]]).toFixed(2), 875.75)          // a silence: just before the speech resumes
  assert.equal(+cutBefore(W, 1).toFixed(2), 875.97)                            // no pauses given: the old rule
})

test('speechEnd: the word runs past its timed end until the level stays down (the clipped "cybersecurity")', () => {
  // 20 ms loudness after the timed end 996.05: a consonant dip at 996.07–996.09, speech until ~996.33, then down from 996.39
  const db = [-23, -24, -21, -19, -23, -29, -30, -22, -20, -19, -19, -21, -20, -23, -22, -17, -17, -19, -26, -26, -28, -31, -33, -32, -31, -32]
  const lv = [...[-25, -22, -26, -18, -24, -27, -20].map((d, k) => ({ t: 995.6 + k * 0.06, db: d })), ...db.map((d, k) => ({ t: 995.97 + k * 0.02, db: d }))]
  assert.equal(+speechEnd(lv, 995.6, 996.05)!.toFixed(2), 996.44)
  assert.equal(speechEnd(lv.map(x => ({ ...x, db: -20 })), 995.6, 996.05), null)   // speech runs straight on: no drop
})

test('screenTags: voice AND picture must agree, so a listener in a close-up gets no tag and never the speaker\'s', () => {
  const known = new Map([['farah', { name: 'Farah', role: 'Journalist' }], ['jason', { name: 'Jason', role: 'CEO' }]])
  // the moderator speaks the whole 10 s; the camera shows Jason (listening) for 0–6 s, then Farah 6–10 s
  const ranges = [{ a: 100, b: 110, pieces: [{ a: 100, b: 106, split: false, crops: [], who: ['Jason'] }, { a: 106, b: 110, split: false, crops: [], who: ['Farah'] }] }]
  const tags = screenTags(ranges, [0], known, 4.8, [{ a: 0, b: 10, name: 'Farah' }])
  assert.deepEqual(tags.map(t => t.name), ['Farah'])
  assert.ok(tags[0].t >= 6.3 && tags[0].t + tags[0].dur! <= 10)
})
test('screenTags: a person who answers on screen is tagged when they start speaking; flashes, unknown faces and overlaps are handled', () => {
  const known = new Map([['a', { name: 'A', role: '' }], ['b', { name: 'B', role: '' }]])
  const ranges = [{ a: 0, b: 12, pieces: [{ a: 0, b: 1, split: false, crops: [], who: ['A'] }, { a: 1, b: 3, split: false, crops: [], who: ['Stranger'] }, { a: 3, b: 12, split: true, crops: [], who: ['A', 'B'] }] }]
  const tags = screenTags(ranges, [0], known, 4, [{ a: 0, b: 1, name: 'A' }, { a: 3, b: 7, name: 'A' }, { a: 7.2, b: 12, name: 'B' }])
  assert.deepEqual(tags.map(t => t.name), ['A', 'B'])
  assert.ok(tags[0].t >= 3.3 && tags[1].t >= tags[0].t + tags[0].dur!, 'the second tag waits for the first')
  assert.deepEqual(screenTags(ranges, [0], known, 4, []), [], 'nobody speaking, nobody tagged')
})

test('screenTags (16:9, field seen): a moderator the camera never shows is not named over the guest; both are named when both are in the picture', () => {
  const known = new Map([['farah', { name: 'Farah', role: 'Moderator' }], ['saad', { name: 'Saad', role: 'CEO' }]])
  const speaking = [{ a: 0, b: 8, name: 'Saad' }, { a: 8, b: 16, name: 'Farah' }]
  const guestOnly = [{ a: 100, b: 116, pieces: [{ a: 100, b: 116, split: false, crops: [], who: ['Saad'], seen: ['Saad'] }] }]
  assert.deepEqual(screenTags(guestOnly, [0], known, 4, speaking, 'seen').map(t => t.name), ['Saad'])
  const both = [{ a: 100, b: 116, pieces: [{ a: 100, b: 116, split: false, crops: [], who: ['Saad'], seen: ['Saad', 'Farah'] }] }]
  assert.deepEqual(screenTags(both, [0], known, 4, speaking, 'seen').map(t => t.name), ['Saad', 'Farah'])
})
